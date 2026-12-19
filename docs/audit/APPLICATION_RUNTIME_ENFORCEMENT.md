# Application Runtime Enforcement

Every field exposed by the application UI is listed with where it is enforced
and how it is verified. "Advisory" fields are explicitly not security controls.

Legend: **E** = enforced, **A** = advisory/UI only, **R** = reserved.

| Field | Endpoints | Enforced in | Test coverage | Status |
| --- | --- | --- | --- | --- |
| `status` (draft/active/disabled/archived) | all data plane: `/detect`, `/anonymize_unique`, `/deanonymize`, `/proxy/*`, `/v1/chat/completions`, `/v1/models`, streaming | `AppsService.find` (throws 403) | `application-v2.test.ts`, `application-scoped.test.ts` (disabled app -> 403) | E, verified |
| `modelAccess` + `allowedModels` | `/v1/chat/completions`, `/v1/models` | `AppsService.assertRequestAllowed` / `modelAllowed` / `visibleModels` | `openai-gateway.test.ts`, `application-scoped.test.ts` (model list + 403) | E, verified |
| `defaultModel` | console/integration examples | not a runtime fallback (`model` is required by OpenAI) | n/a | A, documented |
| `streamingEnabled` | `/v1/chat/completions` with `stream:true` | `assertRequestAllowed({stream})` | `openai-gateway.test.ts`, SDK E2E | E, verified |
| `structuredOutputs` | `/v1/chat/completions` with `response_format` | `assertRequestAllowed({structuredOutput})` | `openai-gateway.test.ts` | E, verified |
| `toolCalling` | `/v1/chat/completions` with `tools`/`tool_choice`; tool-argument restoration in proxy/gateway | `assertRequestAllowed({toolCalling})`, restore gate | `openai-gateway.test.ts` | E, verified |
| `restoreEnabled` | gateway/proxy response restoration, tool arguments, `/deanonymize` | restore gate in `ProxyService`, `restoreResponse`, `AnonymizeService` | `openai-gateway.test.ts`, `application-v2.test.ts` | E, verified |
| `retentionSeconds` | `/anonymize_unique` session TTL | `retentionCap` with policy max | `application-v2-1.test.ts` (helper) | E, unit-verified |
| `maxOutputTokens` | `/v1/chat/completions` | reject above cap; default cap added to upstream body | `application-v2.test.ts` (reject), gateway body | E, verified |
| `requestTimeoutMs` | `/v1/chat/completions` | bounded by platform timeout in `callUpstream` | `application-v2.test.ts` (bounding), SDK timeout E2E (platform) | E, verified |
| `nerBackends` + `nerMode` | REST, proxy, gateway, streaming | `requestedNerBackends` + `NerCoordinator` | `ner-backends.test.ts`, `application-scoped.test.ts` | E, verified |
| detector coverage (`minimumDetectionCoverage` policy) | REST, proxy, gateway | `assertDetectionCoverage` (empty detector set fails) | `application-v2-1.test.ts`, `gateway-privacy.test.ts` | E, verified |
| `languages` | none | not a security control | n/a | A, documented |
| `loggingEnabled` | none | reserved; platform always logs metadata only | n/a | R, not exposed as a toggle |

## Notes

- Configured is not the same as ready: detector readiness comes from the NER
  backend state (`ready` only after model load + inference). `/ready` returns
  503 when an enabled backend is `failed`.
- `nerMode=restricted` with an empty backend list means regex-only detection;
  if the effective policy requires coverage, the request is rejected instead.
- Blocked/quarantined requests never reach the upstream provider.
- Application-scoped credentials carry their project; a request cannot select
  another project even with `X-Project-Id`.
