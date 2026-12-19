import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AesGcmCodec,
  SqliteSessionStore,
  ConversationState,
} from '@pii-shield/sdk';

test('durable conversation storage refuses plaintext by default', () => {
  assert.throws(() => new SqliteSessionStore(':memory:'), /ValueCodec/);
  const explicit = new SqliteSessionStore(':memory:', undefined, {
    allowPlaintext: true,
  });
  explicit.close();
});

test('conversation state is encrypted at rest in SQLite', () => {
  const store = new SqliteSessionStore(':memory:', new AesGcmCodec('secret'));
  const state = new ConversationState();
  state.entityMapping['{{PERSON_1}}'] = 'Rahul Sharma';
  store.save('conv', state);

  const loaded = store.load('conv');
  assert.equal(loaded?.entityMapping['{{PERSON_1}}'], 'Rahul Sharma');
  store.close();
});

test('stale conversation writes are rejected (optimistic concurrency)', () => {
  const store = new SqliteSessionStore(':memory:', new AesGcmCodec('secret'));
  const initial = new ConversationState();
  initial.entityMapping['a'] = '1';
  store.save('conv', initial);

  const stale = store.load('conv') as ConversationState;
  const fresh = store.load('conv') as ConversationState;
  fresh.entityMapping['b'] = '2';
  store.save('conv', fresh);

  stale.entityMapping['c'] = '3';
  assert.throws(() => store.save('conv', stale), /Concurrent update/);
  store.close();
});

test('oversized conversation state is rejected on load', () => {
  const store = new SqliteSessionStore(':memory:', new AesGcmCodec('secret'));
  const state = new ConversationState();
  for (let i = 0; i < 10_001; i++) state.entityMapping[`k${i}`] = 'v';
  store.save('conv', state);
  assert.throws(() => store.load('conv'), /limit 10000/);
  store.close();
});
