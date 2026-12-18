import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import { DatabaseService } from '../src/app/database/database.service';
import { SettingsRepository } from '../src/app/settings/settings.repository';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { BillingRepository } from '../src/app/billing/billing.repository';
import { BillingService } from '../src/app/billing/billing.service';
import {
  BILLING_PLANS,
  costForTokens,
  estimateTokens,
} from '../src/app/billing/billing.models';

function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const settings = new SettingsRepository(db);
  const audit = new AuditService(new AuditRepository(db));
  const service = new BillingService(
    new BillingRepository(db),
    settings,
    audit,
  );
  return { db, settings, audit, service };
}

test('token estimates grow with the text', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(estimateTokens('a'.repeat(400)), 100);
  assert.ok(estimateTokens('سلام دنیا') > 0);
});

test('cost only applies above the included tokens', () => {
  const pro = BILLING_PLANS.find((plan) => plan.id === 'pro')!;
  assert.equal(costForTokens(500_000, pro), 0);
  assert.equal(costForTokens(2_000_000, pro), 5);
});

test('usage is metered and summarized for the current period', () => {
  const { db, service } = setup();
  service.record({
    appId: 'app-1',
    endpoint: '/anonymize_unique',
    text: 'a'.repeat(400),
  });
  service.record({
    appId: 'app-1',
    endpoint: '/detect',
    text: 'b'.repeat(200),
  });
  service.record({
    appId: 'app-2',
    endpoint: '/anonymize_unique',
    text: 'c'.repeat(100),
  });

  const overview = service.overview();
  assert.equal(overview.plan.id, 'free');
  assert.equal(overview.usage.totalTokens, 100 + 50 + 25);
  assert.equal(overview.usage.eventCount, 3);
  assert.equal(overview.usage.estimatedCostUsd, 0);
  assert.equal(overview.usage.byEndpoint[0].key, '/anonymize_unique');
  assert.equal(overview.usage.byApp.length, 2);
  db.onModuleDestroy();
});

test('changing the plan persists and is audited', () => {
  const { db, audit, service } = setup();
  const overview = service.updateSubscription('pro', 'tester');
  assert.equal(overview.plan.id, 'pro');
  assert.equal(overview.subscription.planId, 'pro');
  assert.equal(service.subscription().planId, 'pro');
  assert.ok(
    audit
      .list({ limit: 5 })
      .some((entry) => entry.action === 'BILLING_PLAN_UPDATED'),
  );
  assert.throws(
    () => service.updateSubscription('nope', 'tester'),
    /Unknown plan/,
  );
  db.onModuleDestroy();
});

test('recent usage events can be listed', () => {
  const { db, service } = setup();
  for (let index = 0; index < 5; index++) {
    service.record({
      appId: 'app',
      endpoint: '/detect',
      text: 'x'.repeat(40 * (index + 1)),
    });
  }
  assert.equal(service.usageEvents(3).length, 3);
  assert.equal(service.usageEvents(100).length, 5);
  db.onModuleDestroy();
});

test('plan pricing can be configured from the panel', () => {
  const { db, service } = setup();
  assert.equal(service.planById('pro').pricePerMillionTokens, 5);

  const overview = service.updatePlanPricing(
    'pro',
    { pricePerMillionTokens: 12, includedTokens: 500_000 },
    'tester',
  );
  const pro = overview.plans.find((plan) => plan.id === 'pro');
  assert.equal(pro?.pricePerMillionTokens, 12);
  assert.equal(pro?.includedTokens, 500_000);
  assert.equal(service.planById('pro').pricePerMillionTokens, 12);
  assert.equal(service.planById('pro').includedTokens, 500_000);

  assert.throws(
    () =>
      service.updatePlanPricing('nope', { pricePerMillionTokens: 1 }, 'tester'),
    /Unknown plan/,
  );
  db.onModuleDestroy();
});

test('currency follows platform settings and the monthly cap is enforced', () => {
  const { db, settings, service } = setup();
  assert.equal(service.currency, 'USD');

  settings.set(
    'platform.settings',
    JSON.stringify({
      defaultLanguage: 'fa',
      currency: 'IRR',
      regionPack: 'generic',
    }),
  );
  assert.equal(service.overview().currency, 'IRR');

  assert.doesNotThrow(() => service.assertWithinLimit());
  service.updateSubscription('free', 'tester', 10);
  service.record({ appId: 'app', endpoint: '/detect', text: 'a'.repeat(400) });

  assert.throws(
    () => service.assertWithinLimit(),
    (error: unknown) =>
      error instanceof HttpException && error.getStatus() === 402,
  );
  db.onModuleDestroy();
});
