/**
 * Controlled OpenAI-compatible upstream used by the SDK integration tests.
 *
 * It records every request body (so tests can prove that no raw PII reached
 * the provider) and serves deterministic scenarios selected by model name.
 *
 *   UPSTREAM_PORT=9100 node fake-upstream.ts
 *
 * Endpoints:
 *   POST /v1/chat/completions   scenario by `model`
 *   GET  /__capture            recorded requests
 *   POST /__reset              clear recordings
 *   GET  /__health
 */
import { createServer, IncomingMessage, ServerResponse } from 'node:http';

interface Captured {
  path: string;
  model?: string;
  body: unknown;
  receivedAt: string;
}

const captures: Captured[] = [];
const stats = { aborted: 0, completed: 0 };
const port = Number(process.env.UPSTREAM_PORT ?? 9100);

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  });
  response.end(payload);
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function lastUserContent(body: {
  messages?: Array<{ role?: string; content?: unknown }>;
}): string {
  const messages = body.messages ?? [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === 'user') {
      return typeof message.content === 'string'
        ? message.content
        : JSON.stringify(message.content);
    }
  }
  return '';
}

function placeholder(content: string, kind: string): string | null {
  const match = content.match(new RegExp(`\\{\\{[^{}]*${kind}[^{}]*\\}\\}`));
  return match ? match[0] : null;
}

function completion(model: string, content: string, toolCalls?: unknown[]) {
  return {
    id: `chatcmpl-upstream-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: toolCalls ? null : content,
          ...(toolCalls ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: toolCalls ? 'tool_calls' : 'stop',
      },
    ],
    usage: { prompt_tokens: 42, completion_tokens: 7, total_tokens: 49 },
  };
}

function streamChunks(
  response: ServerResponse,
  model: string,
  content: string,
  options: { includeUsage?: boolean } = {},
): void {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const id = `chatcmpl-stream-${Date.now()}`;
  const created = Math.floor(Date.now() / 1000);
  const chunk = (
    delta: Record<string, unknown>,
    finish: string | null = null,
  ) =>
    `data: ${JSON.stringify({
      id,
      object: 'chat.completion.chunk',
      created,
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;

  // Arbitrary boundaries: deliberately split placeholders mid-token.
  const sizes = [3, 1, 7, 2, 11, 5];
  let offset = 0;
  let index = 0;
  while (offset < content.length) {
    const size = sizes[index % sizes.length];
    response.write(chunk({ content: content.slice(offset, offset + size) }));
    offset += size;
    index += 1;
  }
  response.write(chunk({}, 'stop'));
  if (options.includeUsage) {
    response.write(
      `data: ${JSON.stringify({
        id,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [],
        usage: { prompt_tokens: 42, completion_tokens: 7, total_tokens: 49 },
      })}\n\n`,
    );
  }
  response.write('data: [DONE]\n\n');
  response.end();
}

const server = createServer(async (request, response) => {
  const url = request.url ?? '/';
  response.on('close', () => {
    if (response.writableEnded) stats.completed += 1;
    else stats.aborted += 1;
  });
  if (url === '/__health') return sendJson(response, 200, { status: 'ok' });
  if (url === '/__capture') return sendJson(response, 200, captures);
  if (url === '/__stats') return sendJson(response, 200, stats);
  if (url === '/__reset') {
    captures.length = 0;
    return sendJson(response, 200, { reset: true });
  }
  if (request.method !== 'POST' || url !== '/v1/chat/completions') {
    return sendJson(response, 404, { error: { message: 'not found' } });
  }

  const raw = await readBody(request);
  let body: {
    model?: string;
    stream?: boolean;
    stream_options?: { include_usage?: boolean };
    messages?: Array<{ role?: string; content?: unknown }>;
  };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return sendJson(response, 400, {
      error: { message: 'invalid json', type: 'invalid_request_error' },
    });
  }
  const model = body.model ?? 'unknown';
  captures.push({
    path: url,
    model,
    body,
    receivedAt: new Date().toISOString(),
  });
  const content = lastUserContent(body);

  if (model === 'chat-slow') {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return sendJson(response, 200, completion(model, content));
  }
  if (model === 'chat-rate-limit') {
    return sendJson(response, 429, {
      error: { message: 'rate limited', type: 'rate_limit_error' },
    });
  }
  if (model === 'chat-server-error') {
    return sendJson(response, 500, {
      error: { message: 'boom', type: 'server_error' },
    });
  }
  if (model === 'chat-json') {
    const payload = JSON.stringify({
      answer: content,
      nested: { note: content },
    });
    return sendJson(response, 200, completion(model, payload));
  }
  if (model === 'chat-tool') {
    const email = placeholder(content, 'EMAIL');
    return sendJson(
      response,
      200,
      completion(model, '', [
        {
          id: 'call-upstream-1',
          type: 'function',
          function: {
            name: 'lookup_contact',
            arguments: JSON.stringify({ email: email ?? 'none@example.com' }),
          },
        },
      ]),
    );
  }
  if (model === 'chat-tool-malformed') {
    return sendJson(
      response,
      200,
      completion(model, '', [
        {
          id: 'call-upstream-2',
          type: 'function',
          function: {
            name: 'lookup_contact',
            arguments: '{"email": not-json',
          },
        },
      ]),
    );
  }
  if (body.stream) {
    if (model === 'chat-stream-slow') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (let index = 0; index < 400; index += 1) {
        if (response.destroyed) return;
        response.write(
          `data: ${JSON.stringify({
            id: 'slow-stream',
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model,
            choices: [
              {
                index: 0,
                delta: { content: `part-${index} ${'x'.repeat(500)}` },
                finish_reason: null,
              },
            ],
          })}\n\n`,
        );
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      response.write('data: [DONE]\n\n');
      return response.end();
    }
    if (model === 'chat-stream-malformed') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write('data: not-json\n\n');
      response.write('data: [DONE]\n\n');
      return response.end();
    }
    if (model === 'chat-stream-truncated') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write(
        `data: ${JSON.stringify({
          id: 'truncated',
          object: 'chat.completion.chunk',
          created: 0,
          model,
          choices: [{ index: 0, delta: { content: content.slice(0, 4) } }],
        })}\n\n`,
      );
      return response.end();
    }
    return streamChunks(response, model, content, {
      includeUsage: body.stream_options?.include_usage === true,
    });
  }
  return sendJson(response, 200, completion(model, content));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`fake upstream listening on http://127.0.0.1:${port}`);
});
