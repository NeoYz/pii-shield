import test from 'node:test';
import assert from 'node:assert/strict';
import { PiiEngine } from '@pii-shield/core';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';

const engine = new PiiEngine(createDefaultRecognizers());

test('detects and anonymizes Indian PII', () => {
  const result = engine.anonymize(
    'Rahul Sharma lives in Mumbai. Aadhaar 2345 6789 0123, mobile +91 98450 12345.',
  );
  const types = result.entities.map((entity) => entity.entityType);
  assert.ok(types.includes('PERSON'));
  assert.ok(types.includes('LOCATION'));
  assert.ok(types.includes('IN_AADHAAR'));
  assert.ok(types.includes('PHONE_NUMBER'));
  assert.match(result.anonymizedText, /\{\{PERSON_1\}\}/);
  assert.match(result.anonymizedText, /\{\{IN_AADHAAR_1\}\}/);
  assert.ok(!result.anonymizedText.includes('2345 6789 0123'));
});

test('round-trips text through the entity mapping', () => {
  const text = 'Email rahul.sharma@example.com or call +91 98450 12345.';
  const result = engine.anonymize(text);
  const restored = engine.deanonymize(
    result.anonymizedText,
    result.entityMapping,
  );
  assert.equal(restored, text);
});

test('same value always gets the same placeholder', () => {
  const result = engine.anonymize('Rahul called. Later Rahul wrote again.');
  const placeholders = [
    ...result.anonymizedText.matchAll(/\{\{PERSON_\d+\}\}/g),
  ].map((m) => m[0]);
  assert.equal(placeholders.length, 2);
  assert.equal(new Set(placeholders).size, 1);
});

test('hash strategy is one-way but recorded in the hash mapping', () => {
  const result = engine.anonymize('Email rahul@example.com', {
    strategies: { EMAIL_ADDRESS: 'hash' },
  });
  assert.equal(Object.keys(result.entityMapping).length, 0);
  const [hash] = Object.keys(result.hashMapping);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(result.hashMapping[hash], 'rahul@example.com');
  assert.ok(result.anonymizedText.includes(hash));
});

test('encrypt strategy produces a reversible token mapping', () => {
  const result = engine.anonymize('Email rahul@example.com', {
    strategies: { EMAIL_ADDRESS: 'encrypt' },
  });
  const [token] = Object.keys(result.encryptMapping);
  assert.match(token, /^encv1\./);
  assert.equal(
    engine.deanonymize(
      result.anonymizedText,
      {},
      undefined,
      result.encryptMapping,
    ),
    'Email rahul@example.com',
  );
});

test('allow list keeps terms in clear text', () => {
  const text = 'Contoso Bank and Rahul Sharma';
  const all = engine.detect(text);
  assert.ok(all.some((entity) => entity.text === 'Contoso Bank'));

  const allowed = engine.detect(text, { allowList: ['Contoso Bank'] });
  assert.ok(!allowed.some((entity) => entity.text === 'Contoso Bank'));
});

test('entity-type allow-list suppresses the whole type', () => {
  const entities = engine.detect('Email a@b.com or call 98765 43210', {
    entityTypeAllowList: ['EMAIL_ADDRESS'],
  });
  assert.ok(!entities.some((entity) => entity.entityType === 'EMAIL_ADDRESS'));
  assert.ok(entities.some((entity) => entity.entityType === 'PHONE_NUMBER'));
});

test('detect does not mutate the input text and reports offsets', () => {
  const text = 'Aadhaar 2345 6789 0123';
  const entities = engine.detect(text);
  const aadhaar = entities.find((entity) => entity.entityType === 'IN_AADHAAR');
  assert.ok(aadhaar);
  assert.equal(text.slice(aadhaar.start, aadhaar.end), aadhaar.text);
});

test('per-entity thresholds override the global threshold', () => {
  const text = 'Email rahul@example.com';
  const normal = engine.anonymize(text);
  assert.match(normal.anonymizedText, /\{\{EMAIL_ADDRESS_1\}\}/);

  const filtered = engine.anonymize(text, {
    entityThresholds: { EMAIL_ADDRESS: 1.01 },
  });
  assert.equal(filtered.anonymizedText, text);
  assert.equal(filtered.entities.length, 0);
});

test('redact is irreversible and retains no reverse mapping', () => {
  const text = 'Email rahul.sharma@example.com or call +91 98450 12345.';
  const result = engine.anonymize(text, {
    strategies: { EMAIL_ADDRESS: 'redact', PHONE_NUMBER: 'redact' },
  });
  assert.match(result.anonymizedText, /\[REDACTED_EMAIL_ADDRESS\]/);
  assert.match(result.anonymizedText, /\[REDACTED_PHONE_NUMBER\]/);
  assert.ok(!result.anonymizedText.includes('rahul.sharma@example.com'));
  assert.ok(!result.anonymizedText.includes('98450'));
  assert.deepEqual(result.entityMapping, {});
  assert.deepEqual(result.hashMapping, {});
  assert.deepEqual(result.encryptMapping, {});
  const restored = engine.deanonymize(
    result.anonymizedText,
    result.entityMapping,
    result.hashMapping,
    result.encryptMapping,
  );
  assert.equal(restored, result.anonymizedText, 'nothing can be restored');
});

test('detection carries real detector provenance, never a guess', () => {
  const entities = engine.detect('Email rahul@example.com');
  const email = entities.find(
    (entity) => entity.entityType === 'EMAIL_ADDRESS',
  );
  assert.ok(email);
  assert.ok(email.recognizer);
  assert.equal(email.detectorCategory, 'pattern');
  assert.ok(Array.isArray(email.sources) && email.sources.length > 0);
  assert.equal(email.sources?.[0].recognizer, email.recognizer);

  const withNer = engine.detect('Tobias Klein', {
    additionalResults: [
      {
        entityType: 'PERSON',
        start: 0,
        end: 12,
        score: 0.99,
        recognizer: 'TransformersNerRecognizer',
        metadata: { model: 'Xenova/bert-base-NER', revision: 'abc' },
      },
    ],
  });
  const person = withNer.find((entity) => entity.entityType === 'PERSON');
  assert.ok(person);
  // The deterministic recognizer may win the span; NER provenance must still
  // be preserved among the fused sources.
  const nerSource = person.sources?.find(
    (source) => source.recognizer === 'TransformersNerRecognizer',
  );
  assert.ok(nerSource);
  assert.equal(nerSource.model, 'Xenova/bert-base-NER');
  assert.equal(nerSource.revision, 'abc');
});

test('detectors cannot re-anonymize an already-issued placeholder', () => {
  const token = '{{PII_ns_PERSON_1}}';
  const text = `Contact ${token}`;
  const start = text.indexOf('PERSON');
  const entities = engine.detect(text, {
    allowList: [token],
    additionalResults: [
      {
        entityType: 'PERSON',
        start,
        end: start + 'PERSON'.length,
        score: 0.99,
        recognizer: 'TransformersNerRecognizer',
      },
    ],
  });
  assert.equal(entities.length, 0);
});
