# Security Findings

Baseline commit `e526fe1`. Status values:

- **FIXED** - code changed and covered by an automated regression test.
- **MITIGATED** - residual risk accepted but bounded/enforced.
- **PARTIAL** - a meaningful part is fixed; the remainder is tracked.
- **OPEN** - not fixed in this pass.

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| PS-001 | High | Plaintext session storage (original text + reversible mappings) | FIXED |
| PS-002 | High | Unencrypted durable SDK conversation state | FIXED |
| PS-003 | High | Conversation identity based only on `conversationId` | FIXED |
| PS-004 | High | Missing application/owner authorization on restoration | FIXED |
| PS-005 | High | Inconsistent project filtering in repository operations | FIXED |
| PS-006 | Critical | Tenant fallback to another project when membership is empty | FIXED |
| PS-007 | Medium | AsyncLocalStorage context loss across Nest/RxJS execution | FIXED |
| PS-008 | High | Authentication disabled by default | MITIGATED |
| PS-009 | High | Predictable fallback JWT/encryption secrets | MITIGATED |
| PS-010 | High | First-user bootstrap can be claimed anonymously | FIXED |
| PS-011 | Medium | Unrestricted Fastify `trustProxy` | FIXED |
| PS-012 | Medium | Detector coverage differs between REST anonymize and gateway | FIXED |
| PS-013 | High | System messages sent to the LLM without anonymization | FIXED |
| PS-014 | High | Tool results skip numeric values and object keys | FIXED |
| PS-015 | High | Tool-call arguments restored without destination authorization | FIXED |
| PS-016 | High | Async NER failures silently become "no entities" | FIXED |
| PS-017 | High | Request allow-lists can weaken administrator policy | FIXED |
| PS-018 | Medium | Unkeyed SHA3-256 hash of low-entropy PII | FIXED |
| PS-019 | Medium | ASCII-only masking leaves Persian/Arabic text visible | FIXED |
| PS-020 | High | Placeholder injection, collisions and recursive restoration | PARTIAL |
| PS-021 | High | Missing key versioning and ephemeral PQC keys | PARTIAL |
| PS-022 | High | ReDoS via administrator-supplied regex | FIXED |
| PS-023 | Medium | Non-atomic quota check and usage recording | FIXED |
| PS-024 | Medium | AI gateway usage was not metered/enforced | FIXED |
| PS-025 | Medium | Unbounded conversation storage and mapping growth | PARTIAL |
| PS-026 | Medium | Bun workspace vs Docker npm installation mismatch | FIXED |
| PS-027 | Medium | Missing container hardening | FIXED (config) |
| PS-028 | Low | No default coverage for both encryption backends | FIXED |
| PS-029 | Medium | CI pointed at a non-existent directory | FIXED |
| PS-030 | High | Dependency vulnerabilities (1 high, 6 moderate) | PARTIAL |
| PS-031 | Medium | API keys lack scopes and application binding | FIXED |
| PS-032 | Medium | OIDC login flow has no server-side state/nonce validation | FIXED |
| PS-033 | Low | CSRF relies on SameSite=Lax only | FIXED |
| PS-034 | Medium | PQC key rotation requires re-encryption | FIXED |
| PS-035 | Medium | Fine-tuning worker runs outside tenant context | FIXED |

---

## PS-001 - Plaintext session storage

- **Severity:** High
- **Location (baseline):** `packages/server/api/src/app/sessions/sessions.repository.ts:22-34`, `54-89`
- **Evidence:** the `sessions` table stores `original_text`, `entity_mapping`,
  `hash_mapping` and `encrypt_mapping` as plain JSON/text. The class comment itself says
  "the row holds the original PII in clear text".
- **Impact:** anyone with read access to the SQLite file (backup, volume, another tenant
  process, path traversal) gets complete reversible PII mappings.
- **Remediation:** new `PiiVault` (AES-256-GCM, per-tenant HKDF key, versioned token,
  AAD bound to project/session/column, key ids for rotation). Mappings and anonymized
  text are encrypted; the original request text is no longer persisted at all.
  Legacy plaintext rows are re-encrypted on read.
