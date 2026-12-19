import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';

export type FinetuneStatus =
  'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface FinetuneHyperparameters {
  epochs: number;
  batchSize: number;
  learningRate: number;
  maxLength: number;
  gradientAccumulation: number;
  warmupRatio: number;
  fp16: boolean;
  useLora: boolean;
}

export interface FinetuneJob {
  id: string;
  projectId: string;
  baseModel: string;
  outputName: string;
  status: FinetuneStatus;
  dataset: string;
  hyperparameters: FinetuneHyperparameters;
  progress: number;
  logs: string;
  artifactPath: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

interface FinetuneJobRow {
  id: string;
  projectId: string;
  baseModel: string;
  outputName: string;
  status: FinetuneStatus;
  dataset: string;
  hyperparameters: string;
  progress: number;
  logs: string;
  artifactPath: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

const MAX_LOG_CHARS = 30000;

@Injectable()
export class FinetuneRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  create(input: {
    baseModel: string;
    outputName: string;
    dataset: string;
    hyperparameters: FinetuneHyperparameters;
  }): FinetuneJob {
    const timestamp = new Date().toISOString();
    const job: FinetuneJob = {
      id: randomUUID(),
      projectId: this.tenant.projectId,
      baseModel: input.baseModel,
      outputName: input.outputName,
      status: 'queued',
      dataset: input.dataset,
      hyperparameters: input.hyperparameters,
      progress: 0,
      logs: '',
      artifactPath: null,
      error: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      startedAt: null,
      finishedAt: null,
    };
    this.database.db
      .prepare(
        `INSERT INTO finetune_jobs
           (id, base_model, output_name, status, dataset, hyperparameters, progress,
            logs, artifact_path, error, created_at, updated_at, started_at, finished_at, project_id)
         VALUES (@id, @baseModel, @outputName, @status, @dataset, @hyperparameters, @progress,
                 @logs, @artifactPath, @error, @createdAt, @updatedAt, @startedAt, @finishedAt, @projectId)`,
      )
      .run({
        id: job.id,
        baseModel: job.baseModel,
        outputName: job.outputName,
        status: job.status,
        dataset: job.dataset,
        hyperparameters: JSON.stringify(job.hyperparameters),
        progress: job.progress,
        logs: job.logs,
        artifactPath: job.artifactPath,
        error: job.error,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        projectId: job.projectId,
      });
    return job;
  }

  findAll(): FinetuneJob[] {
    const rows = this.database.db
      .prepare(`${SELECT_JOBS} WHERE project_id = ? ORDER BY created_at DESC`)
      .all(this.tenant.projectId) as FinetuneJobRow[];
    return rows.map(toJob);
  }

  findById(id: string, projectId = this.tenant.projectId): FinetuneJob | null {
    const row = this.database.db
      .prepare(`${SELECT_JOBS} WHERE id = ? AND project_id = ?`)
      .get(id, projectId) as FinetuneJobRow | undefined;
    return row ? toJob(row) : null;
  }

  nextQueued(): FinetuneJob | null {
    const row = this.database.db
      .prepare(
        `${SELECT_JOBS} WHERE project_id = ? AND status = 'queued' ORDER BY created_at ASC LIMIT 1`,
      )
      .get(this.tenant.projectId) as FinetuneJobRow | undefined;
    return row ? toJob(row) : null;
  }

  nextQueuedAnyProject(): FinetuneJob | null {
    const row = this.database.db
      .prepare(
        `${SELECT_JOBS} WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1`,
      )
      .get() as FinetuneJobRow | undefined;
    return row ? toJob(row) : null;
  }

  hasRunning(): boolean {
    const row = this.database.db
      .prepare("SELECT 1 FROM finetune_jobs WHERE status = 'running' LIMIT 1")
      .get();
    return row !== undefined;
  }

  markRunning(id: string, projectId = this.tenant.projectId): void {
    const timestamp = new Date().toISOString();
    this.database.db
      .prepare(
        `UPDATE finetune_jobs SET status = 'running', started_at = ?, updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(timestamp, timestamp, id, projectId);
  }

  appendLog(
    id: string,
    chunk: string,
    projectId = this.tenant.projectId,
  ): void {
    const job = this.findById(id, projectId);
    if (!job) return;
    const logs = (job.logs + chunk).slice(-MAX_LOG_CHARS);
    this.database.db
      .prepare(
        'UPDATE finetune_jobs SET logs = ?, updated_at = ? WHERE id = ? AND project_id = ?',
      )
      .run(logs, new Date().toISOString(), id, projectId);
  }

  setProgress(
    id: string,
    progress: number,
    projectId = this.tenant.projectId,
  ): void {
    this.database.db
      .prepare(
        `UPDATE finetune_jobs SET progress = ?, updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(
        Math.max(0, Math.min(100, progress)),
        new Date().toISOString(),
        id,
        projectId,
      );
  }

  finish(
    id: string,
    status: Extract<FinetuneStatus, 'completed' | 'failed' | 'cancelled'>,
    options: {
      artifactPath?: string | null;
      error?: string | null;
      progress?: number;
    } = {},
    projectId = this.tenant.projectId,
  ): void {
    const timestamp = new Date().toISOString();
    this.database.db
      .prepare(
        `UPDATE finetune_jobs
         SET status = ?, artifact_path = COALESCE(?, artifact_path), error = ?,
             progress = COALESCE(?, progress), finished_at = ?, updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(
        status,
        options.artifactPath ?? null,
        options.error ?? null,
        options.progress ?? null,
        timestamp,
        timestamp,
        id,
        projectId,
      );
  }

  /** On boot: a job left 'running' lost its child process. */
  recoverInterrupted(): number {
    return this.database.db
      .prepare(
        `UPDATE finetune_jobs
         SET status = 'failed', error = 'Interrupted by an API restart',
             finished_at = ?, updated_at = ?
         WHERE status = 'running'`,
      )
      .run(new Date().toISOString(), new Date().toISOString()).changes;
  }

  delete(id: string): boolean {
    return (
      this.database.db
        .prepare('DELETE FROM finetune_jobs WHERE id = ? AND project_id = ?')
        .run(id, this.tenant.projectId).changes > 0
    );
  }
}

const SELECT_JOBS = `
  SELECT id, project_id AS projectId, base_model AS baseModel, output_name AS outputName, status, dataset,
         hyperparameters, progress, logs, artifact_path AS artifactPath, error,
         created_at AS createdAt, updated_at AS updatedAt,
         started_at AS startedAt, finished_at AS finishedAt
  FROM finetune_jobs`;

function toJob(row: FinetuneJobRow): FinetuneJob {
  let hyperparameters: FinetuneHyperparameters = {
    epochs: 3,
    batchSize: 8,
    learningRate: 5e-5,
    maxLength: 128,
    gradientAccumulation: 1,
    warmupRatio: 0.06,
    fp16: false,
    useLora: false,
  };
  try {
    hyperparameters = {
      ...hyperparameters,
      ...(JSON.parse(row.hyperparameters) as object),
    };
  } catch {
    /* keep defaults */
  }
  return { ...row, hyperparameters };
}
