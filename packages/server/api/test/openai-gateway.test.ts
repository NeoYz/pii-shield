import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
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
  const billing = new BillingService(
    new BillingRepository(db, tenant),
    settings,
    audit,
    tenant,
  );
  const config = new ConfigService({
    CONVERSATION_DB_PATH: ':memory:',
    PLACEHOLDER_NAMESPACE: 'gw',
    LLM_BASE_URL: 'http://llm.test/v1',
    LLM_MODEL: 'test-model',
    LLM_MAX_RETRIES: '0',
    ...overrides,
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
  gateway.sleepImpl = async () => undefined;
  return { db, tenant, gateway, providers, billing, policies, apps };
}

function request(
  overrides: Partial<ChatCompletionDto> = {},
): ChatCompletionDto {
  return {
    model: 'test-model',
    messages: [
      {
        role: 'system',
        content: 'Assistant for Rahul Sharma <rahul@example.com>',
      },
      {
        role: 'user',
        content: 'Call +91 98450 12345 from 10.0.0.5',
      },
      {
        role: 'assistant',
        content: 'Sure',
        tool_calls: [
          {
            id: 'call-1',
            type: 'function',
            function: {
              name: 'lookup',
              arguments: '{"email":"rahul@example.com"}',
            },
          },
        ],
      },
      {
        role: 'tool',
        tool_call_id: 'call-1',
        content: '{"ip":"10.0.0.5","phone":"+91 98450 12345"}',
      },
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: 'lookup',
          description: 'Find Rahul Sharma by email rahul@example.com',
          parameters: {
            type: 'object',
            properties: {
              email: { type: 'string', description: 'email of Rahul Sharma' },
            },
          },
        },
      },
    ],
    ...overrides,
  } as ChatCompletionDto;
}

const RAW_PII = ['Rahul Sharma', 'rahul@example.com', '98450', '10.0.0.5'];

test('every outbound field is anonymized and the response is restored', async () => {
  const { db, gateway } = setup();
  let captured: Record<string, unknown> | null = null;

  gateway.fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const serialized = JSON.stringify(captured);
    const person = serialized.match(/\{\{PII_gw_PERSON_\d+\}\}/)?.[0];
    const email = serialized.match(/\{\{PII_gw_EMAIL_ADDRESS_\d+\}\}/)?.[0];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: `Hello ${person}`,
              tool_calls: [
                {
                  id: 'call-2',
                  type: 'function',
                  function: {
                    name: 'lookup',
                    arguments: JSON.stringify({ email }),
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 50, completion_tokens: 10 },
      }),
    } as Response;
  }) as unknown as typeof fetch;

  const result = await gateway.chat(request(), undefined, 'conversation-1');
  const outbound = JSON.stringify(captured);
  for (const value of RAW_PII) {
    assert.ok(!outbound.includes(value), `outbound leaked ${value}`);
  }
  assert.match(outbound, /\{\{PII_gw_/);
  assert.equal(
    (captured as unknown as { tools: Array<{ function: { name: string } }> })
      .tools[0].function.name,
    'lookup',
    'tool identifiers must stay matchable',
  );

  assert.equal(result.choices?.[0]?.message?.content, 'Hello Rahul Sharma');
  // Tool arguments are not restored without an allow-list entry.
  const args = String(
    result.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments,
  );
  assert.match(args, /\{\{PII_gw_EMAIL_ADDRESS_/);
  assert.equal(result.model, 'test-model');
  db.onModuleDestroy();
});

test('tool arguments are restored only for allow-listed destinations', async () => {
  const { db, gateway } = setup({ TOOL_RESTORE_ALLOWLIST: 'lookup' });
  gateway.fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const email = JSON.stringify(body).match(
      /\{\{PII_gw_EMAIL_ADDRESS_\d+\}\}/,
    )?.[0];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            index: 0,
            message: {
              tool_calls: [
                {
                  id: 'call-2',
                  type: 'function',
                  function: {
                    name: 'lookup',
                    arguments: JSON.stringify({ email }),
                  },
                },
              ],
            },
          },
        ],
      }),
    } as Response;
  }) as unknown as typeof fetch;

  const result = await gateway.chat(request(), undefined, 'conversation-2');
  assert.deepEqual(
    JSON.parse(
      String(
        result.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments,
      ),
    ),
    { email: 'rahul@example.com' },
  );
  db.onModuleDestroy();
});

