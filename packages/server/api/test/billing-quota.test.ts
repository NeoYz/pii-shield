import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import { DatabaseService } from '../src/app/database/database.service';
import { SettingsRepository } from '../src/app/settings/settings.repository';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { BillingRepository } from '../src/app/billing/billing.repository';
import { BillingService } from '../src/app/billing/billing.service';
import { TenantService } from '../src/app/projects/tenant.service';

function setup(project = 'project-a') {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const tenant = new TenantService();
  const settings = new SettingsRepository(db);
  const audit = new AuditService(new AuditRepository(db, tenant));
  const service = new BillingService(
    new BillingRepository(db, tenant),
    settings,
    audit,
    tenant,
  );
  return { db, tenant, service, project };
}

function withLimit(
  context: ReturnType<typeof setup>,
  limit: number,
  callback: () => void,
): void {
  context.tenant.run(context.project, () => {
    context.service.updateSubscription('free', 'tester', limit);
    callback();
  });
}

const isPaymentRequired = (error: unknown): boolean =>
  error instanceof HttpException && error.getStatus() === 402;

test('reservations enforce the hard cap and are released on failure', () => {
  const context = setup();
  withLimit(context, 100, () => {
    const first = context.service.reserve({
      appId: 'app',
      endpoint: '/anonymize_unique',
      estimatedTokens: 60,
    });
    assert.equal(first.enforced, true);
    assert.throws(
      () =>
        context.service.reserve({
          appId: 'app',
          endpoint: '/anonymize_unique',
          estimatedTokens: 60,
        }),
      isPaymentRequired,
    );

    context.service.release(first);
    assert.doesNotThrow(() =>
      context.service.reserve({
        appId: 'app',
        endpoint: '/anonymize_unique',
        estimatedTokens: 60,
      }),
    );
  });
  context.db.onModuleDestroy();
});

test('settlement records actual usage exactly once', () => {
  const context = setup();
  withLimit(context, 100, () => {
    const hold = context.service.reserve({
      appId: 'app',
      endpoint: '/detect',
      text: 'a'.repeat(400),
    });
    const event = context.service.settle(hold, {
      appId: 'app',
      endpoint: '/detect',
      text: 'a'.repeat(400),
      inputTokens: 40,
    });
    assert.equal(event?.inputTokens, 40);
    assert.equal(context.service.usageEvents().length, 1);

    // Replaying the settlement must not double-bill.
    assert.equal(
      context.service.settle(hold, {
        appId: 'app',
        endpoint: '/detect',
        text: 'a'.repeat(400),
        inputTokens: 40,
      }),
      null,
    );
    assert.equal(context.service.usageEvents().length, 1);

    // 40 committed + 70 reserved would exceed 100.
    assert.throws(
      () =>
        context.service.reserve({
          appId: 'app',
          endpoint: '/detect',
          estimatedTokens: 70,
        }),
      isPaymentRequired,
    );
    // Exactly at the cap is allowed.
    assert.doesNotThrow(() =>
      context.service.reserve({
        appId: 'app',
        endpoint: '/detect',
        estimatedTokens: 60,
      }),
    );
  });
  context.db.onModuleDestroy();
});

test('expired reservations stop blocking new work', () => {
  const context = setup();
  withLimit(context, 100, () => {
    context.db.db
      .prepare(
        `INSERT INTO quota_reservations
           (id, project_id, app_id, endpoint, estimated_tokens, status, created_at, expires_at)
         VALUES ('expired', ?, 'app', '/x', 100, 'reserved', ?, ?)`,
      )
      .run(
        context.project,
        new Date().toISOString(),
        Math.floor(Date.now() / 1000) - 60,
      );

    assert.doesNotThrow(() =>
      context.service.reserve({
        appId: 'app',
        endpoint: '/x',
        estimatedTokens: 100,
      }),
    );
  });
  context.db.onModuleDestroy();
});

test('reservations and usage are isolated per project', () => {
  const context = setup();
  withLimit(context, 100, () => {
    context.service.reserve({
      appId: 'app',
      endpoint: '/x',
      estimatedTokens: 100,
    });
    assert.throws(
      () =>
        context.service.reserve({
          appId: 'app',
          endpoint: '/x',
          estimatedTokens: 1,
        }),
      isPaymentRequired,
    );
  });

  context.tenant.run('project-b', () => {
    context.service.updateSubscription('free', 'tester', 100);
    assert.doesNotThrow(() =>
      context.service.reserve({
        appId: 'app',
        endpoint: '/x',
        estimatedTokens: 100,
      }),
    );
  });
  context.db.onModuleDestroy();
});

test('uncapped projects keep the legacy record path', () => {
  const context = setup();
  const hold = context.service.reserve({
    appId: 'app',
    endpoint: '/detect',
    text: 'abcd',
  });
  assert.equal(hold.enforced, false);
  const event = context.service.settle(hold, {
    appId: 'app',
    endpoint: '/detect',
    text: 'abcd',
  });
  assert.equal(event?.inputTokens, 1);
  context.db.onModuleDestroy();
});
