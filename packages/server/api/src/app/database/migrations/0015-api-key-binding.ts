import { DatabaseMigration } from './0001-initial-schema';

/**
 * API-key hardening: optional application binding and expiry.
 *
 * A bound key can only be used with its application; an expired key is
 * rejected during authentication.
 */
export const migration0015ApiKeyBinding: DatabaseMigration = {
  id: '0015-api-key-binding',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(api_keys)').all() as Array<{
      name: string;
    }>;
    if (!columns.some((column) => column.name === 'app_id')) {
      db.exec('ALTER TABLE api_keys ADD COLUMN app_id TEXT');
    }
    if (!columns.some((column) => column.name === 'expires_at')) {
      db.exec('ALTER TABLE api_keys ADD COLUMN expires_at INTEGER');
    }
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_api_keys_expires ON api_keys(expires_at)',
    );
  },
};
