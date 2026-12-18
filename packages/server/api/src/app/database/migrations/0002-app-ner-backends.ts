import { DatabaseMigration } from './0001-initial-schema';

export const migration0002AppNerBackends: DatabaseMigration = {
  id: '0002-app-ner-backends',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(apps)').all() as Array<{
      name: string;
    }>;
    if (!columns.some((column) => column.name === 'ner_backends')) {
      db.exec(
        "ALTER TABLE apps ADD COLUMN ner_backends TEXT NOT NULL DEFAULT '[]'",
      );
    }
  },
};
