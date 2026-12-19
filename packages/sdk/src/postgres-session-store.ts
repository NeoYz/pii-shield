import { Pool } from 'pg';
import { ValueCodec } from './codecs';
import { AsyncSessionStore } from './async-session-store';
import { ConversationState } from './session-store';
import { SessionStoreError } from './errors';

export interface PostgresSessionStoreOptions {
  connectionString: string;
  /** Required: conversation state holds reversible PII. */
  codec: ValueCodec;
  /** Table name (identifier only, default `pii_conversations`). */
  table?: string;
  maxConnections?: number;
  ssl?: boolean;
  statementTimeoutMs?: number;
}

interface Migration {
  id: string;
  up: (table: string) => string;
}

/**
 * Versioned schema for the conversation store. Applied under a PostgreSQL
 * advisory lock so concurrent API instances cannot race the DDL.
 */
const MIGRATIONS: Migration[] = [
  {
    id: '0001-conversations',
    up: (table) => `
      CREATE TABLE IF NOT EXISTS ${table} (
        conversation_id TEXT PRIMARY KEY,
        state           TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        expires_at      BIGINT
      )`,
  },
  {
    id: '0002-expires-index',
    up: (table) =>
      `CREATE INDEX IF NOT EXISTS ${table}_expires_idx ON ${table}(expires_at)`,
  },
];

const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * PostgreSQL-backed conversation state for multi-instance gateways.
 *
 * - State is encrypted by the supplied codec before it leaves the process.
 * - Expiry is enforced on read and pruned on write.
 * - Writes use optimistic concurrency (`updated_at`) so two turns cannot
 *   silently overwrite each other.
 * - Schema changes are versioned in `<table>_migrations`.
 */
export class PostgresSessionStore implements AsyncSessionStore {
  private readonly pool: Pool;
  private readonly table: string;
  private readonly migrationsTable: string;
  private schemaReady?: Promise<void>;

  constructor(private readonly options: PostgresSessionStoreOptions) {
    if (!options.codec) {
      throw new SessionStoreError(
        'PostgresSessionStore requires a ValueCodec to protect PII at rest.',
      );
    }
    this.table = options.table ?? 'pii_conversations';
    if (!IDENTIFIER.test(this.table)) {
      throw new SessionStoreError(
        `Invalid conversation table name '${this.table}'.`,
      );
    }
    this.migrationsTable = `${this.table}_migrations`;
    this.pool = new Pool({
      connectionString: options.connectionString,
      max: options.maxConnections ?? 10,
      ssl: options.ssl ? { rejectUnauthorized: true } : undefined,
      application_name: 'pii-shield',
      statement_timeout: options.statementTimeoutMs ?? 15_000,
    });
  }

  private get codec(): ValueCodec {
    return this.options.codec;
  }

  async load(conversationId: string): Promise<ConversationState | null> {
    await this.ensureSchema();
    const { rows } = await this.pool.query<{
      state: string;
      expiresAt: string | null;
    }>(
      `SELECT state, expires_at AS "expiresAt" FROM ${this.table} WHERE conversation_id = $1`,
      [conversationId],
    );
    const row = rows[0];
    if (!row) return null;
    if (
      row.expiresAt !== null &&
      Number(row.expiresAt) <= Math.floor(Date.now() / 1000)
    ) {
      await this.pool.query(
        `DELETE FROM ${this.table} WHERE conversation_id = $1`,
        [conversationId],
      );
      return null;
    }
    try {
      return ConversationState.fromDict(
        JSON.parse(this.codec.decode(row.state)) as Record<string, unknown>,
      );
    } catch (cause) {
      throw new SessionStoreError(
        `Failed to load conversation '${conversationId}': ${String(cause)}`,
      );
    }
  }

  async save(
    conversationId: string,
    state: ConversationState,
    ttl?: number | null,
  ): Promise<void> {
    await this.ensureSchema();
    const expectedUpdatedAt = state.updatedAt;
    const nextTimestamp = Math.max(
      Date.now(),
      Date.parse(expectedUpdatedAt) + 1 || 0,
    );
    state.updatedAt = new Date(nextTimestamp).toISOString();
    const raw = this.codec.encode(JSON.stringify(state.toDict()));
    const nowSeconds = Math.floor(Date.now() / 1000);
    const expiresAt = ttl && ttl > 0 ? nowSeconds + ttl : null;

    const result = await this.pool.query(
      `INSERT INTO ${this.table} (conversation_id, state, updated_at, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (conversation_id) DO UPDATE SET
         state = EXCLUDED.state,
         updated_at = EXCLUDED.updated_at,
         expires_at = EXCLUDED.expires_at
       WHERE ${this.table}.updated_at = $5`,
      [conversationId, raw, state.updatedAt, expiresAt, expectedUpdatedAt],
    );
    if (result.rowCount === 0) {
      throw new SessionStoreError(
        `Concurrent update detected for conversation '${conversationId}'.`,
      );
    }
    await this.pool.query(
      `DELETE FROM ${this.table} WHERE expires_at IS NOT NULL AND expires_at < $1`,
      [nowSeconds],
    );
  }

  async delete(conversationId: string): Promise<boolean> {
    await this.ensureSchema();
    const result = await this.pool.query(
      `DELETE FROM ${this.table} WHERE conversation_id = $1`,
      [conversationId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async ping(): Promise<boolean> {
    await this.pool.query('SELECT 1');
    return true;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private ensureSchema(): Promise<void> {
    if (!this.schemaReady) {
      this.schemaReady = this.applyMigrations().catch((cause) => {
        this.schemaReady = undefined;
        throw cause;
      });
    }
    return this.schemaReady;
  }

  private async applyMigrations(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `pii-shield:${this.table}`,
      ]);
      await client.query(
        `CREATE TABLE IF NOT EXISTS ${this.migrationsTable} (
           id TEXT PRIMARY KEY,
           applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
         )`,
      );
      for (const migration of MIGRATIONS) {
        const applied = await client.query(
          `SELECT 1 FROM ${this.migrationsTable} WHERE id = $1`,
          [migration.id],
        );
        if (applied.rowCount) continue;
        await client.query(migration.up(this.table));
        await client.query(
          `INSERT INTO ${this.migrationsTable} (id) VALUES ($1)`,
          [migration.id],
        );
      }
      await client.query('COMMIT');
    } catch (cause) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw cause;
    } finally {
      client.release();
    }
  }
}
