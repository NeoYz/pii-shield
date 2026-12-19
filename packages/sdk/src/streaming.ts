import { PiiShieldError } from './errors';
import {
  createExactRestorer,
  ExactRestorer,
  mergeMappings,
} from '@pii-shield/core';

/**
 * Streaming-safe de-anonymization for token-by-token LLM output.
 *
 * A placeholder can be split across chunks (`{{PER` + `SON_1}}`), so the
 * deanonymizer buffers the smallest trailing suffix that is a proper prefix
 * of a mapping key and only emits text that cannot contain a partial token.
 */
export class StreamingDeanonymizer {
  private readonly mapping: Record<string, string>;
  private readonly restoreExact: ExactRestorer;
  private readonly keysSorted: string[];
  private readonly maxlen: number;
  private buffer = '';
  private closed = false;

  constructor(
    entityMapping: Record<string, string>,
    hashMapping?: Record<string, string>,
    encryptMapping?: Record<string, string>,
    options: { jsonEscape?: boolean } = {},
  ) {
    const merged = mergeMappings(entityMapping, encryptMapping, hashMapping);
    // Inside a JSON string a restored value must be escaped, otherwise a
    // quote or newline in the PII would corrupt the document structure.
    this.mapping = options.jsonEscape
      ? Object.fromEntries(
          Object.entries(merged).map(([key, value]) => [
            key,
            escapeJsonString(value),
          ]),
        )
      : merged;
    this.restoreExact = createExactRestorer(this.mapping);
    this.keysSorted = Object.keys(this.mapping).sort(
      (a, b) => b.length - a.length,
    );
    this.maxlen = Math.max(0, ...this.keysSorted.map((key) => key.length));
  }

  /** Ingest a chunk, returning any text that is now safe to emit. */
  feed(chunk: string): string {
    if (this.closed) {
      throw new PiiShieldError(
        'Cannot feed() a StreamingDeanonymizer after flush().',
      );
    }
    if (!chunk) return '';
    this.buffer += chunk;
    if (this.maxlen === 0) {
      const emitted = this.buffer;
      this.buffer = '';
      return emitted;
    }
    const hold = this.holdback();
    const cut = this.buffer.length - hold;
    const emitRegion = this.buffer.slice(0, cut);
    this.buffer = this.buffer.slice(cut);
    return this.restore(emitRegion);
  }

  /** Restore and return the remaining buffered text; closes the stream. */
  flush(): string {
    this.closed = true;
    const out = this.restore(this.buffer);
    this.buffer = '';
    return out;
  }

  private restore(text: string): string {
    return this.restoreExact(text);
  }

  private holdback(): number {
    const buffer = this.buffer;
    const maxJ = Math.min(this.maxlen - 1, buffer.length);
    for (let j = maxJ; j > 0; j--) {
      const suffix = buffer.slice(-j);
      for (const key of this.keysSorted) {
        if (key.length > j && key.startsWith(suffix)) return j;
      }
    }
    return 0;
  }
}

/** Escape a value for insertion inside a JSON string literal. */
export function escapeJsonString(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}
