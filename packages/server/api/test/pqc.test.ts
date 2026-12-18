import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptValue,
  encryptValue,
  initPqc,
} from '../src/app/pii/engine/operators';

test('AES backend round-trips tokens', () => {
  const token = encryptValue('Rahul Sharma 2345 6789 0123', 'aes');
  assert.match(token, /^enc:/);
  assert.ok(!token.includes('Rahul'));
  assert.equal(decryptValue(token, 'aes'), 'Rahul Sharma 2345 6789 0123');
});

test('PQC backend round-trips ML-KEM-768 + AES-GCM tokens', async () => {
  await initPqc();
  const token = encryptValue('Rahul Sharma 2345 6789 0123', 'pqc');
  assert.ok(!token.includes('Rahul'));
  assert.equal(decryptValue(token, 'pqc'), 'Rahul Sharma 2345 6789 0123');
});

test('PQC tokens reject tampering', async () => {
  await initPqc();
  const token = encryptValue('secret value', 'pqc');
  const tampered = `${token.slice(0, -6)}AAAAAA`;
  assert.throws(() => decryptValue(tampered, 'pqc'));
});
