# PII Shield Helm chart

Deploys the API, the admin console, PostgreSQL (conversation state) and Redis
(distributed rate limiting) with hardened pod defaults, probes, PDBs, optional HPA,
NetworkPolicies and External Secrets integration.

## Prerequisites

- Kubernetes 1.25+
- Helm 3.14+
- An ingress controller (optional, `ingress.enabled`)
- Metrics server (only if enabling autoscaling)
- External Secrets Operator (optional, `externalSecrets.enabled`)

## 1. Create the secret

The API reads secrets from `api.existingSecret` (default `pii-shield-secrets`).
Required keys:

| Key | Required | Purpose |
| --- | --- | --- |
| `AUTH_JWT_SECRET` | yes | access-token signing |
| `PII_VAULT_KEY` | yes | 32-byte base64 key for PII at rest |
| `BOOTSTRAP_ADMIN_TOKEN` | yes (first boot) | one-time first-admin token |
| `PQC_ENCAPSULATION_KEY` / `PQC_DECAPSULATION_KEY` | with the PQC backend | persistent ML-KEM-768 keys |
| `CONVERSATION_DATABASE_URL` | when `postgres.enabled=false` | external PostgreSQL URL |
| `POSTGRES_PASSWORD` | when `postgres.enabled=true` | bundled PostgreSQL password |

```bash
kubectl create namespace pii-shield
kubectl -n pii-shield create secret generic pii-shield-secrets \
  --from-literal=AUTH_JWT_SECRET="$(openssl rand -hex 48)" \
  --from-literal=PII_VAULT_KEY="$(openssl rand -base64 32)" \
  --from-literal=BOOTSTRAP_ADMIN_TOKEN="$(openssl rand -hex 32)" \
  --from-literal=PQC_ENCAPSULATION_KEY="<base64 ek>" \
  --from-literal=PQC_DECAPSULATION_KEY="<base64 dk>" \
  --from-literal=POSTGRES_PASSWORD="$(openssl rand -hex 24)"
```

Or enable `externalSecrets` and let ESO own the secret.

## 2. Install

```bash
helm upgrade --install pii-shield deploy/helm/pii-shield \
  --namespace pii-shield \
  --set api.config.CORS_ORIGIN=https://console.example.com \
  --set ingress.enabled=true \
  --set ingress.webHost=console.example.com \
  --set ingress.apiHost=api.example.com
```

First administrator: call `POST /auth/sign-up` with the `X-Bootstrap-Token` header,
then remove `BOOTSTRAP_ADMIN_TOKEN` from the secret and restart the API.

## 3. Important values

| Value | Default | Notes |
| --- | --- | --- |
| `api.replicas` | `1` | **Must stay 1** while the metadata DB is SQLite |
| `api.autoscaling.enabled` | `false` | Requires `api.persistence.enabled=false` (see above) |
| `api.persistence.size` | `10Gi` | SQLite metadata database |
| `postgres.enabled` | `true` | Set false and use a managed database in production |
| `redis.enabled` | `true` | Auth rate-limit counters |
| `networkPolicy.enabled` | `true` | Default-deny + explicit allows |
| `ingress.enabled` | `false` | Two ingresses (API and console) |

The chart **fails rendering** if you request more than one API replica (or autoscaling)
with SQLite persistence enabled, because that would corrupt or split tenant state.
Scale out only after the PostgreSQL metadata migration.

## 4. Validation done in this repository

```bash
helm lint deploy/helm/pii-shield
helm template test deploy/helm/pii-shield | kubeconform -strict -summary -
helm template test deploy/helm/pii-shield \
  --set ingress.enabled=true --set externalSecrets.enabled=true \
  | kubeconform -strict -ignore-missing-schemas -summary -
```

All default, minimal (no bundled DBs), HPA and ingress/ExternalSecret renders are
schema-valid. Live-cluster installation has not been executed in this repository.