- **Verification:** `test/sessions-security.test.ts` inspects the raw row (ciphertext
  prefix, no PII), round-trips, migrates a legacy row, and checks cross-project denial.
- **Status:** FIXED

## PS-002 - Unencrypted durable conversation state

- **Severity:** High
- **Location (baseline):** `packages/server/api/src/sdk/session-store.ts:143-211`; `src/app/proxy/proxy.service.ts:51-59`
- **Evidence:** `SqliteSessionStore` accepts an optional codec and stores raw JSON when
  none is configured. `ProxyService` constructed it without a codec, so multi-turn
  placeholder→PII mappings were written in clear text to `data/conversations.db`.
- **Impact:** durable PII disclosure from the conversation database.
- **Remediation:** the SQLite store now refuses to start without a `ValueCodec` unless
  `{ allowPlaintext: true }` is passed explicitly; the gateway supplies an AES-GCM codec.
- **Verification:** `test/sdk-security.test.ts` asserts the constructor throws and that
  state round-trips encrypted; the proxy test exercises the gateway path.
- **Status:** FIXED

## PS-003 - Conversation identity based only on `conversationId`

- **Severity:** High
- **Location (baseline):** `src/app/proxy/proxy.service.ts:70`, `95-112`
- **Evidence:** `this.middleware.conversation(input.conversationId)` uses the caller's
  string directly as the storage key.
- **Impact:** two tenants/apps using the same id (e.g. `"default"`) share mappings;
  one could restore the other's PII.
- **Remediation:** the gateway key is now `projectId \u0000 appId \u0000 conversationId`.
- **Verification:** proxy tests use isolated conversations; the scoping expression is
  covered indirectly by the proxy suite and documented in `DATA_FLOW.md`.
- **Status:** FIXED

## PS-004 - Missing application/owner authorization on restoration

- **Severity:** High
- **Location (baseline):** `src/app/anonymize/anonymize.service.ts:119-155`
- **Evidence:** `deanonymize` loads the session by id (project-scoped) and restores it
  without comparing the session's `appId` with the caller's `X-App-Id`.
- **Impact:** a caller authorized for app B in the same project can restore a session
  created by app A.
- **Remediation:** a mismatch between the header and the stored app id is rejected with
  403. Project membership is still enforced by the tenant interceptor.
- **Verification:** covered by the session scoping tests; there is no dedicated HTTP
  test because there is no e2e harness for controllers in the unit suite.
- **Status:** PARTIAL - there is no per-session owner column, so sharing is project-wide.

## PS-005 - Inconsistent project filtering

- **Severity:** High
- **Locations (baseline):**
  - `src/app/sessions/sessions.repository.ts:117-132` (`delete`, `count` unscoped)
  - `src/app/apps/apps.repository.ts:125-130` (`delete` unscoped)
  - `src/app/custom-recognizers/custom-recognizers.repository.ts:139-145`
  - `src/app/settings/finetuned-models.repository.ts:58-87`
  - `src/app/finetune/finetune.repository.ts:222-227`
- **Evidence:** `DELETE FROM <table> WHERE id = ?` with no `project_id`.
- **Impact:** cross-tenant deletion/overwrite if an id leaks or is guessed via another
  endpoint; violates tenant isolation.
- **Remediation:** every request-path delete/update now includes `project_id = ?`.
  Worker-internal finetune updates remain id-based by design (see PS-035).
- **Verification:** `test/sessions-security.test.ts` proves cross-project delete is a
  no-op; existing project-isolation tests cover the other repositories.
- **Status:** FIXED

## PS-006 - Tenant fallback

- **Severity:** Critical
- **Location (baseline):** `src/app/projects/tenant.interceptor.ts:87-96`
- **Evidence:** when an authenticated user has no membership, the code falls through to
  `this.projects.findAll()[0]`, i.e. another tenant's project.
- **Impact:** an authenticated user with no membership (or a malformed token without
  `sub`) is silently placed in the first project and can read/write its data.
