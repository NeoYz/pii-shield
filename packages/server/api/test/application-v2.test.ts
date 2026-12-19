import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../src/app/database/database.service';
import { TenantService } from '../src/app/projects/tenant.service';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { AppsRepository } from '../src/app/apps/apps.repository';
import { AppsService } from '../src/app/apps/apps.service';
import { TelemetryService } from '../src/app/telemetry/telemetry.service';
import { NerCoordinator } from '../src/app/pii/recognizers/ner-coordinator';
import { ApiKeysService } from '../src/app/auth/api-keys.service';
import { ApiKeysRepository } from '../src/app/auth/api-keys.repository';

/** Production drafts start locked down; configure model access first. */
function activate(
  service: AppsService,
  appId: string,
): ReturnType<AppsService['setLifecycle']> {
  service.updateSettings(appId, { allowedModels: ['test-model'] }, 'tester');
  return service.setLifecycle(appId, 'activate', 'tester');
}

function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const tenant = new TenantService();
  const audit = new AuditService(new AuditRepository(db, tenant));
  const repository = new AppsRepository(db, tenant);
  const apiKeys = new ApiKeysService(new ApiKeysRepository(db));
  const service = new AppsService(
    repository,
    audit,
    new TelemetryService(),
    new NerCoordinator([]),
    apiKeys,
  );
  return { db, tenant, audit, repository, apiKeys, service };
}

test('legacy registration stays active while the V2 wizard creates drafts', () => {
  const { db, service } = setup();
  const legacy = service.register({ appName: 'Legacy' }, 'tester');
  assert.equal(legacy.status, 'active');
  assert.equal(legacy.environment, 'production');
  assert.match(legacy.slug, /^legacy-/);

  const draft = service.create(
    {
      appName: 'Draft App',
      description: 'new',
      environment: 'staging',
      tags: ['a'],
    },
    'tester',
  );
  assert.equal(draft.status, 'draft');
  assert.equal(draft.environment, 'staging');
  assert.deepEqual(draft.tags, ['a']);
  assert.equal(draft.configVersion, 1);
  assert.equal(draft.createdBy, 'tester');
  db.onModuleDestroy();
});

test('lifecycle transitions are enforced by the backend', () => {
  const { db, service } = setup();
  const app = service.create({ appName: 'Lifecycle' }, 'tester');
  assert.throws(
    () => service.setLifecycle(app.appId, 'disable', 'tester'),
    ConflictException,
  );
  const active = activate(service, app.appId);
  assert.equal(active.status, 'active');
  const disabled = service.setLifecycle(app.appId, 'disable', 'tester');
  assert.equal(disabled.status, 'disabled');
  const enabled = service.setLifecycle(app.appId, 'enable', 'tester');
  assert.equal(enabled.status, 'active');
  const archived = service.setLifecycle(app.appId, 'archive', 'tester');
  assert.equal(archived.status, 'archived');
  assert.throws(
    () => service.setLifecycle(app.appId, 'enable', 'tester'),
    ConflictException,
  );
  db.onModuleDestroy();
});

test('non-active applications cannot process traffic, but remain manageable', () => {
  const { db, service } = setup();
  const app = service.create({ appName: 'Runtime' }, 'tester');
  assert.throws(() => service.find(app.appId), ForbiddenException);
  assert.equal(service.get(app.appId).status, 'draft');
  activate(service, app.appId);
  assert.equal(service.find(app.appId)?.appId, app.appId);
  service.setLifecycle(app.appId, 'disable', 'tester');
  assert.throws(() => service.find(app.appId), /disabled/);
  db.onModuleDestroy();
});

test('application settings are enforced at request time', () => {
  const { db, service } = setup();
  const app = service.create(
    {
      appName: 'Settings',
      config: {
        settings: {
          allowedModels: ['model-a'],
          streamingEnabled: false,
          restoreEnabled: false,
          maxOutputTokens: 100,
        },
      },
    },
    'tester',
  );
  assert.throws(
    () => service.assertRequestAllowed(app, { model: 'model-b' }),
    ForbiddenException,
  );
  assert.throws(
    () => service.assertRequestAllowed(app, { stream: true }),
    /Streaming is disabled/,
  );
  assert.throws(
    () => service.assertRequestAllowed(app, { restoration: true }),
    /Restoration is disabled/,
  );
  assert.throws(
    () => service.assertRequestAllowed(app, { maxTokens: 101 }),
    BadRequestException,
  );
  assert.doesNotThrow(() =>
    service.assertRequestAllowed(app, {
      model: 'model-a',
      maxTokens: 100,
    }),
  );
  assert.equal(service.requestTimeout(app, 5_000), 5_000);
  db.onModuleDestroy();
});

