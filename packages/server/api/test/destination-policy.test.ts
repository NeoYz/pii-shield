import test from 'node:test';
import assert from 'node:assert/strict';
import {
  destinationApproved,
  toolRestoreAllowed,
} from '../src/app/security/destination-policy';

test('tool restoration requires both the operator allow-list and policy', () => {
  assert.equal(toolRestoreAllowed([], ['lookup'], 'lookup'), false);
  assert.equal(toolRestoreAllowed(['lookup'], undefined, 'lookup'), true);
  assert.equal(toolRestoreAllowed(['lookup'], [], 'lookup'), false);
  assert.equal(toolRestoreAllowed(['lookup'], ['lookup'], 'lookup'), true);
  assert.equal(toolRestoreAllowed(['*'], ['other'], 'lookup'), false);
  assert.equal(toolRestoreAllowed(['*'], undefined, 'lookup'), true);
});

test('egress destinations are only narrowed by policy', () => {
  assert.equal(destinationApproved(undefined, 'https://llm.example/v1'), true);
  assert.equal(destinationApproved([], 'https://llm.example/v1'), false);
  assert.equal(
    destinationApproved(['https://llm.example'], 'https://llm.example/v1'),
    true,
  );
  assert.equal(
    destinationApproved(['https://other.example'], 'https://llm.example/v1'),
    false,
  );
  assert.equal(destinationApproved(['*'], 'https://llm.example/v1'), true);
  assert.equal(
    destinationApproved(['https://llm.example'], 'not a url'),
    false,
  );
});
