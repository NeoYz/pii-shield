import { DatabaseMigration } from './0001-initial-schema';

/**
 * Application Management V2.
 *
 * Existing rows stay usable: every new column has a default, `slug` is
 * backfilled from the name + id suffix, and existing applications become
 * `active` in `production` so behaviour does not change until an operator
 * explicitly transitions them.
 *
 * `app_config_versions` stores published configuration snapshots. Policy
 * history keeps living in `policy_versions` - this table is only for the
 * application's own configuration document.
 */
export const migration0020ApplicationManagement: DatabaseMigration = {
  id: '0020-application-management',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(apps)').all() as Array<{
      name: string;
    }>;
    const has = (name: string) =>
      columns.some((column) => column.name === name);
    const add = (name: string, definition: string) => {
      if (!has(name))
        db.exec(`ALTER TABLE apps ADD COLUMN ${name} ${definition}`);
    };

    add('slug', 'TEXT');
    add('description', "TEXT NOT NULL DEFAULT ''");
    add('app_type', "TEXT NOT NULL DEFAULT 'general'");
    add('environment', "TEXT NOT NULL DEFAULT 'production'");
    add('status', "TEXT NOT NULL DEFAULT 'active'");
    add('tags', "TEXT NOT NULL DEFAULT '[]'");
    add('created_by', "TEXT NOT NULL DEFAULT ''");
    add('updated_by', "TEXT NOT NULL DEFAULT ''");
    add('updated_at', 'TEXT');
    add('config_version', 'INTEGER NOT NULL DEFAULT 1');
    add('settings', "TEXT NOT NULL DEFAULT '{}'");

    const now = new Date().toISOString();
    db.prepare(
      'UPDATE apps SET updated_at = COALESCE(updated_at, created_at, ?)',
    ).run(now);
    const rows = db
      .prepare('SELECT app_id AS appId, app_name AS appName, slug FROM apps')
      .all() as Array<{ appId: string; appName: string; slug: string | null }>;
    const update = db.prepare('UPDATE apps SET slug = ? WHERE app_id = ?');
    for (const row of rows) {
      if (row.slug) continue;
      const base = row.appName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
      update.run(`${base || 'app'}-${row.appId.slice(0, 8)}`, row.appId);
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_apps_project_slug
        ON apps(project_id, slug);
      CREATE INDEX IF NOT EXISTS idx_apps_project_status
        ON apps(project_id, status);

      CREATE TABLE IF NOT EXISTS app_config_versions (
        id           TEXT PRIMARY KEY,
        project_id   TEXT NOT NULL,
        app_id       TEXT NOT NULL,
        version      INTEGER NOT NULL,
        status       TEXT NOT NULL DEFAULT 'published',
        document     TEXT NOT NULL,
        comment      TEXT NOT NULL DEFAULT '',
        created_by   TEXT NOT NULL DEFAULT '',
        created_at   TEXT NOT NULL,
        published_at TEXT,
        UNIQUE (app_id, version)
      );
      CREATE INDEX IF NOT EXISTS idx_app_config_versions_app
        ON app_config_versions(project_id, app_id, version DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_app_config_versions_published
        ON app_config_versions(app_id) WHERE status = 'published';
    `);
  },
};
