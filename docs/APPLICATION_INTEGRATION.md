# Application Integration

This guide is for developers connecting an application to the PII Shield
OpenAI-compatible gateway. The console generates the same snippets per
application (Integration tab) with the real application id.

## Endpoint and credential

```
Base URL:  http(s)://<api-host>/v1
Header:    Authorization: Bearer <credential>
App scope: X-App-Id: <application-id>        (optional when the key is bound)
Project:   X-Project-Id: <project-id>         (when the caller belongs to several)
```

Create a credential in **Applications → API keys**. It is shown once. Scopes
of interest: `gateway:chat`, `gateway:models`, `pii:detect`, `pii:anonymize`,
`pii:restore` (the existing scope registry also uses `proxy:use` and
`pii:process`). A key bound to an application is rejected for another one.
Disabling the application rejects its requests immediately.

## OpenAI Python SDK

```python
import os
from openai import OpenAI

client = OpenAI(
    base_url="http://localhost:8000/v1",
    api_key=os.environ["PII_SHIELD_API_KEY"],
    default_headers={"X-App-Id": "<application-id>"},
)

models = client.models.list()
response = client.chat.completions.create(
    model="<allowed-model>",
    messages=[{"role": "user", "content": "My email is rahul@example.com"}],
)
print(response.choices[0].message.content)
```

## AsyncOpenAI

```python
from openai import AsyncOpenAI

client = AsyncOpenAI(base_url="...", api_key="...")
async for chunk in await client.chat.completions.create(
    model="<allowed-model>",
    messages=[{"role": "user", "content": "..."}],
    stream=True,
):
    print(chunk.choices[0].delta.content or "", end="")
```

## OpenAI TypeScript SDK

```ts
import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: 'http://localhost:8000/v1',
  apiKey: process.env.PII_SHIELD_API_KEY,
  defaultHeaders: { 'X-App-Id': '<application-id>' },
});
const response = await client.chat.completions.create({
  model: '<allowed-model>',
  messages: [{ role: 'user', content: 'My email is rahul@example.com' }],
});
```

## cURL

```bash
curl http://localhost:8000/v1/chat/completions \
  -H "Authorization: Bearer $PII_SHIELD_API_KEY" \
  -H "X-App-Id: <application-id>" \
  -H "Content-Type: application/json" \
  -d '{"model":"<allowed-model>","messages":[{"role":"user","content":"My email is rahul@example.com"}]}'
```

## PII Shield SDK

The embeddable SDK (`@pii-shield/sdk`) can also be used directly with
conversation stores and codecs when the deployment does not go through the
gateway; see `packages/sdk`.

## Supported OpenAI surface

- `GET /v1/models`
- `POST /v1/chat/completions` (JSON and SSE)
- message roles system/developer/user/assistant/tool/function
- tools, `tool_choice`, `parallel_tool_calls`, structured JSON output,
  metadata, temperature/top_p/n/max tokens/stop/penalties/logit_bias/seed
- unsupported fields are rejected with 400 (see
  `docs/audit/OPENAI_COMPATIBILITY.md`)

Not implemented: Responses API, Realtime API, Embeddings API.

## Verification commands

```bash
# Official SDKs against a controlled upstream (no credentials needed)
cd packages/tests-sdk
bash run-e2e.sh
NER_ENABLED=true bash run-e2e.sh   # includes real local NER

# App-scoped console E2E
cd packages/tests-e2e
npx playwright test

# Credential smoke test (console Integration tab -> "Test detection"),
# or:
curl -s http://localhost:8000/detect \
  -H "Authorization: Bearer $PII_SHIELD_API_KEY" \
  -H "X-App-Id: <application-id>" -H "Content-Type: application/json" \
  -d '{"text":"contact rahul@example.com"}'
```

## Error handling

Errors use the OpenAI envelope on `/v1/*`:

```json
{ "error": { "message": "...", "type": "...", "param": null, "code": "..." } }
```

401 invalid key, 403 application/model/permission, 404 unknown model,
409 quarantined, 422 blocked by policy, 429 upstream rate limit, 502 upstream
error/timeout. A policy block never includes the sensitive value in the
response.
