export type Strategy =
  'replace' | 'hash' | 'encrypt' | 'fake' | 'mask' | 'redact';

export const STRATEGIES: Strategy[] = [
  'replace',
  'hash',
  'encrypt',
  'fake',
  'mask',
];

export interface RecognizerResult {
  entityType: string;
  start: number;
  end: number;
  score: number;
  recognizer: string;
  metadata?: Record<string, unknown>;
}

export interface Recognizer {
  name: string;
  supportedEntity: string;
  /** Optional: the recognizer can emit several entity types. */
  supportedEntities?: string[];
  context: string[];
  analyze(text: string): RecognizerResult[];
}

export interface DetectorSource {
  recognizer: string;
  score: number;
  model?: string;
  revision?: string;
}

export interface DetectedEntity {
  entityType: string;
  start: number;
  end: number;
  score: number;
  text: string;
  /** Winning detector identifier (backward-compatible optional fields). */
  recognizer?: string;
  detectorCategory?: 'pattern' | 'statistical' | 'ner' | 'external';
  model?: string;
  revision?: string;
  /** Every detector that contributed to the fused span. */
  sources?: DetectorSource[];
}

export interface AnonymizeOptions {
  allowList?: string[];
  entityTypeAllowList?: string[];
  entityKeywordAllowList?: Record<string, string[]>;
  strategies?: Record<string, Strategy>;
  scoreThreshold?: number;
  entityTypeIncludeList?: string[];
  /** Carry mapping state across calls (multi-turn conversations). */
  state?: ReplacementState;
  /** Extra pre-computed detections (e.g. from an async LLM NER pass). */
  additionalResults?: RecognizerResult[];
  /** Per-tenant recognizer registry (defaults to the engine registry). */
  recognizers?: Recognizer[];
  /** Per-entity confidence thresholds (override the global threshold). */
  entityThresholds?: Record<string, number>;
  /**
   * Random per-session namespace mixed into generated placeholders. Makes
   * placeholders unguessable, so injected `{{PERSON_1}}`-style text cannot
   * trigger restoration. Ignored when `state` already carries a namespace.
   */
  placeholderNamespace?: string;
}

export interface AnonymizeResult {
  anonymizedText: string;
  entityMapping: Record<string, string>;
  hashMapping: Record<string, string>;
  encryptMapping: Record<string, string>;
  entities: DetectedEntity[];
}

export interface ReplacementState {
  typeCounters: Record<string, number>;
  valueToPlaceholder: Map<string, string>;
  entityMapping: Record<string, string>;
  hashMapping: Record<string, string>;
  encryptMapping: Record<string, string>;
  fakeCounter: number;
  /** Optional unguessable namespace mixed into placeholders. */
  namespace?: string;
}
