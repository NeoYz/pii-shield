import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChildProcess, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FinetuneJob, FinetuneRepository } from './finetune.repository';
import { CreateFinetuneJobDto } from './finetune.dto';
import { AuditService } from '../audit/audit.service';
import {
  FinetunedModelsRepository,
  FinetunedModel,
} from '../settings/finetuned-models.repository';
import { TenantService } from '../projects/tenant.service';

/**
 * Fine-tuning job orchestration.
 *
 * Training itself runs in the training worker (`packages/sidecar/finetune.py`) with
 * Hugging Face Transformers, because no Node runtime can train a BERT NER
 * model. This service queues jobs, spawns the trainer, streams its logs and
 * progress into SQLite, registers the exported model, and exposes it in the
 * NER model selector.
 */
@Injectable()
export class FinetuneService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FinetuneService.name);
  private readonly dataDir: string;
  private readonly pythonBin: string;
  private readonly scriptPath: string;

  private child: ChildProcess | null = null;
  private currentJobId: string | null = null;

  constructor(
    private readonly repository: FinetuneRepository,
    private readonly models: FinetunedModelsRepository,
    private readonly audit: AuditService,
    config: ConfigService,
    private readonly tenant: TenantService = new TenantService(),
  ) {
    this.dataDir = resolve(
      config.get<string>('FINETUNE_DATA_DIR') ?? 'data/finetune',
    );
    this.pythonBin = config.get<string>('FINETUNE_PYTHON') ?? 'python3';
    this.scriptPath = resolve(
      config.get<string>('FINETUNE_SCRIPT') ??
        join('..', '..', 'sidecar', 'finetune.py'),
    );
  }

  onModuleInit(): void {
    const recovered = this.repository.recoverInterrupted();
    if (recovered)
      this.logger.warn(
        `Marked ${recovered} interrupted fine-tune job(s) as failed`,
      );
    this.pump();
  }

  onModuleDestroy(): void {
    this.child?.kill('SIGTERM');
  }

  list(): FinetuneJob[] {
    return this.repository.findAll();
  }

  get(id: string): FinetuneJob {
    const job = this.repository.findById(id);
    if (!job) throw new NotFoundException(`Fine-tune job '${id}' not found.`);
    return job;
  }

  create(dto: CreateFinetuneJobDto, actor: string): FinetuneJob {
    validateDataset(dto.dataset);
    const job = this.repository.create({
      baseModel: dto.baseModel,
      outputName: dto.outputName,
      dataset: dto.dataset,
      hyperparameters: {
        epochs: dto.epochs ?? 3,
        batchSize: dto.batchSize ?? 8,
        learningRate: dto.learningRate ?? 5e-5,
        maxLength: dto.maxLength ?? 128,
        gradientAccumulation: dto.gradientAccumulation ?? 1,
        warmupRatio: dto.warmupRatio ?? 0.06,
        fp16: dto.fp16 ?? false,
        useLora: dto.useLora ?? false,
      },
    });
    this.audit.record(
      'FINETUNE_JOB_CREATED',
      job.id,
      job.outputName,
      { baseModel: job.baseModel, ...job.hyperparameters },
      actor,
    );
    this.pump();
    return job;
  }

  cancel(id: string, actor: string): FinetuneJob {
    const job = this.get(id);
    if (job.status !== 'queued' && job.status !== 'running') {
      throw new BadRequestException(`Job '${id}' is already ${job.status}.`);
    }
    this.repository.finish(id, 'cancelled', { error: 'Cancelled by user' });
    this.audit.record('FINETUNE_JOB_CANCELLED', id, job.outputName, '', actor);
    if (this.currentJobId === id) {
      // The close handler cleans up and pumps the next job.
      this.child?.kill('SIGTERM');
    } else {
      this.pump();
    }
    return this.get(id);
  }

  remove(id: string, actor: string): void {
    const job = this.get(id);
    if (job.status === 'running') {
      throw new BadRequestException('Cancel the job before deleting it.');
    }
    this.repository.delete(id);
    this.audit.record('FINETUNE_JOB_DELETED', id, job.outputName, '', actor);
  }

  listModels(): FinetunedModel[] {
    return this.models.findAll();
  }

  removeModel(id: string, actor: string): void {
    const model = this.models.findById(id);
    if (!model)
      throw new NotFoundException(`Fine-tuned model '${id}' not found.`);
    this.models.delete(id);
    this.audit.record(
      'FINETUNE_MODEL_DELETED',
      model.modelId,
      model.name,
      '',
      actor,
    );
  }

  /* ------------------------------------------------------------------ */

  /** Start the next queued job when nothing is running. */
  private pump(): void {
    if (this.child) return;
    const job = this.repository.nextQueuedAnyProject();
    if (!job) return;
    this.tenant.run(job.projectId, () => this.run(job));
  }

  private run(job: FinetuneJob): void {
    const jobDir = join(this.dataDir, job.id);
    mkdirSync(jobDir, { recursive: true });
    const datasetPath = join(jobDir, 'dataset.jsonl');
    writeFileSync(datasetPath, job.dataset);
    const outputDir = join(jobDir, 'output');

    this.repository.markRunning(job.id, job.projectId);
    this.currentJobId = job.id;

    const args = [
      this.scriptPath,
      '--dataset',
      datasetPath,
      '--base-model',
      job.baseModel,
      '--output-dir',
      outputDir,
      '--epochs',
      String(job.hyperparameters.epochs),
      '--batch-size',
      String(job.hyperparameters.batchSize),
      '--learning-rate',
      String(job.hyperparameters.learningRate),
      '--max-length',
      String(job.hyperparameters.maxLength),
      '--gradient-accumulation',
      String(job.hyperparameters.gradientAccumulation),
      '--warmup-ratio',
      String(job.hyperparameters.warmupRatio),
      ...(job.hyperparameters.fp16 ? ['--fp16'] : []),
      ...(job.hyperparameters.useLora ? ['--use-lora'] : []),
    ];

    this.repository.appendLog(
      job.id,
      `$ ${this.pythonBin} ${args.join(' ')}\n`,
      job.projectId,
    );

    let child: ChildProcess;
    try {
      child = spawn(this.pythonBin, args, {
        env: { ...process.env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (cause) {
      this.repository.finish(
        job.id,
        'failed',
        { error: String(cause) },
        job.projectId,
      );
      this.currentJobId = null;
      this.pump();
      return;
    }
    this.child = child;

    const consume = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      // Continuations of a cross-project worker must carry the job's tenant
      // explicitly: the ambient AsyncLocalStorage context is not a contract.
      this.repository.appendLog(job.id, text, job.projectId);
      for (const match of text.matchAll(/PROGRESS\s+(\d+(?:\.\d+)?)/g)) {
        this.repository.setProgress(job.id, Number(match[1]), job.projectId);
      }
    };
    child.stdout?.on('data', consume);
    child.stderr?.on('data', consume);

    child.on('error', (cause) => {
      this.repository.appendLog(
        job.id,
        `\n[spawn error] ${cause.message}\n`,
        job.projectId,
      );
      if (
        this.repository.findById(job.id, job.projectId)?.status === 'running'
      ) {
        this.repository.finish(
          job.id,
          'failed',
          { error: cause.message },
          job.projectId,
        );
      }
      this.child = null;
      this.currentJobId = null;
      this.pump();
    });

    child.on('close', (code, signal) => {
      const current = this.repository.findById(job.id, job.projectId);
      this.child = null;
      this.currentJobId = null;

      if (current?.status === 'running') {
        if (code === 0) {
          this.complete(job, outputDir);
        } else {
          this.repository.finish(
            job.id,
            'failed',
            {
              error: `Trainer exited with ${code !== null ? `code ${code}` : `signal ${signal}`}`,
            },
            job.projectId,
          );
        }
      }
      this.pump();
    });
  }

  private complete(job: FinetuneJob, outputDir: string): void {
    const modelDir = existsSync(join(outputDir, 'onnx', 'model.onnx'))
      ? join(outputDir, 'onnx')
      : outputDir;
    if (!existsSync(join(modelDir, 'model.onnx'))) {
      this.repository.finish(job.id, 'failed', {
        error: `Training finished but no model.onnx was found in ${outputDir}`,
      });
      return;
    }

    const targetDir = join(this.dataDir, 'models', 'local-ft', job.outputName);
    mkdirSync(join(this.dataDir, 'models', 'local-ft'), { recursive: true });
    cpSync(outputDir, targetDir, { recursive: true });

    const modelId = `local-ft/${job.outputName}`;
    this.models.create(
      {
        name: job.outputName,
        baseModel: job.baseModel,
        modelId,
        path: targetDir,
        jobId: job.id,
      },
      job.projectId,
    );
    this.repository.finish(
      job.id,
      'completed',
      {
        artifactPath: targetDir,
        progress: 100,
      },
      job.projectId,
    );
    this.audit.record(
      'FINETUNE_MODEL_REGISTERED',
      job.id,
      job.outputName,
      { modelId },
      'trainer',
    );
  }
}

/** Validate the JSONL dataset (text + entity spans) before queueing. */
export function validateDataset(dataset: string): void {
  const lines = dataset
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    throw new BadRequestException(
      'dataset must contain at least one JSONL row',
    );
  }
  lines.forEach((line, index) => {
    try {
      const row = JSON.parse(line) as {
        text?: unknown;
        entities?: Array<{
          entityType?: unknown;
          start?: unknown;
          end?: unknown;
        }>;
      };
      if (typeof row.text !== 'string' || !row.text) {
        throw new Error('missing "text"');
      }
      if (!Array.isArray(row.entities)) {
        throw new Error('missing "entities" array');
      }
      row.entities.forEach((entity, entityIndex) => {
        if (
          typeof entity.entityType !== 'string' ||
          typeof entity.start !== 'number' ||
          typeof entity.end !== 'number'
        ) {
          throw new Error(
            `entity ${entityIndex} needs entityType, start and end`,
          );
        }
      });
    } catch (cause) {
      throw new BadRequestException(
        `dataset line ${index + 1}: ${(cause as Error).message}`,
      );
    }
  });
}
