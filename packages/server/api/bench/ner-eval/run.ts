/**
 * Focused multilingual integration evaluation.
 *
 * Compares three configurations on the committed 320-document corpus:
 *   1. regex/contextual engine only
 *   2. real local NER only
 *   3. hybrid engine (regex + NER through the production engine path)
 *
 * It reports exact/partial span P/R/F1 overall and per language/entity,
 * residual value leakage after anonymization, latency and RSS.
 *
 *   RUN_REAL_NER_TESTS=true npx tsx bench/ner-eval/run.ts
 *
 * This is a focused integration evaluation, not an enterprise benchmark.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PiiEngine, RecognizerResult } from '@pii-shield/core';
import { createDefaultRecognizers } from '../../src/app/pii/recognizers';
import {
  NYM_PII_LABEL_MAP,
  TransformersNerRecognizer,
} from '../../src/app/pii/recognizers/transformers-ner';

interface GoldEntity {
  type: string;
  value: string;
  start: number;
  end: number;
}

interface Document {
  id: string;
  language: 'en' | 'fa' | 'ar' | 'mixed';
  text: string;
  entities: GoldEntity[];
  negative: boolean;
}

type Mode = 'regex' | 'ner' | 'hybrid';
interface Counters {
  tp: number;
  fp: number;
  fn: number;
  partialTp: number;
  partialFp: number;
  partialFn: number;
}

const corpusPath = resolve(process.cwd(), 'bench/ner-eval/corpus.jsonl');
const documents = readFileSync(corpusPath, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Document);

const ENGLISH_MODEL = 'Xenova/bert-base-NER';
const ENGLISH_REVISION = '8e892123e8b7c2c0c2bd1dcb598b7d244c4e53aa';
const MULTILINGUAL_MODEL = 'onnx-community/nym-pii-multilingual-ONNX';
const MULTILINGUAL_REVISION = '7ce7f1a4dfc55a8037c3ae539b538fee2d44e5f0';

function empty(): Counters {
  return { tp: 0, fp: 0, fn: 0, partialTp: 0, partialFp: 0, partialFn: 0 };
}

function overlaps(
  a: { start: number; end: number },
  b: { start: number; end: number },
): boolean {
  return a.start < b.end && b.start < a.end;
}

function score(
  counters: Counters,
  gold: GoldEntity[],
  predicted: RecognizerResult[],
): void {
  const used = new Set<number>();
  for (const entity of gold) {
    const exact = predicted.findIndex(
      (candidate, index) =>
        !used.has(index) &&
        candidate.entityType === entity.type &&
        candidate.start === entity.start &&
        candidate.end === entity.end,
    );
    if (exact >= 0) {
      used.add(exact);
      counters.tp += 1;
      counters.partialTp += 1;
      continue;
    }
    const partial = predicted.findIndex(
      (candidate, index) =>
        !used.has(index) &&
        candidate.entityType === entity.type &&
        overlaps(candidate, entity),
    );
    if (partial >= 0) {
      used.add(partial);
      counters.partialTp += 1;
      counters.fn += 1;
    } else {
      counters.fn += 1;
      counters.partialFn += 1;
    }
  }
  for (let index = 0; index < predicted.length; index += 1) {
    if (used.has(index)) continue;
    counters.fp += 1;
    counters.partialFp += 1;
  }
}

function prf(
  tp: number,
  fp: number,
  fn: number,
): { p: number; r: number; f1: number } {
  const p = tp + fp > 0 ? tp / (tp + fp) : 0;
  const r = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
  return { p, r, f1 };
}

function percentile(values: number[], fraction: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))
  ];
}

/** Crude gazetteer-overlap check: no held-out name may appear in recognizer sources. */
function overlapCheck(): Array<{ value: string; file: string }> {
  const roots = [
    resolve(process.cwd(), '../../core/src/recognizers'),
    resolve(process.cwd(), 'src/app/pii/recognizers'),
  ];
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith('.ts')) files.push(path);
    }
  };
  roots.forEach(walk);
  const values = new Set(
    documents.flatMap((document) =>
      document.entities
        .filter((entity) =>
          ['PERSON', 'LOCATION', 'ORGANIZATION'].includes(entity.type),
        )
        .map((entity) => entity.value),
    ),
  );
  const overlaps: Array<{ value: string; file: string }> = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const value of values) {
      if (source.includes(value)) overlaps.push({ value, file });
    }
  }
  return overlaps;
}

