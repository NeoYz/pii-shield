import { DatabaseMigration } from './0001-initial-schema';
import { DEFAULT_PROJECT_ID } from '../../projects/projects.models';

const TENANT_TABLES = [
  'apps',
  'sessions',
  'audit_log',
  'custom_recognizers',
  'usage_events',
  'finetune_jobs',
  'finetuned_models',
];

export const migration0010Projects: DatabaseMigration = {
  id: '0010-projects',
  up: (db) => {
    const now = new Date().toISOString();
    db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id           TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_members (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role       TEXT NOT NULL DEFAULT 'member',
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, user_id)
      );
    `);
    db.prepare(
      `INSERT OR IGNORE INTO projects (id, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?)`,
    ).run(DEFAULT_PROJECT_ID, 'Default Project', now, now);

    for (const table of TENANT_TABLES) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
        name: string;
      }>;
      if (!columns.some((column) => column.name === 'project_id')) {
        db.exec(
          `ALTER TABLE ${table} ADD COLUMN project_id TEXT NOT NULL DEFAULT '${DEFAULT_PROJECT_ID}'`,
        );
      }
      db.exec(
        `CREATE INDEX IF NOT EXISTS idx_${table}_project ON ${table}(project_id)`,
      );
    }

    const overrideColumns = db
      .prepare('PRAGMA table_info(recognizer_overrides)')
      .all() as Array<{ name: string }>;
    if (!overrideColumns.some((column) => column.name === 'project_id')) {
      db.exec(`
        CREATE TABLE recognizer_overrides_new (
          project_id      TEXT NOT NULL DEFAULT '${DEFAULT_PROJECT_ID}',
          recognizer_name TEXT NOT NULL,
          enabled         INTEGER NOT NULL DEFAULT 1,
          patterns        TEXT,
          context         TEXT,
          context_score   REAL,
          updated_at      TEXT NOT NULL,
          PRIMARY KEY (project_id, recognizer_name)
        );
        INSERT INTO recognizer_overrides_new
          (project_id, recognizer_name, enabled, patterns, context, context_score, updated_at)
        SELECT '${DEFAULT_PROJECT_ID}', recognizer_name, enabled, patterns, context, context_score, updated_at
        FROM recognizer_overrides;
        DROP TABLE recognizer_overrides;
        ALTER TABLE recognizer_overrides_new RENAME TO recognizer_overrides;
      `);
    }
  },
};
