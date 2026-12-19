# Production Configuration

The API is configured through environment variables (`.env` in the API package).
Development defaults are permissive; `PII_SHIELD_ENV=production` makes startup
**fail closed**. Every problem is reported at once, e.g.:

```
Refusing to start with insecure configuration:
- AUTH_ENABLED must be true in production.
- AUTH_JWT_SECRET must be set to a non-default secret of at least 32 characters.
...
```

## 1. Environment modes

| Mode | Selection | Behavior |
| --- | --- | --- |
| development (default) | no variables | convenient defaults, warnings logged |
| test | `PII_SHIELD_ENV=test` | same as development, intended for CI |
| production | `PII_SHIELD_ENV=production` or `NODE_ENV=production` | strict validation, no fallbacks |

## 2. Required production variables

| Variable | Requirement |
| --- | --- |
| `AUTH_ENABLED` | `true` |
| `AUTH_JWT_SECRET` | ≥32 chars, not a documented default |
| `PII_VAULT_KEY` | 32 random bytes, base64 (or a strong `ENCRYPTION_SECRET`) |
| `ENCRYPTION_BACKEND` | `pqc` (default) or `aes` |
| `PQC_ENCAPSULATION_KEY` / `PQC_DECAPSULATION_KEY` | required with `pqc`; persistent ML-KEM-768 keys |
| `SESSION_TTL_SECONDS` | `1..31536000` |
| `TRUST_PROXY` | `false`, a hop count, or a CIDR list - never `true` |
| `CORS_ORIGIN` | explicit HTTPS origin(s), no `*`, no localhost |
| `COOKIE_SECURE` | `true` |
| `BOOTSTRAP_ADMIN_TOKEN` | strong one-time token for the first account |
| `API_KEY_USER` / `API_KEY_ADMIN` / `API_KEY_PLATFORM_ADMIN` | must not be the documented defaults |

Optional hardening: `ALLOW_INSECURE_CORS`, `ALLOW_EXTERNAL_PII_PROCESSING`,
`TRUSTED_TOOLS` (preferred) or `TOOL_RESTORE_ALLOWLIST`, `NER_STRICT`,
`EGRESS_ALLOW_PRIVATE`, `EGRESS_ALLOWED_HOSTS`, `REGEX_TIME_BUDGET_MS`,
`REGEX_HARD_TIMEOUT_MS`, `REGEX_MAX_INPUT_LENGTH`, `REGEX_PROJECT_BUDGET_MS`,
`CONVERSATION_TTL_SECONDS`, `SESSION_MAX_MAPPINGS`, `SESSION_MAX_BYTES`,
`TRANSFORMERS_NER_REVISION`, `TRANSFORMERS_NER_MAX_INPUT_LENGTH`,
`TRANSFORMERS_NER_LABELS`, `LLM_STRICT_MODELS`, `GATEWAY_REQUIRE_STREAM_DONE`.

`SESSION_ALLOW_UNMIGRATED_LEGACY=true` is a maintenance-window override: the
API otherwise refuses to start in production while legacy plaintext session
rows remain (run `bun run migrate:sessions` first).

## 3. Generating keys

```bash
# Vault master key (32 bytes)
openssl rand -base64 32

# JWT secret
openssl rand -hex 48

# Bootstrap token
openssl rand -hex 32

# ML-KEM-768 key pair (persist the output; it cannot be regenerated)
bun -e "import('@noble/post-quantum/ml-kem.js').then(m => { const k = m.ml_kem768.keygen(); console.log('PQC_ENCAPSULATION_KEY=' + Buffer.from(k.publicKey).toString('base64')); console.log('PQC_DECAPSULATION_KEY=' + Buffer.from(k.secretKey).toString('base64')); })"
```

Store these in a secret manager, not in the compose file or Git. Back them up:
without the vault/JWT/PQC keys, encrypted mappings and tokens cannot be recovered.

## 4. First administrator

1. Set `BOOTSTRAP_ADMIN_TOKEN` to a random value.
2. Start the API.
3. Sign up once with `X-Bootstrap-Token: <token>` (the console sends it when prompted)
   - the first account becomes the platform admin.
4. Remove `BOOTSTRAP_ADMIN_TOKEN` from the environment and restart. Bootstrap is then
   disabled.

