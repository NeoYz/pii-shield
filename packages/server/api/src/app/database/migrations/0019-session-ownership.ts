import { DatabaseMigration } from './0001-initial-schema';

/**
 * Session ownership.
 *
 * `owner_id` is the authenticated principal that created the session. Reads
 * and deletes require a matching owner unless the caller has an explicit
 * project-management role. Rows written before this migration have no owner
 * and are treated as quarantined: they remain decryptable by managers until
 * they expire, but are never handed to an arbitrary project member.
 */
export const migration0019SessionOwnership: DatabaseMigration = {
  id: '0019-session-ownership',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(sessions)').all() as Array<{
      name: string;
    }>;
    if (!columns.some((column) => column.name === 'owner_id')) {
      db.exec('ALTER TABLE sessions ADD COLUMN owner_id TEXT');
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_sessions_project_owner
        ON sessions(project_id, owner_id);
    `);
  },
};
