import test from 'node:test';
import assert from 'node:assert/strict';
import { PiiEngine } from '../src/app/pii/engine/engine';
import {
  createIranMobileRecognizer,
  createIranNationalIdRecognizer,
  createIranShebaRecognizer,
  isValidIranNationalId,
  isValidIranSheba,
  normalizeDigits,
} from '../src/app/pii/recognizers/persian';
import {
  createPrivacyRedactRecognizer,
  initPrivacyRedact,
} from '../src/app/pii/recognizers/privacy-redact';
import { createCreditCardRecognizer } from '../src/app/pii/recognizers/standard';

const engine = new PiiEngine([
  createIranNationalIdRecognizer(),
  createIranShebaRecognizer(),
  createIranMobileRecognizer(),
]);

test('Iranian national ID checksum', () => {
  assert.equal(isValidIranNationalId('0012345679'), true);
  assert.equal(isValidIranNationalId('0012345678'), false);
  assert.equal(isValidIranNationalId('1111111111'), false);
  assert.equal(normalizeDigits('۰۰۱۲۳۴۵۶۷۹'), '0012345679');

  const entities = engine.detect('کد ملی: 0012345679');
  assert.ok(entities.some((entity) => entity.entityType === 'IR_NATIONAL_ID'));
});

test('Iranian Sheba (IBAN) validation', () => {
  assert.equal(isValidIranSheba('IR062960000000100324200001'), true);
  assert.equal(isValidIranSheba('IR062960000000100324200002'), false);

  const entities = engine.detect('شبا: IR06 2960 0000 0010 0324 200001');
  assert.ok(entities.some((entity) => entity.entityType === 'IR_SHEBA'));
});

test('Persian-digit mobile numbers are detected', () => {
  const entities = engine.detect('موبایل: ۰۹۱۲۳۴۵۶۷۸۹');
  assert.ok(entities.some((entity) => entity.entityType === 'PHONE_NUMBER'));
});

test('our credit card recognizer accepts Persian digits', () => {
  const cards = new PiiEngine([createCreditCardRecognizer()]);
  assert.ok(
    cards
      .detect('۴۲۴۲ ۴۲۴۲ ۴۲۴۲ ۴۲۴۲')
      .some((entity) => entity.entityType === 'CREDIT_CARD'),
  );
});

test('privacy-redact uses the Persian language pack (digit map)', async () => {
  await initPrivacyRedact();
  const recognizerEngine = new PiiEngine([createPrivacyRedactRecognizer()]);
  const entities = recognizerEngine.detect('کارت من ۴۲۴۲ ۴۲۴۲ ۴۲۴۲ ۴۲۴۲ است');
  assert.ok(entities.some((entity) => entity.entityType === 'CREDIT_CARD'));
});
