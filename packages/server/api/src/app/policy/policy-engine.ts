import { ProjectRole } from '../projects/projects.models';
import { Strategy } from '@pii-shield/core';
import {
  ACTION_STRENGTH,
  CLASSIFICATION_RANK,
  DataClassification,
  PolicyAction,
  PolicyDocument,
  PolicyLayer,
  STRATEGY_STRENGTH,
} from './policy.models';

/** Result of merging the policy hierarchy. Absent optional fields = no constraint. */
export interface EffectivePolicy {
  language?: string;
  strategies: Record<string, Strategy>;
  mandatoryRecognizers: string[];
  confidenceThresholds: Record<string, number>;
  defaultConfidenceThreshold?: number;
  allowList?: string[];
  entityTypeAllowList?: string[];
  approvedDestinations?: string[];
  toolDestinations?: string[];
  minimumDetectionCoverage?: number;
  maxRetentionSeconds?: number;
  dataClassification?: DataClassification;
  restoreRoles?: ProjectRole[];
  actions: Record<string, PolicyAction>;
  scoreThreshold?: number;
}

/**
 * Merge layers from most authoritative to least (platform first).
 *
 * Monotonic rules:
 * - strategies/actions: strongest wins per entity
 * - mandatory recognizers: union
 * - thresholds/coverage: maximum (stricter)
 * - exemptions/destinations/restore roles: intersection (narrower)
 * - retention: minimum
 * - classification: highest
 */
export function mergePolicyLayers(layers: PolicyLayer[]): EffectivePolicy {
  const documents = layers
    .map((layer) => layer.document)
    .filter((document): document is Partial<PolicyDocument> =>
      Boolean(document),
    );

  const strategies: Record<string, Strategy> = {};
  const actions: Record<string, PolicyAction> = {};
  const confidenceThresholds: Record<string, number> = {};
  const mandatoryRecognizers = new Set<string>();
  let defaultConfidenceThreshold: number | undefined;
  let scoreThreshold: number | undefined;
  let minimumDetectionCoverage: number | undefined;
  let maxRetentionSeconds: number | undefined;
  let dataClassification: DataClassification | undefined;
  let language: string | undefined;

  const allowLists: string[][] = [];
  const typeAllowLists: string[][] = [];
  const approvedDestinations: string[][] = [];
  const toolDestinations: string[][] = [];
  const restoreRoleLists: ProjectRole[][] = [];

  for (const document of documents) {
    for (const [entity, strategy] of Object.entries(
      document.strategies ?? {},
    )) {
      const current = strategies[entity];
      if (
        !current ||
        STRATEGY_STRENGTH[strategy] > STRATEGY_STRENGTH[current]
      ) {
        strategies[entity] = strategy;
      }
    }
    for (const [entity, action] of Object.entries(document.actions ?? {})) {
      const current = actions[entity];
      if (!current || ACTION_STRENGTH[action] > ACTION_STRENGTH[current]) {
        actions[entity] = action;
      }
    }
    for (const [entity, threshold] of Object.entries(
      document.confidenceThresholds ?? {},
    )) {
      confidenceThresholds[entity] = Math.max(
        confidenceThresholds[entity] ?? 0,
        threshold,
      );
    }
    for (const recognizer of document.mandatoryRecognizers ?? []) {
      mandatoryRecognizers.add(recognizer);
    }
    if (document.defaultConfidenceThreshold !== undefined) {
      defaultConfidenceThreshold = Math.max(
        defaultConfidenceThreshold ?? 0,
        document.defaultConfidenceThreshold,
      );
    }
    if (document.scoreThreshold !== undefined) {
      scoreThreshold = Math.max(scoreThreshold ?? 0, document.scoreThreshold);
    }
    if (document.minimumDetectionCoverage !== undefined) {
      minimumDetectionCoverage = Math.max(
        minimumDetectionCoverage ?? 0,
        document.minimumDetectionCoverage,
      );
    }
    if (document.maxRetentionSeconds !== undefined) {
      maxRetentionSeconds =
        maxRetentionSeconds === undefined
          ? document.maxRetentionSeconds
          : Math.min(maxRetentionSeconds, document.maxRetentionSeconds);
    }
    if (document.dataClassification !== undefined) {
      dataClassification =
        !dataClassification ||
        CLASSIFICATION_RANK[document.dataClassification] >
          CLASSIFICATION_RANK[dataClassification]
          ? document.dataClassification
          : dataClassification;
    }
    if (document.language !== undefined) language = document.language;

    if (document.allowList !== undefined) allowLists.push(document.allowList);
    if (document.entityTypeAllowList !== undefined) {
      typeAllowLists.push(document.entityTypeAllowList);
    }
    if (document.approvedDestinations !== undefined) {
      approvedDestinations.push(document.approvedDestinations);
    }
    if (document.toolDestinations !== undefined) {
      toolDestinations.push(document.toolDestinations);
    }
    if (document.restoreRoles !== undefined) {
      restoreRoleLists.push(document.restoreRoles);
    }
  }

  return {
    ...(language !== undefined ? { language } : {}),
    strategies,
    mandatoryRecognizers: [...mandatoryRecognizers].sort(),
    confidenceThresholds,
    ...(defaultConfidenceThreshold !== undefined
      ? { defaultConfidenceThreshold }
      : {}),
    allowList: intersect(allowLists),
    entityTypeAllowList: intersect(typeAllowLists),
    approvedDestinations: intersect(approvedDestinations),
    toolDestinations: intersect(toolDestinations),
    ...(minimumDetectionCoverage !== undefined
      ? { minimumDetectionCoverage }
      : {}),
    ...(maxRetentionSeconds !== undefined ? { maxRetentionSeconds } : {}),
    ...(dataClassification !== undefined ? { dataClassification } : {}),
    ...(restoreRoleLists.length
      ? { restoreRoles: intersect(restoreRoleLists) ?? [] }
      : {}),
    actions,
    ...(scoreThreshold !== undefined ? { scoreThreshold } : {}),
  };
}

