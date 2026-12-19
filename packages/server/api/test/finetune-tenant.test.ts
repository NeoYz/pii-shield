import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { TenantService } from '../src/app/projects/tenant.service';
import {
  FinetuneHyperparameters,
  FinetuneRepository,
} from '../src/app/finetune/finetune.repository';
import { FinetunedModelsRepository } from '../src/app/settings/finetuned-models.repository';

const hyperparameters: FinetuneHyperparameters = {
  epochs: 1,
  batchSize: 1,
  learningRate: 0.001,
  maxLength: 64,
  gradientAccumulation: 1,
  warmupRatio: 0,
  fp16: false,
  useLora: false,
};

function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const tenant = new TenantService();
  return {
    db,
    tenant,
    jobs: new FinetuneRepository(db, tenant),
    models: new FinetunedModelsRepository(db, tenant),
  };
}

test('worker continuations act on the job project, not the ambient tenant', () => {
  const { db, tenant, jobs } = setup();
  const job = tenant.run('project-a', () =>
    jobs.create({
      baseModel: 'bert',
      outputName: 'model-a',
      dataset: '{"text":"x"}',
      hyperparameters,
    }),
  );

  tenant.run('project-b', () => {
    // Ambient tenant is B: a plain lookup must not see A's job.
    assert.equal(jobs.findById(job.id), null);
    // The worker passes the job's project explicitly, even from B.
    jobs.appendLog(job.id, 'worker log', job.projectId);
    jobs.setProgress(job.id, 50, job.projectId);
    jobs.finish(job.id, 'failed', { error: 'trainer failed' }, job.projectId);
    // Without the explicit id, B cannot write to A's job.
    jobs.appendLog(job.id, 'cross-tenant leak');
  });

  tenant.run('project-a', () => {
    const loaded = jobs.findById(job.id);
    assert.equal(loaded?.status, 'failed');
    assert.equal(loaded?.progress, 50);
    assert.match(loaded?.logs ?? '', /worker log/);
    assert.ok(!(loaded?.logs ?? '').includes('cross-tenant leak'));
  });
  db.onModuleDestroy();
});

test('fine-tuned model registration honours an explicit project', () => {
  const { db, tenant, models } = setup();
  tenant.run('project-b', () =>
    models.create(
      {
        name: 'model-a',
        baseModel: 'bert',
        modelId: 'local-ft/model-a',
        path: '/tmp/model-a',
        jobId: 'job-1',
      },
      'project-a',
    ),
  );
  tenant.run('project-a', () => assert.equal(models.findAll().length, 1));
  tenant.run('project-b', () => assert.equal(models.findAll().length, 0));
  db.onModuleDestroy();
});