test('transient upstream failures are retried', async () => {
  const { db, gateway, providers } = setup({ LLM_MAX_RETRIES: '2' });
  let calls = 0;
  gateway.fetchImpl = (async () => {
    calls += 1;
    if (calls === 1) {
      return { ok: false, status: 503 } as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [] }),
    } as Response;
  }) as unknown as typeof fetch;

  await gateway.chat(request(), undefined, 'conversation-3');
  assert.equal(calls, 2);
  assert.equal(providers.circuit('default').failures, 0);
  db.onModuleDestroy();
});

test('the circuit breaker stops calls to a failing provider', async () => {
  const { db, gateway, providers } = setup({
    LLM_CIRCUIT_THRESHOLD: '2',
    LLM_CIRCUIT_COOLDOWN_MS: '60000',
    LLM_MAX_RETRIES: '0',
  });
  let calls = 0;
  gateway.fetchImpl = (async () => {
    calls += 1;
    return { ok: false, status: 500 } as Response;
  }) as unknown as typeof fetch;

  await assert.rejects(
    () => gateway.chat(request(), undefined, 'c-a'),
    BadGatewayException,
  );
  assert.equal(
    providers.circuit('default').failures,
    1,
    'one failed call must count once',
  );
  assert.equal(
    providers.circuit('default').openedAt,
    0,
    'circuit must stay closed below the threshold',
  );
  await assert.rejects(
    () => gateway.chat(request(), undefined, 'c-b'),
    BadGatewayException,
  );
  assert.equal(providers.circuit('default').openedAt > 0, true);
  await assert.rejects(
    () => gateway.chat(request(), undefined, 'c-c'),
    ServiceUnavailableException,
  );
  assert.equal(calls, 2);
  db.onModuleDestroy();
});

test('model routes select the configured provider and model', async () => {
  const { db, gateway } = setup({
    LLM_PROVIDERS: JSON.stringify([
      {
        id: 'secondary',
        baseUrl: 'http://secondary.test/v1',
        apiKey: 'key-2',
        models: ['model-b'],
      },
    ]),
    LLM_MODEL_ROUTES: JSON.stringify({
      alias: { provider: 'secondary', model: 'model-b' },
    }),
  });
  let url = '';
  let body: Record<string, unknown> = {};
  gateway.fetchImpl = (async (target: unknown, init?: RequestInit) => {
    url = String(target);
    body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [] }),
    } as Response;
  }) as unknown as typeof fetch;

  await gateway.chat(request({ model: 'alias' }), undefined, 'conversation-4');
  assert.equal(url, 'http://secondary.test/v1/chat/completions');
  assert.equal(body.model, 'model-b');
  db.onModuleDestroy();
});

test('streaming restores content across arbitrary chunk boundaries', async () => {
  const { db, gateway } = setup();
  const encoder = new TextEncoder();
  gateway.fetchImpl = (async () => {
    const chunks = [
      'data: {"choices":[{"index":0,"delta":{"content":"Hi {{PII_gw_PER"}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{"content":"SON_1}}"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return { ok: true, status: 200, body: stream } as Response;
  }) as unknown as typeof fetch;

  const output: string[] = [];
  for await (const chunk of gateway.streamChunks(
    request({ stream: true }),
    undefined,
    'conversation-5',
  )) {
    output.push(chunk);
  }
  const joined = output.join('');
  const contents = output
    .filter((chunk) => chunk.startsWith('data: {'))
    .map(
      (chunk) =>
        JSON.parse(chunk.slice(6)) as {
          choices?: Array<{ delta?: { content?: string } }>;
        },
    )
    .map((event) => event.choices?.[0]?.delta?.content ?? '')
    .join('');
  assert.equal(contents, 'Hi Rahul Sharma');
  assert.equal(joined.match(/data: \[DONE\]/g)?.length, 1);
  db.onModuleDestroy();
});

test('policy can restrict upstream egress destinations', async () => {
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
      { approvedDestinations: ['https://allowed.example'] },
      admin,
    );
    policies.publish('platform', 'platform', draft.version, admin);
  });

  let calls = 0;
  gateway.fetchImpl = (async () => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [] }),
    } as Response;
  }) as unknown as typeof fetch;

  await assert.rejects(
    () => gateway.chat(request(), undefined, 'conversation-egress'),
    /not approved by the active policy/,
  );
  assert.equal(calls, 0);
  db.onModuleDestroy();
});

