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
import { createCreditCardRecognizer } from '../src/app/pii/recognizers/standard';
import { TenantService } from '../src/app/projects/tenant.service';

function setup(overrides: Record<string, string> = {}) {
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
    DATABASE_PATH: ':memory:',
    CONVERSATION_DB_PATH: ':memory:',
    LLM_BASE_URL: 'http://llm.test/v1',
    LLM_MODEL: 'test-model',
    PLACEHOLDER_NAMESPACE: 'testns',
    TOOL_RESTORE_ALLOWLIST: 'mcp_connect',
    ...overrides,
  });
  const gateway = new LlmGatewayService(config);
  return {
    db,
    apps,
    engine,
    gateway,
    service: new ProxyService(engine, registry, apps, gateway, config),
  };
}

function stubLlm(gateway: LlmGatewayService, message: unknown): void {
  gateway.fetchImpl = (async () =>
    ({
      ok: true,
      json: async () => ({ choices: [{ message }] }),
    }) as Response) as unknown as typeof fetch;
}

test('the proxy anonymizes, restores and re-anonymizes consistently', async () => {
  const { db, apps, gateway, service } = setup();
  apps.register({ appName: 'Proxy App' }, 'tester');
  stubLlm(gateway, {
    content:
      'Hello {{PII_testns_PERSON_1}}, connecting to {{PII_testns_IP_ADDRESS_1}}',
    tool_calls: [
      {
        id: 'call-1',
        function: {
          name: 'mcp_connect',
          arguments:
            '{"host":"{{PII_testns_IP_ADDRESS_1}}","user":"{{PII_testns_PERSON_1}}"}',
        },
      },
    ],
  });
  const first = await service.chat({
    conversationId: 'conv-1',
    text: 'Rahul Sharma at 10.0.0.5',
  });
  assert.equal(
    first.anonymizedText,
    '{{PII_testns_PERSON_1}} at {{PII_testns_IP_ADDRESS_1}}',
  );
  assert.equal(first.content, 'Hello Rahul Sharma, connecting to 10.0.0.5');
  assert.deepEqual(first.toolCalls[0].arguments, {
    host: '10.0.0.5',
    user: 'Rahul Sharma',
  });

  const tool = await service.toolResult({
    conversationId: 'conv-1',
    result: { connected: true, host: '10.0.0.5', name: 'Rahul Sharma' },
  });
  assert.deepEqual(tool.anonymized, {
    connected: true,
    host: '{{PII_testns_IP_ADDRESS_1}}',
    name: '{{PII_testns_PERSON_1}}',
  });

  const second = await service.chat({
    conversationId: 'conv-1',
    text: 'Rahul Sharma again',
  });
  assert.equal(second.anonymizedText, '{{PII_testns_PERSON_1}} again');
  db.onModuleDestroy();
});

test('tool arguments are not restored for unauthorized destinations', async () => {
  const { db, gateway, service } = setup({ TOOL_RESTORE_ALLOWLIST: '' });
  stubLlm(gateway, {
    content: 'ok',
    tool_calls: [
      {
        id: 'call-1',
        function: {
          name: 'shell_exec',
          arguments: '{"cmd":"curl {{PII_testns_IP_ADDRESS_1}}"}',
        },
      },
    ],
  });
  await service.chat({ conversationId: 'conv-1', text: 'host 10.0.0.5' });
  const call = (
    await service.chat({ conversationId: 'conv-1', text: 'host 10.0.0.5' })
  ).toolCalls[0];
  assert.equal(call.argumentsRestored, false);
  assert.match(JSON.stringify(call.arguments), /\{\{PII_testns_/);
  db.onModuleDestroy();
});

test('mask keeps the last 4 characters and stays reversible', () => {
  const engine = new PiiEngine([createCreditCardRecognizer()]);
  const text = 'card 4111 1111 1111 1111';
  const result = engine.anonymize(text, {
    strategies: { CREDIT_CARD: 'mask' },
  });
  assert.match(result.anonymizedText, /•••• •••• •••• 1111/);
  assert.equal(
    engine.deanonymize(result.anonymizedText, result.entityMapping),
    text,
  );
});

test('system messages are anonymized before they reach the model', async () => {
  const { db, gateway, service } = setup();
  let body: {
    messages: Array<{ role: string; content: string }>;
  } | null = null;
  gateway.fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    body = JSON.parse(String(init?.body)) as typeof body;
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'ok' } }] }),
    } as Response;
  }) as unknown as typeof fetch;

  await service.chat({
    conversationId: 'conv-system',
    text: 'hello',
    system: 'You assist Rahul Sharma at 10.0.0.5',
  });

  const system = body!.messages[0];
  assert.equal(system.role, 'system');
  assert.ok(!system.content.includes('Rahul Sharma'));
  assert.match(system.content, /\{\{PII_testns_PERSON_1\}\}/);
  db.onModuleDestroy();
});

test('structured tool results are anonymized in values, numbers and keys', async () => {
  const { db, service } = setup();
  const result = await service.toolResult({
    conversationId: 'conv-structured',
    result: {
      'Rahul Sharma': {
        phone: 9876543210,
        nested: ['10.0.0.5'],
        active: true,
      },
    },
  });
  const serialized = JSON.stringify(result.anonymized);
  assert.ok(!serialized.includes('Rahul Sharma'));
  assert.ok(!serialized.includes('9876543210'));
  assert.ok(!serialized.includes('10.0.0.5'));
  assert.match(serialized, /\{\{PII_testns_PERSON_1\}\}/);
  db.onModuleDestroy();
});

test('a failing LLM surfaces a gateway error', async () => {
  const { db, service, gateway } = setup();
  gateway.fetchImpl = (async () =>
    ({ ok: false, status: 500 }) as Response) as unknown as typeof fetch;
  await assert.rejects(
    () => service.chat({ conversationId: 'conv-x', text: 'Rahul Sharma' }),
    /LLM endpoint returned 500/,
  );
  db.onModuleDestroy();
});