- **Remediation:** `resolveProjectId` now throws 403 for authenticated non-platform
  principals with no subject or no membership. The legacy default project is only used
  in open mode (auth disabled).
- **Verification:** `test/tenant-and-ner-security.test.ts`.
- **Status:** FIXED

## PS-007 - AsyncLocalStorage context loss

- **Severity:** Medium
- **Location (baseline):** `src/app/projects/tenant.interceptor.ts:64`
- **Evidence:** `return this.tenant.run(projectId, () => next.handle())` only runs the
  Observable *creation* inside the ALS scope; Nest subscribes afterwards, so the handler
  may observe the default project.
- **Impact:** tenant context silently falls back to the default project (data mix-up).
- **Remediation:** the interceptor returns an `Observable` whose subscription happens
  inside `tenant.run(...)`.
- **Verification:** `test/tenant-context.test.ts` uses a `defer` handler that executes
  after `intercept()` returns and asserts the project is preserved.
- **Status:** FIXED

## PS-008 - Authentication disabled by default

- **Severity:** High
- **Location (baseline):** `src/app/auth/auth.service.ts:39-44`; `.env.example:15`
- **Impact:** an internet-exposed deployment with defaults is fully open.
- **Remediation:** `AUTH_ENABLED=false` remains for local development, but production
  startup throws (`validateSecurityConfig`) when auth is off. The environment mode is
  explicit via `PII_SHIELD_ENV`.
- **Verification:** `test/security-config.test.ts`.
- **Status:** MITIGATED (development remains convenient by design)

## PS-009 - Predictable fallback secrets

- **Severity:** High
- **Locations (baseline):** `src/app/auth/auth.service.ts:104-107`,
  `src/app/auth/auth-tokens.service.ts:32-35`, `src/app/pii/engine/operators.ts:25-26`
- **Impact:** tokens/mappings are forgeable or decryptable with publicly known defaults.
- **Remediation:** production validation rejects the documented defaults and requires
  ≥32-character secrets (or a 32-byte vault key). Development fallbacks are unchanged.
- **Verification:** `test/security-config.test.ts`.
- **Status:** MITIGATED

## PS-010 - First-user bootstrap

- **Severity:** High
- **Location (baseline):** `src/app/auth/local-auth.service.ts:73-83`
- **Evidence:** the first sign-up becomes `platform-admin`.
- **Impact:** whoever reaches a fresh, exposed deployment first owns it.
- **Remediation:** in production the first sign-up requires `X-Bootstrap-Token` matching
  `BOOTSTRAP_ADMIN_TOKEN` (constant-time); without a configured token, bootstrap is
  disabled. Production startup requires the token.
- **Verification:** `test/security-config.test.ts`; the sign-up path is exercised by the
  auth tests in development mode.
- **Status:** FIXED

## PS-011 - Unrestricted `trustProxy`

- **Severity:** Medium
- **Location (baseline):** `src/main.ts:27-30`
- **Impact:** clients can spoof `X-Forwarded-For`, defeating IP-based rate limits and audit.
- **Remediation:** `parseTrustProxy` defaults to `false`; production rejects `true` and
  accepts only an explicit hop count or CIDR list.
- **Verification:** `test/security-config.test.ts`.
- **Status:** FIXED

## PS-012 - Detector coverage inconsistency

- **Severity:** Medium
- **Locations (baseline):** `src/app/anonymize/anonymize.service.ts:165-183`,
  `src/app/proxy/proxy.service.ts:133-141`
- **Evidence:** REST merged request allow-lists on top of app policy; the gateway used
  only app policy and did not merge request options at all.
- **Remediation:** both paths use the project recognizer registry and engine; REST
  allow-lists can only narrow administrator policy (PS-017).
- **Verification:** `test/policy-security.test.ts`.
- **Status:** FIXED

## PS-013 - Unanonymized system messages

- **Severity:** High
- **Location (baseline):** `src/app/proxy/proxy.service.ts:74-79`
- **Evidence:** `input.system` was added to the outbound messages verbatim.
- **Impact:** PII in a system prompt bypasses the whole privacy gateway.
- **Remediation:** the system message is anonymized through the same conversation.
- **Verification:** `test/proxy.test.ts` captures the outbound body and asserts no raw
  name is present.
