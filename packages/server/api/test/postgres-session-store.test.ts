import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { AesGcmCodec } from '@pii-shield/sdk';
import { ConversationState } from '@pii-shield/sdk';
import { PostgresSessionStore } from '@pii-shield/sdk';

const url = process.env.TEST_POSTGRES_URL;
const skip = url ? false : 'TEST_POSTGRES_URL is not set';
const table = 'pii_conversations_it';
const pool = url ? new Pool({ connectionString: url }) : null;

function makeStore(): PostgresSessionStore {
  return new PostgresSessionStore({
    connectionString: url as string,
    codec: new AesGcmCodec('integration-secret'),
    table,
  });
}

before(async () => {
  if (!pool) return;
  await pool.query(`DROP TABLE IF EXISTS ${table} CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS ${table}_migrations CASCADE`);
});

after(async () => {
  if (!pool) return;
  await pool.query(`DROP TABLE IF EXISTS ${table} CASCADE`);
  await pool.query(`DROP TABLE IF EXISTS ${table}_migrations CASCADE`);
  await pool.end();
});

test('durable stores require an encryption codec', { skip }, () => {
  assert.throws(
    () =>
      new PostgresSessionStore({
        connectionString: url as string,
      } as never),
    /ValueCodec/,
  );
  assert.throws(
    () =>
      new PostgresSessionStore({
        connectionString: url as string,
        codec: new AesGcmCodec('x'),
        table: 'bad; DROP TABLE x',
      }),
    /Invalid conversation table/,
  );
});

test('state round-trips and is encrypted at rest', { skip }, async () => {
  const store = makeStore();
  try {
    const state = new ConversationState();
    state.namespace = 'ns';
    state.entityMapping['{{PII_ns_PERSON_1}}'] = 'Rahul Sharma';
    await store.save('conv-1', state, 3600);

    const loaded = await store.load('conv-1');
    assert.equal(loaded?.entityMapping['{{PII_ns_PERSON_1}}'], 'Rahul Sharma');
    assert.equal(loaded?.namespace, 'ns');

    const raw = await pool!.query(
      `SELECT state FROM ${table} WHERE conversation_id = 'conv-1'`,
    );
    assert.match(raw.rows[0].state, /^enc:/);
    assert.ok(!raw.rows[0].state.includes('Rahul'));
    assert.ok(!raw.rows[0].state.includes('{{PII_ns_PERSON_1}}'));
  } finally {
    await store.close();
  }
});

test('expired state is deleted on read', { skip }, async () => {
  const store = makeStore();
  try {
    await store.save('conv-ttl', new ConversationState(), 3600);
    await pool!.query(
      `UPDATE ${table} SET expires_at = 0 WHERE conversation_id = 'conv-ttl'`,
    );
    assert.equal(await store.load('conv-ttl'), null);
    const remaining = await pool!.query(
      `SELECT 1 FROM ${table} WHERE conversation_id = 'conv-ttl'`,
    );
    assert.equal(remaining.rowCount, 0);
  } finally {
    await store.close();
  }
});

test('stale writes are rejected', { skip }, async () => {
  const store = makeStore();
  try {
    await store.save('conv-cas', new ConversationState(), 3600);
    const first = (await store.load('conv-cas')) as ConversationState;
    const second = (await store.load('conv-cas')) as ConversationState;
    second.entityMapping.b = '2';
    await store.save('conv-cas', second);
    first.entityMapping.c = '3';
    await assert.rejects(
      () => store.save('conv-cas', first),
      /Concurrent update/,
    );
  } finally {
    await store.close();
  }
});

test('conversations are isolated and deletable', { skip }, async () => {
  const store = makeStore();
  try {
    const state = new ConversationState();
    state.entityMapping.a = '1';
    await store.save('conv-a', state, 3600);
    assert.equal(await store.load('conv-b'), null);
    assert.equal(await store.delete('conv-a'), true);
    assert.equal(await store.delete('conv-a'), false);
    assert.equal(await store.load('conv-a'), null);
  } finally {
    await store.close();
  }
});

test('concurrent instances migrate the schema once', { skip }, async () => {
  const first = makeStore();
  const second = makeStore();
  try {
    await Promise.all([first.load('shared'), second.load('shared')]);
    const migrations = await pool!.query(
      `SELECT id FROM ${table}_migrations ORDER BY id`,
    );
    assert.deepEqual(
      migrations.rows.map((row) => row.id),
      ['0001-conversations', '0002-expires-index'],
    );
    await first.save('shared', new ConversationState());
    assert.notEqual(await second.load('shared'), null);
  } finally {
    await first.close();
    await second.close();
  }
});
