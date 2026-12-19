import { NerBackend, RecognizerResult } from '@pii-shield/core';
import { LlmNerRecognizer } from './llm-ner';
import { TransformersNerRecognizer } from './transformers-ner';
import { PresidioNerRecognizer } from './presidio-ner';

/** Injection token for the ordered NER backend list. */
export const NER_BACKENDS = 'NER_BACKENDS';

/**
 * Nest-aware adapters exposing the concrete recognizers through the
 * framework-independent {@link NerBackend} contract.
 */
export class LlmNerBackend implements NerBackend {
  readonly id = 'llm';

  constructor(private readonly recognizer: LlmNerRecognizer) {}

  get enabled(): boolean {
    return this.recognizer.enabled;
  }

  analyze(text: string): Promise<RecognizerResult[]> {
    return this.recognizer.analyzeAsync(text);
  }
}

export class TransformersNerBackend implements NerBackend {
  readonly id = 'transformers';

  constructor(private readonly recognizer: TransformersNerRecognizer) {}

  get enabled(): boolean {
    return this.recognizer.enabled;
  }

  analyze(text: string, model?: string): Promise<RecognizerResult[]> {
    return this.recognizer.analyzeAsync(text, model);
  }

  readiness(): { status: string; model: string } {
    const state = this.recognizer.readiness();
    return { status: state.status, model: state.model };
  }
}

export class PresidioNerBackend implements NerBackend {
  readonly id = 'presidio';

  constructor(private readonly recognizer: PresidioNerRecognizer) {}

  get enabled(): boolean {
    return this.recognizer.enabled;
  }

  analyze(text: string): Promise<RecognizerResult[]> {
    return this.recognizer.analyzeAsync(text);
  }
}
