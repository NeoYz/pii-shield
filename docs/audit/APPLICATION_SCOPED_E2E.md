# Application-Scoped End-to-End Results

Date: 2026-12-19. Real local ONNX NER (`onnx-community/nym-pii-multilingual-ONNX`,
q4, revision `7ce7f1a4...`), controlled upstream, official OpenAI SDKs.

Command (reproducible):

```bash
cd packages/tests-sdk
NER_ENABLED=true \
NER_MODEL=onnx-community/nym-pii-multilingual-ONNX \
NER_DTYPE=q4 bash run-e2e.sh
```

Result: **TS SDK 24 tests / 24 pass / 0 fail; Python SDK 16 tests / 16 pass**
(including 6 new application-scoped Python tests). The API suite is separate.

## Required scenario (21 steps)

| # | Step | Evidence | Result |
| --- | --- | --- | --- |
| 1 | Create a draft application | `POST /apps` in `application-scoped.test.ts` / `test_application_scoped.py` | PASS |
| 2 | Configure privacy rules | strategies/allow-lists in the app document | PASS |
| 3 | Configure a real local NER backend | `nerBackends:["transformers"]`, `nerMode:"restricted"`; API model asserted as nym | PASS |
| 4 | Configure an authorized provider and model | `allowedModels:["chat-normal","chat-stream"]`, default model | PASS |
| 5 | Validate and publish | `POST /validate`, `POST /publish` with expected version | PASS |
| 6 | Activate the application | `POST /lifecycle {activate}` | PASS |
| 7 | Generate an application-scoped API key | `POST /apps/:id/api-keys` (scope `proxy:use`) | PASS |
| 8 | Connect with the official OpenAI Python SDK | `test_application_scoped.py` (sync) | PASS |
| 9 | Connect with the official OpenAI TypeScript SDK | `application-scoped.test.ts` | PASS |
| 10 | Send English, Persian and Arabic PII | `Tobias Klein`, `پرویز کاویانی`/`بوشهر`, `سلطان النجار`/`حلب` + structured ids | PASS |
| 11 | Verify actual NER inference | upstream capture has no semantic names; model was loaded and asserted | PASS |
| 12 | Capture the sanitized upstream request | fake upstream records every body | PASS |
| 13 | Verify prohibited PII is absent | assertions on the captured JSON | PASS |
| 14 | Verify authorized response restoration | response content contains the original values | PASS |
| 15 | Verify streaming | `chat-stream`, concatenated deltas restored | PASS |
| 16 | Verify model restrictions | `chat-json` -> 403; `/v1/models` filtered | PASS |
| 17 | Verify cross-application isolation | key A + `X-App-Id: B` -> 403; key B works | PASS |
| 18 | Rotate the application credential | `POST .../rotate?graceSeconds=1` | PASS |
| 19 | Verify old credential expiration | old key works in grace, then 401; new key works | PASS |
| 20 | Disable the application | `POST /lifecycle {disable}` | PASS |
| 21 | Verify subsequent requests are rejected | next request -> 403 | PASS |

## Notes

- The application credential carries its project (`api_keys.project_id`), so
  the caller needs no project membership but cannot select another project.
- Rotation keeps the tenant binding; the grace period is clamped to
  0..604800 seconds.
- Persian/Arabic semantic spans are model-dependent; the test asserts the
  measured model's detections. The focused evaluation
  (`NER_EVALUATION_RESULTS.md`) records the actual quality, which is not
  perfect.
- Real external inference providers (vLLM/Ollama/DeepSeek/OpenAI) were not
  available; the controlled upstream is not evidence of provider
  compatibility (RB-07 remains).
