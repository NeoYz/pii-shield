import { DatabaseMigration } from './0001-initial-schema';

/**
 * Bind API keys to a project.
 *
 * Application-scoped credentials are created inside one project and must keep
 * working for callers that are not project members (they only hold the key).
 * Storing the project on the key lets the tenant interceptor trust the key's
 * own tenant instead of falling back to "no membership" or, worse, to another
 * project. Unbound keys keep `project_id = NULL` and the membership rules.
 */
export const migration0022ApiKeyProject: DatabaseMigration = {
  id: '0022-api-key-project',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(api_keys)').all() as Array<{
      name: string;
    }>;
    if (!columns.some((column) => column.name === 'project_id')) {
      db.exec('ALTER TABLE api_keys ADD COLUMN project_id TEXT');
    }
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_api_keys_project ON api_keys(project_id)',
    );
    // Backfill app-bound keys from the application they belong to.
    db.exec(`
      UPDATE api_keys SET project_id = (
        SELECT apps.project_id FROM apps WHERE apps.app_id = api_keys.app_id
      )
      WHERE app_id IS NOT NULL AND project_id IS NULL
    `);
  },
};
