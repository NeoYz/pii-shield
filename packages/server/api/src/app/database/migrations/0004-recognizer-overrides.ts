import { DatabaseMigration } from './0001-initial-schema';

export const migration0004RecognizerOverrides: DatabaseMigration = {
  id: '0004-recognizer-overrides',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS recognizer_overrides (
        recognizer_name TEXT PRIMARY KEY,
        enabled         INTEGER NOT NULL DEFAULT 1,
        patterns        TEXT,
        context         TEXT,
        context_score   REAL,
        updated_at      TEXT NOT NULL
      );
    `);
  },
};
