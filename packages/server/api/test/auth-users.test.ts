import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { UsersRepository } from '../src/app/users/users.repository';
import { UsersService } from '../src/app/users/users.service';
import { RefreshTokensRepository } from '../src/app/auth/refresh-tokens.repository';
import { AuthTokensService } from '../src/app/auth/auth-tokens.service';
import { LocalAuthService } from '../src/app/auth/local-auth.service';
import { AuthService } from '../src/app/auth/auth.service';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';

function setup(env: Record<string, string> = {}) {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const config = new ConfigService({
    AUTH_ENABLED: 'true',
    AUTH_JWT_SECRET: 'test-secret',
    ...env,
  });
  const users = new UsersRepository(db);
  const refreshTokens = new RefreshTokensRepository(db);
  const audit = new AuditService(new AuditRepository(db));
  const tokens = new AuthTokensService(config, refreshTokens);
  const local = new LocalAuthService(
    users,
    refreshTokens,
    tokens,
    audit,
    config,
  );
  const guard = new AuthService(config);
  const usersService = new UsersService(users, audit);
  return {
    db,
    users,
    refreshTokens,
    audit,
    tokens,
    local,
    guard,
    usersService,
  };
}

const credentials = {
  email: 'Admin@Example.com',
  name: 'Ada',
  password: 'secret123',
};

test('the first sign-up bootstraps a platform admin', async () => {
  const { db, local, guard } = setup();
  const session = await local.signUp(credentials, {});
  assert.equal(session.user.role, 'platform-admin');
  assert.equal(session.user.email, 'admin@example.com');
  assert.ok(session.accessToken);
  assert.ok(session.refreshToken);

  const principal = await guard.authenticate({
    headers: { authorization: `Bearer ${session.accessToken}` },
  });
  assert.equal(principal?.isPlatformAdmin, true);
  assert.equal(principal?.isAdmin, true);
  assert.equal(principal?.subject, session.user.id);
  db.onModuleDestroy();
});

test('sign-up closes after the first user unless AUTH_ALLOW_SIGNUP is set', async () => {
  const { db, local } = setup();
  await local.signUp(credentials, {});
  await assert.rejects(
    () =>
      local.signUp(
        { email: 'second@example.com', name: 'Bob', password: 'secret123' },
        {},
      ),
    /Sign-up is disabled/,
  );
  db.onModuleDestroy();

  const open = setup({ AUTH_ALLOW_SIGNUP: 'true' });
  await open.local.signUp(credentials, {});
  const second = await open.local.signUp(
    { email: 'second@example.com', name: 'Bob', password: 'secret123' },
    {},
  );
  assert.equal(second.user.role, 'user');
  open.db.onModuleDestroy();
});

test('sign-in rejects bad credentials and accepts the right ones', async () => {
  const { db, local } = setup();
  await local.signUp(credentials, {});
  await assert.rejects(
    () =>
      local.signIn(
        { email: credentials.email, password: 'wrong-password' },
        {},
      ),
    /Invalid email or password/,
  );
  const session = await local.signIn(
    { email: credentials.email, password: credentials.password },
    {},
  );
  assert.equal(session.user.email, 'admin@example.com');
  db.onModuleDestroy();
});

test('refresh rotates the token and sign-out revokes it', async () => {
  const { db, local } = setup();
  await local.signUp(credentials, {});
  const first = await local.signIn(
    { email: credentials.email, password: credentials.password },
    {},
  );

  const rotated = await local.refresh(first.refreshToken, {});
  await assert.rejects(
    () => local.refresh(first.refreshToken, {}),
    /Invalid or expired|revoked/,
  );
  assert.ok(rotated.accessToken);

  local.signOut(rotated.refreshToken);
  await assert.rejects(
    () => local.refresh(rotated.refreshToken, {}),
    /Invalid or expired|revoked/,
  );
  db.onModuleDestroy();
});

test('changing the password revokes refresh tokens', async () => {
  const { db, local, guard } = setup();
  await local.signUp(credentials, {});
  const session = await local.signIn(
    { email: credentials.email, password: credentials.password },
    {},
  );
  const principal = await guard.authenticate({
    headers: { authorization: `Bearer ${session.accessToken}` },
  });
  assert.ok(principal);

  await local.changePassword(principal, {
    currentPassword: credentials.password,
    newPassword: 'new-secret-123',
  });
  await assert.rejects(
    () => local.refresh(session.refreshToken, {}),
    /Invalid or expired|revoked/,
  );
  await assert.rejects(
    () =>
      local.signIn(
        { email: credentials.email, password: credentials.password },
        {},
      ),
    /Invalid email or password/,
  );
  const fresh = await local.signIn(
    { email: credentials.email, password: 'new-secret-123' },
    {},
  );
  assert.ok(fresh.accessToken);
  db.onModuleDestroy();
});

test('user management protects the last platform admin', async () => {
  const { db, local, usersService } = setup();
  const session = await local.signUp(credentials, {});
  assert.throws(
    () => usersService.updateRole(session.user.id, 'user', 'tester'),
    /At least one platform admin/,
  );

  const created = await usersService.create(
    { email: 'second@example.com', name: 'Bob', role: 'admin' },
    'tester',
  );
  assert.ok(created.temporaryPassword.length >= 8);
  assert.equal(usersService.list().length, 2);
  db.onModuleDestroy();
});

test('locks the account after repeated failed attempts', async () => {
  const { db, local } = setup({
    AUTH_MAX_FAILED_ATTEMPTS: '2',
    AUTH_LOCKOUT_SECONDS: '60',
  });
  await local.signUp(credentials, {});
  await assert.rejects(
    () =>
      local.signIn(
        { email: credentials.email, password: 'wrong-password' },
        {},
      ),
    /Invalid email or password/,
  );
  await assert.rejects(
    () =>
      local.signIn(
        { email: credentials.email, password: 'wrong-password' },
        {},
      ),
    /Invalid email or password/,
  );
  await assert.rejects(
    () =>
      local.signIn(
        { email: credentials.email, password: credentials.password },
        {},
      ),
    /Too many failed attempts/,
  );
  db.onModuleDestroy();
});
