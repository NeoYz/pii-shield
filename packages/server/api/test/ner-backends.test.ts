import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TransformersNerRecognizer,
  transformersNerSettingsFromEnv,
  toRecognizerResults,
  TokenClassificationOutput,
} from '../src/app/pii/recognizers/transformers-ner';
import {
  PresidioNerRecognizer,
  presidioNerSettingsFromEnv,
} from '../src/app/pii/recognizers/presidio-ner';
import { NerCoordinator } from '../src/app/pii/recognizers/ner-coordinator';
import {
  LlmNerBackend,
  PresidioNerBackend,
  TransformersNerBackend,
} from '../src/app/pii/recognizers/ner-backends';
import {
  LlmNerRecognizer,
  llmNerSettingsFromEnv,
} from '../src/app/pii/recognizers/llm-ner';

const text = 'Rahul Sharma works at Contoso Bank in Mumbai.';

/* ------------------------------------------------------------------ */
/* Transformers.js / ONNX                                             */
/* ------------------------------------------------------------------ */

test('toRecognizerResults maps labels, merges word pieces and filters by score', () => {
  const output: TokenClassificationOutput[] = [
    { entity_group: 'PER', word: 'Rahul', score: 0.99, start: 0, end: 5 },
    { entity_group: 'PER', word: 'Sharma', score: 0.97, start: 6, end: 12 },
    {
      entity_group: 'ORG',
      word: 'Contoso Bank',
      score: 0.95,
      start: 23,
      end: 35,
    },
    { entity_group: 'LOC', word: 'Mumbai', score: 0.4, start: 39, end: 45 },
    { entity_group: 'MISC', word: 'works', score: 0.9, start: 13, end: 18 },
  ];
  const results = toRecognizerResults(text, output, 0.6);
  assert.equal(results.length, 2);
  assert.equal(results[0].entityType, 'PERSON');
  assert.equal(text.slice(results[0].start, results[0].end), 'Rahul Sharma');
  assert.equal(results[1].entityType, 'ORGANIZATION');
});

test('TransformersNerRecognizer caches and tolerates pipeline failures', async () => {
  const settings = transformersNerSettingsFromEnv({
    TRANSFORMERS_NER_ENABLED: 'true',
    TRANSFORMERS_NER_THRESHOLD: '0.5',
  } as NodeJS.ProcessEnv);
  let calls = 0;
  const recognizer = new TransformersNerRecognizer(settings, async () => {
    calls += 1;
    return async () => [
      {
        entity_group: 'PER',
        word: 'Rahul Sharma',
        score: 0.9,
        start: 0,
        end: 12,
      },
    ];
  });

  const first = await recognizer.analyzeAsync(text);
  const second = await recognizer.analyzeAsync(text);
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  assert.equal(calls, 1); // pipeline created once, result cached

  const broken = new TransformersNerRecognizer(
    settings,
    async () => async () => {
      throw new Error('model unavailable');
    },
  );
  assert.deepEqual(await broken.analyzeAsync('Other text'), []);
});

test('TransformersNerRecognizer is inert when disabled', async () => {
  const settings = transformersNerSettingsFromEnv({} as NodeJS.ProcessEnv);
  let called = false;
  const recognizer = new TransformersNerRecognizer(settings, async () => {
    called = true;
    return async () => [];
  });
  assert.deepEqual(await recognizer.analyzeAsync(text), []);
  assert.equal(called, false);
});

/* ------------------------------------------------------------------ */
/* Presidio sidecar                                                   */
/* ------------------------------------------------------------------ */

function stubFetch(payload: unknown, ok = true): typeof fetch {
  return (async () => ({
    ok,
    status: ok ? 200 : 503,
    json: async () => payload,
  })) as unknown as typeof fetch;
}

test('PresidioNerRecognizer maps sidecar entities (NRP → PERSON)', async () => {
  const settings = presidioNerSettingsFromEnv({
    PRESIDIO_NER_ENABLED: 'true',
  } as NodeJS.ProcessEnv);
  const recognizer = new PresidioNerRecognizer(
    settings,
    stubFetch([
      { entity_type: 'NRP', start: 0, end: 12, score: 0.9 },
      { entity_type: 'LOCATION', start: 39, end: 45, score: 0.8 },
    ]),
  );
  const results = await recognizer.analyzeAsync(text);
  assert.equal(results.length, 2);
  assert.equal(results[0].entityType, 'PERSON');
  assert.equal(results[1].entityType, 'LOCATION');
});

