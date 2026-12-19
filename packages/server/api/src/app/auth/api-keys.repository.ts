import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';

export type ApiKeyRole = 'user' | 'admin' | 'platform-admin';

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  role: ApiKeyRole;
  /** When set, the key may only act for this application. */
  appId: string | null;
  /** Unix seconds; null = no expiry. */
  expiresAt: number | null;
  /** `['*']` = full role access; otherwise deny-by-default endpoint scopes. */
  scopes: string[];
  /** Tenant the key belongs to (set for application-scoped credentials). */
  projectId: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

interface ApiKeyRow extends Omit<ApiKeyRecord, 'scopes'> {
  keyHash: string;
  scopes: string;
}

const SELECT_API_KEY = `
  SELECT id, name, prefix, role, key_hash AS keyHash, app_id AS appId,
         expires_at AS expiresAt, scopes, project_id AS projectId,
         created_at AS createdAt, last_used_at AS lastUsedAt,
         revoked_at AS revokedAt
  FROM api_keys`;

@Injectable()
export class ApiKeysRepository {
  constructor(private readonly database: DatabaseService) {}

  count(): number {
    const row = this.database.db
      .prepare('SELECT COUNT(*) AS count FROM api_keys')
      .get() as {
      count: number;
    };
    return row.count;
  }

  list(): ApiKeyRecord[] {
    return (
      this.database.db
        .prepare(`${SELECT_API_KEY} ORDER BY created_at ASC`)
        .all() as ApiKeyRow[]
    ).map(toRecord);
  }

  findActiveByHash(keyHash: string, nowSeconds: number): ApiKeyRecord | null {
    const row = this.database.db
      .prepare(
        `${SELECT_API_KEY}
         WHERE key_hash = ? AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)`,
      )
      .get(keyHash, nowSeconds) as ApiKeyRow | undefined;
    return row ? toRecord(row) : null;
  }

  create(input: {
    name: string;
    keyHash: string;
    prefix: string;
    role: ApiKeyRole;
    appId?: string | null;
    expiresAt?: number | null;
    scopes?: string[];
    projectId?: string | null;
  }): ApiKeyRecord {
    const record: ApiKeyRecord = {
      id: randomUUID(),
      name: input.name,
      prefix: input.prefix,
      role: input.role,
      appId: input.appId ?? null,
      expiresAt: input.expiresAt ?? null,
      scopes: input.scopes?.length ? [...input.scopes] : ['*'],
      projectId: input.projectId ?? null,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revokedAt: null,
    };
    this.database.db
      .prepare(
        `INSERT INTO api_keys
           (id, name, key_hash, prefix, role, app_id, expires_at, scopes,
            project_id, created_at)
         VALUES (@id, @name, @keyHash, @prefix, @role, @appId, @expiresAt, @scopes,
                 @projectId, @createdAt)`,
      )
      .run({
        ...record,
        keyHash: input.keyHash,
        scopes: JSON.stringify(record.scopes),
      });
    return record;
  }

  touch(id: string): void {
    this.database.db
      .prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
  }

  findById(id: string): ApiKeyRecord | null {
    const row = this.database.db
      .prepare(`${SELECT_API_KEY} WHERE id = ?`)
      .get(id) as ApiKeyRow | undefined;
    return row ? toRecord(row) : null;
  }

  /** Shorten a key's lifetime (rotation grace period). */
  expire(id: string, atSeconds: number): boolean {
    return (
      this.database.db
        .prepare(
          `UPDATE api_keys SET expires_at = ?
           WHERE id = ? AND revoked_at IS NULL
             AND (expires_at IS NULL OR expires_at > ?)`,
        )
        .run(atSeconds, id, atSeconds).changes > 0
    );
  }

  revoke(id: string): boolean {
    return (
      this.database.db
        .prepare(
          'UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
        )
        .run(new Date().toISOString(), id).changes > 0
    );
  }
}

function toRecord(row: ApiKeyRow): ApiKeyRecord {
  const { keyHash: _keyHash, scopes, ...record } = row;
  return { ...record, scopes: parseScopes(scopes) };
}

function parseScopes(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : ['*'];
  } catch {
    return ['*'];
  }
}
