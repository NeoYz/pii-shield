import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkText,
  dedupeSpans,
  NYM_PII_LABEL_MAP,
  TransformersNerRecognizer,
  transformersNerSettingsFromEnv,
  toRecognizerResults,
  TokenClassificationOutput,
} from '../src/app/pii/recognizers/transformers-ner';
import {
  codePointSpanToUtf16,
  utf16ToCodePointIndex,
} from '../src/app/pii/recognizers/offsets';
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

test('TransformersNerRecognizer caches and fails closed on pipeline errors', async () => {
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
  await assert.rejects(
    () => broken.analyzeAsync('Other text'),
    /Transformers NER inference failed.*model unavailable/,
  );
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

/* ------------------------------------------------------------------ */
/* Unicode offsets and chunking                                       */
/* ------------------------------------------------------------------ */

test('UTF-16 offsets are preserved for emoji, supplementary, Persian, Arabic and combining marks', () => {
  const samples = [
    '😀 Rahul Sharma',
    '𝟙𝟚𝟛 Rahul Sharma',
    'راهول شارما Rahul',
    'محمد عبدالله Rahul',
    'e\u0301 Rahul Sharma',
    'Rahul Sharma در تهران',
  ];
  for (const text of samples) {
    const start = text.indexOf('Rahul');
    if (start < 0) continue;
    const end = start + 'Rahul'.length;
    const output: TokenClassificationOutput[] = [
      { entity_group: 'PER', word: 'Rahul', score: 0.99, start, end },
    ];
    const results = toRecognizerResults(text, output, 0.5);
    assert.equal(results.length, 1, text);
    assert.equal(text.slice(results[0].start, results[0].end), 'Rahul');
  }
});

test('Python code-point offsets are converted to UTF-16 offsets', () => {
  const text = '😀 Rahul';
  const utf16 = text.indexOf('Rahul'); // 3 in JS
  assert.equal(utf16, 3);
  // Python counts the emoji as one code point (2).
  assert.deepEqual(codePointSpanToUtf16(text, 2, 7), {
    start: 3,
    end: 8,
  });
  assert.equal(utf16ToCodePointIndex(text, 3), 2);
  assert.deepEqual(codePointSpanToUtf16('abc', 0, 3), { start: 0, end: 3 });
});

test('long text is chunked with overlap and original offsets', () => {
  const text = Array.from({ length: 40 }, (_, index) => `word${index}`).join(
    ' ',
  );
  const chunks = chunkText(text, 50, 10);
  assert.ok(chunks.length > 1);
  assert.equal(chunks[0].start, 0);
  assert.equal(
    chunks[chunks.length - 1].start + chunks[chunks.length - 1].text.length,
    text.length,
  );
  for (let index = 1; index < chunks.length; index += 1) {
    assert.ok(
      chunks[index].start <=
        chunks[index - 1].start + chunks[index - 1].text.length,
    );
    assert.equal(
      text.slice(
        chunks[index].start,
        chunks[index].start + chunks[index].text.length,
      ),
      chunks[index].text,
    );
  }
  assert.equal(chunkText('short', 50)[0].text, 'short');
});

test('overlapping chunk duplicates are removed deterministically', () => {
  const results = dedupeSpans([
    { entityType: 'PERSON', start: 0, end: 5, score: 0.7, recognizer: 'x' },
    { entityType: 'PERSON', start: 0, end: 5, score: 0.9, recognizer: 'x' },
    { entityType: 'LOCATION', start: 6, end: 10, score: 0.8, recognizer: 'x' },
  ]);
  assert.equal(results.length, 2);
  assert.equal(results[0].score, 0.9);
});

test('a PII model taxonomy maps onto canonical entity types', () => {
  const text = 'Rahul Sharma lives in Mumbai. Email rahul@example.com.';
  const personStart = text.indexOf('Rahul');
  const output: TokenClassificationOutput[] = [
    {
      entity_group: 'GIVEN_NAME',
      word: 'Rahul',
      score: 0.9,
      start: personStart,
      end: personStart + 5,
    },
    {
      entity_group: 'SURNAME',
      word: 'Sharma',
      score: 0.9,
      start: personStart + 6,
      end: personStart + 12,
    },
    {
      entity_group: 'CITY',
      word: 'Mumbai',
      score: 0.9,
      start: text.indexOf('Mumbai'),
      end: text.indexOf('Mumbai') + 6,
    },
    {
      entity_group: 'EMAIL',
      word: 'rahul@example.com',
      score: 0.9,
      start: text.indexOf('rahul@'),
      end: text.indexOf('rahul@') + 17,
    },
  ];
  const results = toRecognizerResults(text, output, 0.5, NYM_PII_LABEL_MAP);
  assert.deepEqual(
    results.map((result) => result.entityType),
    ['PERSON', 'LOCATION', 'EMAIL_ADDRESS'],
  );
});

test('requested but unavailable NER backends are reported as failures', async () => {
  const coordinator = new NerCoordinator([
    new TransformersNerBackend(
      new TransformersNerRecognizer(
        transformersNerSettingsFromEnv({} as NodeJS.ProcessEnv),
      ),
    ),
  ]);
  const report = await coordinator.analyzeDetailed(text, ['transformers']);
  assert.equal(report.failures.length, 1);
  assert.equal(report.failures[0].backend, 'transformers');
  assert.match(report.failures[0].message, /disabled/);

  await assert.rejects(
    () =>
      coordinator.analyzeDetailed(text, ['transformers'], undefined, {
        strict: true,
      }),
    /Required NER backend/,
  );
  // Unknown backend ids are failures too.
  const unknown = await coordinator.analyzeDetailed(text, ['does-not-exist']);
  assert.equal(unknown.failures[0].message, 'backend is not configured');
});
