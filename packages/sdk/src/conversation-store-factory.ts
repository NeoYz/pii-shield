import { randomBytes } from 'node:crypto';
import { AesGcmCodec } from './codecs';
import {
  AsyncSessionStore,
  AsyncSessionStoreAdapter,
} from './async-session-store';
import { InMemorySessionStore, SqliteSessionStore } from './session-store';
import { PostgresSessionStore } from './postgres-session-store';

export interface ConversationStoreSettings {
  store: AsyncSessionStore;
  namespace: string;
  ttl: number;
}

interface ConfigLike {
  get<T = string>(key: string): T | undefined;
}

/**
 * Build the shared conversation-state store used by the proxy and the
 * OpenAI-compatible gateway: PostgreSQL when configured, otherwise SQLite or
 * memory. Durable stores always receive an encryption codec.
 */
export function createConversationStore(
  config: ConfigLike,
): ConversationStoreSettings {
  const storePath =
    config.get<string>('CONVERSATION_DB_PATH') ?? 'data/conversations.db';
  const codecSecret =
    config.get<string>('PII_VAULT_KEY') ??
    config.get<string>('ENCRYPTION_SECRET') ??
    'change-me-in-production';
  const codec = new AesGcmCodec(codecSecret);
  const postgresUrl =
    config.get<string>('CONVERSATION_DATABASE_URL') ??
    config.get<string>('POSTGRES_URL');

  return {
    store: postgresUrl
      ? new PostgresSessionStore({ connectionString: postgresUrl, codec })
      : new AsyncSessionStoreAdapter(
          storePath === ':memory:'
            ? new InMemorySessionStore(codec)
            : new SqliteSessionStore(storePath, codec),
        ),
    namespace:
      config.get<string>('PLACEHOLDER_NAMESPACE') ??
      randomBytes(8).toString('hex'),
    ttl: Number(config.get<string>('CONVERSATION_TTL_SECONDS') ?? 86_400),
  };
}
