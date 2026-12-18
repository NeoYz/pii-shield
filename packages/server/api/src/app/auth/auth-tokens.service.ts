import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { SignJWT } from 'jose';
import { User } from '../users/users.models';
import { RefreshTokensRepository } from './refresh-tokens.repository';

export const ACCESS_TOKEN_ISSUER = 'pii-shield';
export const ACCESS_TOKEN_AUDIENCE = 'pii-shield-api';

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class AuthTokensService {
  constructor(
    private readonly config: ConfigService,
    private readonly refreshTokens: RefreshTokensRepository,
  ) {}

  get accessTtl(): number {
    return Number(this.config.get<string>('AUTH_ACCESS_TOKEN_TTL') ?? 900);
  }

  get refreshTtl(): number {
    return Number(
      this.config.get<string>('AUTH_REFRESH_TOKEN_TTL') ?? 2_592_000,
    );
  }

  get secret(): Uint8Array {
    return new TextEncoder().encode(
      this.config.get<string>('AUTH_JWT_SECRET') ?? 'change-me-auth-jwt-secret',
    );
  }

  async issueAccessToken(user: User): Promise<string> {
    return new SignJWT({ email: user.email, name: user.name, role: user.role })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.accessTtl}s`)
      .sign(this.secret);
  }

  createRefreshToken(
    user: User,
    meta: { userAgent?: string; ip?: string } = {},
  ): string {
    const token = randomBytes(48).toString('base64url');
    this.refreshTokens.deleteExpired();
    this.refreshTokens.create({
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: Math.floor(Date.now() / 1000) + this.refreshTtl,
      userAgent: meta.userAgent,
      ip: meta.ip,
    });
    return token;
  }
}
