import { RecognizerResult } from '@pii-shield/core';
import { resolve } from 'node:path';

/**
 * Local transformer NER via Transformers.js (ONNX Runtime), the TypeScript
 * equivalent of the original service's `NLP_ENGINE=onnx|transformers`.
 *
 * Everything runs in-process: the model is downloaded once from Hugging Face
 * and no text ever leaves the machine.
 */

export interface TransformersNerSettings {
  enabled: boolean;
  model: string;
  threshold: number;
  cacheSize: number;
  /** ONNX weight variant: fp32 (default), fp16, q8, q4, int8, uint8. */
  dtype?: string;
  /** Pinned model revision (commit/tag) for reproducible inference. */
  revision?: string;
  /** Hard input cap per inference window, in characters. */
  maxInputLength?: number;
  /** Backend label -> canonical entity type (merged over the defaults). */
  labelMap?: Record<string, string>;
  /** `cpu` (default) or a Transformers.js device such as `webgpu`. */
  device?: string;
}

export function transformersNerSettingsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): TransformersNerSettings {
  return {
    enabled: (env.TRANSFORMERS_NER_ENABLED ?? 'false').toLowerCase() === 'true',
    model: env.TRANSFORMERS_NER_MODEL ?? 'Xenova/bert-base-NER',
    threshold: Number(env.TRANSFORMERS_NER_THRESHOLD ?? 0.6),
    cacheSize: Number(env.TRANSFORMERS_NER_CACHE_SIZE ?? 100),
    dtype: env.TRANSFORMERS_NER_DTYPE || undefined,
    revision: env.TRANSFORMERS_NER_REVISION || undefined,
    maxInputLength: positiveNumber(env.TRANSFORMERS_NER_MAX_INPUT_LENGTH, 4000),
    labelMap: {
      // Known PII taxonomy models are mapped automatically; explicit
      // configuration still wins.
      ...((env.TRANSFORMERS_NER_MODEL ?? '').includes('nym-pii-multilingual')
        ? NYM_PII_LABEL_MAP
        : {}),
      ...parseLabelMap(env.TRANSFORMERS_NER_LABELS),
    },
    device: env.TRANSFORMERS_NER_DEVICE || undefined,
  };
}

function positiveNumber(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function parseLabelMap(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [
        key.toUpperCase(),
        String(value),
      ]),
    );
  } catch {
    return {};
  }
}

export interface TokenClassificationOutput {
  entity_group?: string;
  entity?: string;
  word: string;
  score: number;
  start?: number;
  end?: number;
}

export type NerPipeline = (
  text: string,
  options?: Record<string, unknown>,
) => Promise<TokenClassificationOutput[]>;

export type NerPipelineFactory = (
  model: string,
  options?: Record<string, unknown>,
) => Promise<NerPipeline>;

const LABEL_MAP: Record<string, string> = {
  PER: 'PERSON',
  PERSON: 'PERSON',
  LOC: 'LOCATION',
  LOCATION: 'LOCATION',
  GPE: 'LOCATION',
  ORG: 'ORGANIZATION',
  ORGANIZATION: 'ORGANIZATION',
};

export const NYM_PII_LABEL_MAP: Record<string, string> = {
  GIVEN_NAME: 'PERSON',
  SURNAME: 'PERSON',
  CITY: 'LOCATION',
  COUNTRY: 'LOCATION',
  STATE: 'LOCATION',
  COMPANY_NAME: 'ORGANIZATION',
  STREET_ADDRESS: 'ADDRESS',
  STREET_NAME: 'ADDRESS',
  BUILDING_NUMBER: 'ADDRESS',
  SECONDARY_ADDRESS: 'ADDRESS',
  ZIP_CODE: 'ADDRESS',
  EMAIL: 'EMAIL_ADDRESS',
  PHONE: 'PHONE_NUMBER',
  FAX_NUMBER: 'PHONE_NUMBER',
  CREDIT_DEBIT_CARD: 'CREDIT_CARD',
  IBAN: 'IBAN_CODE',
  GOVERNMENT_ID: 'NATIONAL_ID',
  SSN: 'US_SSN',
  TAX_ID: 'TAX_ID',
  PASSPORT: 'PASSPORT',
  DRIVERS_LICENSE: 'DRIVERS_LICENSE',
  URL: 'URL',
  USERNAME: 'USERNAME',
  PASSWORD: 'PASSWORD',
  API_KEY: 'API_KEY',
};

