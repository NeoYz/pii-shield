import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';
import { CustomPatternDto } from '../custom-recognizers/custom-recognizers.dto';
import { UpdateRecognizerOverrideDto } from './recognizer-registry.dto';

export interface RecognizerOverrideRecord {
  recognizerName: string;
  enabled: boolean;
  patterns: CustomPatternDto[] | null;
  context: string[] | null;
  contextScore: number | null;
  updatedAt: string;
}

interface OverrideRow {
  recognizerName: string;
  enabled: number;
  patterns: string | null;
  context: string | null;
  contextScore: number | null;
  updatedAt: string;
}

@Injectable()
export class RecognizerOverridesRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  findAll(): RecognizerOverrideRecord[] {
    const rows = this.database.db
      .prepare(
        `SELECT recognizer_name AS recognizerName, enabled, patterns, context,
                context_score AS contextScore, updated_at AS updatedAt
         FROM recognizer_overrides WHERE project_id = ?`,
      )
      .all(this.tenant.projectId) as OverrideRow[];
    return rows.map(toRecord);
  }

  findByName(name: string): RecognizerOverrideRecord | null {
    const row = this.database.db
      .prepare(
        `SELECT recognizer_name AS recognizerName, enabled, patterns, context,
                context_score AS contextScore, updated_at AS updatedAt
         FROM recognizer_overrides WHERE project_id = ? AND recognizer_name = ?`,
      )
      .get(this.tenant.projectId, name) as OverrideRow | undefined;
    return row ? toRecord(row) : null;
  }

  upsert(
    name: string,
    dto: UpdateRecognizerOverrideDto,
  ): RecognizerOverrideRecord {
    const existing = this.findByName(name);
    const record: RecognizerOverrideRecord = {
      recognizerName: name,
      enabled: dto.enabled ?? existing?.enabled ?? true,
      patterns: dto.patterns ?? existing?.patterns ?? null,
      context: dto.context ?? existing?.context ?? null,
      contextScore: dto.contextScore ?? existing?.contextScore ?? null,
      updatedAt: new Date().toISOString(),
    };
    this.database.db
      .prepare(
        `INSERT OR REPLACE INTO recognizer_overrides
           (recognizer_name, enabled, patterns, context, context_score, updated_at, project_id)
         VALUES (@recognizerName, @enabled, @patterns, @context, @contextScore, @updatedAt, @projectId)`,
      )
      .run({
        recognizerName: record.recognizerName,
        enabled: record.enabled ? 1 : 0,
        patterns: record.patterns ? JSON.stringify(record.patterns) : null,
        context: record.context ? JSON.stringify(record.context) : null,
        contextScore: record.contextScore,
        updatedAt: record.updatedAt,
        projectId: this.tenant.projectId,
      });
    return record;
  }

  delete(name: string): boolean {
    return (
      this.database.db
        .prepare(
          'DELETE FROM recognizer_overrides WHERE project_id = ? AND recognizer_name = ?',
        )
        .run(this.tenant.projectId, name).changes > 0
    );
  }
}

function toRecord(row: OverrideRow): RecognizerOverrideRecord {
  return {
    recognizerName: row.recognizerName,
    enabled: row.enabled === 1,
    patterns: row.patterns
      ? (JSON.parse(row.patterns) as CustomPatternDto[])
      : null,
    context: row.context ? (JSON.parse(row.context) as string[]) : null,
    contextScore: row.contextScore,
    updatedAt: row.updatedAt,
  };
}
