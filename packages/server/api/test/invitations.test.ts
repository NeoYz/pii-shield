import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { UsersRepository } from '../src/app/users/users.repository';
import { RefreshTokensRepository } from '../src/app/auth/refresh-tokens.repository';
import { AuthTokensService } from '../src/app/auth/auth-tokens.service';
import { LocalAuthService } from '../src/app/auth/local-auth.service';
import { EmailService, OutgoingEmail } from '../src/app/mail/email.service';
import { InvitationsRepository } from '../src/app/invitations/invitations.repository';
import { InvitationsService } from '../src/app/invitations/invitations.service';
import { PlatformService } from '../src/app/platform/platform.service';
import { SettingsRepository } from '../src/app/settings/settings.repository';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';

function setup() {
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

  const repository = new InvitationsRepository(db);
  const service = new InvitationsService(
    repository,
    users,
    localAuth,
    email,
    new PlatformService(new SettingsRepository(db), audit),
    audit,
    config,
  );
  return { db, users, repository, service, sent };
}

function tokenFrom(email: OutgoingEmail): string {
  const match = email.text.match(/accept-invitation\?token=(\S+)/);
  assert.ok(match, 'invitation link in the email');
  return match[1];
}

test('invites by email and accepts the invitation', async () => {
  const { db, users, service, sent } = setup();
  const { invitation, delivered } = await service.create(
    { email: 'New.User@Example.com', role: 'admin' },
    'tester',
  );
  assert.equal(invitation.email, 'new.user@example.com');
  assert.equal(delivered, true);
  assert.equal(sent.length, 1);

  const session = await service.accept(
    { token: tokenFrom(sent[0]), name: 'New User', password: 'secret123' },
    {},
  );
  assert.equal(session.user.email, 'new.user@example.com');
  assert.equal(session.user.role, 'admin');
  assert.ok(session.accessToken);
  assert.equal(users.findAll().length, 1);

  await assert.rejects(
    () =>
      service.accept(
        { token: tokenFrom(sent[0]), name: 'X', password: 'secret123' },
        {},
      ),
    /Invalid or expired invitation/,
  );
  db.onModuleDestroy();
});

test('rejects duplicate emails and revoked or expired invitations', async () => {
  const { db, users, service, sent } = setup();
  await service.create({ email: 'dup@example.com', role: 'user' }, 'tester');
  users.create({
    email: 'dup@example.com',
    name: 'Existing',
    passwordHash: null,
    role: 'user',
  });
  await assert.rejects(
    () => service.create({ email: 'dup@example.com', role: 'user' }, 'tester'),
    /already registered/,
  );

  const revoked = await service.create(
    { email: 'revoked@example.com', role: 'user' },
    'tester',
  );
  service.revoke(revoked.invitation.id, 'tester');
  await assert.rejects(
    () =>
      service.accept(
        { token: tokenFrom(sent[1]), name: 'R', password: 'secret123' },
        {},
      ),
    /Invalid or expired invitation/,
  );

  await service.create(
    { email: 'expired@example.com', role: 'user' },
    'tester',
  );
  db.db
    .prepare('UPDATE invitations SET expires_at = ? WHERE email = ?')
    .run(Math.floor(Date.now() / 1000) - 10, 'expired@example.com');
  await assert.rejects(
    () =>
      service.accept(
        { token: tokenFrom(sent[2]), name: 'E', password: 'secret123' },
        {},
      ),
    /Invalid or expired invitation/,
  );
  db.onModuleDestroy();
});
