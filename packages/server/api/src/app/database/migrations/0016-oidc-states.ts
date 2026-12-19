import { DatabaseMigration } from './0001-initial-schema';

/**
 * Short-lived, single-use OIDC login state.
 *
 * `state_hash` is SHA-256 of the value given to the browser, so a database
 * leak does not reveal usable states. The nonce stored next to it is checked
 * against the id_token claim.
 */
export const migration0016OidcStates: DatabaseMigration = {
  id: '0016-oidc-states',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS oidc_login_states (
        state_hash TEXT PRIMARY KEY,
        nonce      TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_oidc_login_states_expires
        ON oidc_login_states(expires_at);
    `);
  },
};
