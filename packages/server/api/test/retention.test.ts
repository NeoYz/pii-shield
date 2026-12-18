import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { SettingsRepository } from '../src/app/settings/settings.repository';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { RetentionService } from '../src/app/retention/retention.service';
import { ProjectsRepository } from '../src/app/projects/projects.repository';
import { ProjectsService } from '../src/app/projects/projects.service';
import { TenantService } from '../src/app/projects/tenant.service';
import { AppsRepository } from '../src/app/apps/apps.repository';
import { Principal } from '../src/app/auth/principal';

const openPrincipal: Principal = {
  kind: 'anonymous',
  name: 'open',
  roles: [],
  isUser: true,
  isAdmin: true,
  isPlatformAdmin: true,
  expiresAt: null,
};

function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const tenant = new TenantService();
  const settings = new SettingsRepository(db);
  const audit = new AuditService(new AuditRepository(db, tenant));
  return {
    db,
    tenant,
    settings,
    audit,
    retention: new RetentionService(db, settings, audit),
    projects: new ProjectsService(new ProjectsRepository(db), audit, db),
    apps: new AppsRepository(db, tenant),
  };
}

test('retention removes expired and old rows but keeps recent ones', () => {
  const { db, retention } = setup();
  const old = new Date(Date.now() - 400 * 24 * 3600 * 1000).toISOString();
  const recent = new Date().toISOString();
  const pastSeconds = Math.floor(Date.now() / 1000) - 60;

  db.db
    .prepare(
      "INSERT INTO audit_log (id, timestamp, action, app_id) VALUES ('old-audit', ?, 'X', '')",
    )
    .run(old);
  db.db
    .prepare(
      "INSERT INTO audit_log (id, timestamp, action, app_id) VALUES ('new-audit', ?, 'X', '')",
    )
    .run(recent);
  db.db
    .prepare(
      "INSERT INTO usage_events (id, endpoint, created_at) VALUES ('old-usage', '/x', ?)",
    )
    .run(old);
  db.db
    .prepare(
      "INSERT INTO usage_events (id, endpoint, created_at) VALUES ('new-usage', '/x', ?)",
    )
    .run(recent);
  db.db
    .prepare(
      "INSERT INTO sessions (id, original_text, anonymized_text, created_at, expires_at) VALUES ('old-session', '', '', ?, ?)",
    )
    .run(old, pastSeconds);
  db.db
    .prepare(
      "INSERT INTO sessions (id, original_text, anonymized_text, created_at, expires_at) VALUES ('new-session', '', '', ?, ?)",
    )
    .run(recent, Math.floor(Date.now() / 1000) + 3600);

  const result = retention.run();
  assert.ok(result.auditLog >= 1);
  assert.ok(result.usageEvents >= 1);
  assert.ok(result.sessions >= 1);

  const auditIds = (
    db.db.prepare('SELECT id FROM audit_log').all() as Array<{ id: string }>
  ).map((row) => row.id);
  assert.ok(!auditIds.includes('old-audit'));
  assert.ok(auditIds.includes('new-audit'));

  const usageIds = (
    db.db.prepare('SELECT id FROM usage_events').all() as Array<{ id: string }>
  ).map((row) => row.id);
  assert.deepEqual(usageIds, ['new-usage']);

  const sessionIds = (
    db.db.prepare('SELECT id FROM sessions').all() as Array<{ id: string }>
  ).map((row) => row.id);
  assert.deepEqual(sessionIds, ['new-session']);

  db.onModuleDestroy();
});

test('tenant export only contains that project and delete is scoped', () => {
  const { db, tenant, projects, apps } = setup();
  const first = projects.create({ displayName: 'First' }, openPrincipal);
  const second = projects.create({ displayName: 'Second' }, openPrincipal);

  tenant.run(first.id, () => apps.create('App First', {}));
  tenant.run(second.id, () => apps.create('App Second', {}));

  const exported = projects.exportData(first.id, 'tester');
  const exportedApps = exported.apps as Array<{ app_name: string }>;
  assert.equal(exportedApps.length, 1);
  assert.equal(exportedApps[0].app_name, 'App First');

  const deleted = projects.deleteData(first.id, 'tester');
  assert.equal(deleted.apps, 1);
  assert.equal(
    tenant.run(first.id, () => apps.findAll().length),
    0,
  );
  assert.equal(
    tenant.run(second.id, () => apps.findAll().length),
    1,
  );

  db.onModuleDestroy();
});