test('policy can restrict tool-argument restoration', async () => {
  const { db, gateway, policies, tenant } = setup({
    TOOL_RESTORE_ALLOWLIST: 'lookup',
  });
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
      { toolDestinations: [] },
      admin,
    );
    policies.publish('platform', 'platform', draft.version, admin);
  });

  gateway.fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    const email = JSON.stringify(JSON.parse(String(init?.body))).match(
      /\{\{PII_gw_EMAIL_ADDRESS_\d+\}\}/,
    )?.[0];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            index: 0,
            message: {
              tool_calls: [
                {
                  id: 'call-2',
                  type: 'function',
                  function: {
                    name: 'lookup',
                    arguments: JSON.stringify({ email }),
                  },
                },
              ],
            },
          },
        ],
      }),
    } as Response;
  }) as unknown as typeof fetch;

  const result = await gateway.chat(
    request(),
    undefined,
    'conversation-tool-policy',
  );
  const args = String(
    result.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments,
  );
  assert.match(args, /\{\{PII_gw_EMAIL_ADDRESS_/);
  db.onModuleDestroy();
});

test('gateway usage is metered with upstream token counts', async () => {
  const { db, gateway, billing } = setup();
  billing.updateSubscription('free', 'tester', 100_000);
  gateway.fetchImpl = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [],
        usage: { prompt_tokens: 50, completion_tokens: 10 },
      }),
    }) as Response) as unknown as typeof fetch;

  await gateway.chat(request(), undefined, 'conversation-6');
  const events = billing.usageEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].inputTokens, 50);
  assert.equal(events[0].outputTokens, 10);
  db.onModuleDestroy();
});

test('application lifecycle and model allow-list are enforced by the gateway', async () => {
  const { db, gateway, apps } = setup();
  const app = apps.register({ appName: 'Runtime App' }, 'tester');
  gateway.fetchImpl = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [] }),
    }) as Response) as unknown as typeof fetch;

  // Active and unrestricted: allowed.
  await gateway.chat(request(), app.appId, 'runtime-1');

  // Model outside the application allow-list: rejected before upstream.
  apps.updateSettings(
    app.appId,
    { allowedModels: ['only-this-model'] },
    'tester',
  );
  await assert.rejects(
    () => gateway.chat(request(), app.appId, 'runtime-2'),
    /not allowed for this application/,
  );

  // Streaming disabled.
  apps.updateSettings(
    app.appId,
    { streamingEnabled: false, allowedModels: [] },
    'tester',
  );
  await assert.rejects(async () => {
    for await (const _chunk of gateway.streamChunks(
      request({ stream: true }),
      app.appId,
      'runtime-3',
    )) {
      // consume
    }
  }, /Streaming is disabled/);

  // Structured outputs and tool calling can be turned off per application.
  apps.updateSettings(
    app.appId,
    { structuredOutputs: false, toolCalling: false, restoreEnabled: false },
    'tester',
  );
  await assert.rejects(
    () =>
      gateway.chat(
        request({ response_format: { type: 'json_object' } }),
        app.appId,
        'runtime-5',
      ),
    /Structured outputs are disabled/,
  );
  await assert.rejects(
    () =>
      gateway.chat(
        request({
          tools: [{ type: 'function', function: { name: 'x' } }] as never,
        }),
        app.appId,
        'runtime-6',
      ),
    /Tool calling is disabled/,
  );
  const unrestored = await gateway.chat(
    request({
      messages: [{ role: 'user', content: 'Rahul Sharma' }],
      tools: undefined,
    }),
    app.appId,
    'runtime-7',
  );
  assert.ok(
    !(unrestored.choices?.[0]?.message?.content ?? '').includes('Rahul Sharma'),
    'restoration disabled must keep placeholders',
  );

  // Disabled application: no processing at all.
  apps.setLifecycle(app.appId, 'disable', 'tester');
  await assert.rejects(
    () => gateway.chat(request(), app.appId, 'runtime-4'),
    /disabled and cannot process requests/,
  );
  db.onModuleDestroy();
});
