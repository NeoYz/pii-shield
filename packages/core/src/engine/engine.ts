import {
  AnonymizeOptions,
  AnonymizeResult,
  DetectedEntity,
  Recognizer,
  RecognizerResult,
  Strategy,
} from './types';
import { NerRecognizer } from './ner';
import {
  applyAllowLists,
  dedupeResults,
  extendPersonOverInitials,
  filterPersonFalsePositives,
  mergeAddressEntities,
  mergeAdjacentPersonTokens,
  normalizePersonTitles,
  reclassifyPersonAsLocation,
  reclassifyPhoneAsBankAccount,
  removeOverlapping,
  splitAtLineBreaks,
} from './pipeline';
import {
  assignReplacement,
  createReplacementState,
  DEFAULT_STRATEGIES,
} from './operators';
import { createExactRestorer, mergeMappings } from './restoration';
import { GLOBAL_ALLOW_LIST } from './global-allow-list';

export interface PiiEngineOptions {
  scoreThreshold?: number;
  /** Override the built-in global allow-list (e.g. from a YAML config). */
  globalAllowList?: string[];
  /** Run the statistical (compromise) NER pass. Default true. */
  statisticalNer?: boolean;
}

/**
 * Core PII detection and anonymization engine.
 *
 * Stateless per call and safe to share across requests: create one at
 */
export class PiiEngine {
  private readonly registry: Recognizer[];
  private readonly ner: NerRecognizer;
  private readonly scoreThreshold: number;
  private readonly globalAllowList: string[];
  private readonly statisticalNer: boolean;

  constructor(recognizers: Recognizer[], options: PiiEngineOptions = {}) {
    this.registry = recognizers;
    this.ner = new NerRecognizer();
    this.scoreThreshold = options.scoreThreshold ?? 0.35;
    this.globalAllowList = options.globalAllowList?.length
      ? options.globalAllowList
      : GLOBAL_ALLOW_LIST;
    this.statisticalNer = options.statisticalNer ?? true;
  }

  /** Configured global confidence floor (policy layers may only raise it). */
  get defaultScoreThreshold(): number {
    return this.scoreThreshold;
  }

  /** All entity types this engine can produce. */
  get supportedEntities(): string[] {
    const entities = new Set<string>([
      'ADDRESS',
      'PERSON',
      'LOCATION',
      'ORGANIZATION',
    ]);
    for (const recognizer of this.registry)
      entities.add(recognizer.supportedEntity);
    return [...entities].sort();
  }

  /** Current recognizer registry (used to derive supported entities). */
  get recognizers(): Recognizer[] {
    return this.registry;
  }

  /** Replace the recognizer registry (e.g. after the admin changes one). */
  setRecognizers(recognizers: Recognizer[]): void {
    this.registry.splice(0, this.registry.length, ...recognizers);
  }

  /** Detect PII without anonymizing (public playground helper). */
  detect(text: string, options: AnonymizeOptions = {}): DetectedEntity[] {
    return this.runPipeline(text, options).map((r) =>
      toDetectedEntity(text, r),
    );
  }

  /** Detect and anonymize, returning reversible mappings. */
  anonymize(text: string, options: AnonymizeOptions = {}): AnonymizeResult {
    const results = this.runPipeline(text, options);
    const strategies: Record<string, Strategy> = {
      ...DEFAULT_STRATEGIES,
      ...(options.strategies ?? {}),
    };
    const state =
      options.state ?? createReplacementState(options.placeholderNamespace);

    // Replace from the end so earlier offsets stay valid.
    const ordered = [...results].sort((a, b) => b.start - a.start);
    const replacements: Array<{ start: number; end: number; value: string }> =
      [];
    for (const result of ordered) {
      const value = text.slice(result.start, result.end);
      const replacement = assignReplacement(
        value,
        result.entityType,
        strategies[result.entityType] ?? 'replace',
        state,
      );
      replacements.push({
        start: result.start,
        end: result.end,
        value: replacement,
      });
    }

    const anonymizedText = this.buildText(text, replacements);

    return {
      anonymizedText,
      entityMapping: state.entityMapping,
      hashMapping: state.hashMapping,
      encryptMapping: state.encryptMapping,
      entities: results
        .map((r) => toDetectedEntity(text, r))
        .sort((a, b) => a.start - b.start),
    };
  }

