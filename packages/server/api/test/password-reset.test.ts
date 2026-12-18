import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { UsersRepository } from '../src/app/users/users.repository';
import { RefreshTokensRepository } from '../src/app/auth/refresh-tokens.repository';
import {
  AuthTokensService,
  hashToken,
} from '../src/app/auth/auth-tokens.service';
import { LocalAuthService } from '../src/app/auth/local-auth.service';
import { PasswordResetRepository } from '../src/app/auth/password-reset.repository';
import { PasswordResetService } from '../src/app/auth/password-reset.service';
import { EmailService, OutgoingEmail } from '../src/app/mail/email.service';
import { PlatformService } from '../src/app/platform/platform.service';
import { SettingsRepository } from '../src/app/settings/settings.repository';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';

async function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const config = new ConfigService({
    AUTH_JWT_SECRET: 'test-secret',
    WEB_URL: 'http://localhost:5173',
  });
  const audit = new AuditService(new AuditRepository(db));
  const users = new UsersRepository(db);
  const refreshTokens = new RefreshTokensRepository(db);
  const tokens = new AuthTokensService(config, refreshTokens);
  const localAuth = new LocalAuthService(
    users,
    refreshTokens,
    tokens,
    audit,
    config,
  );

  const sent: OutgoingEmail[] = [];
  const email = new EmailService(config);
  email.transport = {
    sendMail: async (mail: unknown) => {
      sent.push(mail as OutgoingEmail);
      return {};
    },
  };

  const service = new PasswordResetService(
    users,
    new PasswordResetRepository(db),
    refreshTokens,
    email,
    new PlatformService(new SettingsRepository(db), audit),
    audit,
    config,
  );

  const session = await localAuth.signUp(
    { email: 'user@example.com', name: 'User', password: 'secret123' },
    {},
  );
  return { db, localAuth, service, sent, session, refreshTokens };
}

function tokenFrom(email: OutgoingEmail): string {
  const match = email.text.match(/reset-password\?token=(\S+)/);
  assert.ok(match, 'reset link in the email');
  return match[1];
}

test('resets the password with a single-use token', async () => {
  const { db, localAuth, service, sent } = await setup();
  const result = await service.forgotPassword('user@example.com');
  assert.equal(result.success, true);
  assert.equal(sent.length, 1);

  const token = tokenFrom(sent[0]);
  await service.resetPassword(token, 'new-secret-123');

  await assert.rejects(
    () =>
      localAuth.signIn(
        { email: 'user@example.com', password: 'secret123' },
        {},
      ),
    /Invalid email or password/,
  );
  const session = await localAuth.signIn(
    { email: 'user@example.com', password: 'new-secret-123' },
    {},
  );
  assert.ok(session.accessToken);

  await assert.rejects(
    () => service.resetPassword(token, 'another-secret-123'),
    /Invalid or expired reset token/,
  );
  db.onModuleDestroy();
});

test('reset revokes existing refresh tokens', async () => {
  const { db, service, sent, session, refreshTokens } = await setup();
  await service.forgotPassword('user@example.com');
  await service.resetPassword(tokenFrom(sent[0]), 'new-secret-123');
  const record = refreshTokens.findByHash(hashToken(session.refreshToken));
  assert.ok(record?.revokedAt);
  db.onModuleDestroy();
});

test('unknown emails get the same generic response without an email', async () => {
  const { db, service, sent } = await setup();
  const result = await service.forgotPassword('nobody@example.com');
  assert.equal(result.success, true);
  assert.equal(sent.length, 0);
  db.onModuleDestroy();
});
