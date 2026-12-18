import { DatabaseMigration } from './0001-initial-schema';

export const migration0011ProjectSettings: DatabaseMigration = {
  id: '0011-project-settings',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(settings)').all() as Array<{
      name: string;
    }>;
    if (columns.some((column) => column.name === 'project_id')) return;

    db.exec(`
      CREATE TABLE settings_new (
        project_id TEXT NOT NULL DEFAULT '',
        key        TEXT NOT NULL,
        value      TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (project_id, key)
      );
      INSERT INTO settings_new (project_id, key, value, updated_at)
      SELECT '', key, value, updated_at FROM settings;
      DROP TABLE settings;
      ALTER TABLE settings_new RENAME TO settings;
    `);
  },
};
