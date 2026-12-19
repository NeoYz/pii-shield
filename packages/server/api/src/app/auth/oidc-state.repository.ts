import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

/**
 * Single-use OIDC state storage. States are kept only for a few minutes and
 * are consumed atomically (delete + return) by the exchange endpoint.
 */
@Injectable()
export class OidcStateRepository {
  constructor(private readonly database: DatabaseService) {}

  create(input: { stateHash: string; nonce: string; expiresAt: number }): void {
    const nowSeconds = Math.floor(Date.now() / 1000);
    this.database.db
      .prepare('DELETE FROM oidc_login_states WHERE expires_at < ?')
      .run(nowSeconds);
    this.database.db
      .prepare(
        `INSERT INTO oidc_login_states (state_hash, nonce, created_at, expires_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(
        input.stateHash,
        input.nonce,
        new Date().toISOString(),
        input.expiresAt,
      );
  }

  /** Atomically consume a state; returns its nonce exactly once. */
  consume(stateHash: string, nowSeconds: number): { nonce: string } | null {
    const run = this.database.db.transaction((): { nonce: string } | null => {
      const row = this.database.db
        .prepare(
          'SELECT nonce, expires_at AS expiresAt FROM oidc_login_states WHERE state_hash = ?',
        )
        .get(stateHash) as { nonce: string; expiresAt: number } | undefined;
      this.database.db
        .prepare('DELETE FROM oidc_login_states WHERE state_hash = ?')
        .run(stateHash);
      if (!row || row.expiresAt < nowSeconds) return null;
      return { nonce: row.nonce };
    });
    return run.immediate();
  }
}
