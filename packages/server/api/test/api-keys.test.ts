import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { ApiKeysRepository } from '../src/app/auth/api-keys.repository';
import { ApiKeysService } from '../src/app/auth/api-keys.service';
import { AuthService } from '../src/app/auth/auth.service';
import { authorizedAppId } from '../src/app/auth/app-binding';

function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const repository = new ApiKeysRepository(db);
  return { db, repository, service: new ApiKeysService(repository) };
}

function withEnv<T>(name: string, value: string, run: () => T): T {
  const previous = process.env[name];
  process.env[name] = value;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

test('env API keys are seeded hashed and still authenticate', () => {
  withEnv('API_KEY_USER', 'user-env-key', () => {
    const { db, service } = setup();
    service.onModuleInit();

    assert.equal(service.authenticate('user-env-key')?.role, 'user');
    assert.equal(service.authenticate('nope'), null);

    const listed = service.list();
    assert.equal(listed.length, 1);
    assert.equal('keyHash' in listed[0], false);

    const row = db.db
      .prepare('SELECT key_hash AS hash FROM api_keys')
      .get() as {
      hash: string;
    };
    assert.notEqual(row.hash, 'user-env-key');
    assert.match(row.hash, /^[0-9a-f]{64}$/);
    db.onModuleDestroy();
  });
});

test('created keys are returned once and can be revoked', () => {
  const { db, service } = setup();
  const { key, record } = service.create({ name: 'CI', role: 'admin' });
  assert.match(key, /^psk_/);
  assert.equal(service.authenticate(key)?.role, 'admin');
  assert.equal(service.revoke(record.id), true);
  assert.equal(service.authenticate(key), null);
  db.onModuleDestroy();
});

test('expired keys stop authenticating', () => {
  const { db, service } = setup();
  const { key } = service.create({
    name: 'short-lived',
    role: 'admin',
    expiresAt: Math.floor(Date.now() / 1000) - 1,
  });
  assert.equal(service.authenticate(key), null);

  const future = service.create({
    name: 'future',
    role: 'admin',
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
  });
  assert.equal(service.authenticate(future.key)?.role, 'admin');
  db.onModuleDestroy();
});

test('application-bound keys carry their binding into the principal', async () => {
  const { db, service } = setup();
  const { key } = service.create({
    name: 'bound',
    role: 'user',
    appId: 'app-1',
  });
  assert.equal(service.authenticate(key)?.appId, 'app-1');

  const auth = new AuthService(
    new ConfigService({ AUTH_ENABLED: 'true' }),
    service,
  );
  const principal = await auth.authenticate({
    headers: { 'x-api-key': key },
  });
  assert.equal(principal?.appId, 'app-1');
  db.onModuleDestroy();
});

test('application binding is enforced for PII endpoints', () => {
  const bound = { appId: 'app-1' } as never;
  assert.equal(authorizedAppId(bound, undefined), 'app-1');
  assert.equal(authorizedAppId(bound, 'app-1'), 'app-1');
  assert.throws(
    () => authorizedAppId(bound, 'app-2'),
    /bound to a different application/,
  );
  const unbound = { appId: null } as never;
  assert.equal(authorizedAppId(unbound, 'app-2'), 'app-2');
});

test('scoped keys carry their scopes into the principal', async () => {
  const { db, service } = setup();
  const { key, record } = service.create({
    name: 'scoped',
    role: 'user',
    scopes: ['pii:process'],
  });
  assert.deepEqual(record.scopes, ['pii:process']);
  assert.deepEqual(service.authenticate(key)?.scopes, ['pii:process']);

  const auth = new AuthService(
    new ConfigService({ AUTH_ENABLED: 'true' }),
    service,
  );
  const principal = await auth.authenticate({
    headers: { 'x-api-key': key },
  });
  assert.deepEqual(principal?.scopes, ['pii:process']);
  db.onModuleDestroy();
});

test('AuthService accepts database-backed API keys', async () => {
  await withEnv('API_KEY_ADMIN', 'admin-env-key', async () => {
    const { db, service } = setup();
    service.onModuleInit();
    const auth = new AuthService(
      new ConfigService({ AUTH_ENABLED: 'true' }),
      service,
    );
    const principal = await auth.authenticate({
      headers: { 'x-api-key': 'admin-env-key' },
    });
    assert.equal(principal?.isAdmin, true);
    assert.equal(principal?.isPlatformAdmin, false);
    assert.equal(principal?.kind, 'service');
    db.onModuleDestroy();
  });
});
