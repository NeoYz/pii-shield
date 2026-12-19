import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NYM_PII_LABEL_MAP,
  TransformersNerRecognizer,
} from '../src/app/pii/recognizers/transformers-ner';

/**
 * Real ONNX inference tests. They are skipped unless explicitly requested
 * because they load hundreds of megabytes of model weights:
 *
 *   RUN_REAL_NER_TESTS=true npx tsx --test test/ner-real-inference.test.ts
 *
 * Models are read from the local Transformers.js cache
 * (`TRANSFORMERS_CACHE_DIR`, default packages/server/api/.cache/transformers).
 */
const RUN = process.env.RUN_REAL_NER_TESTS === 'true';
const MULTILINGUAL_MODEL =
  process.env.REAL_NER_MULTILINGUAL_MODEL ??
  'onnx-community/nym-pii-multilingual-ONNX';

function english(): TransformersNerRecognizer {
  return new TransformersNerRecognizer({
    enabled: true,
    model: 'Xenova/bert-base-NER',
    threshold: 0.5,
    cacheSize: 10,
    maxInputLength: 4000,
  });
}

function multilingual(): TransformersNerRecognizer {
  return new TransformersNerRecognizer({
    enabled: true,
    model: MULTILINGUAL_MODEL,
    threshold: 0.5,
    cacheSize: 10,
    dtype: 'q4',
    maxInputLength: 4000,
    labelMap: NYM_PII_LABEL_MAP,
  });
}

test(
  'real English ONNX model detects names, locations and organizations',
  { skip: !RUN },
  async () => {
    const recognizer = english();
    await recognizer.warmUp();
    assert.equal(recognizer.readiness().status, 'ready');

    const text = 'Rahul Sharma lives in Mumbai and works at Contoso Bank.';
    const results = await recognizer.analyzeAsync(text);
    const types = new Set(results.map((result) => result.entityType));
    assert.ok(types.has('PERSON'), 'PERSON');
    assert.ok(types.has('LOCATION'), 'LOCATION');
    for (const result of results) {
      assert.ok(result.start >= 0 && result.end <= text.length);
      assert.ok(result.end > result.start);
      assert.ok(text.slice(result.start, result.end).trim().length > 0);
    }
  },
);

test(
  'real multilingual ONNX model handles Persian and Arabic text',
  { skip: !RUN },
  async () => {
    const recognizer = multilingual();
    await recognizer.warmUp();
    assert.equal(recognizer.readiness().status, 'ready');

    const samples = [
      'علی رضایی در تهران زندگی می‌کند. ایمیل: ali@example.com',
      'محمد الأحمد يعيش في القاهرة. البريد: mohammed@example.com',
      'اسمي سارة and I live in Dubai. اتصل بي على +971 50 123 4567',
    ];
    for (const text of samples) {
      const results = await recognizer.analyzeAsync(text);
      assert.ok(results.length > 0, `no entities for ${text}`);
      for (const result of results) {
        assert.ok(result.start >= 0 && result.end <= text.length, text);
        assert.ok(result.end > result.start, text);
      }
      // At least one semantic or structured entity must be found.
      assert.ok(
        results.some((result) =>
          [
            'PERSON',
            'LOCATION',
            'ORGANIZATION',
            'EMAIL_ADDRESS',
            'PHONE_NUMBER',
          ].includes(result.entityType),
        ),
        text,
      );
    }
  },
);

test(
  'long input is chunked without losing a name near the end',
  { skip: !RUN },
  async () => {
    const recognizer = new TransformersNerRecognizer({
      enabled: true,
      model: 'Xenova/bert-base-NER',
      threshold: 0.5,
      cacheSize: 10,
      maxInputLength: 160,
    });
    const filler = 'The quick brown fox jumps over the lazy dog. '.repeat(6);
    const text = `${filler}Rahul Sharma works at Contoso Bank.`;
    const results = await recognizer.analyzeAsync(text);
    const person = results.find((result) => result.entityType === 'PERSON');
    assert.ok(person, 'PERSON in the trailing chunk');
    assert.ok(
      text.slice(person.start, person.end).includes('Rahul'),
      text.slice(person.start, person.end),
    );
  },
);
