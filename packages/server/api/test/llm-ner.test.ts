import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LlmNerRecognizer,
  LlmNerSettings,
  parseLlmEntities,
} from '../src/app/pii/recognizers/llm-ner';
import { DetectionError } from '../src/sdk/errors';

const text =
  'Rahul Sharma from Mumbai works at Contoso Bank, 12 MG Road, Pune 411001.';

const settings = (overrides: Partial<LlmNerSettings> = {}): LlmNerSettings => ({
  enabled: true,
  baseUrl: 'http://llm.test/v1',
  apiKey: '',
  model: 'test-model',
  timeoutMs: 5000,
  strict: false,
  maxChars: 12000,
  cacheSize: 10,
  ...overrides,
});

function stubFetch(
  content: string | (() => never),
  counter = { calls: 0 },
): typeof fetch {
  return (async () => {
    counter.calls += 1;
    if (typeof content === 'function') content();
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content } }] }),
    } as Response;
  }) as unknown as typeof fetch;
}

test('parseLlmEntities locates offsets and normalizes type aliases', () => {
  const results = parseLlmEntities(
    text,
    '{"entities":[{"type":"PER","value":"Rahul Sharma"},{"type":"GPE","value":"Mumbai"},{"type":"ORG","value":"Contoso Bank"},{"type":"ADDRESS","value":"12 MG Road, Pune 411001"}]}',
  );
  assert.equal(results.length, 4);
  const person = results[0];
  assert.equal(person.entityType, 'PERSON');
  assert.equal(text.slice(person.start, person.end), 'Rahul Sharma');
  assert.equal(results[1].entityType, 'LOCATION');
  assert.equal(results[2].entityType, 'ORGANIZATION');
  assert.equal(results[3].entityType, 'ADDRESS');
});

test('parseLlmEntities handles code fences, unknown types and missing values', () => {
  assert.deepEqual(parseLlmEntities(text, 'not json at all'), []);
  const results = parseLlmEntities(
    text,
    '```json\n{"entities":[{"type":"EMAIL","value":"x@y.com"},{"type":"PERSON","value":"Nobody Here"}]}\n```',
  );
  assert.equal(results.length, 0);

  const fenced = parseLlmEntities(
    text,
    '```json\n{"entities":[{"type":"PERSON","value":"Rahul Sharma"}]}\n```',
  );
  assert.equal(fenced.length, 1);
});

test('parseLlmEntities assigns duplicate values to distinct occurrences', () => {
  const twice = 'Rahul called. Rahul wrote again.';
  const results = parseLlmEntities(
    twice,
    '{"entities":[{"type":"PERSON","value":"Rahul"},{"type":"PERSON","value":"Rahul"}]}',
  );
  assert.equal(results.length, 2);
  assert.notEqual(results[0].start, results[1].start);
});

test('LlmNerRecognizer calls the chat-completions endpoint and caches', async () => {
  const counter = { calls: 0 };
  const recognizer = new LlmNerRecognizer(
    settings(),
    stubFetch(
      '{"entities":[{"type":"PERSON","value":"Rahul Sharma"},{"type":"LOCATION","value":"Mumbai"}]}',
      counter,
    ),
  );
  const first = await recognizer.analyzeAsync(text);
  const second = await recognizer.analyzeAsync(text);
  assert.equal(first.length, 2);
  assert.deepEqual(second, first);
  assert.equal(counter.calls, 1); // cached
});

test('LlmNerRecognizer is inert when disabled', async () => {
  const counter = { calls: 0 };
  const recognizer = new LlmNerRecognizer(
    settings({ enabled: false }),
    stubFetch('{"entities":[]}', counter),
  );
  assert.deepEqual(await recognizer.analyzeAsync(text), []);
  assert.equal(counter.calls, 0);
});

test('LlmNerRecognizer swallows failures unless strict', async () => {
  const failing = (() => {
    throw new Error('connection refused');
  }) as () => never;

  const lenient = new LlmNerRecognizer(settings(), stubFetch(failing));
  assert.deepEqual(await lenient.analyzeAsync(text), []);

  const strict = new LlmNerRecognizer(
    settings({ strict: true }),
    stubFetch(failing),
  );
  await assert.rejects(() => strict.analyzeAsync(text), DetectionError);
});
