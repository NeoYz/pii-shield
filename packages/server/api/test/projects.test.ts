import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { ProjectsRepository } from '../src/app/projects/projects.repository';
import { TenantService } from '../src/app/projects/tenant.service';
import { AppsRepository } from '../src/app/apps/apps.repository';
import { CustomRecognizersRepository } from '../src/app/custom-recognizers/custom-recognizers.repository';
import { RecognizerOverridesRepository } from '../src/app/recognizers/recognizer-overrides.repository';
import { AuditRepository } from '../src/app/audit/audit.service';
import { satisfiesProjectRole } from '../src/app/projects/tenant.interceptor';

function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const tenant = new TenantService();
  return {
    db,
    tenant,
    projects: new ProjectsRepository(db),
    apps: new AppsRepository(db, tenant),
    custom: new CustomRecognizersRepository(db, tenant),
    overrides: new RecognizerOverridesRepository(db, tenant),
    audit: new AuditRepository(db, tenant),
  };
}

test('apps are isolated per project', () => {
  const { db, projects, tenant, apps } = setup();
  const first = projects.create('Project One');
  const second = projects.create('Project Two');

  tenant.run(first.id, () => apps.create('App A', {}));
  tenant.run(second.id, () => apps.create('App B', {}));

  assert.deepEqual(
    tenant.run(first.id, () => apps.findAll().map((app) => app.appName)),
    ['App A'],
  );
  assert.deepEqual(
    tenant.run(second.id, () => apps.findAll().map((app) => app.appName)),
    ['App B'],
  );

  const appB = tenant.run(second.id, () => apps.findAll()[0]);
  assert.equal(
    tenant.run(first.id, () => apps.findById(appB.appId)),
    null,
  );
  db.onModuleDestroy();
});

test('custom recognizers and overrides are isolated per project', () => {
  const { db, projects, tenant, custom, overrides } = setup();
  const first = projects.create('Project One');
  const second = projects.create('Project Two');

  tenant.run(first.id, () =>
    custom.create({
      name: 'FirstRecognizer',
      entityType: 'FIRST_ID',
      patterns: [{ regex: '\\bFIRST-\\d+\\b' }],
    }),
  );
  tenant.run(first.id, () =>
    overrides.upsert('InPhoneRecognizer', { enabled: false }),
  );

  assert.equal(
    tenant.run(first.id, () => custom.findAll().length),
    1,
  );
  assert.equal(
    tenant.run(second.id, () => custom.findAll().length),
    0,
  );
  assert.ok(
    tenant.run(first.id, () => overrides.findByName('InPhoneRecognizer')),
  );
  assert.equal(
    tenant.run(second.id, () => overrides.findByName('InPhoneRecognizer')),
    null,
  );
  db.onModuleDestroy();
});

test('audit entries are isolated per project', () => {
  const { db, projects, tenant, audit } = setup();
  const first = projects.create('Project One');
  const second = projects.create('Project Two');

  tenant.run(first.id, () =>
    audit.insert({
      id: 'event-1',
      timestamp: new Date().toISOString(),
      action: 'APP_REGISTERED',
      appId: 'app-1',
      appName: 'App A',
      details: '',
      actor: 'tester',
    }),
  );

  assert.equal(
    tenant.run(first.id, () => audit.find().length),
    1,
  );
  assert.equal(
    tenant.run(second.id, () => audit.find().length),
    0,
  );
  db.onModuleDestroy();
});

test('the default project is used without a tenant context', () => {
  const { db, apps } = setup();
  apps.create('Default App', {});
  assert.equal(apps.findAll().length, 1);
  db.onModuleDestroy();
});

test('project role requirements respect the hierarchy', () => {
  assert.equal(satisfiesProjectRole('owner', 'admin'), true);
  assert.equal(satisfiesProjectRole('admin', 'admin'), true);
  assert.equal(satisfiesProjectRole('member', 'admin'), false);
  assert.equal(satisfiesProjectRole('member', 'member'), true);
  assert.equal(satisfiesProjectRole(null, 'member'), false);
});
