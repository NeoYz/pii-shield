# Application Management V2 - Test Results

Date: 2026-12-19. Tested tree: HEAD `c5e1260` plus the uncommitted changes of
this phase (and the preserved previous phase).

## Executed commands and actual results

| # | Command | Result |
| --- | --- | --- |
| 1 | `bun run build` (turbo, all workspaces) | PASS |
| 2 | `bun run lint` (`tsc --noEmit` per workspace) | PASS (6/6) |
| 3 | `bun run format:check` | PASS |
| 4 | `cd packages/server/api && ENCRYPTION_BACKEND=aes npx tsx --test test/*.test.ts` | **325 tests, 314 pass, 11 skipped, 0 fail** |
| 5 | `ENCRYPTION_BACKEND=pqc npx tsx --test test/pqc.test.ts test/tenant-encryption.test.ts` | 6/6 PASS |
| 6 | `npx tsx --test test/application-v2.test.ts` | 12/12 PASS |
| 7 | `npx tsx --test test/openai-gateway.test.ts` | 10/10 PASS (includes runtime enforcement) |
| 8 | `cd packages/tests-e2e && npx playwright test` | **12/12 PASS** |
| 9 | `cd packages/tests-sdk && bash run-e2e.sh` | TS SDK 15 pass + 1 skipped (real NER), Python SDK 10/10 |

Skipped tests are environment-gated (real NER model tests run only with
`RUN_REAL_NER_TESTS=true`; they previously passed 3/3 with the cached ONNX
models) and are counted as unverified, not as passes.

## New automated coverage

`packages/server/api/test/application-v2.test.ts`:

1. Legacy registration remains active; wizard creation is a draft.
2. Lifecycle transitions (activate/disable/enable/archive, invalid transitions).
3. Non-active applications are rejected at runtime but manageable.
4. Settings enforcement (model allow-list, streaming, restoration, token cap).
5. Configuration validation (unknown NER backend, default model outside list).
6. Atomic publish, version history, concurrent-editor conflict, rollback.
7. Cross-project isolation (read, list, audit).
8. Credential isolation, one-time secret, rotate with grace period.
9. Clone copies configuration but no credentials/history/status.
10. Export contains no secrets; import starts as a draft; invalid schema rejected.
11. Metrics return real aggregates and explicit unavailable items.
12. Audit history is project-scoped and records lifecycle events.

`packages/server/api/test/openai-gateway.test.ts` (new case): application
lifecycle, model allow-list, streaming toggle and disabled-application
rejection through the real gateway service.

`packages/tests-e2e/tests/applications-v2.spec.ts`:

- Create through the wizard, open every new tab, activate, disable, delete.
- Filters/sort controls are present.

`packages/tests-e2e/tests/playground.spec.ts` was corrected to accept the
namespaced placeholder format (`{{PII_<ns>_TYPE_n}}`), which had drifted from
the implementation.

## Bug found and fixed while testing

Browser DELETE/PATCH requests failed with `net::ERR_FAILED` because
`@fastify/cors` only allowed `GET,HEAD,POST`. The console needs
PUT/PATCH/DELETE. `main.ts` now configures the methods and the platform
headers explicitly; the E2E lifecycle test exercises it.

## Not executed

- Dedicated frontend component tests: the web workspace has no component test
  runner; UI behaviour is covered by Playwright instead.
- A Playwright/OpenAI-SDK run that authenticates with an *application-scoped*
  credential end to end (the console E2E uses the admin session; the SDK E2E
  uses platform keys against the controlled upstream).
- Live PostgreSQL/Redis, Kubernetes, load tests - unchanged platform blockers.
- Real external inference provider - unchanged (RB-07).

---

## V2.1 (2026-12-19)

The V2.1 suite adds 13 API tests, extends the gateway runtime test and engine
provenance tests, and adds application-scoped TS/Python SDK tests.

Final counts: API **338 tests / 327 pass / 11 skipped / 0 fail**, Playwright
**12/12**, OpenAI SDK E2E with real NER **TS 24/24 + Python 16/16**. Details:
`APPLICATION_V2_1_TEST_RESULTS.md`.
