import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../src/app/database/database.service';
import { TenantService } from '../src/app/projects/tenant.service';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { AppsRepository } from '../src/app/apps/apps.repository';
import { AppsService } from '../src/app/apps/apps.service';
import { TelemetryService } from '../src/app/telemetry/telemetry.service';
import { PolicyRepository } from '../src/app/policy/policy.repository';
import { PolicyService } from '../src/app/policy/policy.service';
import { Principal } from '../src/app/auth/principal';

function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const tenant = new TenantService();
  const audit = new AuditService(new AuditRepository(db, tenant));
  const apps = new AppsService(
    new AppsRepository(db, tenant),
    audit,
    new TelemetryService(),
  );
  const service = new PolicyService(
    new PolicyRepository(db, tenant),
    apps,
    audit,
    tenant,
  );
  return { db, tenant, audit, apps, service };
}

const member: Principal = {
  kind: 'user',
  name: 'member',
  subject: 'user-1',
  roles: ['user'],
  isUser: true,
  isAdmin: false,
  isPlatformAdmin: false,
};

const platformAdmin: Principal = {
  ...member,
  kind: 'platform-admin',
  name: 'root',
  roles: ['platform-admin', 'admin', 'user'],
  isAdmin: true,
  isPlatformAdmin: true,
};

test('a policy only takes effect after it is published', () => {
  const { db, tenant, service } = setup();
  tenant.run('project-a', () => {
    const draft = service.createDraft(
      'project',
      'project-a',
      { strategies: { US_SSN: 'encrypt' } },
      member,
    );
    assert.equal(draft.status, 'draft');
    assert.equal(service.effectiveForRequest({}).strategies.US_SSN, undefined);

    service.publish('project', 'project-a', draft.version, member);
    assert.equal(service.effectiveForRequest({}).strategies.US_SSN, 'encrypt');
  });
  db.onModuleDestroy();
});

test('platform policies are writable only by platform admins', () => {
  const { db, service } = setup();
  assert.throws(
    () => service.createDraft('platform', 'platform', {}, member),
    ForbiddenException,
  );
  const draft = service.createDraft(
    'platform',
    'platform',
    { mandatoryRecognizers: ['EmailRecognizer'] },
    platformAdmin,
  );
  assert.equal(draft.scopeType, 'platform');
  db.onModuleDestroy();
});

test('project scopes must match the active project', () => {
  const { db, tenant, service } = setup();
  tenant.run('project-a', () => {
    assert.throws(
      () => service.list('project', 'project-b'),
      ForbiddenException,
    );
    assert.doesNotThrow(() => service.list('project', 'project-a'));
  });
  db.onModuleDestroy();
});

test('application scopes are isolated per project', () => {
  const { db, tenant, apps, service } = setup();
  const app = tenant.run('project-a', () =>
    apps.register({ appName: 'Scoped App' }, 'tester'),
  );
  tenant.run('project-a', () => {
    assert.doesNotThrow(() => service.list('application', app.appId));
  });
  tenant.run('project-b', () => {
    assert.throws(
      () => service.list('application', app.appId),
      NotFoundException,
    );
  });
  db.onModuleDestroy();
});

test('rollback publishes an old document as a new version', () => {
  const { db, tenant, audit, service } = setup();
  tenant.run('project-a', () => {
    const first = service.createDraft(
      'project',
      'project-a',
      { allowList: ['Acme'] },
      member,
    );
    service.publish('project', 'project-a', first.version, member);
    const second = service.createDraft(
      'project',
      'project-a',
      { allowList: ['Other'] },
      member,
    );
    service.publish('project', 'project-a', second.version, member);
    assert.deepEqual(service.effectiveForRequest({}).allowList, ['Other']);

    const rolledBack = service.rollback(
      'project',
      'project-a',
      first.version,
      member,
    );
    assert.ok(rolledBack.version > second.version);
    assert.deepEqual(service.effectiveForRequest({}).allowList, ['Acme']);

    const diff = service.diff(
      'project',
      'project-a',
      second.version,
      rolledBack.version,
    );
    assert.equal(diff.changes.length, 1);
    assert.equal(diff.changes[0].path, 'allowList');
    assert.deepEqual(diff.changes[0].from, ['Other']);
    assert.deepEqual(diff.changes[0].to, ['Acme']);

    const versions = service.list('project', 'project-a');
    assert.equal(
      versions.filter((record) => record.status === 'published').length,
      1,
    );
    const actions = audit.list({ limit: 50 }).map((entry) => entry.action);
    assert.ok(actions.includes('POLICY_DRAFT_CREATED'));
    assert.ok(actions.includes('POLICY_PUBLISHED'));
    assert.ok(actions.includes('POLICY_ROLLED_BACK'));
  });
  db.onModuleDestroy();
});

test('effective policy merges platform, project and application layers', () => {
  const { db, tenant, service } = setup();
  const platform = service.createDraft(
    'platform',
    'platform',
    { mandatoryRecognizers: ['EmailRecognizer'], maxRetentionSeconds: 3600 },
    platformAdmin,
  );
  service.publish('platform', 'platform', platform.version, platformAdmin);

  tenant.run('project-a', () => {
    const project = service.createDraft(
      'project',
      'project-a',
      { strategies: { US_SSN: 'hash' }, allowList: ['Acme'] },
      member,
    );
    service.publish('project', 'project-a', project.version, member);

    const effective = service.effectiveForRequest({});
    assert.deepEqual(effective.mandatoryRecognizers, ['EmailRecognizer']);
    assert.equal(effective.maxRetentionSeconds, 3600);
    assert.equal(effective.strategies.US_SSN, 'hash');
    assert.deepEqual(effective.allowList, ['Acme']);
  });
  db.onModuleDestroy();
});

test('dry-run simulation applies actions and thresholds without side effects', () => {
  const { db, service } = setup();
  const simulation = service.simulate({
    request: {
      actions: { US_SSN: 'block' },
      confidenceThresholds: { PERSON: 0.8 },
      strategies: { CREDIT_CARD: 'encrypt' },
    },
    entities: [
      { entityType: 'US_SSN', score: 0.9 },
      { entityType: 'PERSON', score: 0.5 },
      { entityType: 'CREDIT_CARD', score: 0.9 },
    ],
  });
  assert.equal(simulation.blocked, true);
  assert.equal(simulation.allowed, 1);
  assert.equal(simulation.transformed, 1);
  db.onModuleDestroy();
});

test('restore roles are evaluated against the effective policy', () => {
  const { db, tenant, service } = setup();
  tenant.run('project-a', () => {
    const draft = service.createDraft(
      'project',
      'project-a',
      { restoreRoles: ['owner'] },
      member,
    );
    service.publish('project', 'project-a', draft.version, member);
    assert.equal(service.canRestore(undefined, 'owner'), true);
    assert.equal(service.canRestore(undefined, 'admin'), false);
    assert.equal(service.canRestore(undefined, null), false);
  });
  db.onModuleDestroy();
});
