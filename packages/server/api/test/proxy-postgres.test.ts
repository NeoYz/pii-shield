import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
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

const url = process.env.TEST_POSTGRES_URL;
const skip = url ? false : 'TEST_POSTGRES_URL is not set';
const pool = url ? new Pool({ connectionString: url }) : null;

after(async () => {
  if (!pool) return;
  await pool.query('DROP TABLE IF EXISTS pii_conversations CASCADE');
  await pool.query('DROP TABLE IF EXISTS pii_conversations_migrations CASCADE');
  await pool.end();
});

function createGateway() {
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
  apps.register({ appName: 'Shared App' }, 'tester');
  const config = new ConfigService({
    CONVERSATION_DATABASE_URL: url,
    CONVERSATION_TTL_SECONDS: '3600',
    PLACEHOLDER_NAMESPACE: 'pgtest',
    TOOL_RESTORE_ALLOWLIST: 'mcp_connect',
    LLM_BASE_URL: 'http://llm.test/v1',
    LLM_MODEL: 'test-model',
  });
  const gateway = new LlmGatewayService(config);
  const service = new ProxyService(engine, registry, apps, gateway, config);
  return { db, gateway, service, tenant };
}

function stubLlm(gateway: LlmGatewayService, content: string): void {
  gateway.fetchImpl = (async () =>
    ({
      ok: true,
      json: async () => ({ choices: [{ message: { content } }] }),
    }) as Response) as unknown as typeof fetch;
}

test(
  'two gateway instances share encrypted conversation state via PostgreSQL',
  { skip },
  async () => {
    const first = createGateway();
    const second = createGateway();
    try {
      stubLlm(first.gateway, 'ok');
      const turnOne = await first.service.chat({
        conversationId: 'shared-conversation',
        text: 'Rahul Sharma called',
      });
      assert.match(turnOne.anonymizedText, /\{\{PII_pgtest_PERSON_1\}\}/);

      // A different process/instance sees the same mapping.
      stubLlm(second.gateway, 'Again {{PII_pgtest_PERSON_1}}');
      const turnTwo = await second.service.chat({
        conversationId: 'shared-conversation',
        text: 'Rahul Sharma wrote again',
      });
      assert.equal(
        turnTwo.anonymizedText,
        '{{PII_pgtest_PERSON_1}} wrote again',
      );
      assert.equal(turnTwo.content, 'Again Rahul Sharma');

      const stored = await pool!.query(
        'SELECT state FROM pii_conversations LIMIT 1',
      );
      assert.match(stored.rows[0].state, /^enc:/);
      assert.ok(!stored.rows[0].state.includes('Rahul'));
    } finally {
      await first.service.onModuleDestroy();
      await second.service.onModuleDestroy();
      first.db.onModuleDestroy();
      second.db.onModuleDestroy();
    }
  },
);
