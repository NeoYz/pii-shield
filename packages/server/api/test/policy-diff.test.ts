import test from 'node:test';
import assert from 'node:assert/strict';
import { diffPolicyDocuments } from '../src/app/policy/policy-diff';

test('identical documents have no changes', () => {
  assert.deepEqual(
    diffPolicyDocuments(
      { allowList: ['a'], actions: { X: 'block' } },
      {
        allowList: ['a'],
        actions: { X: 'block' },
      },
    ),
    [],
  );
});

test('nested changes are reported by path', () => {
  assert.deepEqual(
    diffPolicyDocuments(
      { actions: { US_SSN: 'tokenize' } },
      { actions: { US_SSN: 'block' } },
    ),
    [
      {
        path: 'actions.US_SSN',
        kind: 'changed',
        from: 'tokenize',
        to: 'block',
      },
    ],
  );
});

test('added and removed keys are distinguished', () => {
  assert.deepEqual(diffPolicyDocuments({ a: 1 }, { b: 2 }), [
    { path: 'a', kind: 'removed', from: 1 },
    { path: 'b', kind: 'added', to: 2 },
  ]);
});

test('arrays are compared as whole values', () => {
  assert.deepEqual(
    diffPolicyDocuments({ allowList: ['a', 'b'] }, { allowList: ['a'] }),
    [
      {
        path: 'allowList',
        kind: 'changed',
        from: ['a', 'b'],
        to: ['a'],
      },
    ],
  );
});

test('scalar roots are compared directly', () => {
  assert.deepEqual(diffPolicyDocuments(1, 2), [
    { path: '', kind: 'changed', from: 1, to: 2 },
  ]);
});
