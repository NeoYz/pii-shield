# Production Validation

Date: 2026-12-19. Baseline commit `1199b5bd...`.

## Verdict

**Not validated.** This pass could not build the production images or boot the
production stack. No claim of deployment readiness is made.

## What was inspected

- `docker-compose.production.yml`: non-root API image, read-only root
  filesystem with `/tmp` tmpfs, `no-new-privileges`, all capabilities dropped,
  memory/CPU limits, loopback-only published ports, Postgres and Redis health
  dependencies, fail-closed required secrets (`AUTH_JWT_SECRET`,
  `PII_VAULT_KEY`, `BOOTSTRAP_ADMIN_TOKEN`, `CORS_ORIGIN`,
  `POSTGRES_PASSWORD`), `AUTH_ENABLED=true`, `COOKIE_SECURE=true`,
  `TRUST_PROXY=false`, `PII_SHIELD_ENV=production`.
- `packages/server/api/Dockerfile`: multi-stage Bun build from the workspace
  lockfile (`bun install --frozen-lockfile`), production dependency stage,
  runtime as uid 10001, `/data` writable.
- `deploy/helm/pii-shield`: values, API/web deployments, services, ingress,
  HPA, PDB, NetworkPolicy, PostgreSQL/Redis, ExternalSecret, PVC, service
  account.

Inspection is not verification.

## What was executed

| Check | Result |
| --- | --- |
| Docker daemon reachable | YES (27.3.1) |
| `docker pull oven/bun:1.3.14` | SUCCEEDED |
| `docker build -f packages/server/api/Dockerfile` | **KILLED** - host filesystem reached 100% (1 GB free); build cache was pruned afterwards |
| `docker compose -f docker-compose.production.yml up` | NOT RUN (no image) |
| API health check / auth bootstrap / TLS proxy / migrations / restart recovery / backup-restore | NOT RUN |
| Helm chart on kind/k3d | NOT RUN - kind, k3d, kubectl and helm are not installed |
| k6 load test | NOT RUN - k6 is not installed |

## Required to close

On a host with adequate disk and network:

1. `docker build -f packages/server/api/Dockerfile -t pii-shield-api .`
   and the web image.
2. Provide generated secrets and start `docker-compose.production.yml`.
3. Verify `/health`, bootstrap the first admin with `BOOTSTRAP_ADMIN_TOKEN`,
   confirm the console over TLS, restart the API, confirm sessions persist,
   and exercise backup/restore of the SQLite volume.
4. Install kind/k3d + kubectl + helm and run the chart in a disposable
   cluster (including the NetworkPolicy and read-only filesystem).

Until then, the production deployment remains **BLOCKED**, not "hardened and
verified".
