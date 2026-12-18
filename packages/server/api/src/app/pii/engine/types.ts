export type Strategy = 'replace' | 'hash' | 'encrypt' | 'fake' | 'mask';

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

export interface DetectedEntity {
  entityType: string;
  start: number;
  end: number;
  score: number;
  text: string;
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
}
