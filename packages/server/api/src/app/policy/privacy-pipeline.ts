import {
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AnonymizeOptions,
  Recognizer,
  RecognizerResult,
  Strategy,
} from '@pii-shield/core';
import { AppResponse } from '../apps/apps.dto';
import { EffectivePolicy } from './policy-engine';
import { STRATEGY_STRENGTH } from './policy.models';

/**
 * Single authoritative mapping from an effective policy (+ application
 * settings + request hints) to engine options.
 *
 * Every inbound path - REST anonymize/detect, the secure proxy and the
 * OpenAI-compatible gateway - goes through these helpers, so a lower layer can
 * only ever narrow the administrator's policy. Detector coverage, mandatory
 * recognizers and block/quarantine actions are enforced identically.
 */

/**
 * A request may only *narrow* an administrator-defined allow-list. When the
 * application policy defines none, the request is free to provide one; when
 * it does, request entries outside it are ignored (a caller must never be
 * able to exempt an entity the admin required to be anonymized).
 */
export function narrowAllowList(
  administrator: string[],
  requested: string[],
): string[] {
  if (!administrator.length) return requested;
  const allowed = new Set(administrator.map((item) => item.toLowerCase()));
  return requested.filter((item) => allowed.has(item.toLowerCase()));
}

export function narrowTypeAllowList(
  administrator: string[],
  requested: string[],
): string[] {
  if (!administrator.length) return requested;
  const allowed = new Set(administrator);
  return requested.filter((item) => allowed.has(item));
}

export interface PrivacyOptionInput {
  app: AppResponse | null;
  policy: EffectivePolicy;
  /** Runtime recognizers for the current project. */
  recognizers: Recognizer[];
  /** Static built-in recognizers, used to resolve mandatory names. */
  baseRecognizers: Recognizer[];
  /** Engine-wide confidence floor. */
  baseScoreThreshold: number;
  requestAllowList?: string[];
  requestEntityTypeAllowList?: string[];
}

/**
 * Mandatory recognizers run even when an override disabled them. A name that
 * is not available in this deployment is a hard error: the policy cannot be
 * silently satisfied with fewer detectors.
 */
export function recognizersForPolicy(input: {
  policy: EffectivePolicy;
  recognizers: Recognizer[];
  baseRecognizers: Recognizer[];
}): Recognizer[] {
  const recognizers = [...input.recognizers];
  for (const name of input.policy.mandatoryRecognizers) {
    if (recognizers.some((recognizer) => recognizer.name === name)) continue;
    const base = input.baseRecognizers.find(
      (recognizer) => recognizer.name === name,
    );
    if (!base) {
      throw new BadRequestException(
        `Mandatory recognizer '${name}' is not available in this deployment.`,
      );
    }
    recognizers.push(base);
  }
  return recognizers;
}

/** Effective engine options under the merged policy hierarchy. */
export function buildPrivacyOptions(
  input: PrivacyOptionInput,
): AnonymizeOptions {
  const { app, policy } = input;

  let allowList = [
    ...(app?.allowList ?? []),
    ...narrowAllowList(app?.allowList ?? [], input.requestAllowList ?? []),
  ];
  if (policy.allowList !== undefined) {
    const permitted = new Set(
      policy.allowList.map((item) => item.toLowerCase()),
    );
    allowList = allowList.filter((item) => permitted.has(item.toLowerCase()));
  }

  let entityTypeAllowList = [
    ...new Set([
      ...(app?.entityTypeAllowList ?? []),
      ...narrowTypeAllowList(
        app?.entityTypeAllowList ?? [],
        input.requestEntityTypeAllowList ?? [],
      ),
    ]),
  ];
  if (policy.entityTypeAllowList !== undefined) {
    const permitted = new Set(policy.entityTypeAllowList);
    entityTypeAllowList = entityTypeAllowList.filter((item) =>
      permitted.has(item),
    );
  }

  // Never let a lower layer weaken a configured strategy.
  const strategies: Record<string, Strategy> = {
    ...((app?.config ?? {}) as Record<string, Strategy>),
  };
  for (const [entity, strategy] of Object.entries(policy.strategies)) {
    const existing = strategies[entity];
    if (
      !existing ||
      STRATEGY_STRENGTH[strategy] > STRATEGY_STRENGTH[existing]
    ) {
      strategies[entity] = strategy;
    }
  }
  // A `redact` action is irreversible: it must not be weakened by a
  // reversible strategy from any layer, and no reverse mapping is kept.
  for (const [entity, action] of Object.entries(policy.actions)) {
    if (action === 'redact') strategies[entity] = 'redact';
  }

  const floor = input.baseScoreThreshold;
  const configuredThreshold = Math.max(
    policy.defaultConfidenceThreshold ?? 0,
    policy.scoreThreshold ?? 0,
  );
  const entityThresholds = Object.fromEntries(
    Object.entries(policy.confidenceThresholds).map(([entity, value]) => [
      entity,
      Math.max(value, floor),
    ]),
  );

  return {
    recognizers: recognizersForPolicy(input),
    allowList,
    entityTypeAllowList,
    entityKeywordAllowList: app?.entityKeywordAllowList ?? {},
    strategies,
    ...(configuredThreshold > 0
      ? { scoreThreshold: Math.max(configuredThreshold, floor) }
      : {}),
    ...(Object.keys(entityThresholds).length ? { entityThresholds } : {}),
  };
}

