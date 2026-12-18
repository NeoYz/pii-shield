import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';

export interface PasswordResetRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: number;
  usedAt: string | null;
  createdAt: string;
}

@Injectable()
export class PasswordResetRepository {
  constructor(private readonly database: DatabaseService) {}

  create(input: {
    userId: string;
    tokenHash: string;
    expiresAt: number;
  }): void {
    this.database.db
      .prepare(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        input.userId,
        input.tokenHash,
        input.expiresAt,
        new Date().toISOString(),
      );
  }

  findByHash(tokenHash: string): PasswordResetRecord | null {
    const row = this.database.db
      .prepare(
        `SELECT id, user_id AS userId, token_hash AS tokenHash, expires_at AS expiresAt,
                used_at AS usedAt, created_at AS createdAt
         FROM password_reset_tokens WHERE token_hash = ?`,
      )
      .get(tokenHash) as PasswordResetRecord | undefined;
    return row ?? null;
  }

  markUsed(id: string): void {
    this.database.db
      .prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
  }

  invalidateForUser(userId: string): void {
    this.database.db
      .prepare('DELETE FROM password_reset_tokens WHERE user_id = ?')
      .run(userId);
  }
}