test('configuration validation rejects unknown references', () => {
  const { db, service } = setup();
  const app = service.create({ appName: 'Validation' }, 'tester');
  const invalid = service.validateConfiguration(app.appId, {
    config: {
      nerBackends: ['does-not-exist' as never],
      settings: { defaultModel: 'x', allowedModels: ['y'] },
    },
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((issue) => issue.field === 'nerBackends'));
  assert.ok(
    invalid.errors.some((issue) => issue.field === 'settings.defaultModel'),
  );

  const valid = service.validateConfiguration(app.appId, {});
  assert.equal(valid.valid, true);
  db.onModuleDestroy();
});

test('publishing is atomic, versioned and rejects concurrent editors', () => {
  const { db, service } = setup();
  const app = service.create({ appName: 'Publishing' }, 'tester');
  const published = service.publishConfiguration(
    app.appId,
    {
      expectedVersion: app.configVersion,
      config: { settings: { maxOutputTokens: 50 } },
      comment: 'first',
    },
    'tester',
  );
  assert.equal(published.configVersion, 2);
  assert.equal(published.settings.maxOutputTokens, 50);

  // A stale editor (still at version 1) must not overwrite version 2.
  assert.throws(
    () =>
      service.publishConfiguration(
        app.appId,
        {
          expectedVersion: 1,
          config: { settings: { maxOutputTokens: 999 } },
        },
        'other',
      ),
    ConflictException,
  );

  const versions = service.listVersions(app.appId);
  // v1 is the initial snapshot written at creation; v2 is the publish.
  assert.equal(versions.length, 2);
  assert.equal(versions[0].version, 2);
  assert.equal(versions[0].status, 'published');
  assert.equal(versions[1].version, 1);

  const rolledBack = service.rollback(app.appId, 2, 'tester');
  assert.equal(rolledBack.configVersion, 3);
  db.onModuleDestroy();
});

test('applications are isolated per project', () => {
  const { db, tenant, service } = setup();
  const app = tenant.run('project-a', () =>
    service.create({ appName: 'Tenant A' }, 'tester'),
  );
  assert.throws(
    () => tenant.run('project-b', () => service.get(app.appId)),
    NotFoundException,
  );
  const listB = tenant.run('project-b', () => service.list({}));
  assert.equal(listB.items.length, 0);
  assert.equal(tenant.run('project-a', () => service.list({})).items.length, 1);
  db.onModuleDestroy();
});

test('application-scoped credentials are isolated and rotated with grace', () => {
  const { db, service } = setup();
  const appA = service.create({ appName: 'Credentials A' }, 'tester');
  const appB = service.create({ appName: 'Credentials B' }, 'tester');

  const created = service.createCredential(
    appA.appId,
    { name: 'prod key', scopes: ['gateway:chat'], expiresInDays: 10 },
    'tester',
  );
  assert.match(created.key, /^psk_/);
  assert.equal(created.record.appId, appA.appId);

  const listed = service.listCredentials(appA.appId);
  assert.equal(listed.length, 1);
  assert.ok(
    !JSON.stringify(listed).includes(created.key),
    'secret is returned once',
  );

  assert.throws(
    () => service.revokeCredential(appB.appId, created.record.id, 'tester'),
    NotFoundException,
  );

  const rotated = service.rotateCredential(
    appA.appId,
    created.record.id,
    3_600,
    'tester',
  );
  assert.notEqual(rotated.key, created.key);
  assert.ok(rotated.previousExpiresAt > Date.now() / 1000);
  db.onModuleDestroy();
});

test('cloning copies configuration but no credentials, history or status', () => {
  const { db, service } = setup();
  const source = service.create(
    {
      appName: 'Source',
      tags: ['x'],
      config: { settings: { maxOutputTokens: 77 } },
    },
    'tester',
  );
  service.createCredential(source.appId, { name: 'secret' }, 'tester');
  const clone = service.clone(source.appId, { appName: 'Clone' }, 'tester');
  assert.notEqual(clone.appId, source.appId);
  assert.equal(clone.status, 'draft');
  assert.equal(clone.settings.maxOutputTokens, 77);
  assert.deepEqual(clone.tags, ['x']);
  assert.equal(service.listCredentials(clone.appId).length, 0);
  db.onModuleDestroy();
});

test('configuration export contains no secrets and import starts as a draft', () => {
  const { db, service } = setup();
  const app = service.create({ appName: 'Export' }, 'tester');
  service.createCredential(app.appId, { name: 'cred' }, 'tester');
  const exported = service.exportConfiguration(app.appId);
  assert.equal(exported.schemaVersion, 1);
  assert.ok(!JSON.stringify(exported).includes('psk_'));

  const imported = service.importConfiguration(
    { ...exported, application: { appName: 'Imported' } },
    'tester',
  );
  assert.equal(imported.status, 'draft');
  assert.throws(
    () =>
      service.importConfiguration(
        { schemaVersion: 99, application: { appName: 'Bad' } },
        'tester',
      ),
    BadRequestException,
  );
  db.onModuleDestroy();
});

test('metrics report only real aggregates and unavailable items', () => {
  const { db, service } = setup();
  const app = service.create({ appName: 'Metrics' }, 'tester');
  const metrics = service.metrics(app.appId);
  assert.equal(metrics.available, true);
  assert.equal(metrics.usageEvents, 0);
  assert.ok(metrics.unavailable.includes('blockedRequests'));
  assert.ok(metrics.unavailable.includes('gatewayLatency'));
  db.onModuleDestroy();
});

test('application audit history is project-scoped and paginated', () => {
  const { db, tenant, service } = setup();
  const app = tenant.run('project-a', () =>
    service.create({ appName: 'Audited' }, 'tester'),
  );
  tenant.run('project-a', () => activate(service, app.appId));
  const history = tenant.run('project-a', () =>
    service.auditHistory(app.appId, { limit: 10 }),
  );
  assert.ok(history.some((entry) => entry.action === 'APP_REGISTERED'));
  assert.ok(history.some((entry) => entry.action === 'APP_LIFECYCLE_CHANGED'));
  assert.throws(
    () => tenant.run('project-b', () => service.auditHistory(app.appId, {})),
    NotFoundException,
  );
  db.onModuleDestroy();
});
