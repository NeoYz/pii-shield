# Application Management V2.1 - Test Results

Date: 2026-12-19. Baseline commit `59ea29b` plus the V2.1 changes. Exact
commands and actual output counts.

## Commands

| # | Command | Result |
| --- | --- | --- |
| 1 | `bun run build` | PASS (4/4 workspaces) |
| 2 | `bun run lint` | PASS (6/6) |
| 3 | `bun run format:check` | PASS |
| 4 | `cd packages/server/api && ENCRYPTION_BACKEND=aes npx tsx --test test/*.test.ts` | **338 tests, 327 pass, 11 skipped, 0 fail** |
| 5 | `ENCRYPTION_BACKEND=pqc npx tsx --test test/pqc.test.ts test/tenant-encryption.test.ts` | 6/6 PASS |
| 6 | `npx tsx --test test/application-v2-1.test.ts` | 11/11 PASS |
| 7 | `npx tsx --test test/application-v2.test.ts` | 12/12 PASS |
| 8 | `npx tsx --test test/openai-gateway.test.ts` | 10/10 PASS |
| 9 | `cd packages/tests-e2e && npx playwright test` | **12/12 PASS** |
| 10 | `cd packages/tests-sdk && bash run-e2e.sh` (NER off) | TS 24 tests: 23 pass + 1 skip, Python 16/16 |
| 11 | `cd packages/tests-sdk && NER_ENABLED=true NER_MODEL=onnx-community/nym-pii-multilingual-ONNX NER_DTYPE=q4 bash run-e2e.sh` | **TS 24/24, Python 16/16**, real ONNX NER |

The 11 skipped API tests are environment-gated (real NER model tests run only
with `RUN_REAL_NER_TESTS=true`; they previously passed 3/3) and are not counted
as passes.

## New coverage

`test/application-v2-1.test.ts` (11):

1. Legacy mutations create immutable version history.
2. Audit events never contain allow-list values, keywords or comments.
3. Drafts are isolated from active traffic and publish atomically.
4. A stale draft publisher is rejected without losing the draft.
5. Production drafts start with secure defaults; development is permissive.
6. Activation requires explicit model access in allowlist mode.
7. Candidate validation checks model catalog, retention and mandatory NER.
8. Legacy create/list contract (envelope metadata, clamping).
9. Rotation grace is a finite bounded integer.
10. Mandatory coverage fails closed with no detector.
11. Retention uses the shortest cap.

`test/engine.test.ts` additions: real provenance (recognizer/category/sources,
fused NER source kept) and placeholder re-anonymization suppression.

`test/openai-gateway.test.ts` addition: structured-output, tool-calling and
restoration toggles are enforced at request time.

`packages/tests-sdk`:
- `ts/application-scoped.test.ts` - 8 subtests (models filtered, model
  restriction, English NER, Persian/Arabic NER, streaming, cross-app
  isolation, rotation/expiry, disabled application).
- `python/test_application_scoped.py` - 6 tests (sync + async clients, model
  filters/restriction, chat restoration, streaming, disablement).

## Bugs found and fixed while testing

- CORS allowed only GET/HEAD/POST, so the console could not use
  PUT/PATCH/DELETE. Fixed with an explicit method/header list.
- Application-scoped keys were rejected by the tenant interceptor (no project
  membership). Keys now carry `project_id` (migration `0022`) and cannot
  select another project.
- Rotated credentials lost their project binding. Fixed.
- NER could re-anonymize an already-issued placeholder, corrupting
  restoration. The allow-list now suppresses detector spans inside issued
  tokens.
- `GET /apps` changed shape without a contract; documented and all in-repo
  consumers updated/tested.

## Not executed

- Real external inference provider (vLLM/Ollama/DeepSeek/OpenAI) - RB-07.
- PostgreSQL/Redis/Kubernetes/load tests - unchanged platform blockers.
- Dedicated frontend component tests - no runner; Playwright covers UI.
