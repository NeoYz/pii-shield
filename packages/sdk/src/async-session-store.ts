import { PiiEngine } from '@pii-shield/core';
import {
  AnonymizeOptions,
  AnonymizeResult,
  DetectedEntity,
} from '@pii-shield/core';
import { AnonymizationPolicy } from './policy';
import {
  anonymizeState,
  applyPlaceholderNamespace,
  deanonymizeState,
} from './conversation-core';
import { ConversationState, SessionStore } from './session-store';

/**
 * Asynchronous conversation storage (PostgreSQL, Redis, ...).
 *
 * The synchronous {@link SessionStore} remains the SDK default; the gateway
 * uses this interface so a remote database never blocks the event loop.
 */
export interface AsyncSessionStore {
  load(conversationId: string): Promise<ConversationState | null>;
  save(
    conversationId: string,
    state: ConversationState,
    ttl?: number | null,
  ): Promise<void>;
  delete(conversationId: string): Promise<boolean>;
  close?(): Promise<void>;
}

/** Adapt the existing synchronous stores to the async gateway interface. */
export class AsyncSessionStoreAdapter implements AsyncSessionStore {
  constructor(private readonly store: SessionStore) {}

  async load(conversationId: string): Promise<ConversationState | null> {
    return this.store.load(conversationId);
  }

  async save(
    conversationId: string,
    state: ConversationState,
    ttl?: number | null,
  ): Promise<void> {
    this.store.save(conversationId, state, ttl);
  }

  async delete(conversationId: string): Promise<boolean> {
    return this.store.delete(conversationId);
  }
}

export interface MappingSnapshot {
  entityMapping: Record<string, string>;
  hashMapping: Record<string, string>;
  encryptMapping: Record<string, string>;
}

/** Awaitable multi-turn conversation used by the secure gateway. */
export class AsyncConversation {
  constructor(
    private readonly engine: PiiEngine,
    readonly conversationId: string,
    private readonly store: AsyncSessionStore,
    private readonly policy: AnonymizationPolicy = new AnonymizationPolicy(),
    private readonly ttl?: number,
    private readonly placeholderNamespace?: string,
  ) {}

  async anonymize(
    text: string,
    extra: AnonymizeOptions = {},
  ): Promise<AnonymizeResult> {
    const state =
      (await this.store.load(this.conversationId)) ?? new ConversationState();
    applyPlaceholderNamespace(state, this.placeholderNamespace);
    const result = anonymizeState({
      engine: this.engine,
      state,
      text,
      policy: this.policy,
      extra,
    });
    await this.store.save(this.conversationId, state, this.ttl);
    return result;
  }

  async deanonymize(
    text: string,
    includeHashed = false,
    includeEncrypted = true,
  ): Promise<string> {
    const state = await this.store.load(this.conversationId);
    if (!state) return text;
    return deanonymizeState(
      this.engine,
      state,
      text,
      includeHashed,
      includeEncrypted,
    );
  }

  /** Current mappings, for synchronous exact-token restoration of payloads. */
  async mappingSnapshot(): Promise<MappingSnapshot> {
    const state = await this.store.load(this.conversationId);
    return {
      entityMapping: { ...(state?.entityMapping ?? {}) },
      hashMapping: { ...(state?.hashMapping ?? {}) },
      encryptMapping: { ...(state?.encryptMapping ?? {}) },
    };
  }

  /**
   * Run a synchronous transformation over one loaded state, then persist it
   * once. Avoids a load/save round-trip per string in structured payloads.
   */
  async withState<T>(
    callback: (anonymize: (text: string) => string) => T,
    extra: AnonymizeOptions = {},
  ): Promise<T> {
    return this.withStateDetailed((anonymize) => callback(anonymize), extra);
  }

  /**
   * Like {@link withState}, but the callback also receives every entity found
   * during the turn (before the state is persisted). Throwing from the
   * callback - for example on a `block` policy action - leaves the stored
   * conversation untouched.
   *
   * Per-call `extra` options extend the shared ones; list/strategy fields are
   * merged instead of overwritten.
   */
  async withStateDetailed<T>(
    callback: (
      anonymize: (text: string, extra?: AnonymizeOptions) => string,
      entities: DetectedEntity[],
    ) => T,
    extra: AnonymizeOptions = {},
  ): Promise<T> {
    const state =
      (await this.store.load(this.conversationId)) ?? new ConversationState();
    applyPlaceholderNamespace(state, this.placeholderNamespace);
    const entities: DetectedEntity[] = [];
    const anonymize = (
      text: string,
      perCall: AnonymizeOptions = {},
    ): string => {
      const result = anonymizeState({
        engine: this.engine,
        state,
        text,
        policy: this.policy,
        extra: {
          ...extra,
          ...perCall,
          entityTypeAllowList: [
            ...(extra.entityTypeAllowList ?? []),
            ...(perCall.entityTypeAllowList ?? []),
          ],
          entityKeywordAllowList: {
            ...(extra.entityKeywordAllowList ?? {}),
            ...(perCall.entityKeywordAllowList ?? {}),
          },
          strategies: {
            ...(extra.strategies ?? {}),
            ...(perCall.strategies ?? {}),
          },
        },
      });
      entities.push(...result.entities);
      return result.anonymizedText;
    };
    const output = callback(anonymize, entities);
    await this.store.save(this.conversationId, state, this.ttl);
    return output;
  }

  async clear(): Promise<boolean> {
    return this.store.delete(this.conversationId);
  }
}