  /** Restore original values from one or more mappings in a single pass. */
  deanonymize(
    text: string,
    entityMapping: Record<string, string>,
    hashMapping?: Record<string, string>,
    encryptMapping?: Record<string, string>,
  ): string {
    // Precedence: entity placeholders, then reversible encryption tokens,
    // then keyed pseudonyms. No replacement is ever rescanned.
    const mapping = mergeMappings(entityMapping, encryptMapping, hashMapping);
    return createExactRestorer(mapping)(text);
  }

  /* ------------------------------------------------------------------ */

  private runPipeline(
    text: string,
    options: AnonymizeOptions,
  ): RecognizerResult[] {
    const threshold = options.scoreThreshold ?? this.scoreThreshold;

    let results: RecognizerResult[] = [];
    const recognizers = options.recognizers ?? this.registry;
    for (const recognizer of recognizers) {
      results.push(...recognizer.analyze(text));
    }
    if (this.statisticalNer) results.push(...this.ner.analyze(text));
    if (options.additionalResults?.length) {
      results.push(...options.additionalResults);
    }
    results = dedupeResults(results);

    results = results.filter(
      (result) =>
        result.score >=
        (options.entityThresholds?.[result.entityType] ?? threshold),
    );
    const allowList = [...this.globalAllowList, ...(options.allowList ?? [])];
    results = normalizePersonTitles(results, text);
    results = splitAtLineBreaks(results, text, allowList);
    results = applyAllowLists(results, text, { ...options, allowList });
    results = reclassifyPersonAsLocation(results, text);
    results = mergeAdjacentPersonTokens(results, text);
    results = extendPersonOverInitials(results, text);
    results = filterPersonFalsePositives(results, text);
    results = mergeAddressEntities(results, text);
    results = removeOverlapping(results);
    results = reclassifyPhoneAsBankAccount(results, text);

    if (options.entityTypeIncludeList?.length) {
      const include = new Set(options.entityTypeIncludeList);
      results = results.filter((r) => include.has(r.entityType));
    }
    return results;
  }

  private buildText(
    text: string,
    replacements: Array<{ start: number; end: number; value: string }>,
  ): string {
    const ordered = [...replacements].sort((a, b) => a.start - b.start);
    const parts: string[] = [];
    let lastEnd = 0;
    for (const { start, end, value } of ordered) {
      parts.push(text.slice(lastEnd, start), value);
      lastEnd = end;
    }
    parts.push(text.slice(lastEnd));
    return parts.join('');
  }
}

/**
 * Public detection shape with provenance. Category/model/revision are only
 * filled from what the detector actually reported - never guessed.
 */
export function toDetectedEntity(
  text: string,
  result: RecognizerResult,
): DetectedEntity {
  const sources = Array.isArray(result.metadata?.sources)
    ? (result.metadata?.sources as DetectedEntity['sources'])
    : undefined;
  const recognizer = result.recognizer;
  const category: DetectedEntity['detectorCategory'] = /ner/i.test(recognizer)
    ? 'ner'
    : /llm|presidio|transformers/i.test(recognizer)
      ? 'external'
      : 'pattern';
  return {
    entityType: result.entityType,
    start: result.start,
    end: result.end,
    score: result.score,
    text: text.slice(result.start, result.end),
    recognizer,
    detectorCategory: category,
    ...(typeof result.metadata?.model === 'string'
      ? { model: result.metadata.model }
      : {}),
    ...(typeof result.metadata?.revision === 'string'
      ? { revision: result.metadata.revision }
      : {}),
    ...(sources ? { sources } : {}),
  };
}
