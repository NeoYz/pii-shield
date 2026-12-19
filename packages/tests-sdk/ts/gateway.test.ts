import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import OpenAI from 'openai';

/**
 * Official OpenAI TypeScript SDK against the PII Shield gateway.
 * Requires the API (8199) and the controlled upstream (9100):
 *   bash run-e2e.sh
 */
const BASE_URL = process.env.GATEWAY_URL ?? 'http://127.0.0.1:8199/v1';
const API_KEY = process.env.GATEWAY_API_KEY ?? 'test-key';
const UPSTREAM = process.env.UPSTREAM_URL ?? 'http://127.0.0.1:9100';

const PII = {
  person: 'Rahul Sharma',
  email: 'rahul.sharma@example.com',
  phone: '+91 98450 12345',
};

const client = new OpenAI({
  apiKey: API_KEY,
  baseURL: BASE_URL,
  maxRetries: 0,
});

async function resetCapture(): Promise<void> {
  await fetch(`${UPSTREAM}/__reset`, { method: 'POST' });
}

async function captures(): Promise<unknown[]> {
  const response = await fetch(`${UPSTREAM}/__capture`);
  return (await response.json()) as unknown[];
}

test('models.list returns OpenAI model objects', async () => {
  const models = await client.models.list();
  assert.ok(Array.isArray(models.data));
  assert.ok(models.data.length > 0);
  for (const model of models.data) {
    assert.equal(model.object, 'model');
    assert.equal(typeof model.id, 'string');
    assert.equal(typeof model.created, 'number');
    assert.equal(typeof model.owned_by, 'string');
  }
});

test('non-streaming completion restores PII and returns standard fields', async () => {
  await resetCapture();
  const response = await client.chat.completions.create({
    model: 'chat-normal',
    messages: [
      {
        role: 'user',
        content: `My name is ${PII.person}, email ${PII.email}, phone ${PII.phone}.`,
      },
    ],
  });
  assert.equal(typeof response.id, 'string');
  assert.equal(response.object, 'chat.completion');
  assert.equal(typeof response.created, 'number');
  assert.equal(response.model, 'chat-normal');
  assert.equal(response.choices.length, 1);
  assert.equal(response.choices[0].message.role, 'assistant');
  assert.equal(response.choices[0].finish_reason, 'stop');
  assert.equal(response.usage?.prompt_tokens, 42);
  const content = response.choices[0].message.content ?? '';
  assert.ok(content.includes(PII.person), content);
  assert.ok(content.includes(PII.email), content);
  assert.ok(content.includes(PII.phone), content);

  const upstream = JSON.stringify(await captures());
  for (const value of Object.values(PII)) {
    assert.ok(!upstream.includes(value), `upstream leaked ${value}`);
  }
});

test('streaming works across arbitrary chunk boundaries and restores PII', async () => {
  await resetCapture();
  const stream = await client.chat.completions.create({
    model: 'chat-stream',
    messages: [{ role: 'user', content: `${PII.person} ${PII.email}` }],
    stream: true,
    stream_options: { include_usage: true },
  });
  let content = '';
  let usage: { prompt_tokens?: number } | undefined;
  for await (const chunk of stream) {
    content += chunk.choices[0]?.delta?.content ?? '';
    if (chunk.usage) usage = chunk.usage;
  }
  assert.ok(content.includes(PII.person), content);
  assert.ok(content.includes(PII.email), content);
  assert.equal(usage?.prompt_tokens, 42);
  const upstream = JSON.stringify(await captures());
  for (const value of Object.values(PII)) {
    assert.ok(!upstream.includes(value), `upstream leaked ${value}`);
  }
});

