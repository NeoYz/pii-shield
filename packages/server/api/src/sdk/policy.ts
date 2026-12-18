import { readFileSync } from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { AnonymizeOptions, Strategy } from '../app/pii/engine/types';

/** Policy fields, accepting both snake_case (original YAML) and camelCase. */
export interface PolicyData {
  strategies?: Record<string, Strategy>;
  allowList?: string[];
  allow_list?: string[];
  entityTypeAllowList?: string[];
  entity_type_allow_list?: string[];
  entityKeywordAllowList?: Record<string, string[]>;
  entity_keyword_allow_list?: Record<string, string[]>;
  entityTypeIncludeList?: string[];
  entity_type_include_list?: string[];
  scoreThreshold?: number | null;
  score_threshold?: number | null;
  language?: string;
}

/**
 * Reusable bundle of anonymization controls.
 */
export class AnonymizationPolicy {
  strategies: Record<string, Strategy> = {};
  allowList: string[] = [];
  entityTypeAllowList = new Set<string>();
  entityKeywordAllowList: Record<string, string[]> = {};
  entityTypeIncludeList = new Set<string>();
  scoreThreshold: number | null = null;
  language = 'en';

  constructor(data: PolicyData = {}) {
    Object.assign(this, AnonymizationPolicy.normalize(data));
  }

  static normalize(data: PolicyData): {
    strategies: Record<string, Strategy>;
    allowList: string[];
    entityTypeAllowList: Set<string>;
    entityKeywordAllowList: Record<string, string[]>;
    entityTypeIncludeList: Set<string>;
    scoreThreshold: number | null;
    language: string;
  } {
    const raw = (data ?? {}) as Record<string, unknown>;
    const asArray = (value: unknown): string[] =>
      Array.isArray(value) ? value.map(String) : [];
    const asRecord = (value: unknown): Record<string, string[]> => {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return {};
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, item]) => [
          key,
          asArray(item),
        ]),
      );
    };
    const strategiesRaw = (raw.strategies ?? {}) as Record<string, unknown>;
    return {
      strategies: Object.fromEntries(
        Object.entries(strategiesRaw).map(([key, value]) => [
          key,
          value as Strategy,
        ]),
      ),
      allowList: asArray(raw.allowList ?? raw.allow_list),
      entityTypeAllowList: new Set(
        asArray(raw.entityTypeAllowList ?? raw.entity_type_allow_list),
      ),
      entityKeywordAllowList: asRecord(
        raw.entityKeywordAllowList ?? raw.entity_keyword_allow_list,
      ),
      entityTypeIncludeList: new Set(
        asArray(raw.entityTypeIncludeList ?? raw.entity_type_include_list),
      ),
      scoreThreshold:
        raw.scoreThreshold !== undefined
          ? (raw.scoreThreshold as number | null)
          : ((raw.score_threshold as number | null | undefined) ?? null),
      language: (raw.language as string | undefined) || 'en',
    };
  }

  static fromDict(data: PolicyData): AnonymizationPolicy {
    return new AnonymizationPolicy(data ?? {});
  }

  /** Load a policy from a YAML file (original key names supported). */
  static fromYaml(path: string): AnonymizationPolicy {
    const parsed = loadYaml(readFileSync(path, 'utf8')) ?? {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Policy YAML at '${path}' must be a mapping`);
    }
    return AnonymizationPolicy.fromDict(parsed as PolicyData);
  }

  toDict(): Record<string, unknown> {
    return {
      strategies: { ...this.strategies },
      allow_list: [...this.allowList],
      entity_type_allow_list: [...this.entityTypeAllowList].sort(),
      entity_keyword_allow_list: Object.fromEntries(
        Object.entries(this.entityKeywordAllowList).map(([key, values]) => [
          key,
          [...values],
        ]),
      ),
      entity_type_include_list: [...this.entityTypeIncludeList].sort(),
      score_threshold: this.scoreThreshold,
      language: this.language,
    };
  }

  toAnonymizeOptions(): AnonymizeOptions {
    return {
      allowList: [...this.allowList],
      entityTypeAllowList: [...this.entityTypeAllowList],
      entityKeywordAllowList: { ...this.entityKeywordAllowList },
      strategies: { ...this.strategies },
      scoreThreshold: this.scoreThreshold ?? undefined,
      entityTypeIncludeList: this.entityTypeIncludeList.size
        ? [...this.entityTypeIncludeList]
        : undefined,
    };
  }
}
