# Second-Pass Audit

Baseline: `1199b5bd325741ae9ae751d9978a1cff72c11302` (branch `main`, clean tree
at start). This pass re-verified the first audit's claims against source and
executed tests instead of trusting the earlier `FIXED` labels.

## What was verified at baseline

- Monorepo builds and type-checks.
- 264 API tests passed (8 skipped) before this pass; 303 tests / 295 pass /
  8 skipped / 0 fail after it.
- The benchmark numbers in `BENCHMARK_RESULTS.md` reproduce exactly
  (51 documents, 180 entities, F1 95.5%, multilingual F1 99.1%).

## P0-1 - Session and conversation ownership

**What was wrong.**
`ProxyService`/`OpenAiGatewayService` keyed conversation state by
`[projectId, appId, conversationId]` only. Two authenticated users of the same
project and application who used the same conversation id shared placeholder
mappings, so one could restore the other's PII. The REST session repository had
the same class of gap: a session id plus project membership was enough to
restore a session, because sessions had no owner column (the previous audit
marked this PARTIAL).

**What changed.**
- `owner_id` column on `sessions` (migration `0019-session-ownership`) with a
  `(project_id, owner_id)` index.
- `SessionsRepository.get/delete` require the owner, or an explicit
  role-derived `manage` grant (project admin/owner or platform admin).
  Legacy owner-less rows are quarantined to managers. Unauthorized access
  returns `null`/`false`, so ids cannot be probed.
- Conversation storage keys now include the authenticated owner and a
  private/shared scope: `[projectId, appId, owner, scope, conversationId]`.
  Legacy keys are deliberately not read (short-lived state; safe
  invalidation beats inheriting an ownerless mapping).
- Shared conversations require both an explicit `X-Conversation-Shared: true`
  header and a project-management role; a plain member's request stays
  private. Shared state is a separate namespace from any private state.
- API-key principals (`api-key:<id>`) are isolated like users.

**Files.** `security/ownership.ts` (new),
`database/migrations/0019-session-ownership.ts` (new), `migrations/index.ts`,
`sessions/sessions.repository.ts`, `anonymize/anonymize.controller.ts`,
`anonymize/anonymize.service.ts`, `proxy/proxy.controller.ts`,
`proxy/proxy.service.ts`, `gateway/openai-gateway.controller.ts`,
`gateway/openai-gateway.service.ts`.

**Tests.** `test/ownership-security.test.ts` (new, 6 tests: cross-user,
cross-app, cross-project, API-key isolation, explicit sharing, 20 concurrent
requests) and 6 new session tests in `test/sessions-security.test.ts`.

**Results.** PASS. **Limitations.** No per-conversation ACL UI; sharing is
role-based and explicit. Legacy sessions remain accessible only to managers
until expiry.

## P0-2 - Complete encrypted storage migration

**What was wrong.** Legacy plaintext rows were only migrated opportunistically
when read, and only by an authorized reader; there was no operator-visible
verification, no rotation sweep, no production guard.

**What changed.**
- `SessionsRepository.verifyLegacy()` counts plaintext columns/rows, original
  text, unknown key ids, unowned rows and expired rows - counts only, never a
  value.
- `migrateLegacy({ dryRun, batchSize })` is resumable and idempotent: batched by
  rowid, one transaction per row, re-encrypts plaintext and old-key ciphertext,
  clears legacy original text, deletes expired rows, and preserves (reports)
  rows it cannot decrypt.
- Production startup refuses to serve when plaintext/original text/unknown
  keys remain, unless `SESSION_ALLOW_UNMIGRATED_LEGACY=true` is explicitly set
  for a maintenance window.
- Operator command: `bun run migrate:sessions -- [--verify|--dry-run|--batch-size N]`
  in `packages/server/api`.

**Files.** `sessions/sessions.repository.ts`, `security/pii-vault.ts`
(`keyIds`/`hasKeyId`/`keyIdOfToken`), `scripts/migrate-sessions.ts` (new),
`package.json`.

**Tests.** Six migration/rotation tests plus a real CLI run against a seeded
legacy database: `--verify` exit 1, `--dry-run` exit 0 (writes nothing), real
run exit 0, `--verify` exit 0 afterwards.

