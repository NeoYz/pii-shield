import { DatabaseMigration } from './0001-initial-schema';

export const migration0006Finetune: DatabaseMigration = {
  id: '0006-finetune',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS finetune_jobs (
        id             TEXT PRIMARY KEY,
        base_model     TEXT NOT NULL,
        output_name    TEXT NOT NULL,
        status         TEXT NOT NULL DEFAULT 'queued',
        dataset        TEXT NOT NULL,
        hyperparameters TEXT NOT NULL DEFAULT '{}',
        progress       REAL NOT NULL DEFAULT 0,
        logs           TEXT NOT NULL DEFAULT '',
        artifact_path  TEXT,
        error          TEXT,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL,
        started_at     TEXT,
        finished_at    TEXT
      );

      CREATE TABLE IF NOT EXISTS finetuned_models (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL UNIQUE,
        base_model TEXT NOT NULL,
        model_id   TEXT NOT NULL,
        path       TEXT NOT NULL,
        job_id     TEXT,
        created_at TEXT NOT NULL
      );
    `);
  },
};
