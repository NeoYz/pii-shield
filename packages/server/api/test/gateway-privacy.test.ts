import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import { DatabaseService } from '../src/app/database/database.service';
import { TenantService } from '../src/app/projects/tenant.service';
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
import { BillingRepository } from '../src/app/billing/billing.repository';
import { BillingService } from '../src/app/billing/billing.service';
import { PolicyRepository } from '../src/app/policy/policy.repository';
import { PolicyService } from '../src/app/policy/policy.service';
import { ProviderRegistry } from '../src/app/gateway/provider-registry';
import { OpenAiGatewayService } from '../src/app/gateway/openai-gateway.service';
import { ChatCompletionDto } from '../src/app/gateway/gateway.dto';
import { buildPrivacyOptions } from '../src/app/policy/privacy-pipeline';
import { mergePolicyLayers } from '../src/app/policy/policy-engine';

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
  const billing = new BillingService(
    new BillingRepository(db, tenant),
    settings,
    audit,
    tenant,
  );
  const config = new ConfigService({
    CONVERSATION_DB_PATH: ':memory:',
    PLACEHOLDER_NAMESPACE: 'gwp',
    LLM_BASE_URL: 'http://llm.test/v1',
    LLM_MODEL: 'test-model',
    LLM_MAX_RETRIES: '0',
  });
  const providers = new ProviderRegistry(config);
  const policies = new PolicyService(
    new PolicyRepository(db, tenant),
    apps,
    audit,
    tenant,
  );
  const gateway = new OpenAiGatewayService(
    engine,
    registry,
    apps,
    providers,
    config,
    billing,
    policies,
  );
  return { db, gateway, policies, tenant, pii };
}

const PII = {
  person: 'Rahul Sharma',
  email: 'rahul.sharma@example.com',
  phone: '+91 98450 12345',
  nationalId: '9876 5432 1098',
  card: '4111 1111 1111 1111',
  ip: '203.0.113.77',
  iban: 'GB82WEST12345698765432',
};

function fullRequest(): ChatCompletionDto {
  return {
    model: 'test-model',
    messages: [
      { role: 'system', content: `You are an assistant for ${PII.person}.` },
      {
        role: 'developer',
        content: `Never reveal ${PII.email} or ${PII.phone}.`,
      },
      {
        role: 'user',
        content: `My card is ${PII.card}, IP ${PII.ip}, IBAN ${PII.iban}, id ${PII.nationalId}.`,
      },
      {
        role: 'assistant',
        content: `Noted for ${PII.person}.`,
        tool_calls: [
          {
            id: 'call-1',
            type: 'function',
            function: {
              name: 'lookup',
              arguments: JSON.stringify({
                email: PII.email,
                nested: { phone: PII.phone },
              }),
            },
          },
        ],
      },
      {
        role: 'tool',
        tool_call_id: 'call-1',
        content: JSON.stringify({
          owner: PII.person,
          contact: { email: PII.email },
        }),
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: `Attachment caption mentions ${PII.person}.` },
          {
            type: 'image_url',
            image_url: { url: `https://files.example/${PII.email}` },
          },
        ],
      },
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: 'lookup',
          description: `Find ${PII.person} by ${PII.email}`,
          parameters: {
            type: 'object',
            properties: {
              email: { type: 'string', description: `Email of ${PII.person}` },
              note: { type: 'string', default: PII.phone },
            },
          },
        },
      },
    ],
  } as ChatCompletionDto;
}

test('no synthetic PII reaches the upstream model on any supported field', async () => {
  const { db, gateway } = setup();
  let captured = '';
  gateway.fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    captured = String(init?.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [] }),
    } as Response;
  }) as unknown as typeof fetch;

  await gateway.chat(fullRequest(), undefined, 'conversation-privacy');

  assert.ok(captured.length > 0);
  for (const [kind, value] of Object.entries(PII)) {
    assert.ok(
      !captured.includes(value),
      `upstream body leaked ${kind}: ${value}`,
    );
  }
  // Tool identifiers must remain matchable, everything else is tokenized.
  assert.match(captured, /\{\{PII_gwp_/);
  db.onModuleDestroy();
});

