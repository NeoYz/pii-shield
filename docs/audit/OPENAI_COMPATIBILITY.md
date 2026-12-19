# OpenAI Compatibility

Verified on 2026-12-19 at commit `94f7e3a` (plus this phase's changes) with the
official SDKs:

- `openai` Python **3.74.1** (sync `OpenAI` and `AsyncOpenAI`)
- `openai` TypeScript **7.79.0**

## Supported endpoints

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/v1/models` | OpenAI `Model` objects: `id`, `object`, `created`, `owned_by` |
| POST | `/v1/chat/completions` | JSON and SSE streaming |

Base URL: `http://<host>:<port>/v1`. The API key is the normal PII Shield key,
sent either as `Authorization: Bearer <key>` (what the SDKs do) or
`X-API-Key: <key>`. `GET /v1/models` requires an authenticated principal;
`/v1/chat/completions` additionally requires the `proxy:use` scope for scoped
API keys.

## Request fields

| Field | Status | Notes |
| --- | --- | --- |
| `model` | Supported | Routed through the provider registry. Unknown models fall back to the default provider unless `LLM_STRICT_MODELS=true`. |
| `messages` | Supported | `system`, `developer`, `user`, `assistant`, `tool`, and legacy `function` roles. Every text-bearing field is anonymized before egress. |
| `temperature`, `top_p`, `n`, `max_tokens`, `max_completion_tokens`, `stop`, `presence_penalty`, `frequency_penalty`, `logit_bias`, `seed` | Supported | Forwarded unchanged. |
| `stream`, `stream_options` | Supported | SSE; `include_usage` is forwarded. |
| `response_format` | Supported | `json_object` / `json_schema` pass through. Restoration parses JSON and restores string leaves so the document stays valid. Streaming escapes restored values inside JSON strings. |
| `tools`, `tool_choice`, `parallel_tool_calls` | Supported | Tool descriptions and parameter schemas are anonymized; tool names stay intact. |
| `metadata` | Supported | Values are anonymized before being forwarded. |
| `user` | Accepted, **not forwarded** | It is an end-user identifier. Also used as a conversation hint when no `X-Conversation-Id` is sent. |
| `functions`, `function_call` (legacy) | **Rejected (400)** | Use `tools` / `tool_choice`; accepted-but-ignored would change semantics. |
| `modalities`, `audio`, `store`, `service_tier`, `reasoning_effort`, `logprobs`, `top_logprobs`, `prediction`, `web_search_options`, ... | **Rejected (400)** | `whitelist + forbidNonWhitelisted` validation. Never silently dropped. |
| Image parts | Remote `image_url` supported (URL is anonymized) | Inline `data:` images are rejected: their bytes cannot be privacy-inspected. |
| Audio / file parts | **Rejected (400)** | Not privacy-processable in this gateway. |

OpenAI Responses API, Realtime API and Embeddings API are **not** implemented.

## Response compatibility

Non-streaming responses always contain `id`, `object: chat.completion`,
`created`, `model`, `choices[].index`, `choices[].message.role: assistant`,
`choices[].finish_reason` and, when the provider supplies it, `usage`.
Missing upstream fields are filled; provider-specific fields are preserved
only as returned by the upstream (they carry no original PII because the model
only ever saw placeholders).

Streaming chunks are normalized to `chat.completion.chunk` with stable
`id`/`created`, `delta`, `finish_reason`, and a single terminal
`data: [DONE]`. Usage chunks are preserved. Malformed data events fail the
stream instead of being forwarded. `GATEWAY_REQUIRE_STREAM_DONE=true` turns a
missing `[DONE]` into an error (default: tolerate clean EOF for providers that
omit it).

## Errors

`/v1/*` uses the OpenAI envelope `{"error":{"message","type","param","code"}}`
(global filter `OpenAiErrorFilter`; the rest of the API keeps the Nest shape).

| Condition | HTTP | type / code |
| --- | --- | --- |
| Missing/invalid API key | 401 | `invalid_request_error` / `invalid_api_key` |
| Unknown model (strict mode) | 404 | `invalid_request_error` / `model_not_found` |
| Invalid request / unsupported field | 400 | `invalid_request_error` |
| Not permitted by policy | 403 | `permission_error` |
| Policy quarantine | 409 | `invalid_request_error` / `content_quarantined` |
| Policy block | 422 | `invalid_request_error` / `content_policy_violation` |
| Upstream rate limit | 429 | `rate_limit_error` / `rate_limit_exceeded` |
| Upstream server error / timeout | 502 | `api_error` / `server_error` or `timeout` |

Note: OpenAI itself uses 400 for content policy; PII Shield uses 422 to
distinguish a policy refusal from malformed input. SDKs surface it as
`APIStatusError` with status 422.

## Streaming semantics

- Chunk boundaries are arbitrary; placeholder restoration uses the
  holdback restorer and is tested by splitting tokens mid-placeholder.
- Bounded buffering: only the largest placeholder prefix is held back.
- Tool-call argument deltas are never restored while streaming.
- Client disconnect: the controller aborts the upstream request and destroys
  the generator (verified by the raw-client abort test).
- Errors after headers: the connection is closed without a synthetic
  `[DONE]`, so the client sees an incomplete stream rather than a false
  success.

## Executed tests

`packages/tests-sdk` (controlled upstream, no paid credentials):

| Suite | Command | Result |
| --- | --- | --- |
| TS SDK | `bun run e2e` (or `tsx --test ts/gateway.test.ts`) | 15/15, and 16/16 with real NER enabled |
| Python SDK | `.venv/bin/python -m unittest discover -s python` | 10/10 (sync + async) |

Coverage: models, non-streaming, streaming, multi-turn history, tool calls,
structured JSON, invalid key, unknown model, unsupported parameter, rate limit,
server error, timeout, cancellation, malformed/truncated stream, conversation
isolation, and real-NER gateway integration.

## Real provider compatibility

**Not verified.** No vLLM, Ollama, DeepSeek or OpenAI endpoint was executed in
this environment; only the controlled upstream was used. Any real-provider
claim would be unverified. To test one, point the existing provider
configuration at it:

```bash
LLM_BASE_URL=http://localhost:11434/v1 LLM_MODEL=llama3.1 \
  GATEWAY_URL=http://127.0.0.1:8199/v1 bash packages/tests-sdk/run-e2e.sh
```
