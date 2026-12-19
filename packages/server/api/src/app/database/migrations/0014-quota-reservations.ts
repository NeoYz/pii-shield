import { DatabaseMigration } from './0001-initial-schema';

/**
 * Atomic quota reservations.
 *
 * A request reserves estimated tokens before doing work and settles the
 * reservation with actual usage afterwards. `reserve` runs inside an
 * IMMEDIATE transaction, so concurrent requests cannot all pass the limit
 * check; expired reservations stop counting automatically.
 */
export const migration0014QuotaReservations: DatabaseMigration = {
  id: '0014-quota-reservations',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS quota_reservations (
        id               TEXT PRIMARY KEY,
        project_id       TEXT NOT NULL,
        app_id           TEXT NOT NULL DEFAULT '',
        endpoint         TEXT NOT NULL,
        estimated_tokens INTEGER NOT NULL,
        status           TEXT NOT NULL DEFAULT 'reserved',
        created_at       TEXT NOT NULL,
        expires_at       INTEGER NOT NULL,
        settled_at       TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_quota_reservations_active
        ON quota_reservations(project_id, status, expires_at);
    `);
  },
};
