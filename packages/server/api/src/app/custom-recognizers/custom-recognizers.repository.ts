import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';
import {
  CustomPatternDto,
  CreateCustomRecognizerDto,
  UpdateCustomRecognizerDto,
} from './custom-recognizers.dto';

export interface CustomRecognizerRecord {
  id: string;
  name: string;
  entityType: string;
  patterns: CustomPatternDto[];
  context: string[];
  contextScore: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

interface CustomRecognizerRow {
  id: string;
  name: string;
  entityType: string;
  patterns: string;
  context: string;
  contextScore: number;
  enabled: number;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class CustomRecognizersRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  findAll(): CustomRecognizerRecord[] {
    const rows = this.database.db
      .prepare(
        `SELECT id, name, entity_type AS entityType, patterns, context,
                context_score AS contextScore, enabled,
                created_at AS createdAt, updated_at AS updatedAt
         FROM custom_recognizers WHERE project_id = ? ORDER BY created_at ASC`,
      )
      .all(this.tenant.projectId) as CustomRecognizerRow[];
    return rows.map(toRecord);
  }

  findEnabled(): CustomRecognizerRecord[] {
    return this.findAll().filter((record) => record.enabled);
  }

  findById(id: string): CustomRecognizerRecord | null {
    const row = this.database.db
      .prepare(
        `SELECT id, name, entity_type AS entityType, patterns, context,
                context_score AS contextScore, enabled,
                created_at AS createdAt, updated_at AS updatedAt
         FROM custom_recognizers WHERE id = ? AND project_id = ?`,
      )
      .get(id, this.tenant.projectId) as CustomRecognizerRow | undefined;
    return row ? toRecord(row) : null;
  }

  create(dto: CreateCustomRecognizerDto): CustomRecognizerRecord {
    const timestamp = new Date().toISOString();
    const record: CustomRecognizerRecord = {
      id: randomUUID(),
      name: dto.name.trim(),
      entityType: dto.entityType.trim().toUpperCase().replace(/\s+/g, '_'),
      patterns: dto.patterns,
      context: dto.context ?? [],
      contextScore: dto.contextScore ?? 0.85,
      enabled: dto.enabled ?? true,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.database.db
      .prepare(
        `INSERT INTO custom_recognizers
           (id, name, entity_type, patterns, context, context_score, enabled, created_at, updated_at, project_id)
         VALUES (@id, @name, @entityType, @patterns, @context, @contextScore, @enabled, @createdAt, @updatedAt, @projectId)`,
      )
      .run({
        ...record,
        patterns: JSON.stringify(record.patterns),
        context: JSON.stringify(record.context),
        enabled: record.enabled ? 1 : 0,
        projectId: this.tenant.projectId,
      });
    return record;
  }

  update(
    id: string,
    dto: UpdateCustomRecognizerDto,
  ): CustomRecognizerRecord | null {
    const existing = this.findById(id);
    if (!existing) return null;
    const updated: CustomRecognizerRecord = {
      ...existing,
      name: dto.name?.trim() ?? existing.name,
      entityType: dto.entityType
        ? dto.entityType.trim().toUpperCase().replace(/\s+/g, '_')
        : existing.entityType,
      patterns: dto.patterns ?? existing.patterns,
      context: dto.context ?? existing.context,
      contextScore: dto.contextScore ?? existing.contextScore,
      enabled: dto.enabled ?? existing.enabled,
      updatedAt: new Date().toISOString(),
    };
    this.database.db
      .prepare(
        `UPDATE custom_recognizers
         SET name = @name, entity_type = @entityType, patterns = @patterns,
             context = @context, context_score = @contextScore,
             enabled = @enabled, updated_at = @updatedAt
         WHERE id = @id AND project_id = @projectId`,
      )
      .run({
        id,
        name: updated.name,
        entityType: updated.entityType,
        patterns: JSON.stringify(updated.patterns),
        context: JSON.stringify(updated.context),
        contextScore: updated.contextScore,
        enabled: updated.enabled ? 1 : 0,
        updatedAt: updated.updatedAt,
        projectId: this.tenant.projectId,
      });
    return this.findById(id);
  }

  delete(id: string): boolean {
    return (
      this.database.db
        .prepare(
          'DELETE FROM custom_recognizers WHERE id = ? AND project_id = ?',
        )
        .run(id, this.tenant.projectId).changes > 0
    );
  }
}

function toRecord(row: CustomRecognizerRow): CustomRecognizerRecord {
  return {
    id: row.id,
    name: row.name,
    entityType: row.entityType,
    patterns: safeJson<CustomPatternDto[]>(row.patterns, []),
    context: safeJson<string[]>(row.context, []),
    contextScore: row.contextScore,
    enabled: row.enabled === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function safeJson<T>(raw: string, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
