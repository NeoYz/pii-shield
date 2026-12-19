import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { SettingsRepository } from '../src/app/settings/settings.repository';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { AppsRepository } from '../src/app/apps/apps.repository';
import { AppsService } from '../src/app/apps/apps.service';
import { TelemetryService } from '../src/app/telemetry/telemetry.service';
import { PiiEngine } from '@pii-shield/core';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';
import { PiiService } from '../src/app/pii/pii.service';
import { CustomRecognizersRepository } from '../src/app/custom-recognizers/custom-recognizers.repository';
import { RecognizerOverridesRepository } from '../src/app/recognizers/recognizer-overrides.repository';
import { RecognizerRegistryService } from '../src/app/recognizers/recognizer-registry.service';
import { LlmGatewayService } from '../src/app/proxy/llm-gateway.service';
import { ProxyService } from '../src/app/proxy/proxy.service';
import { TenantService } from '../src/app/projects/tenant.service';
import {
  ConversationAccess,
  conversationAccess,
  conversationStorageKey,
  principalOwnerId,
} from '../src/app/security/ownership';
import { Principal } from '../src/app/auth/principal';

const NAMESPACE = 'own';

function setup() {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const tenant = new TenantService();
  const settings = new SettingsRepository(db);
  const audit = new AuditService(new AuditRepository(db, tenant));
  const engine = new PiiEngine(createDefaultRecognizers());
  const pii = new PiiService(engine);
  const registry = new RecognizerRegistryService(
    pii,
    new RecognizerOverridesRepository(db, tenant),
    new CustomRecognizersRepository(db, tenant),
    audit,
    tenant,
    settings,
  );
  const apps = new AppsService(
    new AppsRepository(db, tenant),
    audit,
    new TelemetryService(),
  );
  const config = new ConfigService({
    CONVERSATION_DB_PATH: ':memory:',
    PLACEHOLDER_NAMESPACE: NAMESPACE,
    LLM_BASE_URL: 'http://llm.test/v1',
    LLM_MODEL: 'test-model',
  });
  const gateway = new LlmGatewayService(config);
  // Echo the (already anonymized) last user message back to the caller.
  gateway.fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      messages: Array<{ role: string; content: string }>;
    };
    const last = [...body.messages]
      .reverse()
      .find((message) => message.role === 'user');
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: last?.content ?? '' } }],
      }),
    } as Response;
  }) as unknown as typeof fetch;
  const service = new ProxyService(engine, registry, apps, gateway, config);
  return { db, tenant, apps, service };
}

function principal(subject: string, extra: Partial<Principal> = {}): Principal {
  return {
    kind: 'user',
    name: subject,
    subject,
    roles: ['user'],
    isUser: true,
    isAdmin: false,
    isPlatformAdmin: false,
    ...extra,
  };
}

function privateAccess(subject: string): ConversationAccess {
  return { ownerId: subject, shared: false };
}

test('conversation state is isolated per user within one application', async () => {
  const { db, service } = setup();
  const first = await service.chat({
    conversationId: 'shared-id',
    text: 'Rahul Sharma',
    access: privateAccess('user-a'),
  });
  assert.equal(first.content, 'Rahul Sharma');

  // The same conversation id maps to a different owner's state.
  const second = await service.chat({
    conversationId: 'shared-id',
    text: 'Priya Patel',
    access: privateAccess('user-b'),
  });
  assert.equal(second.content, 'Priya Patel');

  // Replaying user-a's placeholder in user-b's conversation does not restore
  // user-a's PII.
  const token = first.anonymizedText;
  const replay = await service.chat({
    conversationId: 'shared-id',
    text: token,
    access: privateAccess('user-b'),
  });
  assert.ok(!replay.content.includes('Rahul Sharma'));
  db.onModuleDestroy();
});