test('multi-turn history is anonymized and stateless usage works', async () => {
  await resetCapture();
  const first = await client.chat.completions.create({
    model: 'chat-normal',
    messages: [{ role: 'user', content: `I am ${PII.person}.` }],
  });
  const second = await client.chat.completions.create({
    model: 'chat-normal',
    messages: [
      { role: 'user', content: `I am ${PII.person}.` },
      {
        role: 'assistant',
        content: first.choices[0].message.content ?? '',
      },
      { role: 'user', content: `Email me at ${PII.email}.` },
    ],
  });
  assert.ok(second.choices[0].message.content?.includes(PII.email));
  const upstream = JSON.stringify(await captures());
  for (const value of Object.values(PII)) {
    assert.ok(!upstream.includes(value), `upstream leaked ${value}`);
  }
});

test('tool arguments stay anonymized unless the disclosure policy allows them', async () => {
  await resetCapture();
  const response = await client.chat.completions.create({
    model: 'chat-tool',
    messages: [{ role: 'user', content: `Contact ${PII.email}.` }],
    tools: [
      {
        type: 'function',
        function: {
          name: 'lookup_contact',
          description: 'Find a contact',
          parameters: {
            type: 'object',
            properties: { email: { type: 'string' } },
          },
        },
      },
    ],
  });
  const call = response.choices[0].message.tool_calls?.[0];
  assert.ok(call);
  assert.match(String(call.function.arguments), /\{\{PII_/);
  assert.ok(!String(call.function.arguments).includes(PII.email));
});

test('structured JSON output stays valid and restored', async () => {
  const response = await client.chat.completions.create({
    model: 'chat-json',
    messages: [{ role: 'user', content: `Name: ${PII.person}` }],
    response_format: { type: 'json_object' },
  });
  const content = response.choices[0].message.content ?? '';
  const parsed = JSON.parse(content) as {
    answer: string;
    nested: { note: string };
  };
  assert.ok(parsed.answer.includes(PII.person));
  assert.ok(parsed.nested.note.includes(PII.person));
});

test('invalid API key returns an OpenAI authentication error', async () => {
  const bad = new OpenAI({
    apiKey: 'not-a-key',
    baseURL: BASE_URL,
    maxRetries: 0,
  });
  await assert.rejects(
    () =>
      bad.chat.completions.create({
        model: 'chat-normal',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    (error: unknown) => error instanceof OpenAI.AuthenticationError,
  );
});

test('unknown model returns a not-found error in strict mode', async () => {
  await assert.rejects(
    () =>
      client.chat.completions.create({
        model: 'does-not-exist',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    (error: unknown) => error instanceof OpenAI.NotFoundError,
  );
});

test('unsupported parameters are rejected, not silently ignored', async () => {
  await assert.rejects(
    () =>
      (
        client.chat.completions.create as unknown as (
          body: unknown,
        ) => Promise<unknown>
      )({
        model: 'chat-normal',
        messages: [{ role: 'user', content: 'hello' }],
        modalities: ['text'],
      }),
    (error: unknown) => error instanceof OpenAI.BadRequestError,
  );
});

test('upstream rate limit and server error map to SDK errors', async () => {
  await assert.rejects(
    () =>
      client.chat.completions.create({
        model: 'chat-rate-limit',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    (error: unknown) => error instanceof OpenAI.RateLimitError,
  );
  await assert.rejects(
    () =>
      client.chat.completions.create({
        model: 'chat-server-error',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    (error: unknown) =>
      error instanceof OpenAI.InternalServerError ||
      (error as { status?: number }).status === 502,
  );
});

test('upstream timeout is surfaced as a gateway error', async () => {
  await assert.rejects(
    () =>
      client.chat.completions.create({
        model: 'chat-slow',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    (error: unknown) => (error as { status?: number }).status === 502,
  );
});

test('client cancellation stops the stream', async () => {
  const controller = new AbortController();
  const stream = await client.chat.completions.create(
    {
      model: 'chat-stream-slow',
      messages: [{ role: 'user', content: `${PII.person} and more text` }],
      stream: true,
    },
    { signal: controller.signal },
  );
  let received = 0;
  try {
    for await (const _chunk of stream) {
      received += 1;
      controller.abort();
    }
  } catch (error) {
    assert.ok(
      error instanceof OpenAI.APIUserAbortError ||
        (error as Error).name === 'AbortError',
    );
  }
  assert.ok(received < 400, `received all ${received} chunks despite abort`);
});

test('a disconnected raw client aborts the upstream request', async () => {
  const statsBefore = (await (await fetch(`${UPSTREAM}/__stats`)).json()) as {
    aborted: number;
  };
  await new Promise<void>((resolve) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port: Number(new URL(BASE_URL).port || 80),
        path: '/v1/chat/completions',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${API_KEY}`,
        },
      },
      (response) => {
        response.once('data', () => {
          request.destroy();
          resolve();
        });
      },
    );
    request.on('error', () => resolve());
    request.end(
      JSON.stringify({
        model: 'chat-stream-slow',
        messages: [{ role: 'user', content: 'cancel me please' }],
        stream: true,
      }),
    );
  });
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const statsAfter = (await (await fetch(`${UPSTREAM}/__stats`)).json()) as {
    aborted: number;
  };
  assert.ok(
    statsAfter.aborted > statsBefore.aborted,
    `the gateway must abort the upstream request when the client disconnects: ${JSON.stringify({ before: statsBefore, after: statsAfter })}`,
  );
});

test('malformed and truncated upstream streams fail instead of fabricating success', async () => {
  const malformed = await client.chat.completions.create({
    model: 'chat-stream-malformed',
    messages: [{ role: 'user', content: 'hello' }],
    stream: true,
  });
  await assert.rejects(async () => {
    for await (const _chunk of malformed) {
      // consume
    }
  });
});

test('conversation state is isolated between conversation ids', async () => {
  await resetCapture();
  const first = await client.chat.completions.create(
    {
      model: 'chat-normal',
      messages: [{ role: 'user', content: `I am ${PII.person}.` }],
    },
    { headers: { 'X-Conversation-Id': 'sdk-conversation-a' } },
  );
  assert.ok(first.choices[0].message.content?.includes(PII.person));
  const placeholder = JSON.stringify(await captures()).match(
    /\{\{PII_[^}]+\}\}/,
  )?.[0];
  assert.ok(placeholder, 'upstream request contains a placeholder');

  // Same principal, different conversation: the mapping must not carry over.
  const second = await client.chat.completions.create(
    {
      model: 'chat-normal',
      messages: [{ role: 'user', content: placeholder }],
    },
    { headers: { 'X-Conversation-Id': 'sdk-conversation-b' } },
  );
  // The token may be re-anonymized in the other conversation, but it must
  // never resolve to the first conversation's PII.
  assert.ok(
    !(second.choices[0].message.content ?? '').includes(PII.person),
    JSON.stringify({ content: second.choices[0].message.content, placeholder }),
  );

  // ...while the original conversation can restore it.
  const third = await client.chat.completions.create(
    {
      model: 'chat-normal',
      messages: [{ role: 'user', content: placeholder }],
    },
    { headers: { 'X-Conversation-Id': 'sdk-conversation-a' } },
  );
  assert.ok(third.choices[0].message.content?.includes(PII.person));
});

test(
  'real local NER runs inside the gateway privacy pipeline',
  { skip: process.env.NER_ENABLED !== 'true' },
  async () => {
    await resetCapture();
    // Tobias Klein is not in the deterministic recognizers' gazetteers: only
    // real NER can remove it from the upstream request.
    const response = await client.chat.completions.create({
      model: 'chat-normal',
      messages: [
        {
          role: 'user',
          content: 'Please note that Tobias Klein sent a document.',
        },
      ],
    });
    const upstream = JSON.stringify(await captures());
    assert.ok(
      !upstream.includes('Tobias Klein'),
      'NER removed the name upstream',
    );
    assert.ok(
      response.choices[0].message.content?.includes('Tobias Klein'),
      'authorized restoration brings it back downstream',
    );
  },
);
