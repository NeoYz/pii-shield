# Implementation Plan

## Priority model

- **P0** - security/privacy correctness (blocking release)
- **P1** - production infrastructure and operational correctness
- **P2** - detection quality, languages, benchmarks
- **P3** - AI gateway and tool/MCP features
- **P4** - enterprise governance and scale-out

## Phase 0 - Audit and baseline (done)

- [x] Enumerate tracked files, stack, modules and boundaries.
- [x] Establish commit/working tree state.
- [x] Run tests (126 passing), type checks, ESLint, Prettier, build.
- [x] Run dependency audit (7 vulnerabilities).
- [x] Map PII data flows and persistence.
- [x] Produce this document set.

## Phase 1 - P0 security correctness (implemented in this pass)

| Item | Change | Verification |
| --- | --- | --- |
| Tenant fallback | `resolveProjectId` denies empty membership | `tenant-and-ner-security.test.ts` |
| ALS propagation | subscribe inside `tenant.run` | `tenant-context.test.ts` |
| Encrypted sessions | `PiiVault` + encrypted mappings, no original text | `sessions-security.test.ts`, `pii-vault.test.ts` |
| Encrypted SDK state | codec required for SQLite; gateway supplies one | `sdk-security.test.ts` |
| Conversation scoping | tenant+app+conversation key | proxy suite |
| Project filtering | scoped deletes/counts | `sessions-security.test.ts` |
| REST restore authorization | app binding check | session suite |
| Proxy privacy | system anonymization, structured results, tool allow-list | `proxy.test.ts` |
| Detector consistency | strict NER failure, allow-list narrowing | `tenant-and-ner-security.test.ts`, `policy-security.test.ts` |
| Pseudonyms | tenant-scoped HMAC instead of SHA3 | `engine.test.ts` |
| Unicode masking | `\p{L}`/`\p{N}` + graphemes | `restoration-security.test.ts` |
| Restoration | exact-token trie, non-recursive | `restoration-security.test.ts` |
| Key management | vault key ids/rotation, `encv1`, PQC versioning | `pii-vault.test.ts`, PQC tests |
| Regex safety | static analyzer + runtime budget | `regex-safety.test.ts` |
| Production config | fail-closed validation, trustProxy parsing | `security-config.test.ts` |
| Bootstrap admin | one-time token | config tests + auth suite |
| Refresh reuse | family revocation | `auth-users.test.ts` |
| Gateway billing | assert + record | build/type check |
| CI/Docker | root workspace installs, hardened images | not executed here (no Docker) |

## Phase 2 - P1 production infrastructure (next)

1. **PostgreSQL conversation store** behind an async storage interface - implemented
   (versioned schema, encryption, TTL, optimistic concurrency, real PostgreSQL
   integration tests). Migrating the remaining SQLite metadata repositories to
   PostgreSQL is still pending: it requires making every repository async (large,
   breaking refactor). Composite `(project_id, id)` indexes and optional row-level
   security belong to that follow-up.
2. **Redis** for rate limits - implemented for auth throttling (distributed
   counters with in-memory fallback); extending it to quota counters and caches
   is pending.
3. **Atomic quota reservation/settlement** (PS-023) - implemented (SQLite); add a
   PostgreSQL advisory-lock variant and a reconciliation job.
4. **API key scopes** (PS-031) - expiry, application binding and endpoint scopes
   implemented; add a rotation UI and more endpoint annotations as needed.
5. **OIDC state/nonce server validation** (PS-032) and CSRF origin checks (PS-033) -
   both implemented.
6. **PQC key ids and rotation** (PS-034) - implemented; keep old keys until tokens expire.
7. **Fine-tuning worker tenant propagation** (PS-035) - done via explicit `projectId`.
8. **Observability**: bounded labels, exception redaction, detector/vault/auth/degraded/
   token metrics, process memory/CPU gauges, a security dashboard and Prometheus alert
   rules are implemented. Remaining: queue depth, model load status and DB health
   gauges, plus provisioning verification against a live Grafana.
9. **Document processing hardening**: file-size and page-dimension limits, and
   structural verification of PDF exports (no text/font layer, annotations, embedded
   files or metadata) with executable tests are implemented. Remaining: MIME sniffing
   beyond the browser classifier, a timeout for pathological renders, and a live
   browser round-trip test.
10. **Backup/restore and incident response runbooks**.

## Phase 3 - P2 detection quality

- [x] Reproducible benchmark harness (`bench/`): synthetic hand-labelled corpus
  (English, Persian, Arabic, mixed, JSON, OCR, malformed), precision/recall/F1 per
  entity/language/format, latency percentiles, throughput, round-trip rate, memory/CPU.
- [x] k6 concurrency profile up to 5,000 VUs (not run in this environment).
- [x] Actual results recorded in `BENCHMARK_RESULTS.md` - multilingual F1 and phone
  recall fall short of the objectives.
- [ ] Split `recognizers` into regional packs with a common interface.
- [x] MENA regional pack (Persian/Arabic names, cities, Gulf phone formats), Unicode
  NER-span fix, and checksum precedence - measured improvement in
  `BENCHMARK_RESULTS.md`.
- [ ] Multilingual NER model with pinned revisions and offline deployment (the
  gazetteer does not generalize to unseen names).
- [ ] Privacy-safe tenant-scoped caches with bounded TTL.

## Phase 4 - P3 AI gateway

