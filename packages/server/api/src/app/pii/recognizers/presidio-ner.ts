import { DetectionError } from '@pii-shield/sdk';
import { RecognizerResult } from '@pii-shield/core';
import { assertSafeOutboundUrl } from '../../helper/ssrf';
import { codePointSpanToUtf16 } from './offsets';

/**
 * Client for the optional Presidio sidecar (`packages/sidecar`).
 *
 * The sidecar can run Presidio with spaCy, Stanza or Transformers, which have
 * no JavaScript equivalent. The text is sent to the sidecar over HTTP; run it
 * on the same host/network so PII does not leave your infrastructure.
 */

export interface PresidioNerSettings {
  enabled: boolean;
  url: string;
  timeoutMs: number;
  threshold: number;
  strict: boolean;
  entities: string[];
}

export function presidioNerSettingsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): PresidioNerSettings {
  return {
    enabled: (env.PRESIDIO_NER_ENABLED ?? 'false').toLowerCase() === 'true',
    url: (env.PRESIDIO_URL ?? 'http://localhost:5002').replace(/\/$/, ''),
    timeoutMs: Number(env.PRESIDIO_TIMEOUT_MS ?? 20000),
    threshold: Number(env.PRESIDIO_THRESHOLD ?? 0.35),
    strict: (env.PRESIDIO_NER_STRICT ?? 'false').toLowerCase() === 'true',
    entities: (env.PRESIDIO_ENTITIES ?? 'PERSON,LOCATION,ORGANIZATION,NRP')
      .split(',')
      .map((entity) => entity.trim())
      .filter(Boolean),
  };
}

interface PresidioEntity {
  entity_type: string;
  start: number;
  end: number;
  score: number;
}

export class PresidioNerRecognizer {
  readonly name = 'PresidioNerRecognizer';

  constructor(
    private readonly settings: PresidioNerSettings,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get enabled(): boolean {
    return this.settings.enabled;
  }

  async analyzeAsync(text: string): Promise<RecognizerResult[]> {
    if (!this.enabled || !text.trim()) return [];
    assertSafeOutboundUrl(this.settings.url, 'Presidio endpoint');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.settings.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.settings.url}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          language: 'en',
          entities: this.settings.entities,
          score_threshold: this.settings.threshold,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Presidio sidecar returned ${response.status}`);
      }
      const payload = (await response.json()) as PresidioEntity[];
      return payload
        .filter((entity) => entity.score >= this.settings.threshold)
        .map((entity) => {
          // Python code-point offsets -> JavaScript UTF-16 offsets.
          const span = codePointSpanToUtf16(text, entity.start, entity.end);
          return {
            entityType:
              entity.entity_type === 'NRP' ? 'PERSON' : entity.entity_type,
            start: span.start,
            end: span.end,
            score: entity.score,
            recognizer: this.name,
          };
        });
    } catch (cause) {
      const message = `Presidio NER failed: ${(cause as Error).message}`;
      if (this.settings.strict) throw new DetectionError(message);

      console.warn(`${message} (returning no Presidio entities)`);
      return [];
    } finally {
      clearTimeout(timer);
    }
  }
}
