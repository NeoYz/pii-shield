import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCorpus } from '../bench/corpus';
import {
  latencyReport,
  matchDetailed,
  percentile,
  toMetrics,
} from '../bench/metrics';
import { evaluateEntries } from '../bench/metrics';
import { CorpusEntry, LabeledEntity } from '../bench/types';

const gold: LabeledEntity[] = [
  { entityType: 'PERSON', start: 0, end: 6 },
  { entityType: 'EMAIL_ADDRESS', start: 10, end: 25 },
];

test('the corpus is deterministic and internally consistent', () => {
  const first = buildCorpus();
  const second = buildCorpus();
  assert.deepEqual(first, second);
  assert.ok(first.length >= 30);
  for (const entry of first) {
    const sorted = [...entry.entities].sort((a, b) => a.start - b.start);
    for (let index = 0; index < sorted.length; index++) {
      const entity = sorted[index];
      assert.ok(entity.end > entity.start, entry.id);
      assert.ok(entity.end <= entry.text.length, entry.id);
      if (index > 0) assert.ok(entity.start >= sorted[index - 1].end, entry.id);
    }
  }
});

test('exact detections yield perfect metrics', () => {
  const result = matchDetailed(gold, gold);
  assert.deepEqual(result.counts, {
    truePositives: 2,
    falsePositives: 0,
    falseNegatives: 0,
  });
  const metrics = toMetrics(result.counts);
  assert.equal(metrics.precision, 1);
  assert.equal(metrics.recall, 1);
  assert.equal(metrics.f1, 1);
});

test('entity type mismatches count as both a false positive and a false negative', () => {
  const predicted: LabeledEntity[] = [
    { entityType: 'LOCATION', start: 0, end: 6 },
  ];
  const result = matchDetailed([gold[0]], predicted);
  assert.deepEqual(result.counts, {
    truePositives: 0,
    falsePositives: 1,
    falseNegatives: 1,
  });
});

test('overlap tolerance is explicit', () => {
  const near: LabeledEntity[] = [{ entityType: 'PERSON', start: 1, end: 6 }];
  // IoU = 5/6 ~= 0.83
  assert.equal(matchDetailed([gold[0]], near).counts.truePositives, 1);
  const far: LabeledEntity[] = [{ entityType: 'PERSON', start: 4, end: 8 }];
  // IoU = 2/8 = 0.25
  assert.equal(matchDetailed([gold[0]], far).counts.truePositives, 0);
});

test('evaluation attributes outcomes to entity type and language', () => {
  const entries: CorpusEntry[] = [
    {
      id: 'en-1',
      language: 'en',
      format: 'text',
      text: 'Rahul rahul@example.com',
      entities: gold,
    },
    {
      id: 'fa-1',
      language: 'fa',
      format: 'text',
      text: 'سارا احمدی',
      entities: [{ entityType: 'PERSON', start: 0, end: 9 }],
    },
  ];
  const report = evaluateEntries(entries, (entry) =>
    entry.id === 'en-1' ? gold : [],
  );
  assert.equal(report.overall.truePositives, 2);
  assert.equal(report.overall.falseNegatives, 1);
  assert.equal(report.byLanguage.en.recall, 1);
  assert.equal(report.byLanguage.fa.recall, 0);
  assert.equal(report.byEntity.PERSON.truePositives, 1);
  assert.equal(report.byEntity.PERSON.falseNegatives, 1);
});

test('percentiles use nearest rank', () => {
  const values = Array.from({ length: 100 }, (_, index) => index + 1);
  assert.equal(percentile(values, 50), 50);
  assert.equal(percentile(values, 95), 95);
  assert.equal(percentile(values, 99), 99);
  assert.equal(percentile([], 95), 0);
  assert.equal(latencyReport([1, 2, 3, 4]).max, 4);
});
