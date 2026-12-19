import { PiiEngine } from '@pii-shield/core';
import {
  AnonymizeOptions,
  AnonymizeResult,
  ReplacementState,
} from '@pii-shield/core';
import { AnonymizationPolicy } from './policy';
import { ConversationState } from './session-store';

/** Adopt a per-deployment placeholder namespace on first use. */
export function applyPlaceholderNamespace(
  state: ConversationState,
  namespace?: string,
): void {
  if (!state.namespace && namespace) state.namespace = namespace;
}

/**
 * One anonymization turn applied to an existing conversation state.
 *
 * Shared by the synchronous SDK conversation and the asynchronous gateway
 * conversation so both produce identical mappings.
 */
export function anonymizeState(input: {
  engine: PiiEngine;
  state: ConversationState;
  text: string;
  policy: AnonymizationPolicy;
  extra?: AnonymizeOptions;
}): AnonymizeResult {
  const { engine, state, text, policy, extra = {} } = input;
  const options = policy.toAnonymizeOptions();

  // Already-issued placeholders are opaque: never re-detect them.
  const allowList = [
    ...(options.allowList ?? []),
    ...Object.keys(state.entityMapping),
  ];

  const replacementState: ReplacementState = {
    typeCounters: state.typeCounters,
    valueToPlaceholder: state.valueToPlaceholder,
    entityMapping: state.entityMapping,
    hashMapping: state.hashMapping,
    encryptMapping: state.encryptMapping,
    fakeCounter: state.fakeCounter,
    namespace: state.namespace || undefined,
  };

  const result = engine.anonymize(text, {
    ...options,
    ...extra,
    allowList,
    entityTypeAllowList: [
      ...(options.entityTypeAllowList ?? []),
      ...(extra.entityTypeAllowList ?? []),
    ],
    entityKeywordAllowList: {
      ...(options.entityKeywordAllowList ?? {}),
      ...(extra.entityKeywordAllowList ?? {}),
    },
    strategies: {
      ...(options.strategies ?? {}),
      ...(extra.strategies ?? {}),
    },
    state: replacementState,
  });
  state.fakeCounter = replacementState.fakeCounter;

  // The engine's mappings are the full accumulated conversation mappings.
  return {
    ...result,
    entityMapping: { ...state.entityMapping },
    hashMapping: { ...state.hashMapping },
    encryptMapping: { ...state.encryptMapping },
  };
}

export function deanonymizeState(
  engine: PiiEngine,
  state: ConversationState,
  text: string,
  includeHashed = false,
  includeEncrypted = true,
): string {
  return engine.deanonymize(
    text,
    state.entityMapping,
    includeHashed ? state.hashMapping : undefined,
    includeEncrypted ? state.encryptMapping : undefined,
  );
}
