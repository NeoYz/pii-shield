# PII Shield

Privacy layer for AI applications. It detects personal data, replaces it with reversible placeholders (or hashes, encrypted tokens, masked values or fake data), and restores the originals when the model answers - so sensitive values never reach the LLM, the logs or a third party.

Ships as a REST API, a React admin console and an embeddable TypeScript SDK.

## Features

- **Detection**: regex recognizers with checksums (cards, IBAN, national IDs, Sheba, Aadhaar, PAN, UPI, phones, emails, addresses, secrets...), statistical NER (`compromise`, Transformers.js/ONNX, Presidio sidecar, optional LLM), locale rules via `privacy-redact`, and runtime-managed custom recognizers.
- **Regional packs**: India, US, Europe and Iran identifiers (`IR_NATIONAL_ID`, `IR_SHEBA`, ...), selected per deployment.
- **Anonymization strategies**: `replace` (numbered, reversible, optionally namespaced), `hash` (tenant-scoped HMAC-SHA256 pseudonym), `encrypt` (AES-256-GCM with key ids, or ML-KEM-768 + AES-GCM), `fake`, `mask` (Unicode-aware).
- **Per-application policy**: per-entity strategy, allow-lists (terms, entity types, keyword values) and NER backend selection.
- **Platform**: multi-tenant projects, users and roles (`user` / `admin` / `platform-admin`), API keys, OIDC sign-in, cookie-based refresh, editions (`ce` / `ee` / `cloud`) and white-labeling.
- **Billing**: token metering per request, plans with included quota, editable pricing, hard monthly limits.
- **Secure LLM gateway**: anonymize a prompt, call the model, restore the answer, and re-hydrate tool-call arguments (MCP-ready) while re-anonymizing tool results.
- **Admin console**: playground, applications, recognizers, fine-tuning, billing, users, projects, audit log, settings - bilingual (English / Persian, RTL).
- **File review**: redact faces, barcodes and text in images/PDFs locally; OCR with Persian support.
- **Fine-tuning**: queue NER training jobs on labelled JSONL and register the result as the active model.
- **Observability**: OpenTelemetry traces/metrics over OTLP, Grafana dashboard and collector config.

## Layout

```
pii-shield/
├── packages/
│   ├── core/             Framework-independent PII engine + tenant context (@pii-shield/core)
│   ├── sdk/              Embeddable SDK: conversation stores, codecs, streaming (@pii-shield/sdk)
│   ├── server/api/       NestJS API (Fastify, SQLite; PostgreSQL for shared conversation state)
│   ├── web/              React admin console (Vite, Tailwind, shadcn-style UI)
│   ├── sidecar/          Presidio NER sidecar + fine-tuning worker (Python)
│   ├── tests-e2e/        Playwright end-to-end tests
│   ├── tests-sdk/        Official OpenAI SDK integration tests (TS + Python)
│   └── vendor/           Vendored privacy-redact (Apache-2.0) with locale packs
├── observability/        Grafana dashboard + OTel collector config
├── docker-compose.yml
└── package.json          bun workspaces + turbo
```

## Quick start

Requires **Node 22+** and **bun**.

```bash
bun install
bun run dev            # API on :8000 and console on :5173
# or separately
bun run serve:backend
bun run serve:frontend
```

Open http://localhost:5173. With `AUTH_ENABLED=false` (default) the console runs in open mode; in development with auth enabled, the first sign-up at `/sign-in` becomes the platform admin. Production requires `BOOTSTRAP_ADMIN_TOKEN` (see [docs/CONFIGURATION.md](docs/CONFIGURATION.md)).

## Editions

`PII_SHIELD_EDITION` selects the edition at request time (`ce` default, `ee`, `cloud`):

```bash
PII_SHIELD_EDITION=ce bun run dev
PII_SHIELD_EDITION=ee bun run dev
PII_SHIELD_EDITION=cloud bun run dev
```

| Edition | Appearance | Plans |
| --- | --- | --- |
| `ce` | always default (changes return 402) | billing visible, plan changes return 402 |
| `ee` | custom only when `plan.customAppearanceEnabled` | platform admins manage |
| `cloud` | platform branding always applies | platform admins manage |

## Configuration

