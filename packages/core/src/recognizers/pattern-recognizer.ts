import { Recognizer, RecognizerResult } from '../engine/types';
import { RegexBudgetExceededError, safeMatchAll } from './safe-regex';

export { RegexBudgetExceededError } from './safe-regex';

/** Wall-clock budget for one recognizer over one input, in milliseconds. */
export function regexTimeBudgetMs(): number {
  const value = Number(process.env.REGEX_TIME_BUDGET_MS);
  return Number.isFinite(value) && value > 0 ? value : 250;
}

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
  /**
   * Run this pattern inside an isolated V8 context with a hard timeout.
   * Required for administrator-supplied patterns; built-ins stay fast.
   */
  isolated?: boolean;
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
  private readonly isolated: boolean;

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
    this.isolated = options.isolated ?? false;
  }

  analyze(text: string): RecognizerResult[] {
    const results: RecognizerResult[] = [];
    const budget = regexTimeBudgetMs();
    const started = performance.now();
    for (const pattern of this.patterns) {
      if (this.isolated) {
        // Hard V8 watchdog timeout: a catastrophic exec is terminated, not
        // merely noticed after it returns.
        for (const match of safeMatchAll(pattern.regex, text)) {
          this.collect(results, pattern, text, match.value, match.index);
        }
      } else {
        const regex = withGlobalFlag(pattern.regex);
        for (const match of text.matchAll(regex)) {
          if (!match[0] || match.index === undefined) continue;
          this.collect(results, pattern, text, match[0], match.index);
        }
      }
      if (performance.now() - started > budget) {
        throw new RegexBudgetExceededError(
          `Recognizer '${this.name}' exceeded its ${budget}ms regex budget; ` +
            'the pattern is too expensive for this input.',
        );
      }
    }
    return results;
  }

  private collect(
    results: RecognizerResult[],
    pattern: PatternDefinition,
    text: string,
    value: string,
    start: number,
  ): void {
    if (!value) return;
    const end = start + value.length;
    if (pattern.validate && !pattern.validate(value, text, start)) return;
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
