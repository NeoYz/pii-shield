import test from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { Principal } from '../src/app/auth/principal';
import {
  matchesPath,
  matchesSchema,
  placeholderEntityType,
  ToolDisclosurePolicy,
} from '../src/app/security/tool-registry';

function policy(
  tools: unknown[],
  extra: Record<string, string> = {},
): ToolDisclosurePolicy {
  return ToolDisclosurePolicy.fromConfig({
    get<T = string>(key: string): T | undefined {
      const values: Record<string, string> = {
        TRUSTED_TOOLS: JSON.stringify(tools),
        ...extra,
      };
      return values[key] as T | undefined;
    },
  });
}

function principalWith(roles: string[]): Principal {
  return {
    kind: 'user',
    name: 'tester',
    subject: 'tester',
    roles,
    isUser: true,
    isAdmin: roles.includes('admin'),
    isPlatformAdmin: false,
  };
}

const TRUSTED = {
  name: 'crm.lookup',
  server: 'crm-mcp',
  destination: 'https://crm.internal/api',
  allowedEntityTypes: ['EMAIL_ADDRESS'],
  argumentPaths: ['$.email'],
};

test('the default is deny for unknown tools', () => {
  const decision = policy([]).evaluate({
    toolName: 'crm.lookup',
    arguments: '{}',
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'unknown-tool');
});

test('legacy allow-list still works but is marked legacy', () => {
  const decision = policy([], { TOOL_RESTORE_ALLOWLIST: 'lookup' }).evaluate({
    toolName: 'lookup',
    arguments: '{"email":"{{EMAIL_ADDRESS_1}}"}',
  });
  assert.equal(decision.allowed, true);
  assert.equal(decision.reason, 'legacy-allowlist');
});

test('duplicate registrations are ambiguous and denied', () => {
  const decision = policy([
    TRUSTED,
    { ...TRUSTED, server: 'other-mcp' },
  ]).evaluate({ toolName: 'crm.lookup', arguments: '{}' });
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'ambiguous-tool-identity');
});

test('server, destination, application and role substitutions are rejected', () => {
  const registry = policy([
    { ...TRUSTED, allowedApps: ['app-a'], allowedRoles: ['user'] },
  ]);
  const base = {
    toolName: 'crm.lookup',
    appId: 'app-a',
    principal: principalWith(['user']),
    arguments: '{}',
  };
  assert.equal(
    registry.evaluate({ ...base, serverId: 'evil-mcp' }).reason,
    'server-mismatch',
  );
  assert.equal(
    registry.evaluate({
      ...base,
      destination: 'https://evil.example',
    }).reason,
    'destination-mismatch',
  );
  assert.equal(
    registry.evaluate({ ...base, appId: 'app-b' }).reason,
    'application-not-allowed',
  );
  assert.equal(
    registry.evaluate({
      ...base,
      principal: principalWith(['admin']),
    }).reason,
    'principal-not-allowed',
  );
});

test('registered destinations must also pass the effective policy', () => {
  const decision = policy([TRUSTED]).evaluate({
    toolName: 'crm.lookup',
    arguments: '{}',
    policyToolDestinations: [],
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'tool-not-approved-by-policy');
});

test('approval-required tools are never restored automatically', () => {
  const decision = policy([{ ...TRUSTED, requireApproval: true }]).evaluate({
    toolName: 'crm.lookup',
    arguments: '{}',
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'user-approval-required');
});

test('schema mismatches are rejected before restoration', () => {
  const registry = policy([
    {
      ...TRUSTED,
      argumentSchema: {
        type: 'object',
        required: ['email'],
        properties: { email: { type: 'string' } },
      },
    },
  ]);
  assert.equal(
    registry.evaluate({
      toolName: 'crm.lookup',
      arguments: '{"email":42}',
    }).reason,
    'argument-schema-mismatch',
  );
  assert.equal(
    registry.evaluate({
      toolName: 'crm.lookup',
      arguments: '{"email":"a@example.com"}',
    }).allowed,
    true,
  );
});

test('restoration is limited to allowed paths and entity types', () => {
  const registry = policy([TRUSTED]);
  const decision = registry.evaluate({
    toolName: 'crm.lookup',
    arguments: '{"email":"{{EMAIL_ADDRESS_1}}","phone":"{{PHONE_NUMBER_1}}"}',
  });
  const restored = registry.restore(
    '{"email":"{{EMAIL_ADDRESS_1}}","phone":"{{PHONE_NUMBER_1}}"}',
    decision,
    (token, entityType) => {
      assert.equal(placeholderEntityType(token), entityType);
      return token.includes('EMAIL') ? 'a@example.com' : '+91 98450 12345';
    },
  );
  assert.deepEqual(restored, {
    email: 'a@example.com',
    // Phone was issued, but the registry only permits EMAIL_ADDRESS at $.email.
    phone: '{{PHONE_NUMBER_1}}',
  });
});

test('nested paths, wildcards and malformed arguments', () => {
  assert.equal(matchesPath('$.a.b', '$.a.b'), true);
  assert.equal(matchesPath('$.a.c', '$.a.*'), true);
  assert.equal(matchesPath('$.a.b.c', '$.a.**'), true);
  assert.equal(matchesPath('$.ab', '$.a'), false);
  assert.equal(
    matchesSchema([1, 2], { type: 'array', items: { type: 'number' } }),
    true,
  );

  const registry = policy([TRUSTED]);
  const decision = registry.evaluate({
    toolName: 'crm.lookup',
    arguments: '{"email":"{{EMAIL_ADDRESS_1}}"}',
  });
  // Unparseable arguments are never partially restored.
  assert.equal(
    registry.restore('not json {{EMAIL_ADDRESS_1}}', decision, () => 'leak'),
    'not json {{EMAIL_ADDRESS_1}}',
  );
  assert.throws(
    () =>
      registry.restore(
        '{"email":"{{EMAIL_ADDRESS_1}}"}',
        { ...decision, allowed: false },
        () => 'leak',
      ),
    ForbiddenException,
  );
});

test('placeholder entity types parse for namespaced and legacy tokens', () => {
  assert.equal(
    placeholderEntityType('{{PII_ab12_EMAIL_ADDRESS_3}}'),
    'EMAIL_ADDRESS',
  );
  assert.equal(placeholderEntityType('{{PERSON_1}}'), 'PERSON');
  assert.equal(placeholderEntityType('not a token'), null);
  assert.equal(placeholderEntityType('{{BROKEN}}'), null);
});
