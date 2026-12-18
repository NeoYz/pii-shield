import { DatabaseMigration } from './0001-initial-schema';

export const migration0013AuthEmails: DatabaseMigration = {
  id: '0013-auth-emails',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS invitations (
        id         TEXT PRIMARY KEY,
        email      TEXT NOT NULL,
        role       TEXT NOT NULL DEFAULT 'user',
        token_hash TEXT NOT NULL UNIQUE,
        invited_by TEXT NOT NULL DEFAULT '',
        expires_at INTEGER NOT NULL,
        accepted_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_invitations_email ON invitations(email);

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        used_at    TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_tokens(user_id);
    `);
  },
};
