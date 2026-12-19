import { STRATEGIES, Strategy } from '@pii-shield/core';
import { ProjectRole } from '../projects/projects.models';

/**
 * Versioned hierarchical policy document.
 *
 * Layers are ordered Platform -> Tenant/Project -> Application -> Request.
 * Lower layers may tighten but never weaken a higher layer's protections
 * (see `policy-engine.ts` for the monotonic merge rules).
 */

export const POLICY_ACTIONS = [
  'detect',
  'redact',
  'tokenize',
  'block',
  'quarantine',
] as const;

export type PolicyAction = (typeof POLICY_ACTIONS)[number];

/** Higher number = stronger (harder to weaken from below). */
export const ACTION_STRENGTH: Record<PolicyAction, number> = {
  detect: 0,
  redact: 1,
  tokenize: 2,
  quarantine: 3,
  block: 4,
};

/**
 * Monotonic ordering of anonymization strategies. This is a safety ordering
 * for precedence, not a claim that one strategy is always more private.
 */
export const STRATEGY_STRENGTH: Record<Strategy, number> = {
  fake: 1,
  mask: 2,
  replace: 3,
  encrypt: 4,
  hash: 5,
  // Irreversible transformation always wins over a reversible one.
  redact: 6,
};

export const DATA_CLASSIFICATIONS = [
  'public',
  'internal',
  'confidential',
  'restricted',
] as const;

export type DataClassification = (typeof DATA_CLASSIFICATIONS)[number];

export const CLASSIFICATION_RANK: Record<DataClassification, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  restricted: 3,
};

export const POLICY_SCOPE_TYPES = [
  'platform',
  'project',
  'application',
  'request',
] as const;

export type PolicyScopeType = (typeof POLICY_SCOPE_TYPES)[number];

export const POLICY_ROLES: ProjectRole[] = ['member', 'admin', 'owner'];

export interface PolicyDocument {
  version: 1;
  language?: string;
  /** Entity-specific transformation. */
  strategies: Record<string, Strategy>;
  /** Recognizers that may not be disabled by a lower layer. */
  mandatoryRecognizers: string[];
  /** Entity-specific confidence thresholds (0..1). */
  confidenceThresholds: Record<string, number>;
  defaultConfidenceThreshold?: number;
  /** Exemptions. Lower layers may only remove entries. Absent = no constraint. */
  allowList?: string[];
  entityTypeAllowList?: string[];
  /** External destinations approved for PII processing. Absent = no constraint. */
  approvedDestinations?: string[];
  /** Tool-call destinations allowed to receive restored values. */
  toolDestinations?: string[];
  /** 0..1 fraction of mandatory detectors that must succeed. */
  minimumDetectionCoverage?: number;
  /** Upper bound on how long reversible mappings may be retained. */
  maxRetentionSeconds?: number;
  dataClassification?: DataClassification;
  /** Project roles allowed to restore PII. Empty = nobody. */
  restoreRoles?: ProjectRole[];
  actions: Record<string, PolicyAction>;
  scoreThreshold?: number;
}

export interface PolicyLayer {
  scope: PolicyScopeType;
  document: Partial<PolicyDocument>;
}

