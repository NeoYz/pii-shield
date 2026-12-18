import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';

export interface SessionRecord {
  id: string;
  appId: string;
  originalText: string;
  anonymizedText: string;
  entityMapping: Record<string, string>;
  hashMapping: Record<string, string>;
  encryptMapping: Record<string, string>;
  createdAt: string;
  expiresAt: number | null;
}

interface SessionRow {
  id: string;
  appId: string;
  originalText: string;
  anonymizedText: string;
  entityMapping: string;
  hashMapping: string;
  encryptMapping: string;
  createdAt: string;
  expiresAt: number | null;
}

/**
 * SQLite-backed store for anonymization sessions. Each `/anonymize_unique`
 * call creates a row keyed by a UUID; the row holds the original PII in clear
 * text, so it is short-lived and protected by a configurable TTL.
 */
@Injectable()
export class SessionsRepository {
  private readonly ttlSeconds: number;

  constructor(
    private readonly database: DatabaseService,
    config: ConfigService,
    private readonly tenant: TenantService = new TenantService(),
  ) {
    this.ttlSeconds = Number(
      config.get<string>('SESSION_TTL_SECONDS') ?? 86400,
    );
  }

  get ttl(): number {
    return this.ttlSeconds;
  }

  save(
    record: Omit<SessionRecord, 'id' | 'createdAt' | 'expiresAt'>,
  ): SessionRecord {
    const createdAt = new Date().toISOString();
    const expiresAt =
      this.ttlSeconds > 0
        ? Math.floor(Date.now() / 1000) + this.ttlSeconds
        : null;
    const saved: SessionRecord = {
      ...record,
      id: randomUUID(),
      createdAt,
      expiresAt,
    };
    this.prune();
    this.database.db
      .prepare(
        `INSERT INTO sessions (id, app_id, original_text, anonymized_text, entity_mapping,
                               hash_mapping, encrypt_mapping, created_at, expires_at, project_id)
         VALUES (@id, @appId, @originalText, @anonymizedText, @entityMapping,
                 @hashMapping, @encryptMapping, @createdAt, @expiresAt, @projectId)`,
      )
      .run({
        id: saved.id,
        appId: saved.appId,
        originalText: saved.originalText,
        anonymizedText: saved.anonymizedText,
        entityMapping: JSON.stringify(saved.entityMapping),
        hashMapping: JSON.stringify(saved.hashMapping),
        encryptMapping: JSON.stringify(saved.encryptMapping),
        createdAt: saved.createdAt,
        expiresAt: saved.expiresAt,
        projectId: this.tenant.projectId,
      });
    return saved;
  }

  get(id: string): SessionRecord | null {
    const row = this.database.db
      .prepare(
        `SELECT id, app_id AS appId, original_text AS originalText,
                anonymized_text AS anonymizedText, entity_mapping AS entityMapping,
                hash_mapping AS hashMapping, encrypt_mapping AS encryptMapping,
                created_at AS createdAt, expires_at AS expiresAt
         FROM sessions WHERE id = ? AND project_id = ?`,
      )
      .get(id, this.tenant.projectId) as SessionRow | undefined;
    if (!row) return null;
    if (
      row.expiresAt !== null &&
      row.expiresAt < Math.floor(Date.now() / 1000)
    ) {
      this.delete(id);
      return null;
    }
    return {
      ...row,
      entityMapping: safeJson(row.entityMapping, {}),
      hashMapping: safeJson(row.hashMapping, {}),
      encryptMapping: safeJson(row.encryptMapping, {}),
    };
  }

  delete(id: string): boolean {
    return (
      this.database.db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
        .changes > 0
    );
  }

  count(): number {
    this.prune();
    const row = this.database.db
      .prepare('SELECT COUNT(*) AS count FROM sessions')
      .get() as {
      count: number;
    };
    return row.count;
  }

  prune(): void {
    this.database.db
      .prepare(
        'DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at < ?',
      )
      .run(Math.floor(Date.now() / 1000));
  }
}

function safeJson<T>(raw: string, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