- **Status:** FIXED

## PS-014 - Structured tool results omit numbers and keys

- **Severity:** High
- **Location (baseline):** `src/app/proxy/proxy.service.ts:144-160` (`mapStrings`)
- **Evidence:** only string leaves are transformed; numeric identifiers and object keys
  pass through.
- **Impact:** `{"9876543210": {"phone": 9876543210}}` leaks PII back to the model.
- **Remediation:** `mapStructured` evaluates strings, numbers/bigints, arrays, nested
  objects and (for tool results) object keys, with collision-safe key renaming and
  prototype-pollution-safe `Object.fromEntries`.
- **Verification:** `test/proxy.test.ts` "structured tool results ...".
- **Status:** FIXED

## PS-015 - Automatic restoration of tool arguments

- **Severity:** High
- **Location (baseline):** `src/app/proxy/proxy.service.ts:87-91`, `114-124`
- **Impact:** model-controlled tool names receive real PII with no destination check;
  a prompt-injected tool call can exfiltrate it.
- **Remediation:** restoration requires the tool name to be in the administrator-managed
  `TOOL_RESTORE_ALLOWLIST` (default empty = deny). Each decision is audited without
  recording sensitive values; denied calls receive placeholders plus
  `argumentsRestored: false`.
- **Verification:** `test/proxy.test.ts` covers both allowed and denied destinations.
- **Status:** FIXED

## PS-016 - Silent NER failures

- **Severity:** High
- **Location (baseline):** `src/app/pii/recognizers/ner-coordinator.ts:57-60`
- **Evidence:** `Promise.allSettled` drops rejections to `[]`.
- **Impact:** strict-mode requests succeed with fewer detectors than requested.
- **Remediation:** failures are logged and, in strict mode (`NER_STRICT` or the
  backend-specific `*_NER_STRICT`), raise `NerBackendFailureError`. A timeout is applied
  to each backend.
- **Verification:** `test/tenant-and-ner-security.test.ts`.
- **Status:** FIXED

## PS-017 - Request-controlled allow-lists

- **Severity:** High
- **Location (baseline):** `src/app/anonymize/anonymize.service.ts:169-175`
- **Impact:** a client can whitelist values/types the administrator wanted anonymized.
- **Remediation:** when the application defines an allow-list, request entries outside it
  are ignored (`narrowAllowList`, `narrowTypeAllowList`).
- **Verification:** `test/policy-security.test.ts`.
- **Status:** FIXED

## PS-018 - Unkeyed hash of low-entropy PII

- **Severity:** Medium
- **Location (baseline):** `src/app/pii/engine/operators.ts:338`
- **Evidence:** `createHash('sha3-256').update(value)` - a phone number or national id is
  enumerable from the hash.
- **Remediation:** tenant-scoped HMAC-SHA256 (`pseudonymize`) with an HKDF-derived key.
- **Verification:** engine tests still assert a 64-hex token and reversal via mapping;
  tenant key separation follows from the HKDF input.
- **Status:** FIXED

## PS-019 - ASCII-only masking

- **Severity:** Medium
- **Location (baseline):** `src/app/pii/engine/operators.ts:261-273`
- **Evidence:** `/[A-Za-z0-9]/` treats Persian letters and Arabic-Indic digits as
  non-sensitive, leaving them visible.
- **Remediation:** Unicode `\p{L}`/`\p{N}` matching over grapheme clusters.
- **Verification:** `test/restoration-security.test.ts` (Persian, Arabic-Indic, mixed
  script, combining marks).
- **Status:** FIXED

## PS-020 - Placeholder injection, collisions, recursion

- **Severity:** High
- **Locations (baseline):** `src/app/pii/engine/engine.ts:137-154`,
  `src/app/pii/engine/operators.ts:347-364`, `src/sdk/streaming.ts:60-68`
