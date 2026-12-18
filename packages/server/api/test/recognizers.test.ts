import test from 'node:test';
import assert from 'node:assert/strict';
import { PiiEngine } from '../src/app/pii/engine/engine';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';

const engine = new PiiEngine(createDefaultRecognizers());

const typesOf = (text: string) =>
  engine.detect(text).map((entity) => entity.entityType);

test('APAAR needs educational context to outrank Aadhaar', () => {
  assert.ok(!typesOf('Number 123456789012 on file.').includes('IN_APAAR'));
  const entities = engine.detect('Student APAAR: 123456789012');
  assert.ok(entities.some((entity) => entity.entityType === 'IN_APAAR'));
});

test('PRAN is detected in pension context', () => {
  const entities = engine.detect('NPS PRAN: 123456789012');
  assert.ok(entities.some((entity) => entity.entityType === 'IN_PRAN'));
});

test('CKYC prefixed number is detected', () => {
  const entities = engine.detect('CKYC identifier L10002345678901');
  assert.ok(entities.some((entity) => entity.entityType === 'IN_CKYC'));
});

test('customer id beats a generic bank account', () => {
  const entities = engine.detect('Customer ID: 123456789');
  assert.ok(entities.some((entity) => entity.entityType === 'CUSTOMER_ID'));
});

test('geo coordinates are detected with labels', () => {
  const entities = engine.detect(
    'Location latitude: 28.6139, longitude: 77.2090',
  );
  assert.ok(entities.some((entity) => entity.entityType === 'GEO_COORDINATE'));
});

test('invalid coordinate pairs are rejected', () => {
  const entities = engine.detect('Coordinates 128.6139, 77.2090');
  assert.ok(!entities.some((entity) => entity.entityType === 'GEO_COORDINATE'));
});

test('valid PAN holder type scores high, generic PAN still matches', () => {
  const valid = engine.detect('PAN ABCPE1234F');
  assert.ok(valid.some((entity) => entity.entityType === 'IN_PAN'));
  const generic = engine.detect('PAN ZZZZZ1234Z');
  assert.ok(generic.some((entity) => entity.entityType === 'IN_PAN'));
});

test('global allow-list keeps acronyms in clear text', () => {
  const entities = engine.detect('Use IFSC and NEFT for the transfer');
  assert.ok(!entities.some((entity) => entity.text === 'IFSC'));
  assert.ok(!entities.some((entity) => entity.text === 'NEFT'));
});
