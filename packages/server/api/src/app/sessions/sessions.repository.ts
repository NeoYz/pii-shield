import { Injectable, PayloadTooLargeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';
import { PiiVault } from '../security/pii-vault';
import { TelemetryService } from '../telemetry/telemetry.service';

export interface SessionRecord {
  id: string;
  appId: string;
  anonymizedText: string;
  entityMapping: Record<string, string>;
  hashMapping: Record<string, string>;
  encryptMapping: Record<string, string>;
  createdAt: string;
  expiresAt: number | null;
}

export interface NewSessionRecord {
  appId: string;
  anonymizedText: string;
  entityMapping: Record<string, string>;
  hashMapping: Record<string, string>;
  encryptMapping: Record<string, string>;
  /** Per-request retention cap from policy (never extends the global TTL). */
  ttlSeconds?: number;
}

interface SessionRow {
  id: string;
  appId: string;
  anonymizedText: string;
  entityMapping: string;
  hashMapping: string;
  encryptMapping: string;
  createdAt: string;
  expiresAt: number | null;
}

export const DEFAULT_SESSION_TTL_SECONDS = 86_400;
export const MAX_SESSION_MAPPINGS = 10_000;
export const MAX_SESSION_BYTES = 1_048_576;

/**
 * SQLite-backed store for anonymization sessions.
 *
 * The original request text is deliberately not persisted: restoration only
 * needs the placeholder mappings. Every mapping is encrypted with
 * {@link PiiVault} (AES-256-GCM, per-tenant key, AAD bound to the session id
 * and column) before it touches the database. Rows written by older versions
 * are plaintext; they are re-encrypted in place when read.
 */
@Injectable()
export class SessionsRepository {
  private readonly ttlSeconds: number;
  private readonly maxMappings: number;
  private readonly maxBytes: number;

  constructor(
    private readonly database: DatabaseService,
    config: ConfigService,
    private readonly vault: PiiVault,
    private readonly tenant: TenantService = new TenantService(),
    private readonly telemetry?: TelemetryService,
  ) {
    this.ttlSeconds = positiveInt(
      config.get<string>('SESSION_TTL_SECONDS'),
      DEFAULT_SESSION_TTL_SECONDS,
    );
    this.maxMappings = positiveInt(
      config.get<string>('SESSION_MAX_MAPPINGS'),
      MAX_SESSION_MAPPINGS,
    );
    this.maxBytes = positiveInt(
      config.get<string>('SESSION_MAX_BYTES'),
      MAX_SESSION_BYTES,
    );
  }

  get ttl(): number {
    return this.ttlSeconds;
  }

  save(record: NewSessionRecord): SessionRecord {
    const createdAt = new Date().toISOString();
    const ttl = this.effectiveTtl(record.ttlSeconds);
    const expiresAt = ttl > 0 ? Math.floor(Date.now() / 1000) + ttl : null;
    const id = randomUUID();
    const projectId = this.tenant.projectId;
    this.assertWithinLimits(record);

    const saved: SessionRecord = {
      id,
      appId: record.appId,
      anonymizedText: record.anonymizedText,
      entityMapping: record.entityMapping,
      hashMapping: record.hashMapping,
      encryptMapping: record.encryptMapping,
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
        id,
        appId: saved.appId,
        // Column kept for schema compatibility; original text is never stored.
        originalText: '',
        anonymizedText: this.encryptField(
          saved.anonymizedText,
          projectId,
          id,
          'anonymized_text',
        ),
        entityMapping: this.encryptField(
          JSON.stringify(saved.entityMapping),
          projectId,
          id,
          'entity_mapping',
        ),
        hashMapping: this.encryptField(
          JSON.stringify(saved.hashMapping),
          projectId,
          id,
          'hash_mapping',
        ),
        encryptMapping: this.encryptField(
          JSON.stringify(saved.encryptMapping),
          projectId,
          id,
          'encrypt_mapping',
        ),
        createdAt,
        expiresAt,
        projectId,
      });
    return saved;
  }

  get(id: string): SessionRecord | null {
    const projectId = this.tenant.projectId;
    const row = this.database.db
      .prepare(
        `SELECT id, app_id AS appId, anonymized_text AS anonymizedText,
                entity_mapping AS entityMapping, hash_mapping AS hashMapping,
                encrypt_mapping AS encryptMapping, created_at AS createdAt,
                expires_at AS expiresAt
         FROM sessions WHERE id = ? AND project_id = ?`,
      )
      .get(id, projectId) as SessionRow | undefined;
    if (!row) return null;
    if (
      row.expiresAt !== null &&
      row.expiresAt < Math.floor(Date.now() / 1000)
    ) {
      this.delete(id);
      return null;
    }
    const record: SessionRecord = {
      ...row,
      anonymizedText: this.decryptField(
        row.anonymizedText,
        projectId,
        id,
        'anonymized_text',
      ),
      entityMapping: this.decryptJson(
        row.entityMapping,
        projectId,
        id,
        'entity_mapping',
      ),
      hashMapping: this.decryptJson(
        row.hashMapping,
        projectId,
        id,
        'hash_mapping',
      ),
      encryptMapping: this.decryptJson(
        row.encryptMapping,
        projectId,
        id,
        'encrypt_mapping',
      ),
    };
    this.migrateLegacyRow(row, record, projectId);
    return record;
  }

  delete(id: string): boolean {
    return (
      this.database.db
        .prepare('DELETE FROM sessions WHERE id = ? AND project_id = ?')
        .run(id, this.tenant.projectId).changes > 0
    );
  }

  /** Number of sessions for the current project. */
  count(): number {
    this.prune();
    const row = this.database.db
      .prepare('SELECT COUNT(*) AS count FROM sessions WHERE project_id = ?')
      .get(this.tenant.projectId) as { count: number };
    return row.count;
  }

  /** Remove expired sessions. Safe across projects: expiry is authoritative. */
  prune(): void {
    this.database.db
      .prepare(
        'DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at < ?',
      )
      .run(Math.floor(Date.now() / 1000));
  }

  private effectiveTtl(requested?: number): number {
    const policyTtl =
      requested && Number.isFinite(requested) && requested > 0
        ? Math.floor(requested)
        : undefined;
    if (this.ttlSeconds > 0 && policyTtl !== undefined) {
      return Math.min(this.ttlSeconds, policyTtl);
    }
    return this.ttlSeconds > 0 ? this.ttlSeconds : (policyTtl ?? 0);
  }

  private encryptField(
    plaintext: string,
    projectId: string,
    recordId: string,
    field: string,
  ): string {
    const started = performance.now();
    try {
      return this.vault.encrypt(plaintext, { projectId, recordId, field });
    } finally {
      this.telemetry?.recordVaultOperation(
        'encrypt',
        performance.now() - started,
      );
    }
  }

  private decryptField(
    token: string,
    projectId: string,
    recordId: string,
    field: string,
  ): string {
    const started = performance.now();
    try {
      return this.vault.decrypt(token, { projectId, recordId, field });
    } finally {
      this.telemetry?.recordVaultOperation(
        'decrypt',
        performance.now() - started,
      );
    }
  }

  private decryptJson(
    token: string,
    projectId: string,
    recordId: string,
    field: string,
  ): Record<string, string> {
    return safeJson(this.decryptField(token, projectId, recordId, field), {});
  }

  /** Re-encrypt rows written before the vault was introduced. */
  private migrateLegacyRow(
    row: SessionRow,
    record: SessionRecord,
    projectId: string,
  ): void {
    const fields: Array<[string, string, string]> = [
      ['anonymized_text', row.anonymizedText, record.anonymizedText],
      [
        'entity_mapping',
        row.entityMapping,
        JSON.stringify(record.entityMapping),
      ],
      ['hash_mapping', row.hashMapping, JSON.stringify(record.hashMapping)],
      [
        'encrypt_mapping',
        row.encryptMapping,
        JSON.stringify(record.encryptMapping),
      ],
    ];
    const legacy = fields.filter(
      ([, original]) => !this.vault.isEncrypted(original),
    );
    if (!legacy.length) return;
    this.database.db
      .prepare(
        `UPDATE sessions SET anonymized_text = @anonymizedText,
           entity_mapping = @entityMapping, hash_mapping = @hashMapping,
           encrypt_mapping = @encryptMapping, original_text = ''
         WHERE id = @id AND project_id = @projectId`,
      )
      .run({
        id: record.id,
        projectId,
        anonymizedText: this.encryptField(
          record.anonymizedText,
          projectId,
          record.id,
          'anonymized_text',
        ),
        entityMapping: this.encryptField(
          JSON.stringify(record.entityMapping),
          projectId,
          record.id,
          'entity_mapping',
        ),
        hashMapping: this.encryptField(
          JSON.stringify(record.hashMapping),
          projectId,
          record.id,
          'hash_mapping',
        ),
        encryptMapping: this.encryptField(
          JSON.stringify(record.encryptMapping),
          projectId,
          record.id,
          'encrypt_mapping',
        ),
      });
  }

  private assertWithinLimits(record: NewSessionRecord): void {
    const mappings = [
      record.entityMapping,
      record.hashMapping,
      record.encryptMapping,
    ];
    let count = 0;
    let bytes = Buffer.byteLength(record.anonymizedText, 'utf8');
    for (const mapping of mappings) {
      const entries = Object.entries(mapping ?? {});
      count += entries.length;
      for (const [key, value] of entries) {
        bytes +=
          Buffer.byteLength(key, 'utf8') + Buffer.byteLength(value, 'utf8');
      }
    }
    if (count > this.maxMappings) {
      throw new PayloadTooLargeException(
        `Session contains ${count} mappings (limit ${this.maxMappings}).`,
      );
    }
    if (bytes > this.maxBytes) {
      throw new PayloadTooLargeException(
        `Session payload is ${bytes} bytes (limit ${this.maxBytes}).`,
      );
    }
  }
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function safeJson<T>(raw: string, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
