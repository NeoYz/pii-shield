import { randomUUID } from 'node:crypto';
import { DatabaseMigration } from './0001-initial-schema';

interface AppRow {
  appId: string;
  projectId: string;
  config: string;
  allowList: string;
  entityTypeAllowList: string;
  entityKeywordAllowList: string;
  nerBackends: string;
  settings: string;
  configVersion: number;
  createdAt: string;
}

/**
 * Backfill one immutable published snapshot for every application that
 * predates configuration versioning, so history is complete from the first
 * version and rollback has a valid target. Existing rows are untouched.
 */
export const migration0021InitialConfigSnapshots: DatabaseMigration = {
  id: '0021-initial-config-snapshots',
  up: (db) => {
    const apps = db
      .prepare(
        `SELECT app_id AS appId, project_id AS projectId, config,
                allow_list AS allowList,
                entity_type_allow_list AS entityTypeAllowList,
                entity_keyword_allow_list AS entityKeywordAllowList,
                ner_backends AS nerBackends, settings,
                config_version AS configVersion, created_at AS createdAt
         FROM apps`,
      )
      .all() as AppRow[];
    const hasVersion = db.prepare(
      'SELECT 1 FROM app_config_versions WHERE app_id = ? LIMIT 1',
    );
    const insert = db.prepare(
      `INSERT INTO app_config_versions
         (id, project_id, app_id, version, status, document, comment,
          created_by, created_at, published_at)
       VALUES (?, ?, ?, ?, 'published', ?, 'initial snapshot', 'migration', ?, ?)`,
    );
    for (const app of apps) {
      if (hasVersion.get(app.appId)) continue;
      const document = {
        strategies: parse(app.config, {}),
        allowList: parse(app.allowList, []),
        entityTypeAllowList: parse(app.entityTypeAllowList, []),
        entityKeywordAllowList: parse(app.entityKeywordAllowList, {}),
        nerBackends: parse(app.nerBackends, []),
        settings: parse(app.settings, {}),
      };
      insert.run(
        randomUUID(),
        app.projectId,
        app.appId,
        app.configVersion,
        JSON.stringify(document),
        app.createdAt,
        app.createdAt,
      );
    }
  },
};

function parse<T>(raw: string, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
