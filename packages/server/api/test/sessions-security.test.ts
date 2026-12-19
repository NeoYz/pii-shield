import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { TenantService } from '../src/app/projects/tenant.service';
import { PiiVault } from '../src/app/security/pii-vault';
import { SessionsRepository } from '../src/app/sessions/sessions.repository';

function setup(values: Record<string, string> = {}, project = 'project-a') {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const config = new ConfigService({
    SESSION_TTL_SECONDS: '3600',
    PII_VAULT_KEY: Buffer.alloc(32, 9).toString('base64'),
    ...values,
  });
  const tenant = new TenantService();
  const repo = new SessionsRepository(
    db,
    config,
    PiiVault.fromConfig(config),
    tenant,
  );
  return { db, tenant, repo, project };
}

const RECORD = {
  appId: 'app-1',
  anonymizedText: '{{PERSON_1}} at 10.0.0.5',
  entityMapping: { '{{PERSON_1}}': 'Rahul Sharma' },
  hashMapping: { abc: 'rahul@example.com' },
  encryptMapping: { 'enc:token': '9876543210' },
};

test('session mappings are encrypted at rest and original text is not stored', () => {
  const { db, tenant, repo, project } = setup();
  const session = tenant.run(project, () => repo.save(RECORD));

  const row = db.db
    .prepare(
      'SELECT original_text AS originalText, entity_mapping AS entityMapping, hash_mapping AS hashMapping, encrypt_mapping AS encryptMapping FROM sessions WHERE id = ?',
    )
    .get(session.id) as {
    originalText: string;
    entityMapping: string;
    hashMapping: string;
    encryptMapping: string;
  };

  assert.equal(row.originalText, '');
  for (const column of [
    row.entityMapping,
    row.hashMapping,
    row.encryptMapping,
  ]) {
    assert.match(column, /^psv1\./);
    assert.ok(!column.includes('Rahul'));
    assert.ok(!column.includes('example.com'));
  }

  const loaded = tenant.run(project, () => repo.get(session.id));
  assert.deepEqual(loaded?.entityMapping, RECORD.entityMapping);
  assert.deepEqual(loaded?.hashMapping, RECORD.hashMapping);
  assert.deepEqual(loaded?.encryptMapping, RECORD.encryptMapping);
  assert.equal(loaded?.anonymizedText, RECORD.anonymizedText);
  db.onModuleDestroy();
});

test('session reads and deletes are scoped to the current project', () => {
  const { db, tenant, repo } = setup();
  const session = tenant.run('project-a', () => repo.save(RECORD));

  assert.equal(
    tenant.run('project-b', () => repo.get(session.id)),
    null,
  );
  assert.equal(
    tenant.run('project-b', () => repo.delete(session.id)),
    false,
  );
  assert.equal(
    tenant.run('project-a', () => repo.count()),
    1,
  );
  assert.equal(
    tenant.run('project-b', () => repo.count()),
    0,
  );
  assert.equal(
    tenant.run('project-a', () => repo.delete(session.id)),
    true,
  );
  db.onModuleDestroy();
});

test('legacy plaintext session rows are re-encrypted on read', () => {
  const { db, tenant, repo, project } = setup();
  db.db
    .prepare(
      `INSERT INTO sessions (id, app_id, original_text, anonymized_text, entity_mapping,
         hash_mapping, encrypt_mapping, created_at, expires_at, project_id)
       VALUES ('legacy', 'app-1', 'Rahul Sharma', '{{PERSON_1}}',
         '{"{{PERSON_1}}":"Rahul Sharma"}', '{}', '{}', ?, ?, ?)`,
    )
    .run(
      new Date().toISOString(),
      Math.floor(Date.now() / 1000) + 3600,
      project,
    );

  const loaded = tenant.run(project, () =>
    repo.get('legacy', { manage: true }),
  );
  assert.deepEqual(loaded?.entityMapping, { '{{PERSON_1}}': 'Rahul Sharma' });

  const row = db.db
    .prepare(
      'SELECT original_text AS originalText, entity_mapping AS entityMapping FROM sessions WHERE id = ?',
    )
    .get('legacy') as { originalText: string; entityMapping: string };
  assert.equal(row.originalText, '');
  assert.match(row.entityMapping, /^psv1\./);
  db.onModuleDestroy();
});

test('session mappings are bounded', () => {
  const { db, tenant, repo } = setup({ SESSION_MAX_MAPPINGS: '2' });
  assert.throws(
    () =>
      tenant.run('project-a', () =>
        repo.save({
          ...RECORD,
          entityMapping: { a: '1', b: '2', c: '3' },
        }),
      ),
    /limit 2/,
  );
  db.onModuleDestroy();
});