async function main(): Promise<void> {
  const engine = new PiiEngine(createDefaultRecognizers());
  const english = new TransformersNerRecognizer({
    enabled: true,
    model: ENGLISH_MODEL,
    revision: ENGLISH_REVISION,
    threshold: 0.5,
    cacheSize: 100,
    maxInputLength: 4000,
  });
  const multilingual = new TransformersNerRecognizer({
    enabled: true,
    model: MULTILINGUAL_MODEL,
    revision: MULTILINGUAL_REVISION,
    threshold: 0.5,
    cacheSize: 100,
    dtype: 'q4',
    maxInputLength: 4000,
    labelMap: NYM_PII_LABEL_MAP,
  });

  const rssBefore = process.memoryUsage().rss;
  await english.warmUp();
  await multilingual.warmUp();
  const rssAfter = process.memoryUsage().rss;

  const counters: Record<Mode, Counters> = {
    regex: empty(),
    ner: empty(),
    hybrid: empty(),
  };
  const byLanguage: Record<Mode, Record<string, Counters>> = {
    regex: {},
    ner: {},
    hybrid: {},
  };
  const byEntity: Record<Mode, Record<string, Counters>> = {
    regex: {},
    ner: {},
    hybrid: {},
  };
  const nerLatency: number[] = [];
  const hybridLatency: number[] = [];
  let leakedValues = 0;
  let leakedDocuments = 0;
  let goldValues = 0;
  const leakedByType: Record<string, number> = {};
  const leakedExamples: Array<{ id: string; type: string; value: string }> = [];

  const recognizerFor = (
    language: Document['language'],
  ): TransformersNerRecognizer => (language === 'en' ? english : multilingual);

  for (const document of documents) {
    const nerStarted = performance.now();
    const nerResults = await recognizerFor(document.language).analyzeAsync(
      document.text,
    );
    nerLatency.push(performance.now() - nerStarted);

    const hybridStarted = performance.now();
    const hybridResults = engine.detect(document.text, {
      additionalResults: nerResults,
    });
    hybridLatency.push(performance.now() - hybridStarted);

    const predictions: Record<Mode, RecognizerResult[]> = {
      regex: engine.detect(document.text),
      ner: nerResults,
      hybrid: hybridResults,
    };
    for (const mode of ['regex', 'ner', 'hybrid'] as Mode[]) {
      score(counters[mode], document.entities, predictions[mode]);
      const language = (byLanguage[mode][document.language] ??= empty());
      score(language, document.entities, predictions[mode]);
      for (const gold of document.entities) {
        const bucket = (byEntity[mode][gold.type] ??= empty());
        score(
          bucket,
          [gold],
          predictions[mode].filter(
            (candidate) => candidate.entityType === gold.type,
          ),
        );
      }
    }

    // Residual leakage of the hybrid anonymizer output.
    const anonymized = engine.anonymize(document.text, {
      additionalResults: nerResults,
    }).anonymizedText;
    let documentLeaked = false;
    for (const entity of document.entities) {
      goldValues += 1;
      if (anonymized.includes(entity.value)) {
        leakedValues += 1;
        leakedByType[entity.type] = (leakedByType[entity.type] ?? 0) + 1;
        if (leakedExamples.length < 10) {
          leakedExamples.push({
            id: document.id,
            type: entity.type,
            value: entity.value,
          });
        }
        documentLeaked = true;
      }
    }
    if (documentLeaked) leakedDocuments += 1;
  }

  const overall = Object.fromEntries(
    (['regex', 'ner', 'hybrid'] as Mode[]).map((mode) => {
      const exact = prf(
        counters[mode].tp,
        counters[mode].fp,
        counters[mode].fn,
      );
      const partial = prf(
        counters[mode].partialTp,
        counters[mode].partialFp,
        counters[mode].partialFn,
      );
      return [mode, { exact, partial, counters: counters[mode] }];
    }),
  ) as Record<
    Mode,
    {
      exact: { p: number; r: number; f1: number };
      partial: { p: number; r: number; f1: number };
      counters: Counters;
    }
  >;

  const languageTable = Object.fromEntries(
    (['en', 'fa', 'ar', 'mixed'] as const).map((language) => [
      language,
      Object.fromEntries(
        (['regex', 'ner', 'hybrid'] as Mode[]).map((mode) => {
          const value = byLanguage[mode][language] ?? empty();
          return [mode, prf(value.tp, value.fp, value.fn)];
        }),
      ),
    ]),
  );
  const entityTable = Object.fromEntries(
    Object.keys(byEntity.hybrid)
      .sort()
      .map((entity) => [
        entity,
        Object.fromEntries(
          (['regex', 'ner', 'hybrid'] as Mode[]).map((mode) => {
            const value = byEntity[mode][entity] ?? empty();
            return [mode, prf(value.tp, value.fp, value.fn)];
          }),
        ),
      ]),
  );

  const results = {
    generatedAt: new Date().toISOString(),
    corpus: {
      documents: documents.length,
      entities: documents.reduce(
        (sum, document) => sum + document.entities.length,
        0,
      ),
      languages: Object.fromEntries(
        ['en', 'fa', 'ar', 'mixed'].map((language) => [
          language,
          documents.filter((document) => document.language === language).length,
        ]),
      ),
    },
    models: {
      english: { id: ENGLISH_MODEL, revision: ENGLISH_REVISION, dtype: 'fp32' },
      multilingual: {
        id: MULTILINGUAL_MODEL,
        revision: MULTILINGUAL_REVISION,
        dtype: 'q4',
      },
    },
    overall,
    byLanguage: languageTable,
    byEntity: entityTable,
    leakage: {
      goldValues,
      leakedValues,
      valueLeakRate: goldValues ? leakedValues / goldValues : 0,
      leakedDocuments,
      documentLeakRate: documents.length
        ? leakedDocuments / documents.length
        : 0,
      leakedByType,
      leakedExamples,
    },
    performance: {
      ner: {
        p50: percentile(nerLatency, 0.5),
        p95: percentile(nerLatency, 0.95),
      },
      hybrid: {
        p50: percentile(hybridLatency, 0.5),
        p95: percentile(hybridLatency, 0.95),
      },
      rssBeforeMB: rssBefore / 1_048_576,
      rssAfterMB: rssAfter / 1_048_576,
    },
    gazetteerOverlap: overlapCheck(),
  };

  writeFileSync(
    resolve(process.cwd(), 'bench/ner-eval/results.json'),
    `${JSON.stringify(results, null, 2)}\n`,
  );

  const fmt = (value: { p: number; r: number; f1: number }): string =>
    `${(value.p * 100).toFixed(1)}% / ${(value.r * 100).toFixed(1)}% / ${(value.f1 * 100).toFixed(1)}%`;
  console.log(
    `Corpus: ${results.corpus.documents} documents / ${results.corpus.entities} entities`,
  );
  console.log('\nOverall exact-span P / R / F1');
  for (const mode of ['regex', 'ner', 'hybrid'] as Mode[]) {
    console.log(`- ${mode}: ${fmt(overall[mode].exact)}`);
  }
  console.log('\nPer language (exact-span F1)');
  for (const [language, modes] of Object.entries(languageTable)) {
    console.log(
      `- ${language}: regex ${(modes.regex.f1 * 100).toFixed(1)}% | ner ${(modes.ner.f1 * 100).toFixed(1)}% | hybrid ${(modes.hybrid.f1 * 100).toFixed(1)}%`,
    );
  }
  console.log('\nPer entity (hybrid exact-span P / R / F1)');
  for (const [entity, modes] of Object.entries(entityTable)) {
    console.log(`- ${entity}: ${fmt(modes.hybrid)}`);
  }
  console.log(
    `\nLeakage (hybrid anonymization): ${leakedValues}/${goldValues} values, ${leakedDocuments}/${documents.length} documents`,
  );
  console.log(
    `Latency: NER p50 ${results.performance.ner.p50.toFixed(1)}ms p95 ${results.performance.ner.p95.toFixed(1)}ms; ` +
      `hybrid p50 ${results.performance.hybrid.p50.toFixed(1)}ms p95 ${results.performance.hybrid.p95.toFixed(1)}ms`,
  );
  console.log(
    `RSS: ${results.performance.rssBeforeMB.toFixed(0)}MB -> ${results.performance.rssAfterMB.toFixed(0)}MB`,
  );
  console.log(`Gazetteer overlap: ${results.gazetteerOverlap.length} hits`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
