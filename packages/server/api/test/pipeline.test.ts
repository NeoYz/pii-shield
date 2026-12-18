import test from 'node:test';
import assert from 'node:assert/strict';
import { RecognizerResult } from '../src/app/pii/engine/types';
import {
  dedupeResults,
  extendPersonOverInitials,
  mergeAdjacentPersonTokens,
  normalizePersonTitles,
  splitAtLineBreaks,
} from '../src/app/pii/engine/pipeline';

function entity(
  entityType: string,
  start: number,
  end: number,
): RecognizerResult {
  return {
    entityType,
    start,
    end,
    score: 0.8,
    recognizer: 'CompromiseNerRecognizer',
  };
}

test('splitAtLineBreaks splits NER spans on newlines', () => {
  const text = 'Ananya Rao\nAadhaar';
  const [result] = splitAtLineBreaks([entity('PERSON', 0, text.length)], text);
  const split = splitAtLineBreaks([entity('PERSON', 0, text.length)], text);
  assert.equal(split.length, 2);
  assert.equal(text.slice(split[0].start, split[0].end), 'Ananya Rao');
  assert.equal(text.slice(split[1].start, split[1].end), 'Aadhaar');
  assert.equal(result.start, 0);
});

test('normalizePersonTitles trims titles and reclassifies organisations', () => {
  const text = 'CA Abhay Sharma called';
  const [result] = normalizePersonTitles([entity('ORGANIZATION', 0, 15)], text);
  assert.equal(result.entityType, 'PERSON');
  assert.equal(text.slice(result.start, result.end), 'Abhay Sharma');
});

test('normalizePersonTitles drops title-only spans', () => {
  const text = 'Col. was here';
  const results = normalizePersonTitles([entity('PERSON', 0, 4)], text);
  assert.equal(results.length, 0);
});

test('mergeAdjacentPersonTokens pulls in a preceding capitalised token', () => {
  const text = 'Report for VIkas Gautam';
  const start = text.indexOf('Gautam');
  const [result] = mergeAdjacentPersonTokens(
    [entity('PERSON', start, text.length)],
    text,
  );
  assert.equal(result.start, text.indexOf('VIkas'));
});

test('dedupeResults keeps one copy of an identical span', () => {
  const first = { ...entity('LOCATION', 0, 6), score: 0.8 };
  const second = { ...entity('LOCATION', 0, 6), score: 0.9 };
  const deduped = dedupeResults([first, second]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].score, 0.9);
});

test('extendPersonOverInitials absorbs the surname after dotted initials', () => {
  const text = 'R.K. Sharma is here';
  const [result] = extendPersonOverInitials([entity('PERSON', 0, 4)], text);
  assert.equal(text.slice(result.start, result.end), 'R.K. Sharma');
});

test('extendPersonOverInitials stops at an ordinary word', () => {
  const text = 'A.B. Next week';
  const [result] = extendPersonOverInitials([entity('PERSON', 0, 4)], text);
  assert.equal(text.slice(result.start, result.end), 'A.B.');
});
