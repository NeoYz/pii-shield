import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { DatabaseService } from '../src/app/database/database.service';
import { TenantService } from '../src/app/projects/tenant.service';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { AppsRepository } from '../src/app/apps/apps.repository';
import { AppsService, boundedGraceSeconds } from '../src/app/apps/apps.service';
import { TelemetryService } from '../src/app/telemetry/telemetry.service';
import { NerCoordinator } from '../src/app/pii/recognizers/ner-coordinator';
import { ApiKeysService } from '../src/app/auth/api-keys.service';
import { ApiKeysRepository } from '../src/app/auth/api-keys.repository';
import { PiiEngine } from '@pii-shield/core';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';
import { PiiService } from '../src/app/pii/pii.service';
import { ProviderRegistry } from '../src/app/gateway/provider-registry';
import { PolicyService } from '../src/app/policy/policy.service';
import { mergePolicyLayers } from '../src/app/policy/policy-engine';
import { PolicyDocument } from '../src/app/policy/policy.models';
import { assertDetectionCoverage } from '../src/app/policy/privacy-pipeline';
import { retentionCap } from '../src/app/anonymize/anonymize.service';

function setup(policyDocument?: Partial<PolicyDocument>) {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const tenant = new TenantService();
  const audit = new AuditService(new AuditRepository(db, tenant));
  const repository = new AppsRepository(db, tenant);
  const apiKeys = new ApiKeysService(new ApiKeysRepository(db));
  const engine = new PiiEngine(createDefaultRecognizers());
  const providers = new ProviderRegistry(
    new ConfigService({ LLM_MODEL: 'test-model' }),
  );
  const policies = policyDocument
    ? ({
        effectiveForRequest: () =>
          mergePolicyLayers([{ scope: 'platform', document: policyDocument }]),
      } as unknown as PolicyService)
    : undefined;
  const service = new AppsService(
    repository,
    audit,
    new TelemetryService(),
    new NerCoordinator([]),
    apiKeys,
    new PiiService(engine),
    providers,
    policies,
  );
  return { db, tenant, audit, repository, apiKeys, service };
}

test('legacy mutations go through the versioned pipeline', () => {
  const { db, service } = setup();
  const app = service.create({ appName: 'Legacy Mutations' }, 'tester');
  assert.equal(service.listVersions(app.appId).length, 1, 'initial snapshot');

  const updated = service.setAllowList(app.appId, ['Contoso'], 'tester');
  assert.equal(updated.configVersion, 2);
  const versions = service.listVersions(app.appId);
  assert.equal(versions.length, 2);
  assert.equal(versions[0].version, 2);
  assert.equal(versions[0].status, 'published');
  assert.deepEqual(versions[0].document.allowList, ['Contoso']);
  db.onModuleDestroy();
});

test('audit events never contain allow-list values or comments', () => {
  const { db, service } = setup();
  const app = service.create({ appName: 'Audit Privacy' }, 'tester');
  const secrets = ['Zubin Mehta', 'zubin@example.com', 'my-secret-keyword'];
  service.setAllowList(app.appId, secrets, 'tester');
  service.setEntityKeywordAllowList(
    app.appId,
    { PERSON: ['very-private-alias'] },
    'tester',
  );
  service.publishConfiguration(
    app.appId,
    {
      expectedVersion: 3,
      config: { allowList: secrets },
      comment: 'comment with Zubin Mehta',
    },
    'tester',
  );
  const details = (
    db.db.prepare('SELECT details FROM audit_log').all() as Array<{
      details: string;
    }>
  )
    .map((row) => row.details)
    .join('\n');
  for (const value of [...secrets, 'very-private-alias', 'comment with']) {
    assert.ok(!details.includes(value), `audit leaked ${value}`);
  }
  assert.match(details, /"entries":3/);
  db.onModuleDestroy();
});

test('drafts are isolated from active traffic and publish atomically', () => {
  const { db, service } = setup();
  const app = service.create(
    { appName: 'Draft Lifecycle', environment: 'development' },
    'tester',
  );
  const draft = service.saveDraft(
    app.appId,
    { config: { allowList: ['Draft Term'] } },
    'tester',
  );
  assert.equal(draft.draft.status, 'draft');
  // Active configuration is untouched.
  assert.deepEqual(service.get(app.appId).allowList, []);
  assert.equal(service.get(app.appId).configVersion, 1);
  assert.ok(draft.diff.some((change) => change.path === 'allowList'));

  const published = service.publishDraft(app.appId, 1, 'tester');
  assert.deepEqual(published.allowList, ['Draft Term']);
  assert.equal(published.configVersion, 2);
  assert.equal(service.getDraft(app.appId).draft, null);
  db.onModuleDestroy();
});

