/** Shared shapes for the reproducible detection benchmarks. */

export type CorpusLanguage = 'en' | 'fa' | 'ar' | 'mixed';
export type CorpusFormat = 'text' | 'json' | 'ocr' | 'malformed';

export interface LabeledEntity {
  entityType: string;
  start: number;
  end: number;
}

export interface CorpusEntry {
  id: string;
  language: CorpusLanguage;
  format: CorpusFormat;
  text: string;
  entities: LabeledEntity[];
}

export interface Counts {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
}

export interface Metrics extends Counts {
  precision: number;
  recall: number;
  f1: number;
}

export interface EvaluationReport {
  overall: Metrics;
  byEntity: Record<string, Metrics>;
  byLanguage: Record<string, Metrics>;
  byFormat: Record<string, Metrics>;
}

export interface LatencyReport {
  runs: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
  throughputPerSecond: number;
}
