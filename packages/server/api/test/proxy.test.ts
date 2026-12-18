import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { SettingsRepository } from '../src/app/settings/settings.repository';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';
import { AppsRepository } from '../src/app/apps/apps.repository';
import { AppsService } from '../src/app/apps/apps.service';
import { TelemetryService } from '../src/app/telemetry/telemetry.service';
import { PiiEngine } from '../src/app/pii/engine/engine';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';
import { PiiService } from '../src/app/pii/pii.service';
import { CustomRecognizersRepository } from '../src/app/custom-recognizers/custom-recognizers.repository';
import { RecognizerOverridesRepository } from '../src/app/recognizers/recognizer-overrides.repository';
import { RecognizerRegistryService } from '../src/app/recognizers/recognizer-registry.service';
import { LlmGatewayService } from '../src/app/proxy/llm-gateway.service';
import { ProxyService } from '../src/app/proxy/proxy.service';
import { createCreditCardRecognizer } from '../src/app/pii/recognizers/standard';
import { TenantService } from '../src/app/projects/tenant.service';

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
    DATABASE_PATH: ':memory:',
    CONVERSATION_DB_PATH: ':memory:',
    LLM_BASE_URL: 'http://llm.test/v1',
    LLM_MODEL: 'test-model',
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
    content: 'Hello {{PERSON_1}}, connecting to {{IP_ADDRESS_1}}',
    tool_calls: [
      {
        id: 'call-1',
        function: {
          name: 'mcp_connect',
          arguments: '{"host":"{{IP_ADDRESS_1}}","user":"{{PERSON_1}}"}',
        },
      },
    ],
  });
  const first = await service.chat({
    conversationId: 'conv-1',
    text: 'Rahul Sharma at 10.0.0.5',
  });
  assert.equal(first.anonymizedText, '{{PERSON_1}} at {{IP_ADDRESS_1}}');
  assert.equal(first.content, 'Hello Rahul Sharma, connecting to 10.0.0.5');
  assert.deepEqual(first.toolCalls[0].arguments, {
    host: '10.0.0.5',
    user: 'Rahul Sharma',
  });

  const tool = service.toolResult({
    conversationId: 'conv-1',
    result: { connected: true, host: '10.0.0.5', name: 'Rahul Sharma' },
  });
  assert.deepEqual(tool.anonymized, {
    connected: true,
    host: '{{IP_ADDRESS_1}}',
    name: '{{PERSON_1}}',
  });

  const second = await service.chat({
    conversationId: 'conv-1',
    text: 'Rahul Sharma again',
  });
  assert.equal(second.anonymizedText, '{{PERSON_1}} again');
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