const NER_STOPWORDS = new Set([
  'at',
  'in',
  'on',
  'the',
  'and',
  'or',
  'of',
  'for',
  'to',
  'by',
  'with',
  'from',
  'is',
  'was',
  'as',
  'an',
  'a',
  'be',
  'it',
  'this',
  'that',
]);

// Hide the dynamic import from the CommonJS transform (the package is ESM).
const dynamicImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string,
) => Promise<any>;

async function defaultPipelineFactory(
  model: string,
  options?: Record<string, unknown>,
): Promise<NerPipeline> {
  const module = await dynamicImport('@huggingface/transformers');
  // Locally fine-tuned models live under local-ft/<name>.
  module.env.allowLocalModels = true;
  module.env.localModelPath = `${(
    process.env.LOCAL_MODEL_PATH ??
    resolve(process.cwd(), 'data/finetune/models')
  ).replace(/\/+$/, '')}/`;
  module.env.cacheDir =
    process.env.TRANSFORMERS_CACHE_DIR ??
    resolve(process.cwd(), '.cache/transformers');
  return (await module.pipeline(
    'token-classification',
    model,
    options,
  )) as NerPipeline;
}

export interface TextChunk {
  text: string;
  /** Offset of this chunk in the original string (UTF-16). */
  start: number;
}

/**
 * Split long text into overlapping windows on whitespace boundaries.
 * Offsets always refer to the original string; overlap prevents a name from
 * being cut in half at a window edge.
 */
export function chunkText(
  text: string,
  maxLength: number,
  overlap = 200,
): TextChunk[] {
  if (maxLength <= 0 || text.length <= maxLength) {
    return [{ text, start: 0 }];
  }
  // Overlap must be smaller than the window, otherwise progress stalls.
  const effectiveOverlap = Math.max(
    0,
    Math.min(overlap, Math.floor(maxLength / 4)),
  );
  const step = Math.max(1, maxLength - effectiveOverlap);
  const chunks: TextChunk[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + maxLength);
    if (end < text.length) {
      // Prefer the last whitespace/newline in the second half of the window.
      const minimum = start + Math.floor(maxLength / 2);
      let boundary = -1;
      for (let index = end; index > minimum; index -= 1) {
        if (/\s/.test(text[index - 1])) {
          boundary = index;
          break;
        }
      }
      if (boundary > 0) end = boundary;
    }
    chunks.push({ text: text.slice(start, end), start });
    if (end >= text.length) break;
    start = Math.max(
      start + 1,
      end - Math.min(effectiveOverlap, end - start - 1),
    );
  }
  return chunks;
}

export type NerReadiness =
  'unloaded' | 'loading' | 'ready' | 'failed' | 'disabled';

export class TransformersNerRecognizer {
  readonly name = 'TransformersNerRecognizer';
  private modelName: string;
  private readonly pipelines = new Map<string, Promise<NerPipeline>>();
  private readonly cache = new Map<string, RecognizerResult[]>();
  private readonly statuses = new Map<string, NerReadiness>();

  constructor(
    private readonly settings: TransformersNerSettings,
    private readonly pipelineFactory: NerPipelineFactory = defaultPipelineFactory,
  ) {
    this.modelName = settings.model;
  }

  get enabled(): boolean {
    return this.settings.enabled;
  }

  /** The model currently used (may differ from the env default). */
  get model(): string {
    return this.modelName;
  }

  /** Model configured through the environment at start-up. */
  get defaultModel(): string {
    return this.settings.model;
  }

  /** Whether the active model can serve inference right now. */
  readiness(model: string = this.modelName): {
    enabled: boolean;
    model: string;
    status: NerReadiness;
  } {
    return {
      enabled: this.enabled,
      model,
      status: this.enabled
        ? (this.statuses.get(model) ?? 'unloaded')
        : 'disabled',
    };
  }

  /** Load the model and run one inference so readiness is real, not lazy. */
  async warmUp(model: string = this.modelName): Promise<void> {
    if (!this.enabled) return;
    const pipeline = await this.getPipeline(model);
    await pipeline('Warm up.', { ignore_labels: ['O'] });
  }

  /** Switch models at runtime; the next call loads the new pipeline. */
  setModel(model: string): void {
    if (model === this.modelName) return;
    this.modelName = model;
    this.cache.clear();
  }