API settings live in `packages/server/api/.env` (see `.env.example`). Development
defaults are convenient; `PII_SHIELD_ENV=production` enables fail-closed validation:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | HTTP port |
| `PII_SHIELD_ENV` | `development` | `development`, `test` or `production` |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed browser origins |
| `TRUST_PROXY` | `false` | Proxy hops/CIDRs trusted for `X-Forwarded-*` |
| `DATABASE_PATH` | `data/pii-shield.db` | SQLite database |
| `SESSION_TTL_SECONDS` | `86400` | Anonymization session lifetime |
| `AUTH_ENABLED` | `false` (dev) | Require authentication (must be true in production) |
| `AUTH_JWT_SECRET` | dev value | Access-token signing secret |
| `BOOTSTRAP_ADMIN_TOKEN` | - | One-time token to create the first account |
| `API_KEY_USER` / `API_KEY_ADMIN` / `API_KEY_PLATFORM_ADMIN` | dev values | Seeded API keys |
| `OIDC_ISSUER_URL` / `OIDC_AUDIENCE` / `OIDC_CLIENT_ID` | - | OIDC validation and SSO sign-in |
| `PII_VAULT_KEY` | derived in dev | 32-byte base64 key encrypting PII at rest |
| `PII_VAULT_OLD_KEYS` | - | Previous keys during rotation |
| `ENCRYPTION_SECRET` | dev value | Key material for the `encrypt` strategy |
| `ENCRYPTION_OLD_SECRETS` | - | Previous secrets for legacy token decryption |
| `ENCRYPTION_BACKEND` | `pqc` | `pqc` or `aes` |
| `PQC_ENCAPSULATION_KEY` / `PQC_DECAPSULATION_KEY` | - | Persistent ML-KEM-768 keys |
| `TOOL_RESTORE_ALLOWLIST` | empty | Tools allowed to receive restored arguments |
| `PII_SHIELD_EDITION` | `ce` | Edition |
| `LLM_BASE_URL` / `LLM_MODEL` / `LLM_API_KEY` | local Ollama | LLM NER and the secure gateway |
| `SMTP_HOST` / `SMTP_FROM` / `WEB_URL` | - | Invitation and password-reset emails |
| `OTEL_ENABLED` / `OTEL_EXPORTER_OTLP_ENDPOINT` | `false` | Observability |

Full reference: [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

## API

Interactive docs: `GET /docs` (OpenAPI JSON at `/docs/json`). Main routes:

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/anonymize_unique` | Detect, anonymize and create a session |
| POST | `/deanonymize` | Restore PII from a session |
| POST | `/detect` | Detection only |
| GET/POST | `/apps`, `/apps/:id` | Application registry and per-entity policy |
| GET/POST | `/recognizers`, `/custom-recognizers` | Runtime recognizer management |
| GET | `/supported-entities`, `/ner-backends`, `/ner-models` | Engine inventory |
| GET/POST | `/projects` | Tenants and members |
| GET/POST | `/billing`, `/billing/subscription` | Usage, plans and quota |
| POST | `/proxy/chat`, `/proxy/tool-result` | Secure LLM gateway |
| POST | `/v1/chat/completions` | OpenAI-compatible privacy gateway (JSON + SSE) |
| GET | `/v1/models` | Models available through the gateway |
| GET/POST | `/users`, `/api-keys` | Identity management |
| GET/POST | `/auth/*` | Sign-in, refresh, password reset, OIDC |
| GET/POST | `/platform`, `/retention`, `/audit-log` | Platform settings, retention, audit |
| GET/POST | `/policies/:scopeType/:scopeId` | Versioned policy management, simulation |

## SDK

The embedding library lives in `packages/sdk` (`@pii-shield/sdk`): `PiiMiddleware`, `ConversationAnonymizer`, `StreamingDeanonymizer`, `BatchProcessor`, `AnonymizationPolicy`, session stores (`InMemory`, `Sqlite`, `Postgres`), value codecs and mapping stores. The framework-independent engine is `packages/core` (`@pii-shield/core`).

## Testing

```bash
bun run lint        # tsc --noEmit per workspace
bun run lint:eslint # ESLint
bun run test        # API tests (node:test via tsx, AES backend)
bun run test:pqc    # PQC backend tests
bun run test:e2e    # Playwright against a running stack
cd packages/tests-sdk && bash run-e2e.sh  # OpenAI SDKs -> gateway -> controlled upstream
bun run build
```

## Docker

```bash
# development stack (auth off, defaults)
docker compose up --build
# API → http://localhost:8000, console → http://localhost:5173

# hardened single-instance deployment (requires secrets, see docs/CONFIGURATION.md)
docker compose -f docker-compose.production.yml up -d --build
```

Optional profiles: `observability` (Grafana LGTM on :3000) and `presidio` (NER sidecar on :5002).
Local NER (in-process ONNX) is enabled with the override file:
`docker compose -f docker-compose.yml -f docker-compose.ner.yml up --build`.

## Security

- Reversible PII is encrypted at rest (AES-256-GCM, per-tenant keys, AAD-bound,
  versioned tokens with rotation).
- Multi-tenant reads/writes are project-scoped; there is no implicit tenant fallback.
- Production refuses to start with authentication disabled, default secrets,
  ephemeral PQC keys, unbounded retention, open proxy trust or insecure CORS/cookies.
- Tool-call arguments are restored only for allow-listed destinations.
- Custom regex recognizers are statically screened for ReDoS and run under a budget.

Reports and design documents live in [docs/audit](docs/audit) and [docs/adr](docs/adr).
Security issues: please report privately to the maintainers rather than in a public issue.

## License

MIT (see `LICENSE`). The vendored `privacy-redact` package keeps its Apache-2.0 license.
