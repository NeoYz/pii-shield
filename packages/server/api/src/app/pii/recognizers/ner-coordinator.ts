import { Injectable } from '@nestjs/common';
import { RecognizerResult } from '../engine/types';
import { LlmNerRecognizer } from './llm-ner';
import { TransformersNerRecognizer } from './transformers-ner';
import { PresidioNerRecognizer } from './presidio-ner';

export type NerBackendId = 'llm' | 'transformers' | 'presidio';

const BACKEND_IDS: NerBackendId[] = ['llm', 'transformers', 'presidio'];

/**
 * Runs every enabled async NER backend in parallel and merges the spans.
 *
 * The synchronous engine (regex + compromise) stays the baseline; these
 * results are passed in as `additionalResults` and go through the same
 * allow-lists, deduplication and overlap resolution.
 *
 * A caller may restrict the backends per request (per-application selection
 * in the admin panel); backends that are globally disabled never run.
 */
@Injectable()
export class NerCoordinator {
  constructor(
    private readonly llm: LlmNerRecognizer,
    private readonly transformers: TransformersNerRecognizer,
    private readonly presidio: PresidioNerRecognizer,
  ) {}

  /** Global availability of every backend (for the admin UI). */
  get status(): Array<{ id: NerBackendId; enabled: boolean }> {
    return BACKEND_IDS.map((id) => ({ id, enabled: this.isEnabled(id) }));
  }

  /** Backends enabled globally. */
  get backends(): string[] {
    return this.status
      .filter((backend) => backend.enabled)
      .map((backend) => backend.id);
  }

  async analyze(
    text: string,
    requested?: string[],
    transformersModel?: string,
  ): Promise<RecognizerResult[]> {
    const selected = requested && requested.length ? new Set(requested) : null;
    const shouldRun = (id: NerBackendId) =>
      this.isEnabled(id) && (!selected || selected.has(id));

    const tasks: Array<Promise<RecognizerResult[]>> = [];
    if (shouldRun('llm')) tasks.push(this.llm.analyzeAsync(text));
    if (shouldRun('transformers'))
      tasks.push(this.transformers.analyzeAsync(text, transformersModel));
    if (shouldRun('presidio')) tasks.push(this.presidio.analyzeAsync(text));

    if (tasks.length === 0) return [];
    const settled = await Promise.allSettled(tasks);
    return settled.flatMap((result) =>
      result.status === 'fulfilled' ? result.value : [],
    );
  }

  private isEnabled(id: NerBackendId): boolean {
    if (id === 'llm') return this.llm.enabled;
    if (id === 'transformers') return this.transformers.enabled;
    return this.presidio.enabled;
  }
}
