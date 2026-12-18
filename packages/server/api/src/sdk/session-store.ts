import Database from 'better-sqlite3';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { ValueCodec } from './codecs';
import { SessionStoreError } from './errors';

const now = () => new Date().toISOString();

/**
 * Accumulated anonymization state for one conversation.
 *
 * Holds the original PII in plaintext; treat any backing store as a
 * PII vault (short TTLs, encryption at rest, network isolation).
 */
export class ConversationState {
  entityMapping: Record<string, string> = {};
  hashMapping: Record<string, string> = {};
  encryptMapping: Record<string, string> = {};
  /** `${entityType}\u0000${value}` → placeholder */
  valueToPlaceholder = new Map<string, string>();
  typeCounters: Record<string, number> = {};
  fakeCounter = 0;
  createdAt = now();
  updatedAt = now();

  toDict(): Record<string, unknown> {
    return {
      entity_mapping: { ...this.entityMapping },
      hash_mapping: { ...this.hashMapping },
      encrypt_mapping: { ...this.encryptMapping },
      value_to_placeholder: [...this.valueToPlaceholder.entries()].map(
        ([key, placeholder]) => {
          const [entityType, value] = key.split('\u0000');
          return [entityType, value, placeholder];
        },
      ),
      type_counters: { ...this.typeCounters },
      fake_counter: this.fakeCounter,
      created_at: this.createdAt,
      updated_at: this.updatedAt,
    };
  }

  static fromDict(data: Record<string, unknown>): ConversationState {
    const state = new ConversationState();
    state.entityMapping = {
      ...((data.entity_mapping as Record<string, string>) ?? {}),
    };
    state.hashMapping = {
      ...((data.hash_mapping as Record<string, string>) ?? {}),
    };
    state.encryptMapping = {
      ...((data.encrypt_mapping as Record<string, string>) ?? {}),
    };
    for (const row of (data.value_to_placeholder as Array<
      [string, string, string]
    >) ?? []) {
      state.valueToPlaceholder.set(`${row[0]}\u0000${row[1]}`, row[2]);
    }
    state.typeCounters = {
      ...((data.type_counters as Record<string, number>) ?? {}),
    };
    state.fakeCounter = Number(data.fake_counter ?? 0);
    state.createdAt = String(data.created_at ?? now());
    state.updatedAt = String(data.updated_at ?? now());
    return state;
  }
}

export interface SessionStore {
  load(conversationId: string): ConversationState | null;
  save(
    conversationId: string,
    state: ConversationState,
    ttl?: number | null,
  ): void;
  delete(conversationId: string): boolean;
}

/** Dict-backed store for single-process use, tests and notebooks. */
export class InMemorySessionStore implements SessionStore {
  private readonly store = new Map<
    string,
    { raw: string; expiresAt: number | null }
  >();

  constructor(private readonly codec?: ValueCodec) {}

  load(conversationId: string): ConversationState | null {
    const entry = this.store.get(conversationId);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() / 1000 > entry.expiresAt) {
      this.store.delete(conversationId);
      return null;
    }
    return this.decode(conversationId, entry.raw);
  }

  save(
    conversationId: string,
    state: ConversationState,
    ttl?: number | null,
  ): void {
    state.updatedAt = now();
    const raw = this.encode(conversationId, state);
    const expiresAt = ttl && ttl > 0 ? Date.now() / 1000 + ttl : null;
    this.store.set(conversationId, { raw, expiresAt });
  }

  delete(conversationId: string): boolean {
    return this.store.delete(conversationId);
  }

  get size(): number {
    return this.store.size;
  }

  private encode(conversationId: string, state: ConversationState): string {
    try {
      const blob = JSON.stringify(state.toDict());
      return this.codec ? this.codec.encode(blob) : blob;
    } catch (cause) {
      throw new SessionStoreError(
        `Failed to encode session state for '${conversationId}': ${String(cause)}`,
      );
    }
  }

  private decode(conversationId: string, raw: string): ConversationState {
    try {
      const blob = this.codec ? this.codec.decode(raw) : raw;
      return ConversationState.fromDict(
        JSON.parse(blob) as Record<string, unknown>,
      );
    } catch (cause) {
      throw new SessionStoreError(
        `Failed to decode session state for '${conversationId}': ${String(cause)}`,
      );
    }
  }
}

/** SQLite-backed session store that survives restarts. */
export class SqliteSessionStore implements SessionStore {
  private readonly db: Database.Database;

  constructor(
    dbPath = 'pii_sessions.db',
    private readonly codec?: ValueCodec,
  ) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        conversation_id TEXT PRIMARY KEY,
        state           TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        expires_at      REAL
      )
    `);
  }

  load(conversationId: string): ConversationState | null {
    try {
      const row = this.db
        .prepare(
          'SELECT state, expires_at AS expiresAt FROM conversations WHERE conversation_id = ?',
        )
        .get(conversationId) as
        { state: string; expiresAt: number | null } | undefined;
      if (!row) return null;
      if (row.expiresAt !== null && Date.now() / 1000 > row.expiresAt) {
        this.db
          .prepare('DELETE FROM conversations WHERE conversation_id = ?')
          .run(conversationId);
        return null;
      }
      const blob = this.codec ? this.codec.decode(row.state) : row.state;
      return ConversationState.fromDict(
        JSON.parse(blob) as Record<string, unknown>,
      );
    } catch (cause) {
      throw new SessionStoreError(
        `Failed to load session state for '${conversationId}': ${String(cause)}`,
      );
    }
  }

  save(
    conversationId: string,
    state: ConversationState,
    ttl?: number | null,
  ): void {
    state.updatedAt = now();
    try {
      const blob = JSON.stringify(state.toDict());
      const raw = this.codec ? this.codec.encode(blob) : blob;
      const expiresAt = ttl && ttl > 0 ? Date.now() / 1000 + ttl : null;
      this.db
        .prepare(
          `INSERT OR REPLACE INTO conversations (conversation_id, state, updated_at, expires_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(conversationId, raw, state.updatedAt, expiresAt);
    } catch (cause) {
      throw new SessionStoreError(
        `Failed to save session state for '${conversationId}': ${String(cause)}`,
      );
    }
  }

  delete(conversationId: string): boolean {
    try {
      return (
        this.db
          .prepare('DELETE FROM conversations WHERE conversation_id = ?')
          .run(conversationId).changes > 0
      );
    } catch (cause) {
      throw new SessionStoreError(
        `Failed to delete session state for '${conversationId}': ${String(cause)}`,
      );
    }
  }

  close(): void {
    this.db.close();
  }
}