**Results.** PASS. **Limitations.** SQLite WAL/snapshot/backup handling and
storage-level secure deletion are documented in
[SECOND_PASS_AUDIT storage notes](#storage-notes) below; no destructive
migration was run against live user data.

## P0-3 - Unified privacy and policy pipeline

**What was wrong.** The REST path applied policy (mandatory recognizers,
thresholds, allow-list narrowing, coverage, block actions) but the proxy and
the OpenAI gateway used only the application settings; the gateway did not run
async NER at all and had no block/quarantine enforcement.

**What changed.**
- New `policy/privacy-pipeline.ts`: the single mapping from effective policy to
  engine options (`buildPrivacyOptions`), mandatory recognizers, coverage and
  block/quarantine actions.
- REST service delegates to it.
- Proxy and gateway build options from it, run the same NER coordinator over
  exactly the strings that will be anonymized, aggregate failures, enforce
  coverage, and check block/quarantine *before* conversation state is saved and
  before the upstream call.
- `AsyncConversation.withStateDetailed` exposes detected entities to the
  callback and only persists when the callback returns.

**Files.** `policy/privacy-pipeline.ts` (new),
`anonymize/anonymize.service.ts`, `proxy/proxy.service.ts`,
`gateway/openai-gateway.service.ts`, `packages/sdk/src/async-session-store.ts`.

**Tests.** `test/gateway-privacy.test.ts` (new) sends system, developer, user,
assistant history, tool calls, tool results, tool definitions, schemas,
structured content and attachments to a fake upstream and asserts no synthetic
PII appears; block (422) and quarantine (409) prevent any upstream call.
Existing proxy/gateway/policy suites still pass.

Additionally, content parts that cannot be privacy-processed (inline
`data:` images, audio, files) are rejected instead of forwarded, and the
`redact` strategy/action is irreversible and retains no reverse mapping.

**Results.** PASS for the exercised paths. **Limitations.** Gateway NER wiring
is type-checked but no real NER model was available to execute it; request-level
policy narrowing remains REST-only.

## P0-4 - Tool and MCP disclosure enforcement

**What was wrong.** Restoration was authorized by a model-supplied tool name
against a flat allow-list. There was no server identity, destination, schema,
path, entity-type, principal or approval check; malformed arguments were
restored as opaque text.

**What changed.** `security/tool-registry.ts` implements a trusted registry
(`TRUSTED_TOOLS` JSON) with: unique tool identity, trusted server id,
destination match + policy approval, app/role restrictions, per-entity-type
allow-list, JSON-path allow-list, JSON-schema subset validation, approval
requirement (default deny) and default-deny for unknown tools. Restoration is
single-pass and only for tokens that exist in the conversation mapping.
Malformed JSON is never restored. The legacy allow-list is supported but
marked legacy.

**Files.** `security/tool-registry.ts` (new), `proxy/proxy.service.ts`,
`gateway/openai-gateway.service.ts`.

**Tests.** `test/tool-disclosure.test.js` (10 tests) plus updated proxy/gateway
suites.

**Results.** PASS. **Limitations.** MCP server identity is asserted by the
host, not cryptographically attested; there is no user-approval UI, so
`requireApproval` denies; streamed tool arguments are never restored.

## P0-5 - Provider egress and SSRF

**What was wrong.** Provider base URLs were used as-is. No scheme, address
class or redirect validation existed; `fetch` followed redirects.

**What changed.** `security/egress-policy.ts` validates http(s), rejects
credentials/fragments, classifies IPv4/IPv6 (metadata, loopback, private,
CGNAT, link-local, ULA, multicast, IPv4-mapped, documentation), resolves DNS and
denies if *any* answer is blocked (mixed-answer rebinding), fails closed in
production, and allows private/self-hosted destinations only through
`EGRESS_ALLOW_PRIVATE=true` or `EGRESS_ALLOWED_HOSTS`. The gateway and proxy LLM
clients run the check before every attempt and set `redirect: 'error'`.

**Files.** `security/egress-policy.ts` (new),
`gateway/openai-gateway.service.ts`, `proxy/llm-gateway.service.ts`.

**Tests.** `test/egress-policy.test.ts` (7 tests).

**Results.** PASS. **Limitations.** DNS is checked before `fetch`; the socket
resolves again (TOCTOU). A pinned-address dispatcher plus Kubernetes
NetworkPolicy is the recommended defense in depth. Not every configurable URL
(document assets, all NER backends) is routed through the policy yet.

## P0-6 - Hard regex execution limits

**What was wrong.** The "budget" was checked between matches. One catastrophic
`exec` never returns to that check, so an administrator-supplied pattern could
block the event loop indefinitely. The previous audit itself acknowledged this
as a residual risk.

**What changed.** Untrusted (custom) patterns now execute inside a throwaway V8
context with the `vm` watchdog timeout (`safe-regex.ts`). The timeout terminates
the regex engine itself; the next execution works normally. Added: input length
cap (1M chars), 100 ms hard timeout, 2 s per-project per-minute budget,
bounded match count. Built-in trusted recognizers keep the fast path.

**Files.** `packages/core/src/recognizers/safe-regex.ts` (new),
`pattern-recognizer.ts`, `custom.ts`, `packages/core/src/index.ts`.

**Tests.** `test/regex-safety.test.ts` - `(a+)+$` on 40 `a`s plus `b` is
terminated within 50 ms and a following match still succeeds; oversized input
is rejected.

**Results.** PASS. **Limitations.** Execution is synchronous: a timed-out
pattern blocks its own request for at most the timeout. The project budget is
process-local, not distributed.

## P0-7 - Token restoration and cryptography

Existing coverage was inspected and re-executed: placeholder injection and
recursion (`restoration-security.test.ts`), mask collisions and Unicode
graphemes, streaming chunk boundaries (`proxy.test.ts`,
`openai-gateway.test.ts`), malformed ciphertext/auth-tag tampering and key
rotation (`pii-vault.test.ts`, `pqc.test.ts`), tenant binding
(`tenant-encryption.test.ts`). All pass. The documented PQC rotation status now
matches the implementation (key ids + old-key ring, verified under
`ENCRYPTION_BACKEND=pqc`). A new irreversible `redact` strategy (and the
`redact` policy action) stores no reverse mapping; the old UI hint that hash is
"one-way, not reversible" was corrected because the hash mapping is retained
for opt-in restoration.

## P1 - Storage, quotas, deployment

- PostgreSQL metadata backend: **MISSING** (only conversation state has a PG
  store). Multiple API replicas remain unsupported for metadata writes.
- Redis quotas: **PARTIAL** - throttling is Redis-backed; quota holds are
  SQLite, streaming output tokens are not reserved/settled.
- Production Compose: **BLOCKED** - the image build was killed when the host
  filesystem filled (1 GB free). No stack was started.
- Helm/Kubernetes: **BLOCKED** - kind/k3d/kubectl/helm are absent; no
  rendered-YAML-only claim is made.

## P2 - Detection

- Independent evaluation: **MISSING**. Only the 51-document regression corpus
  exists; it is reproducible but not a generalization measurement.
- Multilingual NER: **PARTIAL** - catalog and Persian/Arabic rule packs are
  tested, but candidate models were not evaluated on held-out data.

## Storage notes (SQLite)

- **WAL:** `-wal`/`-shm` files can contain recent plaintext before migration
  and ciphertext after it. Take snapshots with the SQLite backup API or after
  `PRAGMA wal_checkpoint(TRUNCATE)`; never copy only the main file from a live
  database.
- **Snapshots/backups:** a pre-migration snapshot necessarily contains the
  legacy plaintext. Encrypt backups, restrict access, and destroy pre-migration
  copies after verification according to retention policy.
- **Secure deletion:** SQLite and the underlying filesystem/SSD cannot
  guarantee physical erasure of freed pages. Use encrypted volumes plus key
  destruction for a cryptographic erase; logical `DELETE`/`VACUUM` is not
  sufficient.
- **Keys:** keep `PII_VAULT_OLD_KEYS` only until `--verify` is clean and
  rotation is complete, then remove them.

## Deliberately not done

- No UI redesign, new microservice or new provider adapter.
- No destructive migration against live data.
- No fabricated deployment, load or accuracy results: blocked items are
  reported as blocked.