test('PresidioNerRecognizer swallows errors unless strict', async () => {
  const settings = presidioNerSettingsFromEnv({
    PRESIDIO_NER_ENABLED: 'true',
  } as NodeJS.ProcessEnv);
  const lenient = new PresidioNerRecognizer(settings, stubFetch({}, false));
  assert.deepEqual(await lenient.analyzeAsync(text), []);

  const strict = new PresidioNerRecognizer(
    { ...settings, strict: true },
    stubFetch({}, false),
  );
  await assert.rejects(
    () => strict.analyzeAsync(text),
    /Presidio sidecar returned 503/,
  );
});

/* ------------------------------------------------------------------ */
/* Coordinator                                                        */
/* ------------------------------------------------------------------ */

test('NerCoordinator merges enabled backends and survives failures', async () => {
  const llm = new LlmNerRecognizer(
    llmNerSettingsFromEnv({ LLM_NER_ENABLED: 'true' } as NodeJS.ProcessEnv),
    stubFetch({
      choices: [
        {
          message: {
            content: '{"entities":[{"type":"PERSON","value":"Rahul Sharma"}]}',
          },
        },
      ],
    }),
  );
  const transformers = new TransformersNerRecognizer(
    transformersNerSettingsFromEnv({
      TRANSFORMERS_NER_ENABLED: 'true',
    } as NodeJS.ProcessEnv),
    async () => async () => {
      throw new Error('boom'); // failure must not break the request
    },
  );
  const presidio = new PresidioNerRecognizer(
    presidioNerSettingsFromEnv({
      PRESIDIO_NER_ENABLED: 'true',
    } as NodeJS.ProcessEnv),
    stubFetch([{ entity_type: 'LOCATION', start: 39, end: 45, score: 0.8 }]),
  );

  const coordinator = new NerCoordinator([
    new LlmNerBackend(llm),
    new TransformersNerBackend(transformers),
    new PresidioNerBackend(presidio),
  ]);
  assert.deepEqual(coordinator.backends, ['llm', 'transformers', 'presidio']);
  const results = await coordinator.analyze(text);
  const types = results.map((result) => result.entityType).sort();
  assert.deepEqual(types, ['LOCATION', 'PERSON']);
});

test('NerCoordinator is inert when no backend is enabled', async () => {
  const coordinator = new NerCoordinator([
    new LlmNerBackend(
      new LlmNerRecognizer(llmNerSettingsFromEnv({} as NodeJS.ProcessEnv)),
    ),
    new TransformersNerBackend(
      new TransformersNerRecognizer(
        transformersNerSettingsFromEnv({} as NodeJS.ProcessEnv),
      ),
    ),
    new PresidioNerBackend(
      new PresidioNerRecognizer(
        presidioNerSettingsFromEnv({} as NodeJS.ProcessEnv),
      ),
    ),
  ]);
  assert.deepEqual(coordinator.backends, []);
  assert.deepEqual(await coordinator.analyze(text), []);
});

/* ------------------------------------------------------------------ */
/* Model selection                                                    */
/* ------------------------------------------------------------------ */

test('setModel switches the pipeline and clears the cache', async () => {
  const settings = transformersNerSettingsFromEnv({
    TRANSFORMERS_NER_ENABLED: 'true',
  } as NodeJS.ProcessEnv);
  const seen: string[] = [];
  const recognizer = new TransformersNerRecognizer(settings, async (model) => {
    seen.push(model);
    return async () => [
      { entity_group: 'PER', word: 'Rahul', score: 0.9, start: 0, end: 5 },
    ];
  });

  await recognizer.analyzeAsync(text);
  recognizer.setModel('HooshvareLab/bert-fa-base-uncased-ner-peyma');
  assert.equal(recognizer.model, 'HooshvareLab/bert-fa-base-uncased-ner-peyma');
  await recognizer.analyzeAsync(text);

  assert.deepEqual(seen, [
    'Xenova/bert-base-NER',
    'HooshvareLab/bert-fa-base-uncased-ner-peyma',
  ]);
});

test('dtype is forwarded to the pipeline factory', async () => {
  const settings = transformersNerSettingsFromEnv({
    TRANSFORMERS_NER_ENABLED: 'true',
    TRANSFORMERS_NER_DTYPE: 'q8',
  } as NodeJS.ProcessEnv);
  const seen: Array<Record<string, unknown> | undefined> = [];
  const recognizer = new TransformersNerRecognizer(
    settings,
    async (_model, options) => {
      seen.push(options);
      return async () => [];
    },
  );
  await recognizer.analyzeAsync(text);
  assert.deepEqual(seen[0], { dtype: 'q8' });
});
