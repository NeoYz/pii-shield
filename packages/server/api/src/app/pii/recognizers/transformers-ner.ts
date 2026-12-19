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
  };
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

export class TransformersNerRecognizer {
  readonly name = 'TransformersNerRecognizer';
  private modelName: string;
  private readonly pipelines = new Map<string, Promise<NerPipeline>>();
  private readonly cache = new Map<string, RecognizerResult[]>();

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
      const output = await pipeline(text, { ignore_labels: ['O'] });
      const results = toRecognizerResults(
        text,
        output,
        this.settings.threshold,
      );
      this.remember(cacheKey, results);
      return results;
    } catch (cause) {
      console.warn(`Transformers NER failed: ${(cause as Error).message}`);
      return [];
    }
  }

  private getPipeline(model: string): Promise<NerPipeline> {
    const existing = this.pipelines.get(model);
    if (existing) return existing;
    const pipeline = this.pipelineFactory(
      model,
      this.settings.dtype ? { dtype: this.settings.dtype } : undefined,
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
): RecognizerResult[] {
  const raw: RecognizerResult[] = [];

  for (const item of output) {
    const label = (item.entity_group ?? item.entity ?? '')
      .replace(/^[BI]-/, '')
      .toUpperCase();
    const entityType = LABEL_MAP[label];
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
    // sub-token of a word, which would leave a PII fragment exposed.
    while (start > 0 && /[A-Za-z0-9]/.test(text[start - 1])) start--;
    while (end < text.length && /[A-Za-z0-9]/.test(text[end])) end++;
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
