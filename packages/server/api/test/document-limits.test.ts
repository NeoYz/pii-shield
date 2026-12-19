import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertFileSize,
  fitScale,
  MAX_FILE_BYTES,
  MAX_PIXELS,
} from '../../../vendor/privacy-redact/src/io/limits.js';

test('oversized documents are rejected before parsing', () => {
  assert.doesNotThrow(() => assertFileSize(MAX_FILE_BYTES));
  assert.throws(() => assertFileSize(MAX_FILE_BYTES + 1), /File is too large/);
  assert.throws(() => assertFileSize(-1), /Invalid file size/);
});

test('normal pages keep the requested render scale', () => {
  assert.equal(fitScale({ width: 612, height: 792 }, 2), 2);
});

test('absurd page dimensions are downscaled within the pixel budget', () => {
  const scale = fitScale({ width: 100_000, height: 100_000 }, 2);
  assert.ok(scale < 2);
  assert.ok(100_000 * 100_000 * scale * scale <= MAX_PIXELS + 1);
});

test('very long pages respect the side limit', () => {
  const scale = fitScale({ width: 100, height: 100_000 }, 2);
  assert.ok(100_000 * scale <= 9000 + 1);
});

test('invalid dimensions are rejected', () => {
  assert.throws(() => fitScale({ width: 0, height: 10 }, 2));
  assert.throws(() => fitScale({ width: 10, height: 10 }, 0));
});
