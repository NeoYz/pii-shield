import { Recognizer, RecognizerResult } from '../engine/types';

export interface PatternDefinition {
  name: string;
  /** The regular expression. A global flag is added automatically. */
  regex: RegExp;
  score: number;
  /** Optional extra check on the matched value. */
  validate?: (value: string, text: string, start: number) => boolean;
}

export interface PatternRecognizerOptions {
  /** Score used when a context word is found near the match. Default 0.85. */
  contextScore?: number;
  /** How many characters around the match are searched for context. */
  contextWindow?: number;
}

/**
 * Regex-based recognizer, modelled on Presidio's PatternRecognizer.
 *
 * Every pattern is matched against the text; matches near one of the
 * recognizer's context words are boosted to `contextScore`.
 */
export class PatternRecognizer implements Recognizer {
  readonly name: string;
  readonly supportedEntity: string;
  readonly context: string[];
  readonly patterns: PatternDefinition[];
  readonly contextScore: number;
  private readonly contextWindow: number;

  constructor(
    name: string,
    supportedEntity: string,
    patterns: PatternDefinition[],
    context: string[] = [],
    options: PatternRecognizerOptions = {},
  ) {
    this.name = name;
    this.supportedEntity = supportedEntity;
    this.patterns = patterns;
    this.context = context;
    this.contextScore = options.contextScore ?? 0.85;
    this.contextWindow = options.contextWindow ?? 120;
  }

  analyze(text: string): RecognizerResult[] {
    const results: RecognizerResult[] = [];
    for (const pattern of this.patterns) {
      const regex = withGlobalFlag(pattern.regex);
      for (const match of text.matchAll(regex)) {
        const value = match[0];
        if (!value || match.index === undefined) continue;
        const start = match.index;
        const end = start + value.length;
        if (pattern.validate && !pattern.validate(value, text, start)) continue;
        let score = pattern.score;
        if (this.context.length && this.hasContext(text, start, end)) {
          score = Math.min(1, Math.max(score, this.contextScore));
        }
        results.push({
          entityType: this.supportedEntity,
          start,
          end,
          score,
          recognizer: this.name,
          metadata: { pattern: pattern.name },
        });
      }
    }
    return results;
  }

  private hasContext(text: string, start: number, end: number): boolean {
    const before = text.slice(Math.max(0, start - this.contextWindow), start);
    const after = text.slice(end, end + Math.ceil(this.contextWindow / 2));
    const window = `${before} ${after}`.toLowerCase();
    return this.context.some((word) => {
      const escaped = word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?<!\\w)${escaped}(?!\\w)`).test(window);
    });
  }
}

export function withGlobalFlag(regex: RegExp): RegExp {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  return new RegExp(regex.source, flags);
}

/** Word-boundary helper for context terms. */
export function containsWord(haystack: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<!\\w)${escaped}(?!\\w)`, 'i').test(haystack);
}