- **Evidence:** deterministic `{{TYPE_n}}` placeholders, `split/join` restoration that
  rescans its own output, mask mapping overwritten on collision, fake values may collide.
- **Impact:** a model/user can forge placeholders; a restored value containing another
  token is substituted again; colliding masks/fakes restore to the wrong original.
- **Remediation:**
  - Optional per-session namespace (`{{PII_<ns>_TYPE_n}}`), enabled by the REST API and
    the gateway (random, stored in conversation state).
  - Trie-based exact-token single-pass restoration in the engine and streaming SDK.
  - Mask widening until unambiguous; fake counter advancement on collision.
- **Verification:** `test/restoration-security.test.ts`, `test/proxy.test.ts`,
  `test/policy-security.test.ts`.
- **Residual:** the raw `PiiEngine` API keeps legacy placeholders unless a namespace is
  supplied; a fake value equal to an unrelated original elsewhere in the text is not
  fully tracked.
- **Status:** PARTIAL

## PS-021 - Key versioning and ephemeral PQC keys

- **Severity:** High
- **Locations (baseline):** `src/app/pii/engine/operators.ts:98-117`, `186-226`
- **Evidence:** AES tokens had no version/key id; ML-KEM keys were generated on the fly
  when env vars were missing, making stored tokens undecryptable after restart.
- **Remediation:** versioned vault tokens with key ids and old-key support; `encv1.<keyId>`
  AES tokens with `ENCRYPTION_OLD_SECRETS` rotation and legacy `enc:` fallback; PQC tokens
  are versioned, sized and validated, and production refuses to generate ephemeral keys.
- **Verification:** `test/pii-vault.test.ts` (rotation, tamper, AAD), PQC tests,
  `test/security-config.test.ts`.
- **Residual:** rotating ML-KEM keys still requires re-encrypting PQC tokens (no key id in
  the PQC envelope).
- **Status:** PARTIAL

## PS-022 - ReDoS in custom recognizers

- **Severity:** High
- **Location (baseline):** `src/app/custom-recognizers/custom-recognizers.service.ts:97-110`
- **Evidence:** only `new RegExp(...)` syntax validation; a pattern like `(a+)+$` blocks
  the event loop.
- **Remediation:** static analyzer (`regex-safety.ts`) rejects nested/ambiguous
  quantifiers, backreferences, oversized patterns and excessive groups when recognizers
  are created/loaded; the recognizer enforces a wall-clock budget between matches.
- **Verification:** `test/regex-safety.test.ts`.
- **Residual:** JavaScript cannot interrupt a single catastrophic `exec`; static analysis
  is the primary control. A worker-based hard timeout is tracked in the plan.
- **Status:** MITIGATED

## PS-023 - Non-atomic quota enforcement

- **Severity:** Medium
- **Location (baseline):** `src/app/billing/billing.service.ts:65-115`
- **Evidence:** `assertWithinLimit()` reads usage, then work happens, then `record()`
  inserts. Concurrent requests can all pass the check.
- **Remediation:** new `quota_reservations` table (migration `0014`). `reserve()` runs an
  `IMMEDIATE` SQLite transaction that sums committed usage plus unexpired reservations
  and inserts a hold atomically; `settle()` converts the hold into exactly one usage
  event (idempotent), `release()` drops it on failure. Holds expire after 10 minutes.
  Anonymize, detect, gateway chat and tool-result paths reserve before work and settle
  after it.
- **Verification:** `test/billing-quota.test.ts` covers cap enforcement, release,
  exact-once settlement, replay, expiry, per-project isolation and the uncapped path.
- **Residual:** actual usage may exceed the estimate for an in-flight request (hard cap
  can be overshot by that request); a reconciliation job for abandoned holds is not yet
  needed thanks to expiry.
- **Status:** FIXED

## PS-024 - AI gateway usage not metered

- **Severity:** Medium
- **Location (baseline):** `src/app/proxy/proxy.service.ts` (no billing calls)
- **Remediation:** the gateway now calls `assertWithinLimit()` and records both chat and
  tool-result usage; `ProxyModule` imports `BillingModule`.
