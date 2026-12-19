import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import argon2 from 'argon2';
import { AuditService } from '../audit/audit.service';
import { UsersRepository } from '../users/users.repository';
import { PublicUser, toPublicUser, User } from '../users/users.models';
import { Principal } from './principal';
import { AuthTokensService, hashToken } from './auth-tokens.service';
import { RefreshTokensRepository } from './refresh-tokens.repository';
import { ChangePasswordDto, SignInDto, SignUpDto } from './auth.dto';
import { timingSafeEqual } from 'node:crypto';

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export interface RequestMeta {
  userAgent?: string;
  ip?: string;
  /** One-time token required to create the very first account. */
  bootstrapToken?: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: PublicUser;
}

interface AttemptState {
  failures: number;
  lockedUntil: number;
}

@Injectable()
export class LocalAuthService {
  private readonly attempts = new Map<string, AttemptState>();

  constructor(
    private readonly users: UsersRepository,
    private readonly refreshTokens: RefreshTokensRepository,
    private readonly tokens: AuthTokensService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  status(): {
    authEnabled: boolean;
    hasUsers: boolean;
    signupAllowed: boolean;
  } {
    const hasUsers = this.users.count() > 0;
    return {
      authEnabled:
        (this.config.get<string>('AUTH_ENABLED') ?? 'false') === 'true',
      hasUsers,
      signupAllowed:
        !hasUsers ||
        (this.config.get<string>('AUTH_ALLOW_SIGNUP') ?? 'false') === 'true',
    };
  }

  async signUp(dto: SignUpDto, meta: RequestMeta): Promise<AuthSession> {
    if (!this.status().signupAllowed) {
      throw new ForbiddenException(
        'Sign-up is disabled. Ask an administrator.',
      );
    }
    if (this.users.findByEmail(dto.email)) {
      throw new ConflictException('Email is already registered.');
    }
    const isFirstUser = this.users.count() === 0;
    if (isFirstUser) this.assertBootstrapAllowed(meta.bootstrapToken);
    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });
    const user = this.users.create({
      email: dto.email,
      name: dto.name,
      passwordHash,
      role: isFirstUser ? 'platform-admin' : 'user',
      status: 'active',
    });
    this.audit.record(
      'AUTH_SIGNED_UP',
      user.id,
      user.email,
      { role: user.role },
      user.email,
    );
    return this.issueSession(user, meta);
  }

  /**
   * The first account becomes the platform admin. In production that is only
   * allowed with the operator-provided one-time token, so an exposed fresh
   * deployment cannot be claimed by whoever signs up first.
   */
  private assertBootstrapAllowed(provided?: string): void {
    const expected = this.config.get<string>('BOOTSTRAP_ADMIN_TOKEN') ?? '';
    const production =
      (
        this.config.get<string>('PII_SHIELD_ENV') ??
        this.config.get<string>('NODE_ENV') ??
        'development'
      ).toLowerCase() === 'production';
    if (expected) {
      if (!provided || !constantTimeEqual(provided, expected)) {
        throw new ForbiddenException(
          'A valid X-Bootstrap-Token header is required to create the first account.',
        );
      }
      return;
    }
    if (production) {
      throw new ForbiddenException(
        'First-account bootstrap is disabled: no BOOTSTRAP_ADMIN_TOKEN is configured.',
      );
    }
  }

  async signIn(dto: SignInDto, meta: RequestMeta): Promise<AuthSession> {
    const email = dto.email.toLowerCase();
    this.assertNotLocked(email);
    const user = this.users.findByEmail(email);
    const validPassword = user?.passwordHash
      ? await argon2.verify(user.passwordHash, dto.password).catch(() => false)
      : false;
    if (!user || !validPassword || user.status === 'disabled') {
      this.registerFailure(email);
      throw new UnauthorizedException('Invalid email or password');
    }
    this.clearFailures(email);
    this.users.updateLastLogin(user.id);
    this.audit.record('AUTH_SIGNED_IN', user.id, user.email, '', user.email);
    return this.issueSession(user, meta);
  }

  async refresh(refreshToken: string, meta: RequestMeta): Promise<AuthSession> {
    const record = this.refreshTokens.findByHash(hashToken(refreshToken));
    if (!record) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (record.revokedAt) {
      // A rotated token was replayed: treat it as theft and revoke the family.
      this.refreshTokens.revokeAllForUser(record.userId);
      this.audit.record(
        'AUTH_REFRESH_REUSE_DETECTED',
        record.userId,
        record.userId,
        '',
        'system',
      );
      throw new UnauthorizedException('Refresh token has been revoked');
    }
    if (record.expiresAt < Math.floor(Date.now() / 1000)) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    const user = this.users.findById(record.userId);
    if (!user || user.status === 'disabled') {
      throw new UnauthorizedException('Account is not active');
    }
    this.refreshTokens.revoke(record.id);
    return this.issueSession(user, meta);
  }

  signOut(refreshToken: string): { success: true } {
    const record = this.refreshTokens.findByHash(hashToken(refreshToken));
    if (record) this.refreshTokens.revoke(record.id);
    return { success: true };
  }

  async changePassword(
    principal: Principal,
    dto: ChangePasswordDto,
  ): Promise<{ success: true }> {
    const user = principal.subject
      ? this.users.findById(principal.subject)
      : null;
    if (!user?.passwordHash) {
      throw new UnauthorizedException(
        'Password sign-in is not available for this account.',
      );
    }
    const valid = await argon2
      .verify(user.passwordHash, dto.currentPassword)
      .catch(() => false);
    if (!valid)
      throw new UnauthorizedException('Current password is incorrect.');

    this.users.updatePassword(
      user.id,
      await argon2.hash(dto.newPassword, { type: argon2.argon2id }),
    );
    this.refreshTokens.revokeAllForUser(user.id);
    this.audit.record(
      'AUTH_PASSWORD_CHANGED',
      user.id,
      user.email,
      '',
      user.email,
    );
    return { success: true };
  }

  private get maxAttempts(): number {
    return Number(this.config.get<string>('AUTH_MAX_FAILED_ATTEMPTS') ?? 5);
  }

  private get lockoutMs(): number {
    return (
      Number(this.config.get<string>('AUTH_LOCKOUT_SECONDS') ?? 900) * 1000
    );
  }

  private assertNotLocked(email: string): void {
    const state = this.attempts.get(email);
    if (state && state.lockedUntil > Date.now()) {
      throw new HttpException(
        {
          message: 'Too many failed attempts. Try again later.',
          statusCode: 429,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private registerFailure(email: string): void {
    const state = this.attempts.get(email) ?? { failures: 0, lockedUntil: 0 };
    state.failures += 1;
    if (state.failures >= this.maxAttempts) {
      state.lockedUntil = Date.now() + this.lockoutMs;
      state.failures = 0;
    }
    this.attempts.set(email, state);
  }

  private clearFailures(email: string): void {
    this.attempts.delete(email);
  }

  /** Issue PII Shield tokens for an already-authenticated user (e.g. after SSO). */
  async issueSessionForUser(
    user: User,
    meta: RequestMeta,
  ): Promise<AuthSession> {
    return this.issueSession(user, meta);
  }

  private async issueSession(
    user: User,
    meta: RequestMeta,
  ): Promise<AuthSession> {
    return {
      accessToken: await this.tokens.issueAccessToken(user),
      refreshToken: this.tokens.createRefreshToken(user, meta),
      expiresIn: this.tokens.accessTtl,
      user: toPublicUser(user),
    };
  }
}
