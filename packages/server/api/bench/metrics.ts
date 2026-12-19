import {
  CorpusEntry,
  Counts,
  EvaluationReport,
  LabeledEntity,
  LatencyReport,
  Metrics,
} from './types';

/** Intersection-over-union of two spans. */
export function overlapRatio(a: LabeledEntity, b: LabeledEntity): number {
  const overlap = Math.max(
    0,
    Math.min(a.end, b.end) - Math.max(a.start, b.start),
  );
  const union = Math.max(a.end, b.end) - Math.min(a.start, b.start);
  return union > 0 ? overlap / union : 0;
}

export interface MatchResult {
  counts: Counts;
  matched: Array<{ gold: LabeledEntity; predicted: LabeledEntity }>;
  unmatchedGold: LabeledEntity[];
  unmatchedPredicted: LabeledEntity[];
}

/**
 * Greedy one-to-one matching: same entity type and IoU >= minIou.
 * Unmatched predictions are false positives, unmatched gold spans are
 * false negatives.
 */
export function matchDetailed(
  gold: LabeledEntity[],
  predicted: LabeledEntity[],
  minIou = 0.5,
): MatchResult {
  const used = new Set<number>();
  const matched: MatchResult['matched'] = [];
  const unmatchedGold: LabeledEntity[] = [];

  for (const expected of gold) {
    let bestIndex = -1;
    let bestScore = minIou;
    predicted.forEach((candidate, index) => {
      if (used.has(index) || candidate.entityType !== expected.entityType) {
        return;
      }
      const score = overlapRatio(expected, candidate);
      if (score >= bestScore) {
        bestIndex = index;
        bestScore = score;
      }
    });
    if (bestIndex >= 0) {
      used.add(bestIndex);
      matched.push({ gold: expected, predicted: predicted[bestIndex] });
    } else {
      unmatchedGold.push(expected);
    }
  }

  const unmatchedPredicted = predicted.filter((_, index) => !used.has(index));
  return {
    counts: {
      truePositives: matched.length,
      falsePositives: unmatchedPredicted.length,
      falseNegatives: unmatchedGold.length,
    },
    matched,
    unmatchedGold,
    unmatchedPredicted,
  };
}

export function matchEntry(
  gold: LabeledEntity[],
  predicted: LabeledEntity[],
  minIou = 0.5,
): Counts {
  return matchDetailed(gold, predicted, minIou).counts;
}

export function emptyCounts(): Counts {
  return { truePositives: 0, falsePositives: 0, falseNegatives: 0 };
}

export function addCounts(a: Counts, b: Counts): Counts {
  return {
    truePositives: a.truePositives + b.truePositives,
    falsePositives: a.falsePositives + b.falsePositives,
    falseNegatives: a.falseNegatives + b.falseNegatives,
  };
}

export function toMetrics(counts: Counts): Metrics {
  const { truePositives, falsePositives, falseNegatives } = counts;
  const precision =
    truePositives + falsePositives > 0
      ? truePositives / (truePositives + falsePositives)
      : 0;
  const recall =
    truePositives + falseNegatives > 0
      ? truePositives / (truePositives + falseNegatives)
      : 0;
  const f1 =
    precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : 0;
  return { ...counts, precision, recall, f1 };
}

function metricsMap(counts: Record<string, Counts>): Record<string, Metrics> {
  return Object.fromEntries(
    Object.entries(counts).map(([key, value]) => [key, toMetrics(value)]),
  );
}

/**
 * Score a corpus. Matching runs once per entry; every outcome is then
 * attributed to the entity type, language and format it belongs to.
 */
export function evaluateEntries(
  entries: CorpusEntry[],
  predict: (entry: CorpusEntry) => LabeledEntity[],
): EvaluationReport {
  const overall = emptyCounts();
  const byLanguage: Record<string, Counts> = {};
  const byFormat: Record<string, Counts> = {};
  const byEntity: Record<string, Counts> = {};

  const bump = (
    target: Record<string, Counts>,
    key: string,
    field: keyof Counts,
  ): void => {
    const counts = (target[key] ??= emptyCounts());
    counts[field] += 1;
  };

  for (const entry of entries) {
    const result = matchDetailed(entry.entities, predict(entry));
    Object.assign(overall, addCounts(overall, result.counts));
    byLanguage[entry.language] = addCounts(
      byLanguage[entry.language] ?? emptyCounts(),
      result.counts,
    );
    byFormat[entry.format] = addCounts(
      byFormat[entry.format] ?? emptyCounts(),
      result.counts,
    );
    for (const pair of result.matched) {
      bump(byEntity, pair.gold.entityType, 'truePositives');
    }
    for (const gold of result.unmatchedGold) {
      bump(byEntity, gold.entityType, 'falseNegatives');
    }
    for (const predicted of result.unmatchedPredicted) {
      bump(byEntity, predicted.entityType, 'falsePositives');
    }
  }

  return {
    overall: toMetrics(overall),
    byEntity: metricsMap(byEntity),
    byLanguage: metricsMap(byLanguage),
    byFormat: metricsMap(byFormat),
  };
}

/** Nearest-rank percentile. */
export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

export function latencyReport(values: number[]): LatencyReport {
  const total = values.reduce((sum, value) => sum + value, 0);
  const mean = values.length ? total / values.length : 0;
  return {
    runs: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    max: values.length ? Math.max(...values) : 0,
    mean,
    throughputPerSecond: mean > 0 ? 1000 / mean : 0,
  };
}
