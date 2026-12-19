import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import OpenAI from 'openai';

/**
 * Application-scoped end-to-end scenario:
 *
 *   official OpenAI SDK -> PII Shield gateway -> privacy pipeline ->
 *   real local NER -> policy -> tokenization -> controlled upstream ->
 *   authorized restoration -> SDK response
 *
 * The application, its credential, rotation and disablement are driven through
 * the real management API with the platform key. Requires the API (8199) and
 * the controlled upstream (9100): `bash run-e2e.sh`.
 */
const BASE = process.env.GATEWAY_URL ?? 'http://127.0.0.1:8199/v1';
const API = BASE.replace(/\/v1$/, '');
const PLATFORM_KEY = process.env.GATEWAY_PLATFORM_KEY ?? 'platform-key';
const UPSTREAM = process.env.UPSTREAM_URL ?? 'http://127.0.0.1:9100';
const NER = process.env.NER_ENABLED === 'true';

interface App {
  appId: string;
  key: string;
}

async function admin<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${PLATFORM_KEY}`,
      ...(init.body === undefined
        ? {}
        : { 'Content-Type': 'application/json' }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!response.ok) {
    throw new Error(
      `${init.method ?? 'GET'} ${path} -> ${response.status} ${await response.text()}`,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

async function createApp(name: string): Promise<App> {
  const app = await admin<{ appId: string }>('/apps', {
    method: 'POST',
    body: {
      appName: name,
      environment: 'development',
      config: {
        nerBackends: NER ? ['transformers'] : [],
        settings: {
          languages: ['en', 'fa', 'ar'],
          modelAccess: 'allowlist',
          allowedModels: ['chat-normal', 'chat-stream'],
          defaultModel: 'chat-normal',
          streamingEnabled: true,
          structuredOutputs: true,
          toolCalling: true,
          restoreEnabled: true,
          nerMode: NER ? 'restricted' : 'inherit',
        },
      },
    },
  });
  // Explicit validation + publish before activation.
  const current = await admin<{ configVersion: number }>(`/apps/${app.appId}`);
  await admin(`/apps/${app.appId}/validate`, {
    method: 'POST',
    body: {},
  });
  await admin(`/apps/${app.appId}/publish`, {
    method: 'POST',
    body: {
      expectedVersion: current.configVersion,
      config: {},
      comment: 'sdk e2e publish',
    },
  });
  await admin(`/apps/${app.appId}/lifecycle`, {
    method: 'POST',
    body: { action: 'activate' },
  });
  const credential = await admin<{ key: string }>(
    `/apps/${app.appId}/api-keys`,
    {
      method: 'POST',
      body: { name: 'sdk', scopes: ['proxy:use'], expiresInDays: 1 },
    },
  );
  return { appId: app.appId, key: credential.key };
}

function client(app: App, key = app.key): OpenAI {
  return new OpenAI({
    apiKey: key,
    baseURL: BASE,
    maxRetries: 0,
    defaultHeaders: { 'X-App-Id': app.appId },
  });
}

async function resetCapture(): Promise<void> {
  await fetch(`${UPSTREAM}/__reset`, { method: 'POST' });
}

async function captured(): Promise<string> {
  return JSON.stringify(await (await fetch(`${UPSTREAM}/__capture`)).json());
}

describe('application-scoped integration', () => {
  let appA: App;
  let appB: App;
  const suffix = Date.now();

  before(async () => {
    if (NER) {
      const model = await admin<{ current: string }>('/ner-models');
      assert.equal(
        model.current,
        process.env.NER_MODEL ?? 'Xenova/bert-base-NER',
        'the API must use the configured real NER model',
      );
    }
    appA = await createApp(`SDK Scoped A ${suffix}`);
    appB = await createApp(`SDK Scoped B ${suffix}`);
  });

  after(async () => {
    for (const app of [appA, appB]) {
      if (!app) continue;
      try {
        await admin(`/apps/${app.appId}/lifecycle`, {
          method: 'POST',
          body: { action: 'disable' },
        });
        await admin(`/apps/${app.appId}`, { method: 'DELETE' });
      } catch {
        // Best-effort cleanup in the disposable test database.
      }
    }
  });

  it('lists only models authorized for the application', async () => {
    const models = await client(appA).models.list();
    const ids = models.data.map((model) => model.id).sort();
    assert.deepEqual(ids, ['chat-normal', 'chat-stream']);
  });

  it('enforces the model allow-list', async () => {
    await assert.rejects(
      () =>
        client(appA).chat.completions.create({
          model: 'chat-json',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      (error: unknown) => (error as { status?: number }).status === 403,
    );
  });

  it('anonymizes English PII, invokes real NER and restores downstream', async () => {
    await resetCapture();
    const response = await client(appA).chat.completions.create({
      model: 'chat-normal',
      messages: [
        {
          role: 'user',
          content:
            'Tobias Klein wrote from tobias.klein@example.com about +91 98450 12345.',
        },
      ],
    });
    const upstream = await captured();
    assert.ok(!upstream.includes('tobias.klein@example.com'), upstream);
    assert.ok(!upstream.includes('98450'), upstream);
    if (NER) {
      assert.ok(!upstream.includes('Tobias Klein'), 'real NER ran upstream');
      assert.ok(
        (response.choices[0].message.content ?? '').includes('Tobias Klein'),
        'authorized restoration',
      );
    }
  });

  it('handles Persian and Arabic PII with correct offsets', async () => {
    await resetCapture();
    const samples = [
      {
        text: 'پرویز کاویانی در بوشهر زندگی می‌کند. ایمیل: fa@example.com',
        names: ['پرویز کاویانی', 'بوشهر'],
        email: 'fa@example.com',
      },
      {
        text: 'سلطان النجار يعمل في حلب. البريد: ar@example.com',
        names: ['سلطان النجار', 'حلب'],
        email: 'ar@example.com',
      },
    ];
    for (const sample of samples) {
      const response = await client(appA).chat.completions.create({
        model: 'chat-normal',
        messages: [{ role: 'user', content: sample.text }],
      });
      const upstream = await captured();
      assert.ok(!upstream.includes(sample.email), upstream);
      if (NER) {
        for (const name of sample.names) {
          assert.ok(
            !upstream.includes(name),
            `${name} reached upstream: ${upstream}`,
          );
        }
        assert.ok(
          (response.choices[0].message.content ?? '').includes(sample.email),
        );
      }
    }
  });

  it('streams through the application scope', async () => {
    const stream = await client(appA).chat.completions.create({
      model: 'chat-stream',
      messages: [
        { role: 'user', content: 'Email stream.user@example.com please.' },
      ],
      stream: true,
    });
    let content = '';
    for await (const chunk of stream) {
      content += chunk.choices[0]?.delta?.content ?? '';
    }
    assert.ok(content.includes('stream.user@example.com'), content);
  });

  it('isolates applications: a bound key cannot act for another app', async () => {
    await assert.rejects(
      () =>
        client(appA).chat.completions.create(
          {
            model: 'chat-normal',
            messages: [{ role: 'user', content: 'hello' }],
          },
          { headers: { 'X-App-Id': appB.appId } },
        ),
      (error: unknown) => (error as { status?: number }).status === 403,
    );
    const other = await client(appB).chat.completions.create({
      model: 'chat-normal',
      messages: [{ role: 'user', content: 'hello from B' }],
    });
    assert.ok(other.choices.length === 1);
  });

  it('rotates the credential with a grace period and expires the old key', async () => {
    const credentials = await admin<Array<{ id: string; name: string }>>(
      `/apps/${appA.appId}/api-keys`,
    );
    const credential = credentials.find((entry) => entry.name === 'sdk');
    assert.ok(credential);
    const rotated = await admin<{ key: string; previousExpiresAt: number }>(
      `/apps/${appA.appId}/api-keys/${credential.id}/rotate?graceSeconds=1`,
      { method: 'POST' },
    );
    assert.ok(Number.isFinite(rotated.previousExpiresAt));
    const newKey = rotated.key;
    // The new key works immediately; the old key expires after the grace.
    await client(appA, newKey).models.list();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await assert.rejects(
      () => client(appA).models.list(),
      (error: unknown) => (error as { status?: number }).status === 401,
    );
    await client(appA, newKey).models.list();
  });

  it('a disabled application rejects new requests', async () => {
    // A fresh credential: the rotated one may already have expired.
    const fresh = await admin<{ key: string }>(`/apps/${appA.appId}/api-keys`, {
      method: 'POST',
      body: { name: 'disable-check', scopes: ['proxy:use'] },
    });
    await admin(`/apps/${appA.appId}/lifecycle`, {
      method: 'POST',
      body: { action: 'disable' },
    });
    await assert.rejects(
      () =>
        client(appA, fresh.key).chat.completions.create({
          model: 'chat-normal',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      (error: unknown) => (error as { status?: number }).status === 403,
    );
    // Restore for the cleanup hook.
    await admin(`/apps/${appA.appId}/lifecycle`, {
      method: 'POST',
      body: { action: 'enable' },
    });
  });
});
