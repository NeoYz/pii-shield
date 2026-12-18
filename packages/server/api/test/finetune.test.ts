import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { FinetuneRepository } from '../src/app/finetune/finetune.repository';
import {
  FinetuneService,
  validateDataset,
} from '../src/app/finetune/finetune.service';
import { FinetunedModelsRepository } from '../src/app/settings/finetuned-models.repository';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';

const DATASET = JSON.stringify({
  text: 'Rahul Sharma lives in Mumbai',
  entities: [
    { entityType: 'PERSON', start: 0, end: 12 },
    { entityType: 'LOCATION', start: 22, end: 28 },
  ],
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'pii-finetune-'));
  const trainer = join(dir, 'trainer.js');
  writeFileSync(
    trainer,
    `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const get = (name) => args[args.indexOf(name) + 1];
const out = get('--output-dir');
console.log('training ' + get('--base-model'));
console.log('PROGRESS 25');
setTimeout(() => {
  fs.mkdirSync(path.join(out, 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(out, 'onnx', 'model.onnx'), 'fake-onnx');
  fs.writeFileSync(path.join(out, 'config.json'), '{}');
  console.log('PROGRESS 100');
  process.exit(0);
}, 250);
`,
  );

  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const repository = new FinetuneRepository(db);
  const models = new FinetunedModelsRepository(db);
  const audit = new AuditService(new AuditRepository(db));
  const config = new ConfigService({
    FINETUNE_PYTHON: process.execPath,
    FINETUNE_SCRIPT: trainer,
    FINETUNE_DATA_DIR: join(dir, 'data'),
  });
  const service = new FinetuneService(repository, models, audit, config);
  service.onModuleInit();
  return { db, dir, repository, models, service };
}

async function waitFor(
  check: () => boolean,
  timeoutMs = 8000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

test('a fine-tuning job runs, reports progress and registers its model', async () => {
  const { db, repository, models, service } = setup();
  const job = service.create(
    {
      baseModel: 'Xenova/bert-base-NER',
      outputName: 'demo-ner',
      dataset: DATASET,
    },
    'tester',
  );
  assert.equal(job.status, 'queued');

  assert.ok(
    await waitFor(() => repository.findById(job.id)?.status === 'completed'),
  );
  const finished = repository.findById(job.id);
  assert.equal(finished?.progress, 100);
  assert.match(finished?.logs ?? '', /PROGRESS 25/);
  assert.ok(finished?.artifactPath);

  const registered = models.findAll();
  assert.equal(registered.length, 1);
  assert.equal(registered[0].modelId, 'local-ft/demo-ner');
  assert.equal(registered[0].jobId, job.id);

  service.onModuleDestroy();
  db.onModuleDestroy();
});

test('a failing trainer marks the job failed and keeps the log', async () => {
  const { db, dir, repository, service } = setup();
  const failing = join(dir, 'fail.js');
  writeFileSync(failing, "console.log('boom'); process.exit(3);");

  // Swap the script through a fresh service sharing the same repositories.
  const models = new FinetunedModelsRepository(db);
  const audit = new AuditService(new AuditRepository(db));
  const service2 = new FinetuneService(
    repository,
    models,
    audit,
    new ConfigService({
      FINETUNE_PYTHON: process.execPath,
      FINETUNE_SCRIPT: failing,
      FINETUNE_DATA_DIR: join(dir, 'data2'),
    }),
  );
  service2.onModuleInit();
  const job = service2.create(
    {
      baseModel: 'Xenova/bert-base-NER',
      outputName: 'broken',
      dataset: DATASET,
    },
    'tester',
  );
  assert.ok(
    await waitFor(() => repository.findById(job.id)?.status === 'failed'),
  );
  const finished = repository.findById(job.id);
  assert.match(finished?.error ?? '', /exited with code 3/);
  assert.match(finished?.logs ?? '', /boom/);

  service.onModuleDestroy();
  service2.onModuleDestroy();
  db.onModuleDestroy();
});

test('invalid datasets are rejected before queueing', () => {
  assert.throws(() => validateDataset(''), /at least one JSONL row/);
  assert.throws(() => validateDataset('{"text": "x"}'), /missing "entities"/);
  assert.throws(
    () => validateDataset('{"text": "x", "entities": [{"entityType": "X"}]}'),
    /needs entityType, start and end/,
  );
  assert.doesNotThrow(() => validateDataset(DATASET));
});
