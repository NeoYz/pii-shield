# Verification Matrix

Baseline commit: `1199b5bd325741ae9ae751d9978a1cff72c11302`
Machine-readable registry: [capabilities.json](capabilities.json)

A capability is **VERIFIED** only when its implementation *and* executable
tests were inspected and successfully exercised in this environment. Rendered
YAML, type-checks alone or an earlier audit's claim never upgrade a status.

## Commands actually executed

| Command | Result |
| --- | --- |
| `bun run build` | PASS - 4/4 workspaces (core, sdk, api, web) |
| `bun run lint` (`tsc --noEmit` per workspace) | PASS - 6/6 |
| `bun run test` (`ENCRYPTION_BACKEND=aes tsx --test test/*.test.ts`) | PASS - 312 tests, 301 pass, 11 skipped, 0 fail |
| `bun run test:pqc` | PASS - 6/6 |
| `RUN_REAL_NER_TESTS=true tsx --test test/ner-real-inference.test.ts` | PASS - 3/3 real ONNX inference (English, Persian/Arabic, chunking) |
| `RUN_REAL_NER_TESTS=true tsx bench/ner-eval/run.ts` | PASS - 320 documents, hybrid F1 76.5% |
| `bash packages/tests-sdk/run-e2e.sh` | PASS - TS SDK 23 pass + 1 skip, Python SDK 16/16 |
| `NER_ENABLED=true NER_MODEL=onnx-community/nym-pii-multilingual-ONNX NER_DTYPE=q4 bash packages/tests-sdk/run-e2e.sh` | PASS - TS SDK 24/24, Python SDK 16/16 |
| `bun run bench` (`bench/run.ts`) | PASS - 51 entries / 180 entities, P 97.7% R 93.3% F1 95.5%, multilingual F1 99.1%, restoration 51/51 |
| `bun run format:check` | PASS after formatting the files touched in this pass |
| `migrate:sessions --verify` / `--dry-run` / real run / `--verify` | PASS - exit 1 / 0 / 0 / 0 on a seeded legacy database |
| `docker build` (API image) | BLOCKED - host filesystem filled during build; build killed |
| `docker compose -f docker-compose.production.yml up` | NOT RUN - depends on the image build |
| Helm chart on kind/k3d | NOT RUN - no kind/k3d/kubectl/helm installed |
| k6 load test | NOT RUN - k6 not installed |
| Playwright E2E | NOT RUN - no running stack |

## Capability status

| Capability | Status | Evidence |
| --- | --- | --- |
| Session ownership + manager override | VERIFIED | `sessions-security.test.ts`, `ownership-security.test.ts` |
| Conversation ownership (project/app/owner) | VERIFIED | `ownership-security.test.ts` (cross-user/app/project/key, sharing, concurrency) |
| Legacy session migration + operator command | VERIFIED | `sessions-security.test.ts`; CLI exercised end-to-end |
| Encrypted conversation store | VERIFIED | `sdk-security.test.ts`, `postgres-session-store.test.ts` (fake PG) |
| PQC key rotation | VERIFIED | `pqc.test.ts` (`ENCRYPTION_BACKEND=pqc`) |
| Hard regex execution limit | VERIFIED | `regex-safety.test.ts` (V8 watchdog terminates catastrophic pattern) |
| Unified privacy pipeline | PARTIAL | Shared options/actions tested; gateway NER not exercised with a real backend |
| Tool disclosure registry | PARTIAL | Unit + gateway/proxy tests; MCP identity is host-asserted, no approval channel |
| Provider egress / SSRF policy | PARTIAL | `egress-policy.test.ts`; TOCTOU residual, not every outbound URL wired |
| Redis quotas | PARTIAL | Throttler tested; quota holds are SQLite, streaming output not metered |
| PostgreSQL metadata backend | MISSING | Only conversation state has a PG store |
| Independent detection evaluation | MISSING | Regression corpus only |
| Multilingual NER improvement | PARTIAL | Measured hybrid F1 en 80.8 / fa 80.0 / ar 68.0; no tuning or enterprise benchmark |
| Gateway client compatibility | PARTIAL | Official OpenAI TS/Python SDKs pass against the controlled upstream; real providers not executed |
| Real local NER backend | VERIFIED | Real ONNX inference in unit tests, evaluation and SDK E2E |
| Production Compose stack | BLOCKED | Image build killed by disk exhaustion |
| Helm chart in a real cluster | BLOCKED | No Kubernetes tooling |
| k6 load/soak/failure tests | BLOCKED | k6 unavailable |
| Browser E2E | BLOCKED | No running stack |
| Regression benchmark | VERIFIED | Reproduced documented numbers |

## Application Management V2.1 (this phase)

| Capability | Status | Evidence |
| --- | --- | --- |
| Unified configuration mutation pipeline + immutable history | VERIFIED | `application-v2-1.test.ts` |
| Draft lifecycle (save/diff/discard/publish) and rollback | VERIFIED | `application-v2-1.test.ts` |
| Secure production defaults and explicit model/detector semantics | VERIFIED | `application-v2-1.test.ts` |
| Candidate validation (catalog, NER coverage, retention, parent policy) | VERIFIED | `application-v2-1.test.ts` |
| Runtime enforcement of every exposed security setting | VERIFIED | `APPLICATION_RUNTIME_ENFORCEMENT.md`, gateway tests |
| Privacy-safe audit events | VERIFIED | `application-v2-1.test.ts` |
| Real detector provenance | VERIFIED | `engine.test.ts` |
| Application-scoped official SDK + real NER E2E | VERIFIED | `APPLICATION_SCOPED_E2E.md` |
| Embedded policy editor | PARTIAL | Effective viewer + deep link + draft editor |
| Application analytics beyond persisted aggregates | PARTIAL | Unavailable metrics listed explicitly |

## Application Management V2 (previous phase)

| Capability | Status | Evidence |
| --- | --- | --- |
| Application domain model, lifecycle, runtime enforcement | VERIFIED | `application-v2.test.ts`, gateway runtime test |
| Configuration validation, publish, history, rollback, concurrency | VERIFIED | `application-v2.test.ts` |
| Application-scoped credentials and rotation | VERIFIED | `application-v2.test.ts` |
| Console list, wizard, detail tabs, settings, analytics, audit | VERIFIED (Playwright) | 12/12 E2E |
| Effective policy viewer | VERIFIED | `/policies/effective/:appId` + type-checked UI |
| Embedded policy editor | PARTIAL | Existing policy page reused via deep link |
| Application analytics | PARTIAL | Aggregates available; latency/blocked/entity metrics not persisted |

## Claims from the previous audit that do not survive verification

| Claim | Actual |
| --- | --- |
| "PS-004 FIXED" (session authorization) | It was PARTIAL: only the `X-App-Id` header was compared; there was no owner column, so any principal in the project could restore any session by id. Now owner-enforced with explicit manager override. |
| "PS-022 MITIGATED" is enough for ReDoS | The budget was checked between matches, which cannot stop one catastrophic `exec`. Untrusted patterns now run under a V8 watchdog timeout. |
| "Conversation identity is scoped" | It lacked the authenticated owner: same project + same app + same conversation id shared state between users. Now keyed by owner (or an explicitly authorized shared scope). |
| "PostgreSQL for shared conversation state" (README) | Accurate only for conversation state; all metadata repositories remain SQLite. |
| Deployment hardened (PS-027) | Configuration was inspected, but no image was built and no stack was started here. |
