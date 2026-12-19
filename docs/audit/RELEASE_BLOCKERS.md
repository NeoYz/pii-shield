# Release Blockers

Status: **open** unless marked otherwise. A blocker is closed only by an
executed check, not by inspection.

| ID | Severity | Blocker | Evidence | Status |
| --- | --- | --- | --- | --- |
| RB-01 | High | Production Docker images were not built and the Compose stack was not started | `docker build` was killed when the host filesystem filled (1 GB free); no stack boot | BLOCKED |
| RB-02 | High | Helm chart was not validated in a real disposable cluster | kind/k3d/kubectl/helm not installed | BLOCKED |
| RB-03 | High | k6 load, soak and dependency-failure scenarios were not executed | k6 not installed; Docker path unavailable with current disk | BLOCKED |
| RB-04 | High | PostgreSQL backend for metadata repositories is missing | Only conversation state has a PG store; users/projects/apps/keys/policies/sessions/billing/quota/audit remain SQLite | OPEN |
| RB-05 | High | Distributed quota and streaming accounting are incomplete | Quota holds are SQLite; streamed output tokens are not reserved/settled; Redis outage behavior untested | OPEN |
| RB-06 | High | No independent held-out detection evaluation | Only the 51-document regression corpus exists | OPEN |
| RB-07 | Medium | Real inference provider compatibility was not verified | Official OpenAI Python/TS SDKs pass against the controlled upstream (now also application-scoped with real NER); no vLLM/Ollama/DeepSeek/OpenAI endpoint was executed | PARTIAL |
| RB-08 | Medium | Egress policy is not applied to every outbound URL and has a DNS TOCTOU window | Only the two LLM clients call `EgressPolicy`; no pinned-address dispatcher | OPEN |
| RB-09 | Medium | Tool disclosure lacks MCP identity attestation and a user-approval channel | Server id is host-asserted; `requireApproval` always denies | OPEN |
| RB-10 | Medium | Gateway async-NER wiring was not executed with a real backend | Closed: `NER_ENABLED=true` SDK E2E passes with real ONNX inference | CLOSED |
| RB-11 | Low | Browser E2E suite was not run | Requires a running API + console stack | BLOCKED |

## Closed in this pass

| ID | Blocker | Result |
| --- | --- | --- |
| RB-C1 | Cross-user conversation access within one project/app | CLOSED - owner-scoped storage key, tested |
| RB-C2 | Session restoration by id without ownership | CLOSED - owner column + manager override, tested |
| RB-C3 | Legacy plaintext sessions without an explicit migration/verification path | CLOSED - resumable migration + operator CLI verified |
| RB-C4 | Catastrophic regex could not be interrupted | CLOSED - V8 watchdog hard timeout, tested |
| RB-C5 | Tool restoration authorized by model-supplied name only | CLOSED (with RB-09 residual) - trusted registry, schema/path/entity limits, tested |
| RB-C6 | Provider egress accepted metadata/private destinations and redirects | CLOSED (with RB-08 residual) - policy + `redirect: 'error'`, tested |
| RB-C7 | No real local NER model executed through the pipeline | CLOSED - real ONNX inference in tests, evaluation and SDK E2E |
| RB-C8 | Gateway not exercised with official OpenAI clients | CLOSED for controlled upstream - TS 15/15, Python 10/10 (RB-07 covers real providers) |
| RB-C9 | Console PUT/PATCH/DELETE blocked by the CORS default | CLOSED - explicit methods/headers configured; Playwright lifecycle test passes |
| RB-C10 | Application-scoped credentials could not be used without project membership | CLOSED - keys carry `project_id` (migration 0022) and are tenant-pinned |
| RB-C11 | Detector provenance was guessed in the playground | CLOSED - real recognizer/category/model/revision/sources from the engine |
| RB-C12 | No application-scoped official-SDK E2E | CLOSED for the controlled upstream - TS 24/24, Python 16/16 with real NER |

## Release position

Do not declare production readiness while RB-01..RB-06 are open. The
repository is a hardened **release candidate for a single-instance SQLite
deployment**, not a verified multi-instance or Kubernetes release.
