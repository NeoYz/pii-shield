import {
  Injectable,
  Logger,
  OnModuleInit,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';
import { PiiVault } from '../security/pii-vault';
import { TelemetryService } from '../telemetry/telemetry.service';

export interface SessionRecord {
  id: string;
  appId: string;
  /** Authenticated principal that created the session (null for legacy rows). */
  ownerId: string | null;
  anonymizedText: string;
  entityMapping: Record<string, string>;
  hashMapping: Record<string, string>;
  encryptMapping: Record<string, string>;
  createdAt: string;
  expiresAt: number | null;
}

export interface NewSessionRecord {
  appId: string;
  /** Defaults to `anonymous` (open mode / internal callers). */
  ownerId?: string;
  anonymizedText: string;
  entityMapping: Record<string, string>;
  hashMapping: Record<string, string>;
  encryptMapping: Record<string, string>;
  /** Per-request retention cap from policy (never extends the global TTL). */
  ttlSeconds?: number;
}

/**
 * Authorization for one session operation.
 *
 * `ownerId` is compared with the stored owner. `manage` is an explicit
 * role-based grant (project admin/owner or platform admin) and is the only
 * way to reach a record owned by someone else - possession of the id alone
 * is never enough.
 */
export interface SessionAccess {
  ownerId?: string;
  manage?: boolean;
}

export interface LegacyVerification {
  totalRows: number;
  /** Rows with at least one column that is still plaintext. */
  plaintextRows: number;
  plaintextColumns: number;
  /** Rows still carrying the legacy original request text. */
  originalTextRows: number;
  /** Versioned ciphertext whose key id is not in the current key ring. */
  unknownKeyRows: number;
  /** Rows without an owner (quarantined until a manager migrates/claims them). */
  unownedRows: number;
  expiredRows: number;
}

export interface LegacyMigrationReport extends LegacyVerification {
  dryRun: boolean;
  migratedRows: number;
  rotatedRows: number;
  removedExpiredRows: number;
  failedRows: number;
}

interface SessionRow {
  id: string;
  appId: string;
  ownerId: string | null;
  anonymizedText: string;
  entityMapping: string;
  hashMapping: string;
  encryptMapping: string;
  originalText: string;
  createdAt: string;
  expiresAt: number | null;
  projectId: string;
}

interface RawSessionRow {
  rowid: number;
  id: string;
  appId: string;
  ownerId: string | null;
  anonymizedText: string;
  entityMapping: string;
  hashMapping: string;
  encryptMapping: string;
  originalText: string;
  createdAt: string;
  expiresAt: number | null;
  projectId: string;
}

export const DEFAULT_SESSION_TTL_SECONDS = 86_400;
export const MAX_SESSION_MAPPINGS = 10_000;
export const MAX_SESSION_BYTES = 1_048_576;
const MIGRATION_BATCH_SIZE = 200;

/**
 * SQLite-backed store for anonymization sessions.
 *
 * The original request text is deliberately not persisted: restoration only
 * needs the placeholder mappings. Every mapping is encrypted with
 * {@link PiiVault} (AES-256-GCM, per-tenant key, AAD bound to the session id
 * and column) before it touches the database. Rows written by older versions
 * are plaintext or use an older key id; {@link migrateLegacy} converts them
 * explicitly (dry-run first), and reads never hand a row to an unauthorized
 * caller.
 */
@Injectable()
export class SessionsRepository implements OnModuleInit {
  private readonly logger = new Logger(SessionsRepository.name);
  private readonly ttlSeconds: number;
  private readonly maxMappings: number;
  private readonly maxBytes: number;
  private readonly production: boolean;
  private readonly allowUnmigrated: boolean;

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
    this.production = config.get<string>('PII_SHIELD_ENV') === 'production';
    this.allowUnmigrated =
      config.get<string>('SESSION_ALLOW_UNMIGRATED_LEGACY') === 'true';
  }

  /**
   * Fail closed in production when reversible data still sits in legacy
   * plaintext (or cannot be decrypted with the configured key ring).
   * Operators must run `bun run migrate:sessions` first; the override exists
   * only for an approved maintenance window.
   */
  onModuleInit(): void {
    const verification = this.verifyLegacy();
    if (
      verification.plaintextRows === 0 &&
      verification.unknownKeyRows === 0 &&
      verification.originalTextRows === 0
    ) {
      if (verification.unownedRows > 0) {
        this.logger.warn(
          `${verification.unownedRows} session row(s) have no owner and are quarantined to project managers until they expire.`,
        );
      }
      return;
    }
    const summary =
      `${verification.plaintextRows} plaintext row(s), ` +
      `${verification.originalTextRows} row(s) with original text, ` +
      `${verification.unknownKeyRows} row(s) with an unknown key id`;
    if (this.production && !this.allowUnmigrated) {
      throw new Error(
        `Legacy session data is not migrated (${summary}). ` +
          'Run `bun run migrate:sessions -- --dry-run`, then the real migration. ' +
          'Set SESSION_ALLOW_UNMIGRATED_LEGACY=true only for an approved maintenance window.',
      );
    }
    this.logger.warn(
      `Legacy session data detected (${summary}). Run \`bun run migrate:sessions\`.`,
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
    const ownerId = record.ownerId?.trim() || 'anonymous';
    this.assertWithinLimits(record);

    const saved: SessionRecord = {
      id,
      appId: record.appId,
      ownerId,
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
        `INSERT INTO sessions (id, app_id, owner_id, original_text, anonymized_text, entity_mapping,
                               hash_mapping, encrypt_mapping, created_at, expires_at, project_id)
         VALUES (@id, @appId, @ownerId, @originalText, @anonymizedText, @entityMapping,
                 @hashMapping, @encryptMapping, @createdAt, @expiresAt, @projectId)`,
      )
      .run({
        id,
        appId: saved.appId,
        ownerId,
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

  /**
   * Load a session. Returns null both when it does not exist (or expired) and
   * when the caller is not authorized, so ids cannot be probed.
   */
  get(
    id: string,
    access: SessionAccess = { ownerId: 'anonymous' },
  ): SessionRecord | null {
    const projectId = this.tenant.projectId;
    const row = this.database.db
      .prepare(
        `SELECT id, app_id AS appId, owner_id AS ownerId,
                anonymized_text AS anonymizedText,
                entity_mapping AS entityMapping, hash_mapping AS hashMapping,
                encrypt_mapping AS encryptMapping, original_text AS originalText,
                created_at AS createdAt, expires_at AS expiresAt,
                project_id AS projectId
         FROM sessions WHERE id = ? AND project_id = ?`,
      )
      .get(id, projectId) as SessionRow | undefined;
    if (!row) return null;
    if (!this.mayAccess(row, access)) return null;
    if (
      row.expiresAt !== null &&
      row.expiresAt < Math.floor(Date.now() / 1000)
    ) {
      this.delete(id, access);
      return null;
    }
    const record: SessionRecord = {
      id: row.id,
      appId: row.appId,
      ownerId: row.ownerId,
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
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    };
    this.migrateRowOnRead(row, record, projectId);
    return record;
  }

  delete(
    id: string,
    access: SessionAccess = { ownerId: 'anonymous' },
  ): boolean {
    const projectId = this.tenant.projectId;
    const row = this.database.db
      .prepare(
        'SELECT id, owner_id AS ownerId FROM sessions WHERE id = ? AND project_id = ?',
      )
      .get(id, projectId) as { id: string; ownerId: string | null } | undefined;
    if (!row || !this.mayAccess(row, access)) return false;
    return (
      this.database.db
        .prepare('DELETE FROM sessions WHERE id = ? AND project_id = ?')
        .run(id, projectId).changes > 0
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

  /**
   * Inspect storage for legacy plaintext without ever returning a value.
   * Safe to run against a live database.
   */
  verifyLegacy(): LegacyVerification {
    const rows = this.rawRows();
    const now = Math.floor(Date.now() / 1000);
    const result: LegacyVerification = {
      totalRows: rows.length,
      plaintextRows: 0,
      plaintextColumns: 0,
      originalTextRows: 0,
      unknownKeyRows: 0,
      unownedRows: 0,
      expiredRows: 0,
    };
    for (const row of rows) {
      if (row.expiresAt !== null && row.expiresAt < now)
        result.expiredRows += 1;
      if (!row.ownerId) result.unownedRows += 1;
      if (row.originalText) result.originalTextRows += 1;
      let plaintext = 0;
      let unknown = false;
      for (const column of sessionColumns(row)) {
        if (!this.vault.isEncrypted(column)) {
          plaintext += 1;
          continue;
        }
        const keyId = this.vault.keyIdOfToken(column);
        if (!keyId || !this.vault.hasKeyId(keyId)) unknown = true;
      }
      if (plaintext) {
        result.plaintextRows += 1;
        result.plaintextColumns += plaintext;
      }
      if (unknown) result.unknownKeyRows += 1;
    }
    return result;
  }

  /**
   * Explicit, resumable and idempotent migration of legacy session rows:
   *
   * - plaintext columns are re-encrypted with the current vault key;
   * - ciphertext from an old key id is decrypted (key ring) and re-encrypted;
   * - the legacy original request text is destroyed;
   * - expired rows are removed;
   * - rows with an unknown key id or broken ciphertext are left untouched and
   *   reported (never destroyed) so an operator can restore the key first.
   *
   * Each batch is committed in one transaction, so an interruption leaves
   * every row either fully migrated or untouched; running it again resumes.
   * With `dryRun` nothing is written.
   */
  migrateLegacy(
    options: { dryRun?: boolean; batchSize?: number } = {},
  ): LegacyMigrationReport {
    const dryRun = options.dryRun === true;
    const batchSize = Math.max(1, options.batchSize ?? MIGRATION_BATCH_SIZE);
    const now = Math.floor(Date.now() / 1000);
    const report: LegacyMigrationReport = {
      ...this.verifyLegacy(),
      dryRun,
      migratedRows: 0,
      rotatedRows: 0,
      removedExpiredRows: 0,
      failedRows: 0,
    };

    let cursor = 0;
    while (true) {
      const batch = this.rawRows(batchSize, cursor);
      if (!batch.length) break;
      cursor = batch[batch.length - 1].rowid;
      for (const row of batch) {
        if (row.expiresAt !== null && row.expiresAt < now) {
          report.removedExpiredRows += 1;
          if (!dryRun) {
            this.database.db
              .prepare('DELETE FROM sessions WHERE rowid = ?')
              .run(row.rowid);
          }
          continue;
        }
        try {
          const outcome = this.migrateRawRow(row, dryRun);
          if (outcome === 'migrated') report.migratedRows += 1;
          if (outcome === 'rotated') report.rotatedRows += 1;
        } catch (cause) {
          report.failedRows += 1;
          this.logger.error(
            `Session ${row.id} could not be migrated: ${(cause as Error).message}`,
          );
        }
      }
    }

    const after = this.verifyLegacy();
    return {
      ...report,
      totalRows: after.totalRows,
      plaintextRows: after.plaintextRows,
      plaintextColumns: after.plaintextColumns,
      originalTextRows: after.originalTextRows,
      unknownKeyRows: after.unknownKeyRows,
      unownedRows: after.unownedRows,
      expiredRows: after.expiredRows,
    };
  }

  private migrateRawRow(
    row: RawSessionRow,
    dryRun: boolean,
  ): 'migrated' | 'rotated' | 'none' {
    const projectId = row.projectId;
    const fields: Array<[string, string]> = [
      ['anonymized_text', row.anonymizedText],
      ['entity_mapping', row.entityMapping],
      ['hash_mapping', row.hashMapping],
      ['encrypt_mapping', row.encryptMapping],
    ];
    let plaintext = false;
    let oldKey = false;
    const updates: Record<string, string> = {};
    for (const [field, token] of fields) {
      if (!this.vault.isEncrypted(token)) {
        plaintext = true;
        updates[field] = this.vault.encrypt(token, {
          projectId,
          recordId: row.id,
          field,
        });
        continue;
      }
      const keyId = this.vault.keyIdOfToken(token);
      if (!keyId || !this.vault.hasKeyId(keyId)) {
        throw new Error(`unknown vault key id '${keyId ?? 'none'}'`);
      }
      if (keyId !== this.vault.keyId) {
        oldKey = true;
        const value = this.vault.decrypt(token, {
          projectId,
          recordId: row.id,
          field,
        });
        updates[field] = this.vault.encrypt(value, {
          projectId,
          recordId: row.id,
          field,
        });
      }
    }
    const clearOriginal = row.originalText !== '';
    if (!plaintext && !oldKey && !clearOriginal) return 'none';
    if (!dryRun) {
      this.database.db
        .prepare(
          `UPDATE sessions SET
             anonymized_text = @anonymized_text,
             entity_mapping = @entity_mapping,
             hash_mapping = @hash_mapping,
             encrypt_mapping = @encrypt_mapping,
             original_text = ''
           WHERE rowid = @rowid`,
        )
        .run({
          rowid: row.rowid,
          anonymized_text: updates.anonymized_text ?? row.anonymizedText,
          entity_mapping: updates.entity_mapping ?? row.entityMapping,
          hash_mapping: updates.hash_mapping ?? row.hashMapping,
          encrypt_mapping: updates.encrypt_mapping ?? row.encryptMapping,
        });
    }
    return plaintext ? 'migrated' : 'rotated';
  }

  private mayAccess(
    row: { ownerId: string | null },
    access: SessionAccess,
  ): boolean {
    if (access.manage) return true;
    const caller = access.ownerId?.trim();
    if (!caller) return false;
    // Legacy rows have no owner: only explicit managers may touch them.
    return row.ownerId !== null && row.ownerId === caller;
  }

  private rawRows(limit?: number, afterRowId = 0): RawSessionRow[] {
    const sql = `SELECT rowid, id, app_id AS appId, owner_id AS ownerId,
        anonymized_text AS anonymizedText, entity_mapping AS entityMapping,
        hash_mapping AS hashMapping, encrypt_mapping AS encryptMapping,
        original_text AS originalText, created_at AS createdAt,
        expires_at AS expiresAt, project_id AS projectId
      FROM sessions WHERE rowid > ? ORDER BY rowid`;
    const statement = this.database.db.prepare(limit ? `${sql} LIMIT ?` : sql);
    return (
      limit ? statement.all(afterRowId, limit) : statement.all(afterRowId)
    ) as RawSessionRow[];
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

  /** Opportunistic re-encryption of one row after an authorized read. */
  private migrateRowOnRead(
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
    const clearOriginal = row.originalText !== '';
    if (!legacy.length && !clearOriginal) return;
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
        anonymizedText: legacy.some(([field]) => field === 'anonymized_text')
          ? this.encryptField(
              record.anonymizedText,
              projectId,
              record.id,
              'anonymized_text',
            )
          : row.anonymizedText,
        entityMapping: legacy.some(([field]) => field === 'entity_mapping')
          ? this.encryptField(
              JSON.stringify(record.entityMapping),
              projectId,
              record.id,
              'entity_mapping',
            )
          : row.entityMapping,
        hashMapping: legacy.some(([field]) => field === 'hash_mapping')
          ? this.encryptField(
              JSON.stringify(record.hashMapping),
              projectId,
              record.id,
              'hash_mapping',
            )
          : row.hashMapping,
        encryptMapping: legacy.some(([field]) => field === 'encrypt_mapping')
          ? this.encryptField(
              JSON.stringify(record.encryptMapping),
              projectId,
              record.id,
              'encrypt_mapping',
            )
          : row.encryptMapping,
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

function sessionColumns(
  row: Pick<
    RawSessionRow,
    'anonymizedText' | 'entityMapping' | 'hashMapping' | 'encryptMapping'
  >,
): string[] {
  return [
    row.anonymizedText,
    row.entityMapping,
    row.hashMapping,
    row.encryptMapping,
  ];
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
