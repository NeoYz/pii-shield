import { PiiEngine } from '../app/pii/engine/engine';
import {
  AnonymizeOptions,
  AnonymizeResult,
  ReplacementState,
} from '../app/pii/engine/types';
import { AnonymizationPolicy } from './policy';
import {
  ConversationState,
  InMemorySessionStore,
  SessionStore,
} from './session-store';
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

  constructor(
    private readonly engine: PiiEngine,
    readonly conversationId: string,
    store?: SessionStore,
    policy?: AnonymizationPolicy,
    ttl?: number,
  ) {
    this.store = store ?? new InMemorySessionStore();
    this.policy = policy ?? new AnonymizationPolicy();
    this.ttl = ttl;
  }

  /** Anonymize one turn, reusing and extending the conversation's mapping. */
  anonymize(text: string, extra: AnonymizeOptions = {}): AnonymizeResult {
    const state =
      this.store.load(this.conversationId) ?? new ConversationState();
    const options = this.policy.toAnonymizeOptions();

    // Already-issued placeholders are opaque: never re-detect them.
    const allowList = [
      ...(options.allowList ?? []),
      ...Object.keys(state.entityMapping),
    ];

    const replacementState: ReplacementState = {
      typeCounters: state.typeCounters,
      valueToPlaceholder: state.valueToPlaceholder,
      entityMapping: state.entityMapping,
      hashMapping: state.hashMapping,
      encryptMapping: state.encryptMapping,
      fakeCounter: state.fakeCounter,
    };

    const result = this.engine.anonymize(text, {
      ...options,
      ...extra,
      allowList,
      entityTypeAllowList: [
        ...(options.entityTypeAllowList ?? []),
        ...(extra.entityTypeAllowList ?? []),
      ],
      entityKeywordAllowList: {
        ...(options.entityKeywordAllowList ?? {}),
        ...(extra.entityKeywordAllowList ?? {}),
      },
      strategies: {
        ...(options.strategies ?? {}),
        ...(extra.strategies ?? {}),
      },
      state: replacementState,
    });
    state.fakeCounter = replacementState.fakeCounter;
    this.store.save(this.conversationId, state, this.ttl);

    // The engine's mappings are the full accumulated conversation mappings.
    return {
      ...result,
      entityMapping: { ...state.entityMapping },
      hashMapping: { ...state.hashMapping },
      encryptMapping: { ...state.encryptMapping },
    };
  }

  /** Restore PII in text using the accumulated mapping. */
  deanonymize(
    text: string,
    includeHashed = false,
    includeEncrypted = true,
  ): string {
    const state = this.store.load(this.conversationId);
    if (!state) return text;
    return this.engine.deanonymize(
      text,
      state.entityMapping,
      includeHashed ? state.hashMapping : undefined,
      includeEncrypted ? state.encryptMapping : undefined,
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
