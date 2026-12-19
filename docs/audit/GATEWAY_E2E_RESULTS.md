# Gateway E2E Results

Date: 2026-12-19. Tested commit: `94f7e3a` plus this phase's changes.

## Harness

`packages/tests-sdk` starts:

1. a controlled OpenAI-compatible upstream (`fake-upstream.ts`) that records
   every request body;
2. the built NestJS API on `:8199` with auth enabled (API keys), the gateway
   pointed at the controlled upstream, strict model routing, 1 s LLM timeout,
   and `GATEWAY_REQUIRE_STREAM_DONE=true`;
3. the official OpenAI TypeScript and Python clients (sync + async).

```bash
cd packages/tests-sdk
bash run-e2e.sh            # 15 TS + 10 Python tests
NER_ENABLED=true bash run-e2e.sh   # 16 TS + 10 Python tests (real ONNX NER)
```

## Results

| Suite | Result |
| --- | --- |
| TypeScript SDK (no NER) | **15 / 15 pass** |
| TypeScript SDK (real NER enabled) | **16 / 16 pass** |
| Python SDK sync + async | **10 / 10 pass** |

Scenarios executed: model listing, non-streaming chat, SSE streaming with
arbitrary chunk boundaries, multi-turn history, tool calls with default-deny
argument disclosure, structured JSON output, invalid API key, unknown model
(strict), unsupported parameter, upstream 429, upstream 500, upstream timeout,
client cancellation, raw-client disconnect aborting upstream, malformed stream,
truncated stream, conversation isolation, and real local NER inside the gateway.

## Privacy evidence

The upstream server records request bodies. Every test that sends synthetic PII
asserts that the captured body does **not** contain the raw values and does
contain placeholders. Authorized restoration is asserted only on the downstream
SDK response. A successful HTTP status alone is never used as evidence.

## Real provider verification

**Not executed.** No vLLM, Ollama, DeepSeek or OpenAI endpoint was available or
credentialed in this environment. The controlled upstream proves gateway
protocol compatibility, not provider compatibility. To run against a real
provider:

```bash
cd packages/tests-sdk
LLM_BASE_URL=http://localhost:11434/v1 LLM_MODEL=llama3.1 bash run-e2e.sh
```
(with the API provider configuration pointed at the same endpoint).

## Limitations

- Browser E2E (`packages/tests-e2e`) was not executed.
- The Python SDK suite covers a subset of the TypeScript scenarios.
- NER-enabled SDK tests use the English ONNX model; Persian/Arabic NER quality
  is measured in `NER_EVALUATION_RESULTS.md`, not through the SDK.
