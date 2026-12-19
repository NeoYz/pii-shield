import { DatabaseMigration } from './0001-initial-schema';

/**
 * API-key permission scopes.
 *
 * Existing keys get `["*"]` (full role-based access). New scoped keys are
 * deny-by-default: they can only call endpoints annotated with one of their
 * scopes.
 */
export const migration0017ApiKeyScopes: DatabaseMigration = {
  id: '0017-api-key-scopes',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(api_keys)').all() as Array<{
      name: string;
    }>;
    if (!columns.some((column) => column.name === 'scopes')) {
      db.exec(
        `ALTER TABLE api_keys ADD COLUMN scopes TEXT NOT NULL DEFAULT '["*"]'`,
      );
    }
  },
};
