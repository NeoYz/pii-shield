import test from 'node:test';
import assert from 'node:assert/strict';
import { TenantService } from '../src/app/projects/tenant.service';
import {
  decryptValue,
  encryptValue,
  initPqc,
} from '../src/app/pii/engine/operators';

const tenant = new TenantService();

test('AES tokens are bound to the tenant', () => {
  const token = tenant.run('project-a', () =>
    encryptValue('secret value', 'aes'),
  );
  assert.equal(
    tenant.run('project-a', () => decryptValue(token, 'aes')),
    'secret value',
  );
  assert.throws(() =>
    tenant.run('project-b', () => decryptValue(token, 'aes')),
  );
});

test('PQC tokens are bound to the tenant', async () => {
  await initPqc();
  const token = tenant.run('project-a', () =>
    encryptValue('secret value', 'pqc'),
  );
  assert.equal(
    tenant.run('project-a', () => decryptValue(token, 'pqc')),
    'secret value',
  );
  assert.throws(() =>
    tenant.run('project-b', () => decryptValue(token, 'pqc')),
  );
});
