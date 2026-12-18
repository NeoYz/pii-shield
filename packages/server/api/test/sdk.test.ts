import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PiiEngine } from '../src/app/pii/engine/engine';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';
import {
  AesGcmCodec,
  AnonymizationPolicy,
  BatchProcessor,
  InMemoryMappingStore,
  InMemorySessionStore,
  JsonFileMappingStore,
  PiiMiddleware,
  SqliteSessionStore,
  StreamingDeanonymizer,
} from '../src/sdk';

const engine = new PiiEngine(createDefaultRecognizers());
const tempDir = mkdtempSync(join(tmpdir(), 'pii-shield-'));

test('conversation keeps the same placeholder across turns', () => {
  const middleware = new PiiMiddleware({ engine });
  const first = middleware.anonymize(
    'conv-1',
    'Rahul Sharma called yesterday.',
  );
  const second = middleware.anonymize(
    'conv-1',
    'Rahul Sharma wrote again today.',
  );
  const placeholder = (text: string) => text.match(/\{\{PERSON_\d+\}\}/)?.[0];

  const firstPlaceholder = placeholder(first.anonymizedText);
  const secondPlaceholder = placeholder(second.anonymizedText);
  assert.ok(firstPlaceholder);
  assert.equal(firstPlaceholder, secondPlaceholder);
  assert.equal(
    middleware.deanonymize('conv-1', `Hi ${secondPlaceholder}, thanks`),
    'Hi Rahul Sharma, thanks',
  );
  assert.ok(middleware.clear('conv-1'));
});

test('streaming deanonymizer never leaks a split placeholder', () => {
  const sd = new StreamingDeanonymizer({ '{{PERSON_1}}': 'Rahul Sharma' });
  const chunks = ['Hello {{PER', 'SON_1}}', ' and {{PERSON', '_1}}!'];
  const output = chunks.map((chunk) => sd.feed(chunk)).join('') + sd.flush();
  assert.equal(output, 'Hello Rahul Sharma and Rahul Sharma!');
  assert.throws(() => sd.feed('more'));
});

test('policy supports snake_case dicts and positive include filters', () => {
  const policy = AnonymizationPolicy.fromDict({
    strategies: { EMAIL_ADDRESS: 'hash' },
    allow_list: ['Contoso Bank'],
    entity_type_include_list: ['EMAIL_ADDRESS'],
    score_threshold: 0.5,
  });
  assert.equal(policy.allowList[0], 'Contoso Bank');
  assert.deepEqual(policy.toAnonymizeOptions().entityTypeIncludeList, [
    'EMAIL_ADDRESS',
  ]);
  const roundTrip = AnonymizationPolicy.fromDict(policy.toDict() as never);
  assert.equal(roundTrip.strategies.EMAIL_ADDRESS, 'hash');
});

test('policy loads from YAML', () => {
  const path = join(tempDir, 'policy.yml');
  writeFileSync(
    path,
    'strategies:\n  PERSON: fake\nallow_list:\n  - Acme Corp\n',
  );
  const policy = AnonymizationPolicy.fromYaml(path);
  assert.equal(policy.strategies.PERSON, 'fake');
  assert.deepEqual(policy.allowList, ['Acme Corp']);
});

test('SQLite session store round-trips state with a codec', () => {
  const store = new SqliteSessionStore(
    join(tempDir, 'sessions.db'),
    new AesGcmCodec('test-secret'),
  );
  const middleware = new PiiMiddleware({ engine, store });
  const first = middleware.anonymize('conv-db', 'Email rahul@example.com');
  const placeholder = Object.keys(first.entityMapping)[0];
  assert.ok(placeholder);
  const restored = middleware.deanonymize('conv-db', `${placeholder} again`);
  assert.equal(restored, 'rahul@example.com again');
  store.close();
});

test('in-memory session store honours TTL', async () => {
  const store = new InMemorySessionStore();
  const middleware = new PiiMiddleware({ engine, store, ttl: 1 });
  middleware.anonymize('ttl-conv', 'Rahul Sharma');
  assert.ok(store.load('ttl-conv'));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(store.load('ttl-conv'), null);
});

test('batch processor handles texts and CSV', async () => {
  const processor = new BatchProcessor(engine, { maxWorkers: 2 });
  const batch = await processor.anonymizeTextsAsync([
    'Email a@example.com',
    'Call +91 98450 12345',
    '',
  ]);
  assert.equal(batch.total, 3);
  assert.equal(batch.failed, 0);

  const input = join(tempDir, 'in.csv');
  const output = join(tempDir, 'out.csv');
  writeFileSync(
    input,
    'id,notes\n1,"Email rahul@example.com"\n2,"Call +91 98450 12345"\n',
  );
  const csvBatch = processor.anonymizeCsv(input, output, ['notes']);
  assert.equal(csvBatch.failed, 0);
  const produced = readFileSync(output, 'utf8');
  assert.ok(!produced.includes('rahul@example.com'));
  assert.ok(produced.includes('{{EMAIL_ADDRESS_1}}'));
});

test('mapping stores persist and return records', () => {
  const result = engine.anonymize('Email rahul@example.com');
  const memory = new InMemoryMappingStore();
  const memoryId = memory.save(result);
  assert.equal(
    memory.get(memoryId)?.entityMapping['{{EMAIL_ADDRESS_1}}'],
    'rahul@example.com',
  );

  const json = new JsonFileMappingStore(join(tempDir, 'mappings.json'));
  const jsonId = json.save(result);
  assert.equal(json.get(jsonId)?.anonymizedText, result.anonymizedText);
  assert.ok(json.delete(jsonId));
});

test('AES-GCM codec round-trips and rejects tampering', () => {
  const codec = new AesGcmCodec('secret');
  const token = codec.encode('hello PII');
  assert.match(token, /^enc:/);
  assert.equal(codec.decode(token), 'hello PII');
  assert.throws(() => codec.decode(`${token.slice(0, -4)}AAAA`));
});
