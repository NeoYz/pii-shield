import { RecognizerResult } from './types';

/**
 * A pluggable asynchronous NER backend (LLM, sidecar, local transformer
 * model, ...). The coordinator depends on this interface, not on concrete
 * implementations, so regional or custom backends can be added without
 * touching it.
 */
export interface NerBackend {
  readonly id: string;
  readonly enabled: boolean;
  analyze(text: string, model?: string): Promise<RecognizerResult[]>;
  /** Optional readiness detail for probes (model loaded, failed, ...). */
  readiness?(): { status: string; model?: string };
}
