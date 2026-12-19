import test from 'node:test';
import assert from 'node:assert/strict';
import {
  configurePqcKeys,
  decryptValue,
  encryptValue,
  generatePqcKeyPair,
  initPqc,
} from '@pii-shield/core';

test('AES backend round-trips tokens', () => {
  const token = encryptValue('Rahul Sharma 2345 6789 0123', 'aes');
  assert.match(token, /^encv1\./);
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

test('PQC key rotation keeps old tokens decryptable, revocation removes them', async () => {
  await initPqc();
  const first = generatePqcKeyPair();
  const second = generatePqcKeyPair();

  configurePqcKeys({
    encapsulationKey: first.encapsulationKey,
    decapsulationKey: first.decapsulationKey,
  });
  const oldToken = encryptValue('written under key one', 'pqc');

  configurePqcKeys({
    encapsulationKey: second.encapsulationKey,
    decapsulationKey: second.decapsulationKey,
    previousDecapsulationKeys: [first.decapsulationKey],
  });
  assert.equal(decryptValue(oldToken, 'pqc'), 'written under key one');
  const newToken = encryptValue('written under key two', 'pqc');
  assert.equal(decryptValue(newToken, 'pqc'), 'written under key two');

  // Revoking the previous key makes old ciphertext undecryptable, while the
  // current key keeps working.
  configurePqcKeys({
    encapsulationKey: second.encapsulationKey,
    decapsulationKey: second.decapsulationKey,
  });
  assert.throws(() => decryptValue(oldToken, 'pqc'), /Unknown PQC key id/);
  assert.equal(decryptValue(newToken, 'pqc'), 'written under key two');
});
