import { DatabaseMigration } from './0001-initial-schema';

export const migration0005Settings: DatabaseMigration = {
  id: '0005-settings',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  },
};