test('a block action stops the request before any upstream call', async () => {
  const { db, gateway, policies, tenant } = setup();
  const admin = {
    kind: 'platform-admin' as const,
    name: 'root',
    subject: 'root',
    roles: ['platform-admin', 'admin', 'user'],
    isUser: true,
    isAdmin: true,
    isPlatformAdmin: true,
  };
  tenant.run('project-a', () => {
    const draft = policies.createDraft(
      'platform',
      'platform',
      { actions: { EMAIL_ADDRESS: 'block' } },
      admin,
    );
    policies.publish('platform', 'platform', draft.version, admin);
  });
  let calls = 0;
  gateway.fetchImpl = (async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;

  await assert.rejects(
    () => gateway.chat(fullRequest(), undefined, 'conversation-block'),
    (error: unknown) =>
      error instanceof HttpException && error.getStatus() === 422,
  );
  assert.equal(calls, 0, 'nothing may be sent upstream');
  db.onModuleDestroy();
});

test('a quarantine action fails closed with a distinct status', async () => {
  const { db, gateway, policies, tenant } = setup();
  const admin = {
    kind: 'platform-admin' as const,
    name: 'root',
    subject: 'root',
    roles: ['platform-admin', 'admin', 'user'],
    isUser: true,
    isAdmin: true,
    isPlatformAdmin: true,
  };
  tenant.run('project-a', () => {
    const draft = policies.createDraft(
      'platform',
      'platform',
      { actions: { EMAIL_ADDRESS: 'quarantine' } },
      admin,
    );
    policies.publish('platform', 'platform', draft.version, admin);
  });
  let calls = 0;
  gateway.fetchImpl = (async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;

  await assert.rejects(
    () => gateway.chat(fullRequest(), undefined, 'conversation-quarantine'),
    (error: unknown) =>
      error instanceof HttpException && error.getStatus() === 409,
  );
  assert.equal(calls, 0);
  db.onModuleDestroy();
});

test('policy strategies and thresholds are applied by the shared pipeline', () => {
  const policy = mergePolicyLayers([
    {
      scope: 'platform',
      document: {
        strategies: { EMAIL_ADDRESS: 'hash' },
        confidenceThresholds: { EMAIL_ADDRESS: 0.9 },
        entityTypeAllowList: [],
      },
    },
  ]);
  const options = buildPrivacyOptions({
    app: null,
    policy,
    recognizers: [],
    baseRecognizers: [],
    baseScoreThreshold: 0.35,
  });
  assert.equal(options.strategies?.EMAIL_ADDRESS, 'hash');
  assert.equal(options.entityThresholds?.EMAIL_ADDRESS, 0.9);
  assert.deepEqual(options.entityTypeAllowList, []);
});

test('an irreversible redact action overrides any reversible strategy', () => {
  const policy = mergePolicyLayers([
    {
      scope: 'platform',
      document: {
        strategies: { EMAIL_ADDRESS: 'hash', PHONE_NUMBER: 'encrypt' },
        actions: { EMAIL_ADDRESS: 'redact' },
      },
    },
  ]);
  const options = buildPrivacyOptions({
    app: null,
    policy,
    recognizers: [],
    baseRecognizers: [],
    baseScoreThreshold: 0.35,
  });
  assert.equal(options.strategies?.EMAIL_ADDRESS, 'redact');
  assert.equal(options.strategies?.PHONE_NUMBER, 'encrypt');
});

test('uninspectable inline attachments are rejected, not forwarded', async () => {
  const { db, gateway } = setup();
  let calls = 0;
  gateway.fetchImpl = (async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;

  const inline = {
    model: 'test-model',
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image_url',
            image_url: { url: 'data:image/png;base64,AAAA' },
          },
        ],
      },
    ],
  } as unknown as ChatCompletionDto;
  await assert.rejects(
    () => gateway.chat(inline, undefined, 'inline-image'),
    /Inline \(data:\) attachments/,
  );

  const audio = {
    model: 'test-model',
    messages: [
      {
        role: 'user',
        content: [{ type: 'input_audio', input_audio: { data: 'AAAA' } }],
      },
    ],
  } as unknown as ChatCompletionDto;
  await assert.rejects(
    () => gateway.chat(audio, undefined, 'audio'),
    /not supported by the privacy gateway/,
  );
  assert.equal(calls, 0);
  db.onModuleDestroy();
});
