import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mappingsIssuedIn,
  narrowAllowList,
  narrowTypeAllowList,
} from '../src/app/anonymize/anonymize.service';
import {
  assignReplacement,
  createReplacementState,
  pseudonymize,
} from '@pii-shield/core';

test('request allow-lists can only narrow administrator policy', () => {
  assert.deepEqual(narrowAllowList([], ['anything']), ['anything']);
  assert.deepEqual(narrowAllowList(['Contoso Bank'], ['contoso bank']), [
    'contoso bank',
  ]);
  assert.deepEqual(
    narrowAllowList(['Contoso Bank'], ['Contoso Bank', 'Rahul Sharma']),
    ['Contoso Bank'],
  );
});

test('request entity-type allow-lists can only narrow administrator policy', () => {
  assert.deepEqual(narrowTypeAllowList([], ['EMAIL_ADDRESS']), [
    'EMAIL_ADDRESS',
  ]);
  assert.deepEqual(
    narrowTypeAllowList(['EMAIL_ADDRESS'], ['EMAIL_ADDRESS', 'PHONE_NUMBER']),
    ['EMAIL_ADDRESS'],
  );
  assert.deepEqual(
    narrowTypeAllowList(['EMAIL_ADDRESS'], ['PHONE_NUMBER']),
    [],
  );
});

test('mask collisions widen the visible suffix instead of overwriting mappings', () => {
  const state = createReplacementState();
  const first = assignReplacement(
    '4111 1111 1111 1111',
    'CREDIT_CARD',
    'mask',
    state,
  );
  const second = assignReplacement(
    '5111 1111 1111 1111',
    'CREDIT_CARD',
    'mask',
    state,
  );
  assert.notEqual(first, second);
  assert.equal(Object.keys(state.entityMapping).length, 2);
  assert.equal(state.entityMapping[first], '4111 1111 1111 1111');
  assert.equal(state.entityMapping[second], '5111 1111 1111 1111');
});

test('fake values never overwrite an existing mapping', () => {
  const state = createReplacementState();
  state.entityMapping['Ananya Rao'] = 'someone else';
  const fake = assignReplacement('Real Person', 'PERSON', 'fake', state);
  assert.notEqual(fake, 'Ananya Rao');
  assert.equal(state.entityMapping[fake], 'Real Person');
  assert.equal(state.entityMapping['Ananya Rao'], 'someone else');
});

test('pseudonyms are tenant-scoped and deterministic', () => {
  assert.equal(
    pseudonymize('9876543210', 'tenant-a'),
    pseudonymize('9876543210', 'tenant-a'),
  );
  assert.notEqual(
    pseudonymize('9876543210', 'tenant-a'),
    pseudonymize('9876543210', 'tenant-b'),
  );
  assert.match(pseudonymize('9876543210', 'tenant-a'), /^[0-9a-f]{64}$/);
});

test('only tokens issued in the anonymized output can be restored', () => {
  const mapping = { '{{PII_ns_PERSON_1}}': 'Rahul Sharma' };
  assert.deepEqual(
    mappingsIssuedIn('hello {{PII_ns_PERSON_1}}', mapping),
    mapping,
  );
  assert.deepEqual(mappingsIssuedIn('hello {{PERSON_1}}', mapping), {});
});