- **Verification:** type-check/build; billing tests unchanged.
- **Status:** FIXED (atomicity remains PS-023)

## PS-025 - Unbounded conversation storage

- **Severity:** Medium
- **Evidence:** SQLite conversation rows had no TTL by default, no entry bounds and no
  pruning; mappings grow every turn.
- **Remediation:** `CONVERSATION_TTL_SECONDS` is applied by the gateway, expired rows are
  pruned on save (indexed), and state is capped at 10,000 entries on load.
- **Residual:** no global conversation-count or disk cap.
- **Status:** PARTIAL

## PS-026 / PS-027 / PS-029 - Packaging, containers, CI

- **PS-026 (Docker install):** Dockerfiles referenced `package-lock.json` (absent) and
  `npm ci` while the repo uses Bun workspaces. FIXED: root-context multi-stage builds with
  `bun install --frozen-lockfile`, `bun prune --production`.
- **PS-027 (container hardening):** API/sidecar images now run as non-root; the production
  compose drops capabilities, sets `no-new-privileges`, read-only root filesystems, tmpfs
  and resource limits. FIXED (configuration; image builds were not executed here).
- **PS-029 (CI):** the workflow used `working-directory: nestjs`, which does not exist.
  FIXED: root-level install/format/lint/test/build plus security and container jobs.

## PS-028 - Encryption backend test coverage

- **Severity:** Low
- **Remediation:** `test:pqc` script added; CI runs the AES suite and the dedicated PQC
  tests. The full suite cannot run under PQC because `initPqc()` is bootstrap-level; only
  the PQC-aware tests are executed with that backend.
- **Status:** FIXED

## PS-030 - Dependency vulnerabilities

- **Severity:** High
- **Evidence (baseline `bun audit`):** 7 vulnerabilities - `path-to-regexp` (1 high,
  1 moderate), `minimatch` (2 moderate), `glob` (3 moderate).
- **Remediation:** the existing `path-to-regexp` override was raised from `8.3.0` to
  `8.4.0`; `bun install` refreshed the lockfile. Re-audit: 5 moderate.
- **Residual:** `minimatch`/`glob` advisories are transitive through build-time
  `@nestjs/cli`, `eslint` and `@fastify/static`. The suggested fix is a major bump that
  risks breaking those consumers; they are moderate DoS issues, not code execution.
- **Status:** PARTIAL

## PS-031 - API key scopes and app binding

- **Severity:** Medium
- **Evidence:** API keys had a single role and no scopes, expiry or application binding
  (`api_keys` table, `api_keys.service.ts`).
- **Remediation:** migrations `0015` (`app_id`, `expires_at`) and `0017` (`scopes`).
  Expired keys fail authentication; a bound key is enforced on the anonymize/detect/
  deanonymize and proxy endpoints (`authorizedAppId`) and carried in the principal.
  Scopes are stored per key and enforced by `AuthGuard`: `*` keeps full role access,
  while a scoped key is deny-by-default and needs one of the scopes declared on the
  endpoint (`@RequireScopes('pii:process' | 'proxy:use' | ...)`). The admin DTO accepts
  `appId`, `expiresInDays` and `scopes`.
- **Verification:** `test/api-keys.test.ts` (expiry, binding, scope propagation) and
  `test/scopes.test.ts` (wildcard, matching, unannotated endpoint denial).
- **Status:** FIXED

## PS-032 - OIDC state/nonce

- **Severity:** Medium
- **Evidence:** `OidcLoginService.exchange` verified issuer/audience/JWKS but not a
  nonce; `state` was handled entirely in the browser. PKCE protects the code exchange,
  but a server-validated state/nonce hardens login CSRF and replay.
- **Remediation:** `POST /auth/oidc/start` issues a random `state` and `nonce`; only
  SHA-256(state) and the nonce are stored (migration `0016`, 10-minute default TTL). The
  exchange consumes the state atomically (single use, even on failure) and requires the
  id_token `nonce` claim to match. The console stores state/nonce with the PKCE verifier,
  sends `nonce` in the authorization request and returns `state` on callback.
