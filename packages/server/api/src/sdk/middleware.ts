import { PiiEngine } from '../app/pii/engine/engine';
import { createDefaultRecognizers } from '../app/pii/recognizers';
import { AnonymizeResult } from '../app/pii/engine/types';
import { AnonymizationPolicy } from './policy';
import { ConversationAnonymizer } from './conversation';
import { InMemorySessionStore, SessionStore } from './session-store';
import { StreamingDeanonymizer } from './streaming';

export interface PiiMiddlewareOptions {
  engine?: PiiEngine;
  store?: SessionStore;
  policy?: AnonymizationPolicy;
  ttl?: number;
}

/**
 * Process-wide facade for conversation-aware anonymize/de-anonymize.
 *
 * Create one per process and reuse it; turns of the same conversation should
 * be processed sequentially.
 */
export class PiiMiddleware {
  readonly engine: PiiEngine;
  readonly store: SessionStore;
  readonly policy: AnonymizationPolicy;
  private readonly ttl?: number;

  constructor(options: PiiMiddlewareOptions = {}) {
    this.engine = options.engine ?? new PiiEngine(createDefaultRecognizers());
    this.store = options.store ?? new InMemorySessionStore();
    this.policy = options.policy ?? new AnonymizationPolicy();
    this.ttl = options.ttl;
  }

  conversation(conversationId: string): ConversationAnonymizer {
    return new ConversationAnonymizer(
      this.engine,
      conversationId,
      this.store,
      this.policy,
      this.ttl,
    );
  }

  anonymize(conversationId: string, text: string): AnonymizeResult {
    return this.conversation(conversationId).anonymize(text);
  }

  deanonymize(
    conversationId: string,
    text: string,
    includeHashed = false,
    includeEncrypted = true,
  ): string {
    return this.conversation(conversationId).deanonymize(
      text,
      includeHashed,
      includeEncrypted,
    );
  }

  streamingDeanonymizer(
    conversationId: string,
    includeHashed = false,
    includeEncrypted = true,
  ): StreamingDeanonymizer {
    return this.conversation(conversationId).streamingDeanonymizer(
      includeHashed,
      includeEncrypted,
    );
  }

  clear(conversationId: string): boolean {
    return this.store.delete(conversationId);
  }

  async anonymizeAsync(
    conversationId: string,
    text: string,
  ): Promise<AnonymizeResult> {
    return this.anonymize(conversationId, text);
  }

  async deanonymizeAsync(
    conversationId: string,
    text: string,
    includeHashed = false,
    includeEncrypted = true,
  ): Promise<string> {
    return this.deanonymize(
      conversationId,
      text,
      includeHashed,
      includeEncrypted,
    );
  }
}
