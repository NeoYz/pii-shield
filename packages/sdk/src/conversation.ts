import { PiiEngine } from '@pii-shield/core';
import { AnonymizeOptions, AnonymizeResult } from '@pii-shield/core';
import { AnonymizationPolicy } from './policy';
import {
  ConversationState,
  InMemorySessionStore,
  SessionStore,
} from './session-store';
import {
  anonymizeState,
  applyPlaceholderNamespace,
  deanonymizeState,
} from './conversation-core';
import { StreamingDeanonymizer } from './streaming';

/**
 * Stateful, multi-turn conversation anonymizer.
 *
 * Keeps a growing, stable value→placeholder mapping across turns, so the same
 * PII value always maps to the same placeholder and an LLM keeps coreference.
 */
export class ConversationAnonymizer {
  private readonly store: SessionStore;
  private readonly policy: AnonymizationPolicy;
  private readonly ttl?: number;
  private readonly placeholderNamespace?: string;

  constructor(
    private readonly engine: PiiEngine,
    readonly conversationId: string,
    store?: SessionStore,
    policy?: AnonymizationPolicy,
    ttl?: number,
    placeholderNamespace?: string,
  ) {
    this.store = store ?? new InMemorySessionStore();
    this.policy = policy ?? new AnonymizationPolicy();
    this.ttl = ttl;
    this.placeholderNamespace = placeholderNamespace;
  }

  /** Anonymize one turn, reusing and extending the conversation's mapping. */
  anonymize(text: string, extra: AnonymizeOptions = {}): AnonymizeResult {
    const state =
      this.store.load(this.conversationId) ?? new ConversationState();
    applyPlaceholderNamespace(state, this.placeholderNamespace);
    const result = anonymizeState({
      engine: this.engine,
      state,
      text,
      policy: this.policy,
      extra,
    });
    this.store.save(this.conversationId, state, this.ttl);
    return result;
  }

  /** Restore PII in text using the accumulated mapping. */
  deanonymize(
    text: string,
    includeHashed = false,
    includeEncrypted = true,
  ): string {
    const state = this.store.load(this.conversationId);
    if (!state) return text;
    return deanonymizeState(
      this.engine,
      state,
      text,
      includeHashed,
      includeEncrypted,
    );
  }

  /** Streaming-safe de-anonymizer bound to this conversation's mapping. */
  streamingDeanonymizer(
    includeHashed = false,
    includeEncrypted = true,
  ): StreamingDeanonymizer {
    const state =
      this.store.load(this.conversationId) ?? new ConversationState();
    return new StreamingDeanonymizer(
      state.entityMapping,
      includeHashed ? state.hashMapping : undefined,
      includeEncrypted ? state.encryptMapping : undefined,
    );
  }

  /** Copy of the current accumulated placeholder→value mapping. */
  get mapping(): Record<string, string> {
    return { ...(this.store.load(this.conversationId)?.entityMapping ?? {}) };
  }

  /** Delete all stored state for this conversation. */
  clear(): boolean {
    return this.store.delete(this.conversationId);
  }
}
