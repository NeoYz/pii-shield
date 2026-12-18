import test from 'node:test';
import assert from 'node:assert/strict';
import { PiiEngine } from '../src/app/pii/engine/engine';
import {
  createPrivacyRedactRecognizer,
  initPrivacyRedact,
} from '../src/app/pii/recognizers/privacy-redact';

test('privacy-redact spans are mapped to entity types', async () => {
  await initPrivacyRedact();
  const engine = new PiiEngine([
    createPrivacyRedactRecognizer({ regionPack: () => 'in' }),
  ]);
  const text =
    'Card 4242 4242 4242 4242, contact jane@example.com. Aadhaar 2345 6789 0123';
  const entities = engine.detect(text);
  const types = entities.map((entity) => entity.entityType);

  assert.ok(types.includes('CREDIT_CARD'));
  assert.ok(types.includes('EMAIL_ADDRESS'));
  assert.ok(types.includes('IN_AADHAAR'));

  const email = entities.find(
    (entity) => entity.entityType === 'EMAIL_ADDRESS',
  );
  assert.ok(email);
  assert.equal(text.slice(email.start, email.end), 'jane@example.com');
});

test('the region pack controls region-specific detectors', async () => {
  await initPrivacyRedact();
  const text = 'Aadhaar 2345 6789 0123';
  const us = new PiiEngine([
    createPrivacyRedactRecognizer({ regionPack: () => 'us' }),
  ]);
  const india = new PiiEngine([
    createPrivacyRedactRecognizer({ regionPack: () => 'in' }),
  ]);

  assert.ok(
    !us.detect(text).some((entity) => entity.entityType === 'IN_AADHAAR'),
  );
  assert.ok(
    india.detect(text).some((entity) => entity.entityType === 'IN_AADHAAR'),
  );
});

test('the Iran region pack detects Sheba and national IDs', async () => {
  await initPrivacyRedact();
  const engine = new PiiEngine([
    createPrivacyRedactRecognizer({ regionPack: () => 'ir' }),
  ]);
  assert.ok(
    engine
      .detect('شبا: IR062960000000100324200001')
      .some((entity) => entity.entityType === 'BANK_ACCOUNT'),
  );
  assert.ok(
    engine
      .detect('شماره ملی: 0012345679')
      .some((entity) => entity.entityType === 'IR_NATIONAL_ID'),
  );
});