test('session access requires the owner or an explicit management role', () => {
  const { db, tenant, repo, project } = setup();
  const session = tenant.run(project, () =>
    repo.save({ ...RECORD, ownerId: 'user-a' }),
  );

  // Possession of the id is not authorization.
  assert.equal(
    tenant.run(project, () => repo.get(session.id, { ownerId: 'user-b' })),
    null,
  );
  assert.equal(
    tenant.run(project, () => repo.delete(session.id, { ownerId: 'user-b' })),
    false,
  );
  assert.equal(
    tenant.run(project, () =>
      repo.get(session.id, { ownerId: 'api-key:other' }),
    ),
    null,
  );
  // The owner and project managers can.
  assert.ok(
    tenant.run(project, () => repo.get(session.id, { ownerId: 'user-a' })),
  );
  assert.ok(
    tenant.run(project, () =>
      repo.get(session.id, { ownerId: 'admin', manage: true }),
    ),
  );
  assert.equal(
    tenant.run(project, () => repo.delete(session.id, { ownerId: 'user-a' })),
    true,
  );
  db.onModuleDestroy();
});

test('legacy rows without an owner are quarantined to managers', () => {
  const { db, tenant, repo, project } = setup();
  db.db
    .prepare(
      `INSERT INTO sessions (id, app_id, original_text, anonymized_text, entity_mapping,
         hash_mapping, encrypt_mapping, created_at, expires_at, project_id)
       VALUES ('legacy-quarantine', 'app-1', '', '{{PERSON_1}}', '{}', '{}', '{}', ?, ?, ?)`,
    )
    .run(
      new Date().toISOString(),
      Math.floor(Date.now() / 1000) + 3600,
      project,
    );
  assert.equal(
    tenant.run(project, () => repo.get('legacy-quarantine', { ownerId: 'x' })),
    null,
  );
  assert.ok(
    tenant.run(project, () => repo.get('legacy-quarantine', { manage: true })),
  );
  db.onModuleDestroy();
});

test('verifyLegacy reports plaintext counts without exposing values', () => {
  const { db, repo, project } = setup();
  db.db
    .prepare(
      `INSERT INTO sessions (id, app_id, original_text, anonymized_text, entity_mapping,
         hash_mapping, encrypt_mapping, created_at, expires_at, project_id)
       VALUES ('legacy-1', 'app-1', 'secret original', '{{PERSON_1}}',
         '{"{{PERSON_1}}":"Rahul Sharma"}', '{}', '{}', ?, ?, ?)`,
    )
    .run(
      new Date().toISOString(),
      Math.floor(Date.now() / 1000) + 3600,
      project,
    );

  const report = repo.verifyLegacy();
  assert.equal(report.plaintextRows, 1);
  assert.equal(report.plaintextColumns, 4);
  assert.equal(report.originalTextRows, 1);
  assert.equal(report.unknownKeyRows, 0);
  assert.equal(report.unownedRows, 1);
  // No value from the row may appear in the report.
  assert.ok(!JSON.stringify(report).includes('Rahul'));
  db.onModuleDestroy();
});