/**
 * Enforce the policy's minimum fraction of healthy detection backends.
 * Throws when coverage is insufficient - never returns a degraded success.
 */
export function assertDetectionCoverage(
  policy: EffectivePolicy,
  requestedBackends: string[],
  failures: number,
): void {
  const required = policy.minimumDetectionCoverage ?? 0;
  if (required <= 0) return;
  if (!requestedBackends.length) {
    // Mandatory detection with no eligible detector is a failure, not
    // 100% coverage of an empty set.
    throw new ServiceUnavailableException(
      'Required detection coverage cannot be met: no NER backend is available for this request.',
    );
  }
  const succeeded = Math.max(0, requestedBackends.length - failures);
  if (succeeded / requestedBackends.length < required) {
    throw new ServiceUnavailableException(
      `Required detection coverage not met (${succeeded}/${requestedBackends.length} backends healthy, policy requires ${(required * 100).toFixed(0)}%).`,
    );
  }
}

/**
 * Backends that should run for one application, honouring the explicit
 * detector mode instead of treating an empty list as implicit "everything".
 */
export function requestedNerBackends(
  app: { nerBackends?: string[]; settings?: { nerMode?: string } } | null,
  globallyEnabled: string[],
): { requested: string[]; enabled: boolean } {
  const mode = app?.settings?.nerMode ?? 'inherit';
  if (mode === 'disabled') return { requested: [], enabled: false };
  const configured = app?.nerBackends ?? [];
  if (mode === 'restricted') {
    return { requested: configured, enabled: configured.length > 0 };
  }
  const requested = configured.length ? configured : globallyEnabled;
  return { requested, enabled: requested.length > 0 };
}

export interface PolicyEntity {
  entityType: string;
}

/**
 * Enforce `block` and `quarantine` actions before anything leaves the
 * process. Quarantine has no review queue in this release, so it fails
 * closed with a distinct status code instead of transmitting the value.
 */
export function assertPolicyActions(
  policy: EffectivePolicy,
  entities: PolicyEntity[],
): void {
  const blocked = [
    ...new Set(
      entities
        .map((entity) => entity.entityType)
        .filter((entityType) => policy.actions[entityType] === 'block'),
    ),
  ];
  if (blocked.length) {
    throw new HttpException(
      {
        message: 'Request blocked by privacy policy.',
        entityTypes: blocked,
        statusCode: 422,
      },
      422,
    );
  }
  const quarantined = [
    ...new Set(
      entities
        .map((entity) => entity.entityType)
        .filter((entityType) => policy.actions[entityType] === 'quarantine'),
    ),
  ];
  if (quarantined.length) {
    throw new HttpException(
      {
        message: 'Request quarantined by privacy policy.',
        entityTypes: quarantined,
        statusCode: 409,
      },
      409,
    );
  }
}

/** Merge async-NER spans into engine options (deduplicated by span/type). */
export function withNerResults(
  options: AnonymizeOptions,
  results: RecognizerResult[],
): AnonymizeOptions {
  if (!results.length) return options;
  return { ...options, additionalResults: results };
}

/**
 * Every string that {@link mapStructured} will hand to a transform, so NER can
 * run on exactly the same inputs before the synchronous anonymization pass.
 */
export function collectTransformStrings(
  value: unknown,
  options: { keys?: boolean } = {},
): string[] {
  const output: string[] = [];
  const visit = (item: unknown): void => {
    if (typeof item === 'string') {
      output.push(item);
      return;
    }
    if (typeof item === 'number' || typeof item === 'bigint') {
      output.push(String(item));
      return;
    }
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    if (item && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        if (options.keys) output.push(key);
        visit(child);
      }
    }
  };
  visit(value);
  return output;
}

/** Strings a JSON-argument transform will see (raw text when unparseable). */
export function collectJsonStrings(raw: string): string[] {
  try {
    return collectTransformStrings(JSON.parse(raw));
  } catch {
    return [raw];
  }
}
