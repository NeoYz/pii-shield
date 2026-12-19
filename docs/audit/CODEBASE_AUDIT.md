# Codebase Audit

- **Repository:** `pii-shield-ts` (`https://github.com/NeoYz/pii-shield`)
- **Baseline commit:** `e526fe18f6d857c0fd4a108f3be598f5caf10c0f` ("Initial commit")
- **Audit date:** 2026-12-18
- **Working tree at audit start:** clean, `master` in sync with `origin/master`
- **Tracked files:** 332

## 1. Stack and layout

| Area | Technology | Location |
| --- | --- | --- |
| API | NestJS 11 on Fastify 5, TypeScript (CommonJS) | `packages/server/api` |
| Core engine | Framework-independent TypeScript (`@pii-shield/core`) | `packages/core` |
| Admin console | React 19, Vite, Tailwind, shadcn-style components | `packages/web` |
| NER / fine-tuning sidecar | Python 3.12, FastAPI/uvicorn, spaCy/Stanza/Transformers | `packages/sidecar` |
| SDK | TypeScript, embedded workspace `@pii-shield/sdk` | `packages/sdk` |
| Vendored detection library | privacy-redact (Apache-2.0) | `packages/vendor/privacy-redact` |
| E2E | Playwright | `packages/tests-e2e` |
| Monorepo | Bun 1.3.14 workspaces + Turborepo | root |
| Persistence | SQLite (`better-sqlite3`) | API and SDK stores |
| Telemetry | OpenTelemetry SDK + OTLP/HTTP | `packages/server/api/src/app/telemetry` |

`bun install --frozen-lockfile` is the reproducible install path; `bun.lock` is the only
lockfile in the repository.

## 2. Architectural boundaries

```
HTTP (NestJS/Fastify)
  AuthGuard (global, default-deny)  TenantInterceptor (AsyncLocalStorage)
  ├─ anonymize   → PII engine + NER coordinator → SessionsRepository (SQLite)
  ├─ proxy       → PII engine + SDK conversation store → LLM gateway
  ├─ apps / recognizers / custom-recognizers / projects / users / api-keys
  ├─ billing / platform / settings / retention / audit / finetune
  └─ system      → health, stats, NER inventory

SDK (framework independent)
  PiiMiddleware → ConversationAnonymizer → SessionStore (memory | SQLite)
                 → StreamingDeanonymizer

PII engine (pure TypeScript)
  recognizers (regex + compromise NER) → pipeline (allow-lists, merges,
  overlap resolution) → operators (replace/hash/encrypt/fake/mask)
```

Dependency direction is clean: `@pii-shield/core` (engine, tenant context) depends
only on Node built-ins, `compromise`, `js-yaml` and `@noble/post-quantum`;
`@pii-shield/sdk` depends on core plus its storage drivers; the API depends on both;
infrastructure (SQLite, NestJS) sits at the edges. The migration shims were removed,
so the API imports the workspace packages directly.

## 3. Data flows that handle original PII

| Flow | Original PII path | Notes |
| --- | --- | --- |
| `POST /anonymize_unique` | body → engine → session row | Previously stored original text and reversible mappings in clear text |
| `POST /deanonymize` | session mapping → response | Project-scoped lookup; app binding was not checked |
| `POST /detect` | body → recognizers/NER | NER may call an external LLM if enabled |
| `POST /proxy/chat` | body/system → conversation store → LLM | Conversation state was stored unencrypted without a codec; system messages bypassed anonymization |
| `POST /proxy/tool-result` | tool JSON → conversation store | Only string leaves were anonymized (keys/numbers skipped) |
| SDK `PiiMiddleware` | caller text → session store | SQLite store accepted plaintext |
| Fine-tuning | dataset files → Python worker | Training data is customer-supplied; not tenant-isolated in the worker |
| File review (web) | browser-only OCR/redaction | Documents stay in the browser by design |
| Telemetry | spans/metrics | No raw prompt/PII attributes were observed, but exception data is not systematically redacted |

## 4. Baseline verification (before changes)

| Check | Command | Result |
| --- | --- | --- |
| Unit/integration tests | `ENCRYPTION_BACKEND=aes tsx --test test/*.test.ts` | **126 passed, 0 failed** |
| Type check (API) | `tsc --noEmit` | passed |
| Type check (web) | `tsc --noEmit` | passed |
| ESLint | `eslint .` | passed with 2 pre-existing `no-explicit-any` warnings (`ner.ts:55`, `transformers-ner.ts:89`) |
| Prettier | `prettier --check .` | passed |
| Build | `turbo run build` | passed (API + web) |
| Dependency audit | `bun audit` | **7 vulnerabilities** (1 high, 6 moderate) |
| E2E | `playwright test` | not run in this environment (needs Chrome + a running stack) |
| Docker build | `docker build` | not run in this environment (no Docker daemon) |

No pre-existing test failures had to be separated from new ones: the baseline was green.

## 5. Completeness and quality assessment

**Complete and well-structured**

- The detection engine and its pipeline stages (allow-lists, overlap resolution, address
  merging, person heuristics) are substantial and tested.
- Regional recognizers (India, Iran), Persian normalization and RTL UI support exist.
- Auth has JWT verification with issuer/audience/algorithm pinning, Argon2id passwords,
  refresh-token rotation, cookie handling and OIDC discovery.
- The admin console covers the main operational surfaces.

**Incomplete or weak at baseline**

- Tenant scoping was inconsistent: several repository writes/deletes keyed only by row id.
- Durable PII storage was plaintext by default (sessions, SDK SQLite store).
- The gateway restored tool arguments unconditionally and skipped system messages.
- Production safety depended on the operator remembering to set secrets; nothing failed
  closed.
- Dockerfiles referenced a non-existent `package-lock.json`; CI referenced a non-existent
  `nestjs/` directory.
- Business-logic edge cases (billing atomicity, API-key scopes, OIDC nonce) remain open
  (see `SECURITY_FINDINGS.md`).

**Duplication / coupling**

- `maskValue`, placeholder assignment and restoration logic are shared correctly, but
  `ProxyService` duplicated parts of the anonymize pipeline (now routed through the same
  registry and engine).
- The `AnonymizeService` and `ProxyService` had different allow-list semantics; they are
  now both administrator-first.
- `TenantService` is a static AsyncLocalStorage singleton used by many repositories; this
  is pragmatic but makes context propagation a cross-cutting invariant (fixed and tested).

## 6. Unsafe TypeScript and unsafe patterns observed

- `any` in NER model glue (`ner.ts:55`, `transformers-ner.ts:89`) - pre-existing warnings.
- Module-level mutable crypto state (`ENCRYPTION_KEY`, `pqcKeys`) in `operators.ts`.
- Environment read at module import time, which makes tests order-dependent.
- `safeJson` fallbacks that silently turn corrupt sensitive rows into `{}` (now paired with
  authenticated decryption, which fails closed instead of silently returning empty data).

## 7. Verification snapshot after the P0 changes

| Check | Result |
| --- | --- |
| Tests | 263 passed, 0 failed with PostgreSQL + Redis services (`TEST_POSTGRES_URL`, `TEST_REDIS_URL`); 255 passed + 8 skipped without them; 5 vendored document-verification tests |
| Benchmark | `bun run bench` - see `docs/audit/BENCHMARK_RESULTS.md` (objectives measured, not assumed) |
| Type check | passed |
| ESLint | passed (same 2 pre-existing warnings) |
| Prettier | passed |
| Build | passed |
| Dependency audit | 5 moderate (high-severity `path-to-regexp` fixed) |

Details and evidence per finding are in `SECURITY_FINDINGS.md`.
