import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { AnonymizeResult } from '../app/pii/engine/types';

export interface SavedMapping {
  id: string;
  anonymizedText: string;
  entityMapping: Record<string, string>;
  hashMapping: Record<string, string>;
  encryptMapping: Record<string, string>;
  createdAt: string;
}

export interface MappingStore {
  save(result: AnonymizeResult): string;
  get(id: string): SavedMapping | null;
  delete(id: string): boolean;
}

function toSaved(id: string, result: AnonymizeResult): SavedMapping {
  return {
    id,
    anonymizedText: result.anonymizedText,
    entityMapping: { ...result.entityMapping },
    hashMapping: { ...result.hashMapping },
    encryptMapping: { ...result.encryptMapping },
    createdAt: new Date().toISOString(),
  };
}

export class InMemoryMappingStore implements MappingStore {
  private readonly records = new Map<string, SavedMapping>();

  save(result: AnonymizeResult): string {
    const id = randomUUID();
    this.records.set(id, toSaved(id, result));
    return id;
  }

  get(id: string): SavedMapping | null {
    return this.records.get(id) ?? null;
  }

  delete(id: string): boolean {
    return this.records.delete(id);
  }

  list(): SavedMapping[] {
    return [...this.records.values()];
  }
}

/** JSON-file-backed store: simple and portable, one file for all mappings. */
export class JsonFileMappingStore implements MappingStore {
  private records: Record<string, SavedMapping> = {};

  constructor(private readonly path: string) {
    if (existsSync(path)) {
      try {
        this.records = JSON.parse(readFileSync(path, 'utf8')) as Record<
          string,
          SavedMapping
        >;
      } catch {
        this.records = {};
      }
    }
  }

  save(result: AnonymizeResult): string {
    const id = randomUUID();
    this.records[id] = toSaved(id, result);
    this.persist();
    return id;
  }

  get(id: string): SavedMapping | null {
    return this.records[id] ?? null;
  }

  delete(id: string): boolean {
    if (!(id in this.records)) return false;
    delete this.records[id];
    this.persist();
    return true;
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.records, null, 2));
  }
}

export class SqliteMappingStore implements MappingStore {
  private readonly db: Database.Database;

  constructor(dbPath = 'mappings.db') {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS mappings (
        id              TEXT PRIMARY KEY,
        anonymized_text TEXT NOT NULL,
        entity_mapping  TEXT NOT NULL,
        hash_mapping    TEXT NOT NULL,
        encrypt_mapping TEXT NOT NULL,
        created_at      TEXT NOT NULL
      )
    `);
  }

  save(result: AnonymizeResult): string {
    const saved = toSaved(randomUUID(), result);
    this.db
      .prepare(
        `INSERT INTO mappings (id, anonymized_text, entity_mapping, hash_mapping,
                               encrypt_mapping, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        saved.id,
        saved.anonymizedText,
        JSON.stringify(saved.entityMapping),
        JSON.stringify(saved.hashMapping),
        JSON.stringify(saved.encryptMapping),
        saved.createdAt,
      );
    return saved.id;
  }

  get(id: string): SavedMapping | null {
    const row = this.db
      .prepare(
        `SELECT id, anonymized_text AS anonymizedText, entity_mapping AS entityMapping,
                hash_mapping AS hashMapping, encrypt_mapping AS encryptMapping,
                created_at AS createdAt
         FROM mappings WHERE id = ?`,
      )
      .get(id) as
      | (Omit<
          SavedMapping,
          'entityMapping' | 'hashMapping' | 'encryptMapping'
        > & {
          entityMapping: string;
          hashMapping: string;
          encryptMapping: string;
        })
      | undefined;
    if (!row) return null;
    return {
      ...row,
      entityMapping: JSON.parse(row.entityMapping) as Record<string, string>,
      hashMapping: JSON.parse(row.hashMapping) as Record<string, string>,
      encryptMapping: JSON.parse(row.encryptMapping) as Record<string, string>,
    };
  }

  delete(id: string): boolean {
    return (
      this.db.prepare('DELETE FROM mappings WHERE id = ?').run(id).changes > 0
    );
  }

  close(): void {
    this.db.close();
  }
}
