import { DatabaseMigration } from './0001-initial-schema';

/**
 * Versioned hierarchical policies.
 *
 * One row per (scope_type, scope_id, version). A partial unique index keeps at
 * most one published version per scope, so publishing is atomic and rollback
 * can never leave two active policies.
 */
export const migration0018PolicyVersions: DatabaseMigration = {
  id: '0018-policy-versions',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS policy_versions (
        id           TEXT PRIMARY KEY,
        scope_type   TEXT NOT NULL,
        scope_id     TEXT NOT NULL,
        project_id   TEXT NOT NULL,
        version      INTEGER NOT NULL,
        status       TEXT NOT NULL DEFAULT 'draft',
        document     TEXT NOT NULL,
        created_by   TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        published_at TEXT,
        UNIQUE (scope_type, scope_id, version)
      );
      CREATE INDEX IF NOT EXISTS idx_policy_versions_scope
        ON policy_versions(scope_type, scope_id);
      CREATE INDEX IF NOT EXISTS idx_policy_versions_project
        ON policy_versions(project_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_policy_versions_published
        ON policy_versions(scope_type, scope_id) WHERE status = 'published';
    `);
  },
};
