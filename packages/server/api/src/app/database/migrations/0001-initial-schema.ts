import Database from 'better-sqlite3';

export interface DatabaseMigration {
  id: string;
  up: (db: Database.Database) => void;
}

export const migration0001InitialSchema: DatabaseMigration = {
  id: '0001-initial-schema',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS apps (
        app_id TEXT PRIMARY KEY,
        app_name TEXT NOT NULL,
        config TEXT NOT NULL DEFAULT '{}',
        allow_list TEXT NOT NULL DEFAULT '[]',
        entity_type_allow_list TEXT NOT NULL DEFAULT '[]',
        entity_keyword_allow_list TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        app_id TEXT NOT NULL DEFAULT '',
        original_text TEXT NOT NULL,
        anonymized_text TEXT NOT NULL,
        entity_mapping TEXT NOT NULL DEFAULT '{}',
        hash_mapping TEXT NOT NULL DEFAULT '{}',
        encrypt_mapping TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        expires_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        action TEXT NOT NULL,
        app_id TEXT NOT NULL,
        app_name TEXT NOT NULL DEFAULT '',
        details TEXT NOT NULL DEFAULT '',
        actor TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_audit_app_id ON audit_log(app_id);
      CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action);
    `);
  },
};
