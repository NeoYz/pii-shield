import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { PiiEngine } from '../src/app/pii/engine/engine';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';
import { entityAllowedInPack } from '../src/app/pii/recognizers/packs';
import { DatabaseService } from '../src/app/database/database.service';
import { PiiService } from '../src/app/pii/pii.service';
import { CustomRecognizersRepository } from '../src/app/custom-recognizers/custom-recognizers.repository';
import { RecognizerOverridesRepository } from '../src/app/recognizers/recognizer-overrides.repository';
import { RecognizerRegistryService } from '../src/app/recognizers/recognizer-registry.service';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { SettingsRepository } from '../src/app/settings/settings.repository';
import { TenantService } from '../src/app/projects/tenant.service';

test('region packs include generic entities and their own region', () => {
  assert.equal(entityAllowedInPack('IN_AADHAAR', 'in'), true);
  assert.equal(entityAllowedInPack('IN_AADHAAR', 'us'), false);
  assert.equal(entityAllowedInPack('US_SSN', 'us'), true);
  assert.equal(entityAllowedInPack('US_SSN', 'in'), false);
  assert.equal(entityAllowedInPack('EMAIL_ADDRESS', 'us'), true);
  assert.equal(entityAllowedInPack('IBAN_CODE', 'eu'), true);
  assert.equal(entityAllowedInPack('IN_AADHAAR', 'generic'), true);
});

test('US and EU recognizers are part of the default registry', () => {
  const engine = new PiiEngine(createDefaultRecognizers());
  assert.ok(
    engine
      .detect('SSN 123-45-6789')
      .some((entity) => entity.entityType === 'US_SSN'),
  );
  assert.ok(
    engine
      .detect('IBAN DE89 3704 0044 0532 0130 00')
      .some((entity) => entity.entityType === 'IBAN_CODE'),
  );
});

test('the registry follows the configured region pack', () => {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const tenant = new TenantService();
  const settings = new SettingsRepository(db);
  const audit = new AuditService(new AuditRepository(db, tenant));
  const pii = new PiiService(new PiiEngine(createDefaultRecognizers()));
  const registry = new RecognizerRegistryService(
    pii,
    new RecognizerOverridesRepository(db, tenant),
    new CustomRecognizersRepository(db, tenant),
    audit,
    tenant,
    settings,
  );

  settings.set('platform.settings', JSON.stringify({ regionPack: 'us' }));
  const us = registry
    .recognizersForCurrentProject()
    .map((recognizer) => recognizer.supportedEntity);
  assert.ok(us.includes('US_SSN'));
  assert.ok(!us.includes('IN_AADHAAR'));

  settings.set('platform.settings', JSON.stringify({ regionPack: 'in' }));
  registry.refresh();
  const india = registry
    .recognizersForCurrentProject()
    .map((recognizer) => recognizer.supportedEntity);
  assert.ok(india.includes('IN_AADHAAR'));
  assert.ok(!india.includes('US_SSN'));

  db.onModuleDestroy();
});
