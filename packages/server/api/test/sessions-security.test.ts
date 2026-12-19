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

  const loaded = tenant.run(project, () => repo.get('legacy'));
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