test('conversation state is isolated per application and per project', async () => {
  const { db, tenant, apps, service } = setup();
  const appA = apps.register({ appName: 'A' }, 'tester');
  const appB = apps.register({ appName: 'B' }, 'tester');

  const inA = await service.chat({
    conversationId: 'conv',
    appId: appA.appId,
    text: 'Rahul Sharma',
    access: privateAccess('user-a'),
  });
  const inB = await service.chat({
    conversationId: 'conv',
    appId: appB.appId,
    text: 'Priya Patel',
    access: privateAccess('user-a'),
  });
  assert.equal(inA.content, 'Rahul Sharma');
  assert.equal(inB.content, 'Priya Patel');

  const otherProject = await tenant.run('project-b', () =>
    service.chat({
      conversationId: 'conv',
      text: inA.anonymizedText,
      access: privateAccess('user-a'),
    }),
  );
  assert.ok(!otherProject.content.includes('Rahul Sharma'));
  db.onModuleDestroy();
});

test('API key identities are isolated like users', async () => {
  const { db, service } = setup();
  const keyOne = principal('api-key:one', {
    kind: 'service',
    isUser: true,
  });
  const keyTwo = principal('api-key:two', {
    kind: 'service',
    isUser: true,
  });
  const first = await service.chat({
    conversationId: 'conv',
    text: 'Rahul Sharma',
    access: privateAccess(principalOwnerId(keyOne)),
  });
  const second = await service.chat({
    conversationId: 'conv',
    text: 'Priya Patel',
    access: privateAccess(principalOwnerId(keyTwo)),
  });
  assert.equal(first.content, 'Rahul Sharma');
  assert.equal(second.content, 'Priya Patel');
  db.onModuleDestroy();
});

test('shared conversations require an explicit scope and stay separate from private state', async () => {
  const { db, service } = setup();
  const projectAdmin = principal('admin-a', { isAdmin: true });
  const shared = conversationAccess(projectAdmin, 'admin', true);
  assert.equal(shared.shared, true);
  // A plain member asking for a shared scope stays private.
  const member = conversationAccess(principal('member-b'), 'member', true);
  assert.equal(member.shared, false);

  const mine = await service.chat({
    conversationId: 'conv',
    text: 'Rahul Sharma',
    access: privateAccess('user-a'),
  });
  const sharedWrite = await service.chat({
    conversationId: 'conv',
    text: 'Priya Patel',
    access: shared,
  });
  assert.equal(sharedWrite.content, 'Priya Patel');
  // The shared scope cannot see the private mapping.
  const sharedReplay = await service.chat({
    conversationId: 'conv',
    text: mine.anonymizedText,
    access: shared,
  });
  assert.ok(!sharedReplay.content.includes('Rahul Sharma'));
  db.onModuleDestroy();
});

test('concurrent requests from different owners never cross-restore', async () => {
  const { db, service } = setup();
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, index) => {
      const owner = index % 2 === 0 ? 'user-a' : 'user-b';
      const value = owner === 'user-a' ? 'Rahul Sharma' : 'Priya Patel';
      return service.chat({
        conversationId: 'concurrent',
        text: value,
        access: privateAccess(owner),
      });
    }),
  );
  for (let index = 0; index < results.length; index += 1) {
    const expected = index % 2 === 0 ? 'Rahul Sharma' : 'Priya Patel';
    assert.equal(results[index].content, expected);
  }
  db.onModuleDestroy();
});

test('the storage key never treats a conversation id as authorization', () => {
  const key = (owner: string) =>
    conversationStorageKey({
      projectId: 'project-a',
      appId: 'app',
      access: { ownerId: owner, shared: false },
      conversationId: 'same-id',
    });
  assert.notEqual(key('user-a'), key('user-b'));
  assert.equal(key('user-a'), key('user-a'));
  const sharedA = conversationStorageKey({
    projectId: 'project-a',
    appId: 'app',
    access: { ownerId: 'user-a', shared: true },
    conversationId: 'same-id',
  });
  const sharedB = conversationStorageKey({
    projectId: 'project-a',
    appId: 'app',
    access: { ownerId: 'user-b', shared: true },
    conversationId: 'same-id',
  });
  assert.equal(sharedA, sharedB, 'explicit sharing is one scope');
  assert.notEqual(sharedA, key('user-a'));
});
