import test from 'node:test';
import assert from 'node:assert/strict';
import { scopedKeyMayAccess } from '../src/app/auth/scopes';

test('the wildcard scope allows every endpoint', () => {
  assert.equal(scopedKeyMayAccess(['*'], []), true);
  assert.equal(scopedKeyMayAccess(['*'], ['pii:process']), true);
});

test('a scoped key needs one of the declared endpoint scopes', () => {
  assert.equal(scopedKeyMayAccess(['pii:process'], ['pii:process']), true);
  assert.equal(scopedKeyMayAccess(['pii:process'], ['proxy:use']), false);
  assert.equal(
    scopedKeyMayAccess(['pii:process'], ['proxy:use', 'pii:process']),
    true,
  );
});

test('a scoped key is denied on endpoints without a scope declaration', () => {
  assert.equal(scopedKeyMayAccess(['pii:process'], []), false);
  assert.equal(scopedKeyMayAccess(['admin'], []), false);
});

test('keys without scopes are denied rather than implicitly trusted', () => {
  assert.equal(scopedKeyMayAccess(undefined, []), false);
  assert.equal(scopedKeyMayAccess([], ['pii:process']), false);
});
