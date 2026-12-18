import { DetectionError } from '../../../sdk/errors';
import { RecognizerResult } from '../engine/types';
import { assertSafeOutboundUrl } from '../../helper/ssrf';

/**
 * Optional LLM-assisted NER.
 *
 * The regex recognizers and the `compromise` NER stay the baseline; this adds
 * a second opinion for the fuzzy classes (names, places, organisations,
 * addresses) from any OpenAI-compatible chat-completions endpoint.
 *
 * PRIVACY: the text you send is forwarded to the configured endpoint. Use a
 * local model (Ollama, vLLM, …) or a trusted provider. Disabled by default.
 */

export const LLM_ENTITY_TYPES = [
  'PERSON',
  'LOCATION',
  'ORGANIZATION',
  'ADDRESS',
] as const;

export interface LlmNerSettings {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  /** Throw instead of returning [] when the model call fails. */
  strict: boolean;
  /** Longer inputs are truncated before the call. */
  maxChars: number;
  cacheSize: number;
}

export function llmNerSettingsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): LlmNerSettings {
  const enabled = (env.LLM_NER_ENABLED ?? 'false').toLowerCase() === 'true';
  return {
    enabled,
    baseUrl: (env.LLM_BASE_URL ?? 'http://localhost:11434/v1').replace(
      /\/$/,
      '',
    ),
    apiKey: env.LLM_API_KEY ?? '',
    model: env.LLM_MODEL ?? 'llama3.1',
    timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 20000),
    strict: (env.LLM_NER_STRICT ?? 'false').toLowerCase() === 'true',
    maxChars: Number(env.LLM_MAX_CHARS ?? 12000),
    cacheSize: Number(env.LLM_NER_CACHE_SIZE ?? 200),
  };
}

const SYSTEM_PROMPT = [
  'You are a PII entity extractor.',
  'Extract every person name, location/place, organization and full postal address from the user text.',
  'Reply with JSON only, no prose and no markdown: {"entities":[{"type":"PERSON","value":"..."}]}',
  `Allowed types: ${LLM_ENTITY_TYPES.join(', ')}.`,
  'Copy each value verbatim from the text. Do not return emails, phone numbers, IDs, dates or amounts.',
  'Return an empty list when nothing matches.',
].join(' ');

const TYPE_ALIASES: Record<string, string> = {
  PERSON: 'PERSON',
  PER: 'PERSON',
  NAME: 'PERSON',
  PEOPLE: 'PERSON',
  LOCATION: 'LOCATION',
  LOC: 'LOCATION',
  GPE: 'LOCATION',
  PLACE: 'LOCATION',
  CITY: 'LOCATION',
  COUNTRY: 'LOCATION',
  ADDRESS_LOCATION: 'LOCATION',
  ORGANIZATION: 'ORGANIZATION',
  ORG: 'ORGANIZATION',
  COMPANY: 'ORGANIZATION',
  ADDRESS: 'ADDRESS',
  POSTAL_ADDRESS: 'ADDRESS',
};

export class LlmNerRecognizer {
  readonly name = 'LlmNerRecognizer';
  private readonly cache = new Map<string, RecognizerResult[]>();

  constructor(
    private readonly settings: LlmNerSettings,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get enabled(): boolean {
    return this.settings.enabled;
  }

  async analyzeAsync(text: string): Promise<RecognizerResult[]> {
    if (!this.settings.enabled || !text.trim()) return [];
    assertSafeOutboundUrl(this.settings.baseUrl, 'LLM endpoint');

    const input = text.slice(0, this.settings.maxChars);
    const cached = this.cache.get(input);
    if (cached) return cached.map((result) => ({ ...result }));

    const raw = await this.requestEntities(input);
    const results = parseLlmEntities(text, raw);

    if (this.cache.size >= this.settings.cacheSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(input, results);
    return results.map((result) => ({ ...result }));
  }

  private async requestEntities(text: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.settings.timeoutMs);
    try {
      const response = await this.fetchImpl(
        `${this.settings.baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(this.settings.apiKey
              ? { Authorization: `Bearer ${this.settings.apiKey}` }
              : {}),
          },
          body: JSON.stringify({
            model: this.settings.model,
            temperature: 0,
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: text },
            ],
          }),
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        throw new Error(`LLM endpoint returned ${response.status}`);
      }
      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return payload.choices?.[0]?.message?.content ?? '';
    } catch (cause) {
      const message = `LLM NER failed: ${(cause as Error).message}`;
      if (this.settings.strict) throw new DetectionError(message);

      console.warn(`${message} (returning no LLM entities)`);
      return '';
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Parse a model reply into recognizer results with exact text offsets.
 *
 * Offsets are located locally from the returned values instead of trusting
 * the model to count characters.
 */
export function parseLlmEntities(
  text: string,
  raw: string,
): RecognizerResult[] {
  const data = extractJson(raw);
  if (data === undefined) return [];

  const items: unknown[] = Array.isArray(data)
    ? data
    : Array.isArray((data as { entities?: unknown }).entities)
      ? (data as { entities: unknown[] }).entities
      : Array.isArray((data as { results?: unknown }).results)
        ? (data as { results: unknown[] }).results
        : [];

  const results: RecognizerResult[] = [];
  const taken: Array<[number, number]> = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const rawType = String(
      record.type ?? record.entity_type ?? record.entityType ?? '',
    ).toUpperCase();
    const entityType = TYPE_ALIASES[rawType];
    const value = String(
      record.value ?? record.text ?? record.entity ?? '',
    ).trim();
    if (!entityType || value.length < 2) continue;

    const start = findOccurrence(text, value, taken);
    if (start < 0) continue;
    taken.push([start, start + value.length]);
    results.push({
      entityType,
      start,
      end: start + value.length,
      score: 0.9,
      recognizer: 'LlmNerRecognizer',
    });
  }
  return results;
}

function findOccurrence(
  text: string,
  value: string,
  taken: Array<[number, number]>,
): number {
  let from = 0;
  while (from <= text.length) {
    const index = text.indexOf(value, from);
    if (index < 0) return -1;
    const end = index + value.length;
    if (!taken.some(([start, stop]) => index < stop && end > start))
      return index;
    from = index + 1;
  }
  return -1;
}

function extractJson(raw: string): unknown {
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  if (!trimmed) return undefined;
  const start = trimmed.search(/[[{]/);
  if (start < 0) return undefined;
  const slice = trimmed.slice(start);
  try {
    return JSON.parse(slice) as unknown;
  } catch {
    // Try the outermost balanced JSON value.
    const opener = slice[0];
    const closer = opener === '{' ? '}' : ']';
    const end = slice.lastIndexOf(closer);
    if (end <= 0) return undefined;
    try {
      return JSON.parse(slice.slice(0, end + 1)) as unknown;
    } catch {
      return undefined;
    }
  }
}
