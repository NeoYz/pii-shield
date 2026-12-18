import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { CustomRecognizersRepository } from '../src/app/custom-recognizers/custom-recognizers.repository';
import { CustomRecognizersService } from '../src/app/custom-recognizers/custom-recognizers.service';
import { PiiEngine } from '../src/app/pii/engine/engine';
import { PiiService } from '../src/app/pii/pii.service';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { RecognizerOverridesRepository } from '../src/app/recognizers/recognizer-overrides.repository';
import { RecognizerRegistryService } from '../src/app/recognizers/recognizer-registry.service';

function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const repository = new CustomRecognizersRepository(db);
  const pii = new PiiService(new PiiEngine(createDefaultRecognizers()));
  const audit = new AuditService(new AuditRepository(db));
  const overrides = new RecognizerOverridesRepository(db);
  const registry = new RecognizerRegistryService(
    pii,
    overrides,
    repository,
    audit,
  );
  registry.onModuleInit();
  const service = new CustomRecognizersService(repository, registry, audit);
  return { db, repository, pii, audit, registry, service };
}

test('a recognizer created from the panel is active immediately', () => {
  const { db, pii, service } = setup();
  const created = service.create(
    {
      name: 'CiscoVersionRecognizer',
      entityType: 'CISCO_VERSION',
      patterns: [{ regex: '\\bversion is \\d+\\.\\d+\\b', score: 0.9 }],
      context: ['cisco'],
    },
    'tester',
  );

  assert.ok(pii.supportedEntities.includes('CISCO_VERSION'));
  const entities = pii.detect('cisco version is 12.1');
  assert.ok(entities.some((entity) => entity.entityType === 'CISCO_VERSION'));

  service.update(created.id, { enabled: false }, 'tester');
  assert.ok(!pii.supportedEntities.includes('CISCO_VERSION'));

  service.remove(created.id, 'tester');
  assert.ok(!pii.supportedEntities.includes('CISCO_VERSION'));
  db.onModuleDestroy();
});

test('invalid regular expressions are rejected', () => {
  const { db, service } = setup();
  assert.throws(
    () =>
      service.create(
        { name: 'Broken', entityType: 'BROKEN', patterns: [{ regex: '(' }] },
        'tester',
      ),
    /Invalid regular expression/,
  );
  db.onModuleDestroy();
});

test('panel changes are written to the audit log', () => {
  const { db, audit, service } = setup();
  const created = service.create(
    {
      name: 'Demo',
      entityType: 'DEMO_ID',
      patterns: [{ regex: '\\bDEMO-\\d+\\b' }],
    },
    'tester',
  );
  service.remove(created.id, 'tester');
  const actions = audit.list({ limit: 10 }).map((entry) => entry.action);
  assert.ok(actions.includes('CUSTOM_RECOGNIZER_CREATED'));
  assert.ok(actions.includes('CUSTOM_RECOGNIZER_DELETED'));
  db.onModuleDestroy();
});

test('a global recognizer can be disabled, edited and reset from the panel', () => {
  const { db, pii, registry } = setup();
  const phone = registry
    .list()
    .find((view) => view.entityType === 'PHONE_NUMBER');
  assert.ok(phone);
  assert.ok(
    pii
      .detect('Call 98450 12345')
      .some((entity) => entity.entityType === 'PHONE_NUMBER'),
  );

  registry.update(phone.name, { enabled: false }, 'tester');
  assert.ok(
    !pii
      .detect('Call 98450 12345')
      .some((entity) => entity.entityType === 'PHONE_NUMBER'),
  );
  assert.equal(
    registry.list().find((view) => view.key === phone.name)?.enabled,
    false,
  );

  registry.update(phone.name, { enabled: true, context: ['mobile'] }, 'tester');
  assert.ok(
    pii
      .detect('Call 98450 12345')
      .some((entity) => entity.entityType === 'PHONE_NUMBER'),
  );

  registry.reset(phone.name, 'tester');
  assert.equal(
    registry.list().find((view) => view.key === phone.name)?.overridden,
    false,
  );
  db.onModuleDestroy();
});

test('overriding a global recognizer rejects invalid regexes', () => {
  const { db, registry } = setup();
  const email = registry
    .list()
    .find((view) => view.entityType === 'EMAIL_ADDRESS');
  assert.ok(email);
  assert.throws(
    () => registry.update(email.name, { patterns: [{ regex: '(' }] }, 'tester'),
    /Invalid regular expression/,
  );
  db.onModuleDestroy();
});
