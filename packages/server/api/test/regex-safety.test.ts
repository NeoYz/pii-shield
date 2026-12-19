import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeRegex,
  UnsafeRegexError,
} from '../src/app/pii/recognizers/regex-safety';

test('rejects classic catastrophic backtracking shapes', () => {
  for (const pattern of [
    '(a+)+',
    '(\\d+)*',
    '([a-z]+)+',
    '(a|aa)+',
    '(a|a)*',
    '(.*)*',
  ]) {
    assert.throws(
      () => assertSafeRegex(pattern),
      UnsafeRegexError,
      `expected ${pattern} to be rejected`,
    );
  }
});

test('rejects backreferences and oversized patterns', () => {
  assert.throws(() => assertSafeRegex('(a)\\1'), UnsafeRegexError);
  assert.throws(() => assertSafeRegex('a'.repeat(2_000)), UnsafeRegexError);
});

test('accepts anchored repetition and disjoint alternation', () => {
  for (const pattern of [
    '(?:\\.\\d+)+',
    '(foo|bar)+',
    '\\b\\d{1,2}\\.\\d{1,2}\\(\\d{1,2}[a-zA-Z]?\\)[a-zA-Z]?\\d*\\b',
    '(ab){1,3}',
    '[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}',
    '\\p{L}+',
  ]) {
    assert.doesNotThrow(() => assertSafeRegex(pattern), pattern);
  }
});