- [x] OpenAI-compatible `POST /v1/chat/completions` and `GET /v1/models` with privacy
  processing of every message role, tool definitions, tool-call history and tool
  results; exact-token response restoration; SSE streaming with holdback restoration.
- [x] Provider registry with model routing, retries, timeouts and per-provider circuit
  breaker (OpenAI-compatible endpoints, Ollama, vLLM, DeepSeek share one adapter).
- [x] Gateway usage accounting from upstream token counts.
- [ ] Embeddings endpoint where policy permits.
- [ ] Dedicated adapters for Azure OpenAI, Anthropic, Gemini and Bedrock.
- [ ] Egress allow-lists and SSRF protection for provider URLs.
- [ ] MCP tool schema-aware enforcement with per-tool entity disclosure rules.
- [ ] Streamed tool-call argument restoration (currently left as placeholders).

## Phase 5 - P4 enterprise

- [x] Policy engine core: validated documents, monotonic hierarchy merge
  (Platform → Project → Application → Request), dry-run simulation, versioned
  storage with draft/publish/rollback, audit history and tenant-scoped management API.
- [x] Runtime integration of effective policy into the REST path: strategies,
  per-entity thresholds, allow-list narrowing, mandatory recognizers, minimum
  detection coverage, retention cap, block action and role-based restoration.
- [x] Admin console policy studio: scope selector (platform/project/application),
  version history, JSON draft editor, publish/rollback, dry-run simulation viewer and
  version diff viewer.
- [x] Permission-aware navigation: admin-only console entries (audit log, users) are
  hidden until the caller's identity is known and permitted, in both the sidebar and
  the command palette.
- [x] Gateway/proxy enforcement of tool destinations and approved egress
  destinations from policy (operator allow-list remains the outer bound).
- [x] `@pii-shield/core` workspace: the framework-independent engine, deterministic
  recognizer registry and tenant context (`packages/core`).
- [x] `@pii-shield/sdk` workspace: conversation stores (memory/SQLite/PostgreSQL),
  codecs, streaming restoration, middleware and batch processing (`packages/sdk`).
- [x] Remove the API migration shims: the API imports `@pii-shield/core` and
  `@pii-shield/sdk` directly.
- [x] Admin console detector health page (backends, active model + catalog, supported
  entities, platform stats) and entity confidence bars in the playground.
- [ ] Document-processing policy rules - blocked: the console has no document
  processing surface yet (the vendored redaction library is not wired into the UI), so
  there is nothing to enforce against without building that feature first.
- [ ] Separate `anonymization`, `cryptography`, `token-vault`, `storage`, `contracts`,
  `observability`, SDKs and UI packages.
- [x] NER backends behind an explicit contract: the coordinator depends on the
  framework-independent `NerBackend` interface from core; Nest-aware adapters live in
  the API (`recognizers/ner-backends.ts`).
- [x] Kubernetes/Helm chart: API + console deployments, services, ingress, bundled
  PostgreSQL/Redis, probes, PDBs, HPA, NetworkPolicies, External Secrets, hardened
  pod security and SQLite single-replica guard rails (`deploy/helm/pii-shield`).
  Rendered manifests are schema-validated; live-cluster install not executed.
- [ ] Verify the chart against a live cluster in CI (kind/k3d).

## Architectural decisions recorded

See `docs/adr/`:

- ADR-0001: keep NestJS/Fastify/React/Bun stack, harden in place.
- ADR-0002: application-level tenant scoping over PostgreSQL RLS.
- ADR-0003: `PiiVault` envelope-style key derivation and rotation format.
- ADR-0004: exact-token trie restoration instead of global split/join.
- ADR-0005: fail-closed production configuration with explicit environment mode.

## Remaining backlog summary

| Priority | Open items |
| --- | --- |
| P0 | none known after this pass (PS-020/021 are partial with documented residuals) |
| P1 | PostgreSQL metadata migration, Redis for quotas/caches, observability (remaining gauges), document hardening |
| P2 | multilingual packs and NER, remaining recognizer improvements, model registry |
| P3 | embeddings, extra provider adapters, egress allow-lists, MCP enforcement, streamed tool restoration |
| P4 | finer-grained packages, live-cluster chart verification, document-processing surface |

---

## Second-pass update (2026-12-19)

Baseline `1199b5bd...`. Status changes after verification:

- **Done:** session ownership + explicit manager override (`0019-session-ownership`);
  conversation keys include the authenticated owner; explicit shared scope.
- **Done:** resumable legacy-session migration, operator `migrate:sessions` command and a
  fail-closed production startup guard.
- **Done:** one shared policy pipeline (`privacy-pipeline.ts`) used by REST, proxy and
  gateway; block and quarantine enforced before egress; gateway runs async NER.
- **Done:** trusted tool registry with schema/path/entity/destination/principal limits.
- **Done:** egress/SSRF policy for LLM providers (address classes, DNS, redirects).
- **Done:** hard V8-timeout execution for untrusted regex (replaces "budget between
  matches" as the primary control).
- **Still open:** PostgreSQL metadata repositories, distributed quotas/streaming
  accounting, production image/Compose validation, live-cluster Helm validation,
  k6 execution, independent detection evaluation, real-client gateway compatibility,
  MCP identity attestation/approval UI.
- Docker/Helm/k6 items remain **blocked** in this environment; see
  `RELEASE_BLOCKERS.md`.
