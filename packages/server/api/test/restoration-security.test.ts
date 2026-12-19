import test from 'node:test';
import assert from 'node:assert/strict';
import { PiiEngine } from '@pii-shield/core';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';
import { StreamingDeanonymizer } from '@pii-shield/sdk';
import { maskValue } from '@pii-shield/core';

const engine = new PiiEngine(createDefaultRecognizers());

test('restoration is not recursive', () => {
  const restored = engine.deanonymize('{{A}}', {
    '{{A}}': '{{B}}',
    '{{B}}': 'secret',
  });
  assert.equal(restored, '{{B}}');
});

test('restoration only replaces exact tokens', () => {
  assert.equal(
    engine.deanonymize('{{PERSON_1}} and {{PERSON_10}}', {
      '{{PERSON_1}}': 'one',
      '{{PERSON_10}}': 'ten',
    }),
    'one and ten',
  );
  assert.equal(
    engine.deanonymize('{{PERSON_1}}x', { '{{PERSON_1}}': 'one' }),
    'onex',
  );
  assert.equal(
    engine.deanonymize('PERSON_1', { '{{PERSON_1}}': 'one' }),
    'PERSON_1',
  );
});

test('longest token wins on overlap', () => {
  assert.equal(
    engine.deanonymize('{{TOKEN_EXTRA}}', {
      '{{TOKEN}}': 'short',
      '{{TOKEN_EXTRA}}': 'long',
    }),
    'long',
  );
});

test('entity mapping takes precedence over hash and encrypt mappings', () => {
  assert.equal(
    engine.deanonymize('K', { K: 'entity' }, { K: 'hash' }, { K: 'encrypt' }),
    'entity',
  );
});

test('streaming restoration is non-recursive and chunk-boundary safe', () => {
  const stream = new StreamingDeanonymizer({
    '{{A}}': '{{B}}',
    '{{B}}': 'secret',
  });
  const chunks = ['x {{', 'A}} y {{B', '}} z'];
  const output =
    chunks.map((chunk) => stream.feed(chunk)).join('') + stream.flush();
  assert.equal(output, 'x {{B}} y secret z');
});

test('streaming restoration handles Unicode boundaries', () => {
  const stream = new StreamingDeanonymizer({ '{{نام}}': 'راهول شارما' });
  const chunks = ['سلام {{نا', 'م}} دوباره'];
  const output =
    chunks.map((chunk) => stream.feed(chunk)).join('') + stream.flush();
  assert.equal(output, 'سلام راهول شارما دوباره');
});

test('placeholder namespaces make tokens unguessable', () => {
  const result = engine.anonymize('Rahul Sharma', {
    placeholderNamespace: 'a1b2c3d4',
  });
  assert.match(result.anonymizedText, /\{\{PII_a1b2c3d4_PERSON_1\}\}/);
  // An injected legacy token is not part of this mapping and stays untouched.
  assert.equal(
    engine.deanonymize('{{PERSON_1}}', result.entityMapping),
    '{{PERSON_1}}',
  );
});

test('Unicode-aware masking hides Persian and Arabic-Indic identifiers', () => {
  assert.equal(maskValue('۱۲۳۴۵۶۷۸۹۰'), '••••••۷۸۹۰');
  assert.equal(maskValue('نامرهگذر'), '••••هگذر');
  assert.equal(maskValue('ABCD-۱۲۳۴'), '••••-۱۲۳۴');
  // A combining sequence is one grapheme: only whole graphemes are masked.
  assert.equal(
    maskValue('a\u0301b\u0301c\u0301d\u0301e\u0301', 1),
    '••••e\u0301',
  );
});