test('a stale draft publisher is rejected without losing the draft', () => {
  const { db, service } = setup();
  const app = service.create(
    { appName: 'Draft Conflict', environment: 'development' },
    'tester',
  );
  service.saveDraft(app.appId, { config: { allowList: ['A'] } }, 'tester');
  assert.throws(
    () => service.publishDraft(app.appId, 0, 'tester'),
    ConflictException,
  );
  assert.ok(service.getDraft(app.appId).draft, 'draft survives the conflict');
  service.discardDraft(app.appId, 'tester');
  assert.equal(service.getDraft(app.appId).draft, null);
  db.onModuleDestroy();
});

test('production drafts start with secure defaults; development stays permissive', () => {
  const { db, service } = setup();
  const production = service.create({ appName: 'Prod Draft' }, 'tester');
  assert.equal(production.settings.modelAccess, 'allowlist');
  assert.equal(production.settings.nerMode, 'restricted');
  assert.equal(production.settings.streamingEnabled, false);
  assert.equal(production.settings.structuredOutputs, false);
  assert.equal(production.settings.toolCalling, false);
  assert.equal(production.settings.restoreEnabled, false);

  const development = service.create(
    { appName: 'Dev Draft', environment: 'development' },
    'tester',
  );
  assert.equal(development.settings.modelAccess, 'inherit');
  assert.equal(development.settings.streamingEnabled, true);
  db.onModuleDestroy();
});

test('activation requires explicit model access in allowlist mode', () => {
  const { db, service } = setup();
  const app = service.create({ appName: 'No Models' }, 'tester');
  assert.throws(
    () => service.setLifecycle(app.appId, 'activate', 'tester'),
    /allowlist model mode/,
  );
  service.updateSettings(
    app.appId,
    { allowedModels: ['test-model'] },
    'tester',
  );
  assert.equal(
    service.setLifecycle(app.appId, 'activate', 'tester').status,
    'active',
  );
  db.onModuleDestroy();
});

test('candidate validation checks model catalog, retention and mandatory NER', () => {
  const { db, service } = setup({
    maxRetentionSeconds: 3600,
    minimumDetectionCoverage: 1,
  });
  const app = service.create(
    { appName: 'Validation V21', environment: 'development' },
    'tester',
  );
  const report = service.validateConfiguration(app.appId, {
    config: {
      settings: {
        allowedModels: ['not-a-model'],
        retentionSeconds: 7200,
        nerMode: 'disabled',
      },
    },
  });
  assert.equal(report.valid, false);
  assert.ok(
    report.errors.some((issue) => issue.field === 'settings.allowedModels'),
  );
  assert.ok(
    report.errors.some((issue) => issue.field === 'settings.retentionSeconds'),
  );
  assert.ok(
    report.errors.some((issue) => issue.field === 'nerBackends'),
    'mandatory coverage without NER is an error',
  );
  db.onModuleDestroy();
});

test('legacy create and list keep a documented compatible contract', () => {
  const { db, service } = setup();
  const app = service.register({ appName: 'Legacy' }, 'tester');
  assert.equal(app.status, 'active');
  assert.equal(typeof app.appId, 'string');
  assert.equal(typeof app.slug, 'string');
  const page = service.list({ page: 1, pageSize: 10 });
  assert.equal(page.total, 1);
  assert.equal(page.page, 1);
  assert.equal(page.pageSize, 10);
  assert.equal(page.items[0].appId, app.appId);
  // The service clamps; the HTTP DTO (Max(100)) rejects larger values.
  assert.equal(service.list({ pageSize: 10_000 }).pageSize, 100);
  db.onModuleDestroy();
});

test('rotation grace is a finite bounded integer', () => {
  assert.equal(boundedGraceSeconds(undefined), 86_400);
  assert.equal(boundedGraceSeconds('abc'), 86_400);
  assert.equal(boundedGraceSeconds('-5'), 0);
  assert.equal(boundedGraceSeconds('999999999'), 604_800);
  assert.equal(boundedGraceSeconds('12.9'), 12);
});

test('mandatory coverage fails closed when no detector can run', () => {
  const policy = mergePolicyLayers([
    { scope: 'platform', document: { minimumDetectionCoverage: 1 } },
  ]);
  assert.throws(
    () => assertDetectionCoverage(policy, [], 0),
    /no NER backend is available/,
  );
  assert.doesNotThrow(() =>
    assertDetectionCoverage(policy, ['transformers'], 0),
  );
  assert.throws(
    () => assertDetectionCoverage(policy, ['transformers'], 1),
    /Required detection coverage not met/,
  );
});

test('retention uses the shortest cap from policy and application', () => {
  assert.equal(retentionCap(undefined, undefined), undefined);
  assert.equal(retentionCap(3600, undefined), 3600);
  assert.equal(retentionCap(undefined, 7200), 7200);
  assert.equal(retentionCap(3600, 7200), 3600);
  assert.equal(retentionCap(0, 7200), 7200);
});