Without a configured token, production refuses to create the first account.

## 5. Deployment modes

```bash
# local development (auth off, defaults)
docker compose up --build

# hardened single instance
export AUTH_JWT_SECRET=... PII_VAULT_KEY=... BOOTSTRAP_ADMIN_TOKEN=...
export CORS_ORIGIN=https://console.example.com
export PQC_ENCAPSULATION_KEY=... PQC_DECAPSULATION_KEY=...
docker compose -f docker-compose.production.yml up -d --build
```

The production compose binds API and console to `127.0.0.1`; put a TLS-terminating
reverse proxy in front of them. It drops Linux capabilities, uses read-only root
filesystems and resource limits, and does not publish the NER sidecar.

## 6. Key rotation

### Vault (`PII_VAULT_KEY`)

1. Generate a new key.
2. Set `PII_VAULT_KEY=<new>` and `PII_VAULT_OLD_KEYS=<old>`.
3. Restart. New writes use the new key id; old rows still decrypt.
4. Optional: rewrite old rows by reading each session (reads re-encrypt only legacy
   plaintext, so keep the old key until retention expires rows, or run a migration job -
   tracked in the backlog).
5. Remove the old key after all old rows have expired.

### AES strategy tokens

New tokens are `encv1.<keyId>.<payload>`.

1. Set the new `ENCRYPTION_SECRET` and list the old one in `ENCRYPTION_OLD_SECRETS`.
2. Restart. Legacy `enc:` tokens are tried against every key in the ring.

### ML-KEM

Tokens carry a key id (v2 layout).

1. Generate a new ML-KEM-768 pair and set `PQC_ENCAPSULATION_KEY` /
   `PQC_DECAPSULATION_KEY` to it.
2. Move the old decapsulation key into `PQC_OLD_DECAPSULATION_KEYS` (comma-separated)
   and restart.
3. New tokens use the new key; old tokens decrypt by key id.
4. Remove the old key from the ring after all old tokens have expired - this revokes
   the ability to decrypt them.

## 7. Migration and rollback

- Database migrations run automatically at startup and are recorded in `_migrations`.
- Sessions written by this version are encrypted (`psv1...`). An older binary would read
  them as empty mappings, so **drain sessions before rolling back** (or roll back to a
  build that understands the vault).
- The SDK conversation table is compatible (`CREATE TABLE IF NOT EXISTS`); the new
  optimistic-concurrency WHERE clause relies on `updated_at`, which already existed.
- Back up `data/` (SQLite files) and the key material together; one without the other is
  useless.

## 9. Conversation storage

The secure gateway keeps multi-turn placeholder mappings in a pluggable store:

| Setting | Backend |
| --- | --- |
| default | SQLite (`CONVERSATION_DB_PATH`) |
| `CONVERSATION_DATABASE_URL` or `POSTGRES_URL` | PostgreSQL (multi-instance) |

- State is always encrypted with a codec derived from `PII_VAULT_KEY` /
  `ENCRYPTION_SECRET`; durable stores refuse to run without it.
- The PostgreSQL schema is versioned in `pii_conversations_migrations` and applied
  under an advisory lock, so several API instances can start at once.
- Writes use optimistic concurrency (`updated_at`); a stale turn fails instead of
  overwriting a newer one.
- Rows expire with `CONVERSATION_TTL_SECONDS` and are pruned on write.
- Conversation keys are scoped by project + application + conversation id.

Integration tests run when a database is available:

```bash
docker run -d --rm --name pii-pg -e POSTGRES_PASSWORD=test -e POSTGRES_DB=pii -p 55432:5432 postgres:14.4
TEST_POSTGRES_URL=postgres://postgres:test@127.0.0.1:55432/pii bun run test
```

Without `TEST_POSTGRES_URL` the PostgreSQL tests are skipped, not silently passed.

## 10. Retention and cleanup

- Sessions: `SESSION_TTL_SECONDS` (default 24h), pruned on write and by the retention job.
- Conversations: `CONVERSATION_TTL_SECONDS` (default 24h), pruned on save.
- Audit and usage records: configurable in the admin console (default 365 days).
- Use `POST /retention/run` (admin) or the scheduled job to purge immediately.