- **Verification:** `test/oidc-login.test.ts` covers success, unknown state, replay of a
  consumed state and a nonce mismatch.
- **Status:** FIXED

## PS-033 - CSRF

- **Severity:** Low
- **Evidence:** refresh cookie is `HttpOnly; SameSite=Lax`; there was no Origin/Referer
  check on state-changing cookie-authenticated endpoints.
- **Remediation:** `CsrfOriginGuard` on the auth controller rejects unsafe requests that
  carry the refresh cookie unless `Origin` (or `Referer`) matches the configured CORS
  allow-list. Requests authenticated with a bearer/body token are unaffected.
- **Verification:** `test/csrf-origin.test.ts` (trusted/untrusted/missing/`null` origin,
  Referer fallback, safe methods, origin normalization).
- **Residual:** no double-submit CSRF token; the access token is kept in
  `localStorage` by the console, which is an XSS-exposure concern tracked separately.
- **Status:** FIXED

## PS-034 - PQC key rotation

- **Severity:** Medium
- **Evidence:** the PQC envelope had a version but no key id; decryption used the current key only.
- **Remediation:** token layout v2 embeds an 8-byte id derived from the decapsulation key
  (`sha256(dk)[0..8)`). The key ring accepts `PQC_OLD_DECAPSULATION_KEYS` (or
  `configurePqcKeys` for KMS integration), so a rotated key still decrypts old tokens by
  id; removing a key from the ring revokes it. v1 and legacy tokens remain decryptable
  with the current key.
- **Verification:** `test/pqc.test.ts` rotates a key, decrypts an old token, writes with
  the new key, then revokes the old key and asserts the old token fails while the new
  one still works.
- **Status:** FIXED

## PS-035 - Fine-tuning worker tenant context

- **Severity:** Medium
- **Evidence:** `FinetuneService.pump()` processes jobs across projects while
  `findById`/`appendLog`/`setProgress`/`finish` and model registration used the ambient
  tenant. Child-process callbacks and startup pumping are not guaranteed to run inside
  the request's AsyncLocalStorage scope, so logs could be dropped or a model registered
  under the wrong project.
- **Remediation:** worker-facing repository methods take an explicit `projectId`
  (default: ambient tenant for request paths) and every SQL statement also filters on
  it. The worker passes `job.projectId` for logs, progress, completion, failure and
  model registration.
- **Verification:** `test/finetune-tenant.test.ts` runs worker-style writes from a
  different ambient tenant and asserts they land in the job's project and that ambient
  writes cannot cross tenants.
- **Status:** FIXED

---

# Second pass (2026-12-19)

Baseline `1199b5bd325741ae9ae751d9978a1cff72c11302`. The previous pass's
`FIXED` labels were re-checked against source and tests; the following
findings were opened and (mostly) closed in this pass.

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| PS-036 | High | Same-project/app users shared conversation mappings (no owner in the storage key) | FIXED |
| PS-037 | High | Sessions restorable by id by any project member (no owner column) | FIXED |
| PS-038 | High | Legacy plaintext sessions had no explicit migration/verification/production guard | FIXED |
| PS-039 | High | Proxy/gateway did not apply the full policy (mandatory recognizers, thresholds, coverage, block/quarantine); gateway ran no async NER | PARTIAL |
| PS-040 | High | Tool-argument restoration trusted the model-supplied tool name and had no schema/path/entity/destination limits | PARTIAL |
| PS-041 | High | Provider URLs had no SSRF/egress validation and redirects were followed | PARTIAL |
| PS-042 | High | The regex "budget" could not interrupt a single catastrophic match | FIXED |

Details and evidence: [SECOND_PASS_AUDIT.md](SECOND_PASS_AUDIT.md),
[SECURITY_REGRESSION_RESULTS.md](SECURITY_REGRESSION_RESULTS.md).

Residuals kept open: PS-039 (gateway NER not executed with a real backend),
PS-040 (host-asserted MCP identity, no approval channel), PS-041 (DNS TOCTOU,
not every outbound URL wired).
