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

test('untrusted patterns are interrupted by a hard V8 timeout', async () => {
  const { safeMatchAll, RegexHardTimeoutError, resetProjectRegexBudget } =
    await import('@pii-shield/core');
  resetProjectRegexBudget();
  const started = Date.now();
  assert.throws(
    () => safeMatchAll(/(a+)+$/, `${'a'.repeat(40)}b`, { timeoutMs: 50 }),
    RegexHardTimeoutError,
  );
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 2_000, `catastrophic pattern took ${elapsed}ms`);
  // The process (and the next execution) is still usable afterwards.
  const matches = safeMatchAll(/\d+/g, 'a1 b22');
  assert.deepEqual(
    matches.map((match) => match.value),
    ['1', '22'],
  );
  resetProjectRegexBudget();
});

test('untrusted pattern input size is bounded', async () => {
  const { safeMatchAll, RegexInputTooLargeError, resetProjectRegexBudget } =
    await import('@pii-shield/core');
  resetProjectRegexBudget();
  const previous = process.env.REGEX_MAX_INPUT_LENGTH;
  process.env.REGEX_MAX_INPUT_LENGTH = '10';
  try {
    assert.throws(
      () => safeMatchAll(/a+/, 'a'.repeat(11)),
      RegexInputTooLargeError,
    );
  } finally {
    if (previous === undefined) delete process.env.REGEX_MAX_INPUT_LENGTH;
    else process.env.REGEX_MAX_INPUT_LENGTH = previous;
    resetProjectRegexBudget();
  }
});
