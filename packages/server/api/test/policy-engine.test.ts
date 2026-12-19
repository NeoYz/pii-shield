import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PolicyValidationError,
  validatePolicyDocument,
} from '../src/app/policy/policy.models';
import {
  canRestore,
  mergePolicyLayers,
  simulatePolicy,
} from '../src/app/policy/policy-engine';

test('policy documents are validated and normalized', () => {
  const policy = validatePolicyDocument({
    version: 1,
    strategies: { CREDIT_CARD: 'encrypt' },
    mandatoryRecognizers: ['EmailRecognizer'],
    confidenceThresholds: { PERSON: 0.7 },
    allowList: ['Acme Corp'],
    actions: { US_SSN: 'block' },
    restoreRoles: ['owner'],
    maxRetentionSeconds: 3600,
    dataClassification: 'restricted',
  });
  assert.equal(policy.strategies.CREDIT_CARD, 'encrypt');
  assert.deepEqual(policy.mandatoryRecognizers, ['EmailRecognizer']);
  assert.equal(policy.actions.US_SSN, 'block');

  for (const invalid of [
    { strategies: { X: 'nope' } },
    { confidenceThresholds: { X: 2 } },
    { actions: { X: 'delete' } },
    { restoreRoles: ['root'] },
    { maxRetentionSeconds: -1 },
    { dataClassification: 'secret' },
    { unknownField: true },
    { version: 2 },
    'not-an-object',
  ]) {
    assert.throws(
      () => validatePolicyDocument(invalid),
      PolicyValidationError,
      JSON.stringify(invalid),
    );
  }
});

test('lower layers cannot weaken strategies, actions, recognizers or thresholds', () => {
  const effective = mergePolicyLayers([
    {
      scope: 'platform',
      document: {
        strategies: { US_SSN: 'encrypt' },
        actions: { US_SSN: 'tokenize' },
        mandatoryRecognizers: ['EmailRecognizer'],
        confidenceThresholds: { PERSON: 0.6 },
        defaultConfidenceThreshold: 0.5,
        maxRetentionSeconds: 3600,
        minimumDetectionCoverage: 0.8,
        dataClassification: 'confidential',
      },
    },
    {
      scope: 'request',
      document: {
        strategies: { US_SSN: 'replace' },
        actions: { US_SSN: 'block' },
        mandatoryRecognizers: ['PhoneRecognizer'],
        confidenceThresholds: { PERSON: 0.2 },
        defaultConfidenceThreshold: 0.1,
        maxRetentionSeconds: 86_400,
        minimumDetectionCoverage: 0.1,
        dataClassification: 'public',
      },
    },
  ]);

  assert.equal(effective.strategies.US_SSN, 'encrypt');
  assert.equal(effective.actions.US_SSN, 'block');
  assert.deepEqual(effective.mandatoryRecognizers, [
    'EmailRecognizer',
    'PhoneRecognizer',
  ]);
  assert.equal(effective.confidenceThresholds.PERSON, 0.6);
  assert.equal(effective.defaultConfidenceThreshold, 0.5);
  assert.equal(effective.maxRetentionSeconds, 3600);
  assert.equal(effective.minimumDetectionCoverage, 0.8);
  assert.equal(effective.dataClassification, 'confidential');
});

test('exemption and destination lists only narrow', () => {
  const effective = mergePolicyLayers([
    {
      scope: 'platform',
      document: {
        allowList: ['Acme Corp', 'Contoso'],
        entityTypeAllowList: ['EMAIL_ADDRESS'],
        approvedDestinations: ['https://llm.internal'],
        toolDestinations: ['lookup', 'search'],
        restoreRoles: ['admin', 'owner'],
      },
    },
    {
      scope: 'application',
      document: {
        allowList: ['Contoso', 'Evil Corp'],
        entityTypeAllowList: ['EMAIL_ADDRESS', 'PERSON'],
        approvedDestinations: ['https://evil.example'],
        toolDestinations: ['search'],
        restoreRoles: ['owner', 'member'],
      },
    },
  ]);

  assert.deepEqual(effective.allowList, ['Contoso']);
  assert.deepEqual(effective.entityTypeAllowList, ['EMAIL_ADDRESS']);
  assert.deepEqual(effective.approvedDestinations, []);
  assert.deepEqual(effective.toolDestinations, ['search']);
  assert.deepEqual(effective.restoreRoles, ['owner']);
});

test('a layer may tighten an empty exemption list to nothing', () => {
  const effective = mergePolicyLayers([
    { scope: 'project', document: { allowList: ['Acme'] } },
    { scope: 'request', document: { allowList: [] } },
  ]);
  assert.deepEqual(effective.allowList, []);
});

test('merge is order-independent for monotonic fields', () => {
  const layers = [
    {
      scope: 'platform' as const,
      document: {
        strategies: { A: 'replace' as const },
        allowList: ['x', 'y'],
        maxRetentionSeconds: 100,
      },
    },
    {
      scope: 'application' as const,
      document: {
        strategies: { A: 'encrypt' as const },
        allowList: ['y'],
        maxRetentionSeconds: 500,
      },
    },
    {
      scope: 'request' as const,
      document: {
        strategies: { A: 'mask' as const },
        allowList: ['y', 'z'],
        maxRetentionSeconds: 900,
      },
    },
  ];
  assert.deepEqual(
    mergePolicyLayers(layers),
    mergePolicyLayers([...layers].reverse()),
  );
});

test('dry-run simulation reports block, quarantine, transform and allow', () => {
  const policy = mergePolicyLayers([
    {
      scope: 'platform',
      document: {
        strategies: { CREDIT_CARD: 'encrypt' },
        actions: {
          US_SSN: 'block',
          IP_ADDRESS: 'quarantine',
          EMAIL_ADDRESS: 'detect',
        },
        entityTypeAllowList: ['LOCATION'],
        confidenceThresholds: { PERSON: 0.8 },
      },
    },
  ]);
  const simulation = simulatePolicy(policy, [
    { entityType: 'US_SSN', score: 0.9 },
    { entityType: 'IP_ADDRESS', score: 0.9 },
    { entityType: 'CREDIT_CARD', score: 0.9 },
    { entityType: 'PERSON', score: 0.5 },
    { entityType: 'LOCATION', score: 0.9 },
    { entityType: 'EMAIL_ADDRESS', score: 0.9 },
    { entityType: 'PHONE_NUMBER', score: 0.9 },
  ]);

  assert.equal(simulation.blocked, true);
  assert.equal(simulation.quarantined, true);
  assert.equal(simulation.transformed, 2); // credit card + default phone
  assert.equal(simulation.allowed, 3); // low-confidence person, location, detect-only email
  const credit = simulation.decisions.find(
    (d) => d.entityType === 'CREDIT_CARD',
  );
  assert.equal(credit?.strategy, 'encrypt');
});

test('restoration roles are enforced', () => {
  const policy = mergePolicyLayers([
    { scope: 'platform', document: { restoreRoles: ['owner', 'admin'] } },
  ]);
  assert.equal(canRestore(policy, 'owner'), true);
  assert.equal(canRestore(policy, 'admin'), true);
  assert.equal(canRestore(policy, 'member'), false);
  assert.equal(canRestore(policy, null), false);
  assert.equal(canRestore({}, 'member'), true);
});
