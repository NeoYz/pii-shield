import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boundedDetector,
  boundedEndpoint,
  boundedEntityType,
  boundedProvider,
  safeErrorAttributes,
} from '../src/app/telemetry/redaction';

test('metric labels are bounded to a fixed vocabulary', () => {
  assert.equal(boundedEndpoint('/anonymize_unique'), '/anonymize_unique');
  assert.equal(boundedEndpoint('/tenant/secret/path'), 'other');
  assert.equal(boundedEntityType('PERSON'), 'PERSON');
  assert.equal(boundedEntityType('CUSTOMER_SSN_ABC'), 'OTHER');
  assert.equal(boundedDetector('regex_engine'), 'regex_engine');
  assert.equal(boundedDetector('admin-defined-detector'), 'other');
  assert.equal(boundedProvider('ollama'), 'ollama');
  assert.equal(boundedProvider('attacker-controlled'), 'other');
});

test('error attributes never include the message or stack', () => {
  const error = Object.assign(new Error('Rahul Sharma 9876543210'), {
    status: 500,
    code: 'SQLITE_BUSY',
  });
  const attributes = safeErrorAttributes(error);
  assert.deepEqual(attributes, {
    name: 'Error',
    status: 500,
    code: 'SQLITE_BUSY',
  });
  assert.ok(!JSON.stringify(attributes).includes('Rahul'));
});

test('unknown error names and free-form codes are dropped', () => {
  const error = Object.assign(new Error('x'), {
    name: 'WeirdName',
    code: 'bad code with spaces & PII',
  });
  assert.deepEqual(safeErrorAttributes(error), { name: 'Error' });
});

test('status codes are bounded to valid HTTP values', () => {
  assert.equal(safeErrorAttributes({ status: 2000 }).status, undefined);
  assert.equal(safeErrorAttributes({ statusCode: 404 }).status, 404);
});
