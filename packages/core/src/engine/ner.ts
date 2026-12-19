import nlp from 'compromise';
import { RecognizerResult } from './types';

interface NerSpan {
  start: number;
  end: number;
  score: number;
}

const TRAILING_PUNCTUATION = /[\s.,;:!?'")\]]+$/;

/**
 * Lightweight NER backed by `compromise` (pure-JS English NLP).
 *
 * Keeps the standard entity names (PERSON / LOCATION / ORGANIZATION) with a
 * dependency-free model so the service runs anywhere Node runs.
 */
export class NerRecognizer {
  readonly name = 'CompromiseNerRecognizer';
  readonly supportedEntity = 'NER';
  readonly context: string[] = [];

  analyze(text: string): RecognizerResult[] {
    const doc = nlp(text);
    const results: RecognizerResult[] = [];

    const collect = (spans: NerSpan[], entityType: string) => {
      for (const span of spans) {
        results.push({
          entityType,
          start: span.start,
          end: span.end,
          score: span.score,
          recognizer: this.name,
        });
      }
    };

    collect(
      this.spans(doc.people().json({ offset: true }), text, 0.85),
      'PERSON',
    );
    collect(
      this.spans(doc.places().json({ offset: true }), text, 0.8),
      'LOCATION',
    );
    collect(
      this.spans(doc.organizations().json({ offset: true }), text, 0.7),
      'ORGANIZATION',
    );

    return results;
  }

  private spans(matches: any[], text: string, score: number): NerSpan[] {
    const spans: NerSpan[] = [];
    for (const match of matches) {
      const offset = match?.offset;
      if (!offset || typeof offset.start !== 'number') continue;
      const value: string = match.text ?? '';
      // compromise may include trailing punctuation in the match
      const trimmed = value.replace(TRAILING_PUNCTUATION, '');
      if (!trimmed) continue;
      const start = offset.start;
      const end = start + trimmed.length;
      if (start < 0 || end > text.length) continue;
      const raw = text.slice(start, end);
      if (!raw.trim()) continue;
      // Skip single lowercase-only tokens: they are almost never names.
      if (!/[A-Z]/.test(raw) && raw.split(/\s+/).length === 1) continue;
      spans.push({ start, end, score });
    }
    return spans;
  }
}
