import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';

export type ApiKeyRole = 'user' | 'admin' | 'platform-admin';

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  role: ApiKeyRole;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

interface ApiKeyRow extends ApiKeyRecord {
  keyHash: string;
}

const SELECT_API_KEY = `
  SELECT id, name, prefix, role, key_hash AS keyHash,
         created_at AS createdAt, last_used_at AS lastUsedAt, revoked_at AS revokedAt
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

  findActiveByHash(keyHash: string): ApiKeyRecord | null {
    const row = this.database.db
      .prepare(`${SELECT_API_KEY} WHERE key_hash = ? AND revoked_at IS NULL`)
      .get(keyHash) as ApiKeyRow | undefined;
    return row ? toRecord(row) : null;
  }

  create(input: {
    name: string;
    keyHash: string;
    prefix: string;
    role: ApiKeyRole;
  }): ApiKeyRecord {
    const record: ApiKeyRecord = {
      id: randomUUID(),
      name: input.name,
      prefix: input.prefix,
      role: input.role,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revokedAt: null,
    };
    this.database.db
      .prepare(
        `INSERT INTO api_keys (id, name, key_hash, prefix, role, created_at)
         VALUES (@id, @name, @keyHash, @prefix, @role, @createdAt)`,
      )
      .run({ ...record, keyHash: input.keyHash });
    return record;
  }

  touch(id: string): void {
    this.database.db
      .prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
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
  const { keyHash: _keyHash, ...record } = row;
  return record;
}
