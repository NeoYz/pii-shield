import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { UsersRepository } from '../users/users.repository';
import { EmailService } from '../mail/email.service';
import { passwordResetEmail } from '../mail/email.templates';
import { PlatformService } from '../platform/platform.service';
import { AuditService } from '../audit/audit.service';
import { PasswordResetRepository } from './password-reset.repository';
import { RefreshTokensRepository } from './refresh-tokens.repository';
import { hashToken } from './auth-tokens.service';

const RESET_TTL_SECONDS = 3600;

@Injectable()
export class PasswordResetService {
  constructor(
    private readonly users: UsersRepository,
    private readonly repository: PasswordResetRepository,
    private readonly refreshTokens: RefreshTokensRepository,
    private readonly email: EmailService,
    private readonly platform: PlatformService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  /** Always resolves (no user enumeration); emails only when the user exists. */
  async forgotPassword(email: string): Promise<{ success: true }> {
    const user = this.users.findByEmail(email);
    if (user) {
      this.repository.invalidateForUser(user.id);
      const token = randomBytes(32).toString('base64url');
      this.repository.create({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: Math.floor(Date.now() / 1000) + RESET_TTL_SECONDS,
      });
      await this.email.send(
        passwordResetEmail({
          websiteName: this.platform.branding.websiteName,
          email: user.email,
          link: `${this.webUrl()}/reset-password?token=${token}`,
        }),
      );
      this.audit.record(
        'PASSWORD_RESET_REQUESTED',
        user.id,
        user.email,
        '',
        user.email,
      );
    }
    return { success: true };
  }

  async resetPassword(
    token: string,
    newPassword: string,
  ): Promise<{ success: true }> {
    const record = this.repository.findByHash(hashToken(token));
    if (
      !record ||
      record.usedAt ||
      record.expiresAt < Math.floor(Date.now() / 1000)
    ) {
      throw new BadRequestException('Invalid or expired reset token.');
    }
    const user = this.users.findById(record.userId);
    if (!user) throw new BadRequestException('Invalid or expired reset token.');

    this.users.updatePassword(
      user.id,
      await argon2.hash(newPassword, { type: argon2.argon2id }),
    );
    this.repository.markUsed(record.id);
    this.refreshTokens.revokeAllForUser(user.id);
    this.audit.record('PASSWORD_RESET', user.id, user.email, '', user.email);
    return { success: true };
  }

  private webUrl(): string {
    return this.config.get<string>('WEB_URL') ?? 'http://localhost:5173';
  }
}