test('migrateLegacy is idempotent, dry-runnable and clears original text', () => {
  const { db, repo, project } = setup();
  db.db
    .prepare(
      `INSERT INTO sessions (id, app_id, original_text, anonymized_text, entity_mapping,
         hash_mapping, encrypt_mapping, created_at, expires_at, project_id)
       VALUES ('legacy-migrate', 'app-1', 'Rahul Sharma', '{{PERSON_1}}',
         '{"{{PERSON_1}}":"Rahul Sharma"}', '{}', '{}', ?, ?, ?)`,
    )
    .run(
      new Date().toISOString(),
      Math.floor(Date.now() / 1000) + 3600,
      project,
    );

  const dry = repo.migrateLegacy({ dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.migratedRows, 1);
  assert.equal(repo.verifyLegacy().plaintextRows, 1, 'dry run writes nothing');

  const first = repo.migrateLegacy();
  assert.equal(first.migratedRows, 1);
  assert.equal(first.plaintextRows, 0);
  assert.equal(repo.verifyLegacy().plaintextRows, 0);
  assert.equal(repo.verifyLegacy().originalTextRows, 0);

  const second = repo.migrateLegacy();
  assert.equal(second.migratedRows, 0);
  assert.equal(second.rotatedRows, 0);
  db.onModuleDestroy();
});

test('migration removes expired rows and keeps undecryptable rows intact', () => {
  const { db, repo, project } = setup();
  const insert = db.db.prepare(
    `INSERT INTO sessions (id, app_id, original_text, anonymized_text, entity_mapping,
       hash_mapping, encrypt_mapping, created_at, expires_at, project_id)
     VALUES (?, 'app-1', '', ?, '{}', '{}', '{}', ?, ?, ?)`,
  );
  insert.run(
    'expired',
    '{{PERSON_1}}',
    new Date().toISOString(),
    Math.floor(Date.now() / 1000) - 60,
    project,
  );
  insert.run(
    'unknown-key',
    'psv1.deadbeefdeadbeef.AAAA',
    new Date().toISOString(),
    Math.floor(Date.now() / 1000) + 3600,
    project,
  );

  const report = repo.migrateLegacy();
  assert.equal(report.removedExpiredRows, 1);
  assert.equal(report.failedRows, 1);
  const rows = db.db
    .prepare('SELECT id FROM sessions ORDER BY id')
    .all() as Array<{ id: string }>;
  assert.deepEqual(
    rows.map((row) => row.id),
    ['unknown-key'],
    'undecryptable rows are reported, never destroyed',
  );
  assert.equal(report.unknownKeyRows, 1);
  db.onModuleDestroy();
});

test('key rotation re-encrypts old ciphertext with the new key', () => {
  const oldKey = Buffer.alloc(32, 3).toString('base64');
  const newKey = Buffer.alloc(32, 4).toString('base64');
  const first = setup({ PII_VAULT_KEY: oldKey });
  const session = first.tenant.run('project-a', () => first.repo.save(RECORD));

  // Re-open with a rotated key over the same live database connection.
  const rotatedConfig = new ConfigService({
    SESSION_TTL_SECONDS: '3600',
    PII_VAULT_KEY: newKey,
    PII_VAULT_OLD_KEYS: oldKey,
  });
  const rotated = new SessionsRepository(
    first.db,
    rotatedConfig,
    PiiVault.fromConfig(rotatedConfig),
    first.tenant,
  );
  assert.equal(rotated.verifyLegacy().unknownKeyRows, 0);
  const before = rotated.migrateLegacy();
  assert.equal(before.rotatedRows, 1);
  assert.equal(rotated.migrateLegacy().rotatedRows, 0, 'idempotent');

  const currentOnlyConfig = new ConfigService({
    SESSION_TTL_SECONDS: '3600',
    PII_VAULT_KEY: newKey,
  });
  const currentOnly = new SessionsRepository(
    first.db,
    currentOnlyConfig,
    PiiVault.fromConfig(currentOnlyConfig),
    first.tenant,
  );
  assert.equal(currentOnly.verifyLegacy().unknownKeyRows, 0);
  const loaded = first.tenant.run('project-a', () =>
    currentOnly.get(session.id, { ownerId: 'anonymous' }),
  );
  assert.deepEqual(loaded?.entityMapping, RECORD.entityMapping);
  first.db.onModuleDestroy();
});

test('production refuses to start with unmigrated plaintext sessions', () => {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  db.db
    .prepare(
      `INSERT INTO sessions (id, app_id, original_text, anonymized_text, entity_mapping,
         hash_mapping, encrypt_mapping, created_at, expires_at, project_id)
       VALUES ('legacy-prod', 'app-1', '', '{{PERSON_1}}', '{"{{PERSON_1}}":"Rahul"}',
         '{}', '{}', ?, ?, 'project-a')`,
    )
    .run(new Date().toISOString(), Math.floor(Date.now() / 1000) + 3600);

  const build = (values: Record<string, string>) => {
    const config = new ConfigService({
      PII_SHIELD_ENV: 'production',
      SESSION_TTL_SECONDS: '3600',
      PII_VAULT_KEY: Buffer.alloc(32, 9).toString('base64'),
      ...values,
    });
    return new SessionsRepository(
      db,
      config,
      PiiVault.fromConfig(config),
      new TenantService(),
    );
  };

  assert.throws(
    () => build({}).onModuleInit(),
    /Legacy session data is not migrated/,
  );
  // Explicit maintenance-window override only.
  assert.doesNotThrow(() =>
    build({ SESSION_ALLOW_UNMIGRATED_LEGACY: 'true' }).onModuleInit(),
  );
  // Development reports instead of refusing.
  const devConfig = new ConfigService({
    SESSION_TTL_SECONDS: '3600',
    PII_VAULT_KEY: Buffer.alloc(32, 9).toString('base64'),
  });
  assert.doesNotThrow(() =>
    new SessionsRepository(
      db,
      devConfig,
      PiiVault.fromConfig(devConfig),
      new TenantService(),
    ).onModuleInit(),
  );
  db.onModuleDestroy();
});
