# PII Shield

Privacy layer for AI applications. It detects personal data, replaces it with reversible placeholders (or hashes, encrypted tokens, masked values or fake data), and restores the originals when the model answers - so sensitive values never reach the LLM, the logs or a third party.

Ships as a REST API, a React admin console and an embeddable TypeScript SDK.

## Features

- **Detection**: regex recognizers with checksums (cards, IBAN, national IDs, Sheba, Aadhaar, PAN, UPI, phones, emails, addresses, secrets...), statistical NER (`compromise`, Transformers.js/ONNX, Presidio sidecar, optional LLM), locale rules via `privacy-redact`, and runtime-managed custom recognizers.
- **Regional packs**: India, US, Europe and Iran identifiers (`IR_NATIONAL_ID`, `IR_SHEBA`, ...), selected per deployment.
- **Anonymization strategies**: `replace` (numbered, reversible), `hash` (SHA3-256), `encrypt` (AES-256-GCM or ML-KEM-768 + AES-GCM), `fake`, `mask`.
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
│   ├── server/api/       NestJS API (Fastify, SQLite)
│   ├── web/              React admin console (Vite, Tailwind, shadcn-style UI)
│   ├── sidecar/          Presidio NER sidecar + fine-tuning worker (Python)
│   ├── tests-e2e/        Playwright end-to-end tests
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

Open http://localhost:5173. With `AUTH_ENABLED=false` (default) the console runs in open mode; with auth enabled, the first sign-up at `/sign-in` becomes the platform admin.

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

API settings live in `packages/server/api/.env` (see `.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | HTTP port |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed browser origins |
| `DATABASE_PATH` | `data/pii-shield.db` | SQLite database |
| `SESSION_TTL_SECONDS` | `86400` | Anonymization session lifetime |
| `AUTH_ENABLED` | `false` | Require authentication |
| `AUTH_JWT_SECRET` | dev value | Access-token signing secret |
| `API_KEY_USER` / `API_KEY_ADMIN` / `API_KEY_PLATFORM_ADMIN` | dev values | Seeded API keys |
| `OIDC_ISSUER_URL` / `OIDC_AUDIENCE` / `OIDC_CLIENT_ID` | - | OIDC validation and SSO sign-in |
| `ENCRYPTION_SECRET` | dev value | Key material for the `encrypt` strategy |
| `ENCRYPTION_BACKEND` | `pqc` | `pqc` or `aes` |
| `PII_SHIELD_EDITION` | `ce` | Edition |
| `LLM_BASE_URL` / `LLM_MODEL` / `LLM_API_KEY` | local Ollama | LLM NER and the secure gateway |
| `SMTP_HOST` / `SMTP_FROM` / `WEB_URL` | - | Invitation and password-reset emails |
| `OTEL_ENABLED` / `OTEL_EXPORTER_OTLP_ENDPOINT` | `false` | Observability |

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
| GET/POST | `/users`, `/api-keys` | Identity management |
| GET/POST | `/auth/*` | Sign-in, refresh, password reset, OIDC |
| GET/POST | `/platform`, `/retention`, `/audit-log` | Platform settings, retention, audit |

## SDK

The embedding library lives in `packages/server/api/src/sdk`: `PiiMiddleware`, `ConversationAnonymizer`, `StreamingDeanonymizer`, `BatchProcessor`, `AnonymizationPolicy`, session stores (`InMemory`, `Sqlite`), value codecs and mapping stores.

## Testing

```bash
bun run lint        # tsc --noEmit per workspace
bun run lint:eslint # ESLint
bun run test        # API tests (node:test via tsx)
bun run test:e2e    # Playwright against a running stack
bun run build
```

## Docker

```bash
docker compose up --build
# API → http://localhost:8000, console → http://localhost:5173
```

Optional profiles: `observability` (Grafana LGTM on :3000) and `presidio` (NER sidecar on :5002).

## License

MIT (see `LICENSE`). The vendored `privacy-redact` package keeps its Apache-2.0 license.