export class PolicyValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid policy:\n- ${problems.join('\n- ')}`);
    this.name = 'PolicyValidationError';
  }
}

export const EMPTY_POLICY: PolicyDocument = {
  version: 1,
  strategies: {},
  mandatoryRecognizers: [],
  confidenceThresholds: {},
  actions: {},
};

const ALLOWED_KEYS = new Set([
  'version',
  'language',
  'strategies',
  'mandatoryRecognizers',
  'confidenceThresholds',
  'defaultConfidenceThreshold',
  'allowList',
  'entityTypeAllowList',
  'approvedDestinations',
  'toolDestinations',
  'minimumDetectionCoverage',
  'maxRetentionSeconds',
  'dataClassification',
  'restoreRoles',
  'actions',
  'scoreThreshold',
]);

/** Validate and normalize an untrusted policy document. */
export function validatePolicyDocument(input: unknown): PolicyDocument {
  const problems: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PolicyValidationError(['policy must be an object']);
  }
  const raw = input as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) problems.push(`unknown field '${key}'`);
  }
  if (raw.version !== undefined && raw.version !== 1) {
    problems.push('version must be 1');
  }

  const stringList = (key: string): string[] => {
    const value = raw[key];
    if (value === undefined) return [];
    if (
      !Array.isArray(value) ||
      value.some((item) => typeof item !== 'string')
    ) {
      problems.push(`${key} must be an array of strings`);
      return [];
    }
    return value.map(String);
  };
  /** Absent and explicitly empty are different: empty means "nothing allowed". */
  const optionalStringList = (key: string): string[] | undefined =>
    raw[key] === undefined ? undefined : stringList(key);
  const score = (key: string): number | undefined => {
    const value = raw[key];
    if (value === undefined) return undefined;
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 1
    ) {
      problems.push(`${key} must be a number between 0 and 1`);
      return undefined;
    }
    return value;
  };
  const record = (key: string): Record<string, unknown> => {
    const value = raw[key];
    if (value === undefined) return {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      problems.push(`${key} must be an object`);
      return {};
    }
    return value as Record<string, unknown>;
  };

  const strategiesRaw = record('strategies');
  const strategies: Record<string, Strategy> = {};
  for (const [entity, value] of Object.entries(strategiesRaw)) {
    if (!STRATEGIES.includes(value as Strategy)) {
      problems.push(
        `strategies.${entity} must be one of ${STRATEGIES.join(', ')}`,
      );
    } else {
      strategies[entity] = value as Strategy;
    }
  }

  const thresholdsRaw = record('confidenceThresholds');
  const confidenceThresholds: Record<string, number> = {};
  for (const [entity, value] of Object.entries(thresholdsRaw)) {
    if (typeof value !== 'number' || value < 0 || value > 1) {
      problems.push(`confidenceThresholds.${entity} must be 0..1`);
    } else {
      confidenceThresholds[entity] = value;
    }
  }

  const actionsRaw = record('actions');
  const actions: Record<string, PolicyAction> = {};
  for (const [entity, value] of Object.entries(actionsRaw)) {
    if (!POLICY_ACTIONS.includes(value as PolicyAction)) {
      problems.push(
        `actions.${entity} must be one of ${POLICY_ACTIONS.join(', ')}`,
      );
    } else {
      actions[entity] = value as PolicyAction;
    }
  }

  const classification = raw.dataClassification;
  if (
    classification !== undefined &&
    !DATA_CLASSIFICATIONS.includes(classification as DataClassification)
  ) {
    problems.push(
      `dataClassification must be one of ${DATA_CLASSIFICATIONS.join(', ')}`,
    );
  }

  const restoreRoles = raw.restoreRoles;
  if (restoreRoles !== undefined) {
    if (
      !Array.isArray(restoreRoles) ||
      restoreRoles.some((role) => !POLICY_ROLES.includes(role as ProjectRole))
    ) {
      problems.push(
        `restoreRoles must be a subset of ${POLICY_ROLES.join(', ')}`,
      );
    }
  }

  const coverage = score('minimumDetectionCoverage');
  const retention = raw.maxRetentionSeconds;
  if (
    retention !== undefined &&
    (typeof retention !== 'number' ||
      !Number.isFinite(retention) ||
      retention <= 0)
  ) {
    problems.push('maxRetentionSeconds must be a positive number');
  }
  const language = raw.language;
  if (language !== undefined && typeof language !== 'string') {
    problems.push('language must be a string');
  }

  if (problems.length) throw new PolicyValidationError(problems);

  const allowList = optionalStringList('allowList');
  const entityTypeAllowList = optionalStringList('entityTypeAllowList');
  const approvedDestinations = optionalStringList('approvedDestinations');
  const toolDestinations = optionalStringList('toolDestinations');

  return {
    version: 1,
    ...(language !== undefined ? { language: String(language) } : {}),
    strategies,
    mandatoryRecognizers: stringList('mandatoryRecognizers'),
    confidenceThresholds,
    ...(score('defaultConfidenceThreshold') !== undefined
      ? { defaultConfidenceThreshold: score('defaultConfidenceThreshold') }
      : {}),
    ...(allowList !== undefined ? { allowList } : {}),
    ...(entityTypeAllowList !== undefined ? { entityTypeAllowList } : {}),
    ...(approvedDestinations !== undefined ? { approvedDestinations } : {}),
    ...(toolDestinations !== undefined ? { toolDestinations } : {}),
    ...(coverage !== undefined ? { minimumDetectionCoverage: coverage } : {}),
    ...(retention !== undefined
      ? { maxRetentionSeconds: Number(retention) }
      : {}),
    ...(classification !== undefined
      ? { dataClassification: classification as DataClassification }
      : {}),
    ...(restoreRoles !== undefined
      ? { restoreRoles: [...(restoreRoles as ProjectRole[])] }
      : {}),
    actions,
    ...(score('scoreThreshold') !== undefined
      ? { scoreThreshold: score('scoreThreshold') }
      : {}),
  };
}
