import { DatabaseMigration } from './0001-initial-schema';

export const migration0009Billing: DatabaseMigration = {
  id: '0009-billing',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS usage_events (
        id            TEXT PRIMARY KEY,
        app_id        TEXT NOT NULL DEFAULT '',
        endpoint      TEXT NOT NULL,
        provider      TEXT NOT NULL DEFAULT 'pii-engine',
        input_tokens  INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd      REAL NOT NULL DEFAULT 0,
        created_at    TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_events_created ON usage_events(created_at);
      CREATE INDEX IF NOT EXISTS idx_usage_events_app ON usage_events(app_id);
    `);
  },
};
