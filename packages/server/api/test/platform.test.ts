import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import { DatabaseService } from '../src/app/database/database.service';
import { SettingsRepository } from '../src/app/settings/settings.repository';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { PlatformService } from '../src/app/platform/platform.service';

function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const settings = new SettingsRepository(db);
  const audit = new AuditService(new AuditRepository(db));
  const service = new PlatformService(settings, audit);
  return { db, settings, audit, service };
}

function asEdition<T>(edition: string, run: () => T): T {
  const previous = process.env.PII_SHIELD_EDITION;
  process.env.PII_SHIELD_EDITION = edition;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.PII_SHIELD_EDITION;
    else process.env.PII_SHIELD_EDITION = previous;
  }
}

test('community edition always uses the default appearance', () => {
  const { db, service } = setup();
  asEdition('ce', () => {
    assert.equal(service.edition, 'ce');
    assert.equal(service.features.customAppearance, false);
    assert.equal(service.branding.websiteName, 'PII Shield');
    assert.equal(service.branding.isCustom, false);
    assert.throws(
      () => service.updateAppearance({ websiteName: 'Acme' }, 'tester'),
      (error: unknown) =>
        error instanceof HttpException && error.getStatus() === 402,
    );
    assert.throws(
      () => service.updatePlan({ customAppearanceEnabled: true }, 'tester'),
      (error: unknown) =>
        error instanceof HttpException && error.getStatus() === 402,
    );
  });
  db.onModuleDestroy();
});

test('enterprise edition needs the custom appearance plan flag', () => {
  const { db, service } = setup();
  asEdition('ee', () => {
    assert.equal(service.features.customAppearance, false);
    assert.throws(
      () => service.updateAppearance({ websiteName: 'Acme' }, 'tester'),
      (error: unknown) =>
        error instanceof HttpException && error.getStatus() === 402,
    );

    service.updatePlan({ customAppearanceEnabled: true }, 'tester');
    assert.equal(service.features.customAppearance, true);

    const info = service.updateAppearance(
      { websiteName: 'Acme', primaryColor: '#123456' },
      'tester',
    );
    assert.equal(info.branding.websiteName, 'Acme');
    assert.equal(info.branding.primaryColor, '#123456');
    assert.equal(info.branding.isCustom, true);
  });
  db.onModuleDestroy();
});

test('cloud edition always applies platform branding', () => {
  const { db, service } = setup();
  asEdition('cloud', () => {
    assert.equal(service.features.customAppearance, true);
    const info = service.updateAppearance(
      { websiteName: 'Acme Cloud' },
      'tester',
    );
    assert.equal(info.branding.websiteName, 'Acme Cloud');
    assert.equal(info.branding.isCustom, true);
  });
  db.onModuleDestroy();
});

test('appearance changes are audited', () => {
  const { db, audit, service } = setup();
  asEdition('cloud', () => {
    service.updateAppearance({ websiteName: 'Acme' }, 'tester');
    service.updatePlan({ customAppearanceEnabled: true }, 'tester');
  });
  const actions = audit.list({ limit: 10 }).map((entry) => entry.action);
  assert.ok(actions.includes('PLATFORM_APPEARANCE_UPDATED'));
  assert.ok(actions.includes('PLATFORM_PLAN_UPDATED'));
  db.onModuleDestroy();
});
