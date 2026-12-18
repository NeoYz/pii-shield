import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';

export interface FinetunedModel {
  id: string;
  name: string;
  baseModel: string;
  /** Id used with the NER model selector, e.g. local-ft/my-model. */
  modelId: string;
  path: string;
  jobId: string | null;
  createdAt: string;
}

interface FinetunedModelRow {
  id: string;
  name: string;
  baseModel: string;
  modelId: string;
  path: string;
  jobId: string | null;
  createdAt: string;
}

/** Registry of locally fine-tuned models (shown in the NER model selector). */
@Injectable()
export class FinetunedModelsRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  findAll(): FinetunedModel[] {
    return this.database.db
      .prepare(
        `SELECT id, name, base_model AS baseModel, model_id AS modelId,
                path, job_id AS jobId, created_at AS createdAt
         FROM finetuned_models WHERE project_id = ? ORDER BY created_at DESC`,
      )
      .all(this.tenant.projectId) as FinetunedModelRow[];
  }

  findById(id: string): FinetunedModel | null {
    return (
      (this.database.db
        .prepare(
          `SELECT id, name, base_model AS baseModel, model_id AS modelId,
                  path, job_id AS jobId, created_at AS createdAt
           FROM finetuned_models WHERE id = ? AND project_id = ?`,
        )
        .get(id, this.tenant.projectId) as FinetunedModelRow | undefined) ??
      null
    );
  }

  create(input: Omit<FinetunedModel, 'id' | 'createdAt'>): FinetunedModel {
    const existing = this.database.db
      .prepare('SELECT id FROM finetuned_models WHERE name = ?')
      .get(input.name) as { id: string } | undefined;
    if (existing) {
      this.database.db
        .prepare('DELETE FROM finetuned_models WHERE id = ?')
        .run(existing.id);
    }
    const record: FinetunedModel = {
      ...input,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.database.db
      .prepare(
        `INSERT INTO finetuned_models (id, name, base_model, model_id, path, job_id, created_at, project_id)
         VALUES (@id, @name, @baseModel, @modelId, @path, @jobId, @createdAt, @projectId)`,
      )
      .run({ ...record, projectId: this.tenant.projectId });
    return record;
  }

  delete(id: string): boolean {
    return (
      this.database.db
        .prepare('DELETE FROM finetuned_models WHERE id = ?')
        .run(id).changes > 0
    );
  }
}
