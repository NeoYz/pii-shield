import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: number;
  revokedAt: string | null;
  userAgent: string;
  ip: string;
  createdAt: string;
}

@Injectable()
export class RefreshTokensRepository {
  constructor(private readonly database: DatabaseService) {}

  create(input: {
    userId: string;
    tokenHash: string;
    expiresAt: number;
    userAgent?: string;
    ip?: string;
  }): void {
    this.database.db
      .prepare(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, user_agent, ip, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        input.userId,
        input.tokenHash,
        input.expiresAt,
        input.userAgent ?? '',
        input.ip ?? '',
        new Date().toISOString(),
      );
  }

  findByHash(tokenHash: string): RefreshTokenRecord | null {
    const row = this.database.db
      .prepare(
        `SELECT id, user_id AS userId, token_hash AS tokenHash, expires_at AS expiresAt,
                revoked_at AS revokedAt, user_agent AS userAgent, ip, created_at AS createdAt
         FROM refresh_tokens WHERE token_hash = ?`,
      )
      .get(tokenHash) as RefreshTokenRecord | undefined;
    return row ?? null;
  }

  revoke(id: string): void {
    this.database.db
      .prepare(
        'UPDATE refresh_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
      )
      .run(new Date().toISOString(), id);
  }

  revokeAllForUser(userId: string): void {
    this.database.db
      .prepare(
        'UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
      )
      .run(new Date().toISOString(), userId);
  }

  deleteExpired(): void {
    this.database.db
      .prepare('DELETE FROM refresh_tokens WHERE expires_at < ?')
      .run(Math.floor(Date.now() / 1000));
  }
}
