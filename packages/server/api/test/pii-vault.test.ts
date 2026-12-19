import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PiiVault,
  PiiVaultError,
  VaultContext,
} from '../src/app/security/pii-vault';

const context: VaultContext = {
  projectId: 'project-a',
  recordId: 'session-1',
  field: 'entity_mapping',
};

test('vault round-trips a value with a versioned, non-plaintext token', () => {
  const vault = new PiiVault({ masterKey: Buffer.alloc(32, 1) });
  const token = vault.encrypt('Rahul Sharma 9876543210', context);
  assert.match(token, /^psv1\.[0-9a-f]{16}\./);
  assert.ok(!token.includes('Rahul'));
  assert.equal(vault.decrypt(token, context), 'Rahul Sharma 9876543210');
  assert.equal(vault.isEncrypted(token), true);
});

test('vault binds ciphertext to tenant, record and field', () => {
  const vault = new PiiVault({ masterKey: Buffer.alloc(32, 1) });
  const token = vault.encrypt('secret', context);
  assert.throws(
    () => vault.decrypt(token, { ...context, projectId: 'project-b' }),
    PiiVaultError,
  );
  assert.throws(
    () => vault.decrypt(token, { ...context, recordId: 'session-2' }),
    PiiVaultError,
  );
  assert.throws(
    () => vault.decrypt(token, { ...context, field: 'hash_mapping' }),
    PiiVaultError,
  );
});

test('vault rejects tampered ciphertext and malformed tokens', () => {
  const vault = new PiiVault({ masterKey: Buffer.alloc(32, 1) });
  const token = vault.encrypt('secret', context);
  const tampered = `${token.slice(0, -4)}AAAA`;
  assert.throws(() => vault.decrypt(tampered, context), PiiVaultError);
  assert.throws(() => vault.decrypt('psv1.bad', context), PiiVaultError);
  assert.throws(
    () => vault.decrypt('psv1.0000000000000000.AAAA', context),
    PiiVaultError,
  );
});

test('vault supports key rotation with previous keys', () => {
  const oldKey = Buffer.alloc(32, 2);
  const newKey = Buffer.alloc(32, 3);
  const token = new PiiVault({ masterKey: oldKey }).encrypt(
    'rotate me',
    context,
  );

  const rotated = new PiiVault({ masterKey: newKey, oldKeys: [oldKey] });
  assert.equal(rotated.decrypt(token, context), 'rotate me');

  const withoutOldKey = new PiiVault({ masterKey: newKey });
  assert.throws(() => withoutOldKey.decrypt(token, context), PiiVaultError);
});

test('vault treats legacy plaintext as unencrypted passthrough', () => {
  const vault = new PiiVault({ masterKey: Buffer.alloc(32, 1) });
  assert.equal(vault.isEncrypted('{{PERSON_1}}'), false);
  assert.equal(vault.decrypt('{{PERSON_1}}', context), '{{PERSON_1}}');
});

test('vault rejects keys that are not 32 bytes', () => {
  assert.throws(
    () => new PiiVault({ masterKey: Buffer.alloc(16) }),
    PiiVaultError,
  );
});