  async analyzeAsync(
    text: string,
    model?: string,
  ): Promise<RecognizerResult[]> {
    if (!this.enabled || !text.trim()) return [];

    const activeModel = model ?? this.modelName;
    const cacheKey = `${activeModel}\u0000${text}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached.map((result) => ({ ...result }));

    try {
      const pipeline = await this.getPipeline(activeModel);
      const collected: RecognizerResult[] = [];
      for (const chunk of chunkText(
        text,
        this.settings.maxInputLength ?? 4000,
      )) {
        const output = await pipeline(chunk.text, { ignore_labels: ['O'] });
        for (const result of toRecognizerResults(
          chunk.text,
          output,
          this.settings.threshold,
          this.settings.labelMap ?? {},
        )) {
          collected.push({
            ...result,
            start: result.start + chunk.start,
            end: result.end + chunk.start,
          });
        }
      }
      const results = dedupeSpans(collected).map((result) => ({
        ...result,
        metadata: {
          model: activeModel,
          ...(this.settings.revision
            ? { revision: this.settings.revision }
            : {}),
        },
      }));
      this.remember(cacheKey, results);
      return results;
    } catch (cause) {
      // Never pretend a failed detector found nothing: the coordinator
      // decides whether this is fatal (strict/mandatory) or degraded.
      throw new Error(
        `Transformers NER inference failed for '${activeModel}': ${
          (cause as Error).message
        }`,
      );
    }
  }

  private getPipeline(model: string): Promise<NerPipeline> {
    const existing = this.pipelines.get(model);
    if (existing) return existing;
    this.statuses.set(model, 'loading');
    const options: Record<string, unknown> = {};
    if (this.settings.dtype) options.dtype = this.settings.dtype;
    if (this.settings.device) options.device = this.settings.device;
    if (this.settings.revision) options.revision = this.settings.revision;
    const pipeline = this.pipelineFactory(model, options).then(
      (ready) => {
        this.statuses.set(model, 'ready');
        return ready;
      },
      (cause) => {
        this.statuses.set(model, 'failed');
        this.pipelines.delete(model);
        throw cause;
      },
    );
    this.pipelines.set(model, pipeline);
    return pipeline;
  }

  private remember(cacheKey: string, results: RecognizerResult[]): void {
    if (this.cache.size >= this.settings.cacheSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(cacheKey, results);
  }
}

/** Map token-classification output to entity spans with local offsets. */
export function toRecognizerResults(
  text: string,
  output: TokenClassificationOutput[],
  threshold: number,
  labelMap: Record<string, string> = {},
): RecognizerResult[] {
  const raw: RecognizerResult[] = [];
  const map = { ...LABEL_MAP, ...labelMap };

  for (const item of output) {
    const label = (item.entity_group ?? item.entity ?? '')
      .replace(/^[BI]-/, '')
      .toUpperCase();
    const entityType = map[label];
    if (!entityType || item.score < threshold) continue;

    let start = item.start;
    let end = item.end;
    if (typeof start !== 'number' || typeof end !== 'number') {
      const word = item.word.replace(/##/g, '').replace(/^\s+/, '');
      const index = text.indexOf(word);
      if (index < 0) continue;
      start = index;
      end = index + word.length;
    }
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    // Grow to full word boundaries: the tokenizer sometimes drops the last
    // sub-token of a word, which would leave a PII fragment exposed. Works
    // for every script (Latin, Arabic, Persian, CJK, ...).
    const wordChar = /[\p{L}\p{N}]/u;
    while (start > 0 && wordChar.test(text[start - 1])) start--;
    while (end < text.length && wordChar.test(text[end])) end++;
    if (end <= start) continue;

    // Single-word stop words tagged as entities are noise ("at", "in").
    const value = text.slice(start, end);
    if (!value.includes(' ') && NER_STOPWORDS.has(value.toLowerCase()))
      continue;

    raw.push({
      entityType,
      start,
      end,
      score: item.score,
      recognizer: 'TransformersNerRecognizer',
    });
  }

  // Word-piece aggregation can leave adjacent spans of the same type.
  raw.sort((a, b) => a.start - b.start);
  const merged: RecognizerResult[] = [];
  for (const result of raw) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      previous.entityType === result.entityType &&
      /^\s*$/.test(text.slice(previous.end, result.start))
    ) {
      previous.end = result.end;
      previous.score = Math.min(previous.score, result.score);
    } else {
      merged.push({ ...result });
    }
  }
  return merged;
}

/** Deduplicate spans produced twice by overlapping chunks. */
export function dedupeSpans(results: RecognizerResult[]): RecognizerResult[] {
  const seen = new Map<string, RecognizerResult>();
  for (const result of results) {
    const key = `${result.entityType}\u0000${result.start}\u0000${result.end}`;
    const existing = seen.get(key);
    if (!existing || result.score > existing.score) {
      seen.set(key, result);
    }
  }
  return [...seen.values()].sort((a, b) => a.start - b.start || a.end - b.end);
}