/** Intersection of all defined lists; an empty list means "nothing allowed". */
function intersect<T>(lists: T[][]): T[] | undefined {
  if (!lists.length) return undefined;
  return lists.reduce((accumulator, next) =>
    accumulator.filter((item) => next.includes(item)),
  );
}

export interface PolicyEntityInput {
  entityType: string;
  score: number;
}

export interface PolicyDecision {
  index: number;
  entityType: string;
  decision: 'allow' | PolicyAction | 'transform';
  strategy?: Strategy;
  reason: string;
}

export interface PolicySimulation {
  blocked: boolean;
  quarantined: boolean;
  transformed: number;
  allowed: number;
  decisions: PolicyDecision[];
}

/**
 * Dry-run: decide what would happen to already-detected entities under an
 * effective policy. Pure - no session, audit or network side effects.
 */
export function simulatePolicy(
  policy: EffectivePolicy,
  entities: PolicyEntityInput[],
): PolicySimulation {
  const decisions: PolicyDecision[] = entities.map((entity, index) => {
    const base = { index, entityType: entity.entityType };
    if ((policy.entityTypeAllowList ?? []).includes(entity.entityType)) {
      return { ...base, decision: 'allow', reason: 'entity-type-allow-list' };
    }
    const threshold =
      policy.confidenceThresholds[entity.entityType] ??
      policy.defaultConfidenceThreshold ??
      policy.scoreThreshold ??
      0;
    if (entity.score < threshold) {
      return { ...base, decision: 'allow', reason: 'below-confidence' };
    }
    const action = policy.actions[entity.entityType];
    if (action === 'block') {
      return { ...base, decision: 'block', reason: 'policy-action' };
    }
    if (action === 'quarantine') {
      return { ...base, decision: 'quarantine', reason: 'policy-action' };
    }
    if (action === 'detect') {
      return { ...base, decision: 'allow', reason: 'detect-only' };
    }
    if (action === 'redact') {
      return { ...base, decision: 'redact', reason: 'policy-action' };
    }
    const strategy = policy.strategies[entity.entityType] ?? 'replace';
    return {
      ...base,
      decision: 'transform',
      strategy,
      reason: action === 'tokenize' ? 'policy-action' : 'default-transform',
    };
  });

  return {
    blocked: decisions.some((decision) => decision.decision === 'block'),
    quarantined: decisions.some(
      (decision) => decision.decision === 'quarantine',
    ),
    transformed: decisions.filter(
      (decision) => decision.decision === 'transform',
    ).length,
    allowed: decisions.filter((decision) => decision.decision === 'allow')
      .length,
    decisions,
  };
}

/** Role-based restoration permission for a merged policy. */
export function canRestore(
  policy: Pick<EffectivePolicy, 'restoreRoles'>,
  role: ProjectRole | null,
): boolean {
  if (!policy.restoreRoles) return true;
  return role !== null && policy.restoreRoles.includes(role);
}
