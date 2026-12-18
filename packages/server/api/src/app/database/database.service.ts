import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseMigration, migrations } from './migrations';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private connection?: Database.Database;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const rawPath =
      this.config.get<string>('DATABASE_PATH') ?? 'data/pii-shield.db';
    const path = rawPath === ':memory:' ? rawPath : resolve(rawPath);
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.connection = new Database(path);
    this.connection.pragma('journal_mode = WAL');
    this.connection.pragma('foreign_keys = ON');
    this.runMigrations();
    this.logger.log(`SQLite ready at ${path}`);
  }

  onModuleDestroy(): void {
    this.connection?.close();
  }

  get db(): Database.Database {
    if (!this.connection) {
      throw new Error('DatabaseService used before onModuleInit');
    }
    return this.connection;
  }

  private runMigrations(): void {
    const db = this.connection;
    if (!db) return;

    db.exec(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id         TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);

    const applied = new Set(
      (
        db.prepare('SELECT id FROM _migrations').all() as Array<{ id: string }>
      ).map((row) => row.id),
    );

    for (const migration of migrations) {
      if (applied.has(migration.id)) continue;
      this.applyMigration(db, migration);
      this.logger.log(`Applied migration ${migration.id}`);
    }
  }

  private applyMigration(
    db: Database.Database,
    migration: DatabaseMigration,
  ): void {
    const apply = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO _migrations (id, applied_at) VALUES (?, ?)').run(
        migration.id,
        new Date().toISOString(),
      );
    });
    apply();
  }
}
