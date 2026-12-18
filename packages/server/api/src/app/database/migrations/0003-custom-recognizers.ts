import { DatabaseMigration } from './0001-initial-schema';

export const migration0003CustomRecognizers: DatabaseMigration = {
  id: '0003-custom-recognizers',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS custom_recognizers (
        id            TEXT PRIMARY KEY,
        name          TEXT NOT NULL,
        entity_type   TEXT NOT NULL,
        patterns      TEXT NOT NULL DEFAULT '[]',
        context       TEXT NOT NULL DEFAULT '[]',
        context_score REAL NOT NULL DEFAULT 0.85,
        enabled       INTEGER NOT NULL DEFAULT 1,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL
      );
    `);
  },
};
