# Threat Model

## 1. Scope

PII Shield sits between an application (or its users) and an upstream LLM or tool
host. It is a privacy-enforcing proxy and a small multi-tenant platform (projects,
users, applications, billing, recognizers, sessions).

In scope: the TypeScript API/SDK/engine, the React console, the Python NER and
fine-tuning sidecar, SQLite state, and deployment configuration.

Out of scope: the security of upstream LLM providers, the customer's own model,
the browser/OS, and physical access to the host.

## 2. Assets

| Asset | Sensitivity | Where it lives |
| --- | --- | --- |
| Original PII in requests | Critical | process memory, encrypted session/conversation rows |
| Reversible placeholder mappings | Critical | encrypted SQLite rows via `PiiVault` / AES-GCM codec |
| Encryption/vault/JWT keys | Critical | environment, key provider, memory |
| Access and refresh tokens | High | HTTP headers / HttpOnly cookie, hashed in DB |
| API keys | High | hashed in `api_keys` |
| Tenant configuration (apps, policies, recognizers) | Medium | SQLite |
| Usage/billing records | Medium | SQLite |
| Audit log | Medium | SQLite |
| Uploaded documents (file review) | Critical | browser memory only |
| Fine-tuning datasets/models | High | `data/finetune`, `LOCAL_MODEL_PATH` |

## 3. Actors and trust levels

| Actor | Trust |
| --- | --- |
| Platform admin | trusted for platform config, not for cross-tenant content |
| Tenant/project owner/admin/member | authenticated, authorized per project |
| API key holder (service) | authenticated, role-scoped |
| Anonymous/open-mode caller | untrusted; only for local development |
| Upstream LLM provider | untrusted output; may be authorized to see *anonymized* text |
| Tool host / MCP server | untrusted response data; destination must be authorized |
| Network attacker / malicious model output | untrusted |
| Administrator-supplied regex/policy | semi-trusted (can DoS the process) |

## 4. Trust boundaries

1. **Client → API**: everything in headers/body is attacker-controlled, including
   `X-Project-Id`, `X-App-Id`, `conversationId`, allow-lists and tool names.
2. **API → SQLite**: encrypted vendor boundary; the DB file is assumed stealable.
3. **API → LLM**: only sanitized payloads may cross; tools are model-controlled.
4. **API → tool host**: restoration crosses back to real PII; needs explicit
   destination authorization.
5. **Sidecar → API**: NER results are untrusted spans (validated/deduped/clipped).
6. **Browser → API**: cookie-authenticated refresh; CSRF boundary.
7. **Operator → process**: configuration is trusted, but insecure configuration must
   be rejected at startup rather than silently accepted.

## 5. Primary threats and controls

| # | Threat | STRIDE | Control |
| --- | --- | --- | --- |
| T1 | Cross-tenant read/write via header or id guessing | Elevation/Info disclosure | Membership check on requested project; no fallback; every query filtered by `project_id`; cross-tenant tests |
| T2 | Steal SQLite file and recover PII | Info disclosure | `PiiVault` AES-256-GCM, per-tenant key, AAD, key ids; conversation codec required |
| T3 | Steal a session id and restore PII | Spoofing | project scoping, app binding check, TTL, explicit deletion |
| T4 | Prompt injection makes the model request PII via a tool | Elevation | tool allow-list (default deny), audit, placeholders, destination check |
| T5 | PII in system prompt / tool result / object key reaches the model | Info disclosure | whole-payload anonymization, schema-aware traversal, re-anonymization |
| T6 | Placeholder forgery or recursive restoration | Tampering | unguessable namespaced placeholders, single-pass exact-token parser |
| T7 | Detector failure silently weakens strict mode | Tampering | strict-mode failure propagation, timeouts, health status |
| T8 | ReDoS by custom regex | DoS | static analyzer, pattern/count limits, runtime budget |
| T9 | Weak/default secrets in production | Spoofing | fail-closed startup validation |
| T10 | First visitor claims a fresh deployment | Elevation | one-time bootstrap token in production |
| T11 | Spoofed client IP defeats rate limiting | Repudiation | `trustProxy` disabled unless explicitly configured |
| T12 | Refresh-token replay | Spoofing | rotation + reuse detection revokes the family |
| T13 | PII leaks into logs/traces | Info disclosure | no raw prompts in spans; bounded labels; exception redaction is partial |
| T14 | ML-KEM keys lost on restart | Availability | production requires persistent PQC keys |
| T15 | Malicious document (zip bomb, PDF hidden text) | DoS/Info disclosure | browser-local processing; server-side limits are partial (see plan) |

## 6. Assumptions and residual risks

- TLS termination and network isolation are the operator's responsibility.
- SQLite is a single-instance store; multi-instance deployments need PostgreSQL/Redis
  (planned).
- Administrators are trusted to configure allow-lists and tool destinations; a
  compromised admin is outside the isolation model.
- The runtime cannot preempt a catastrophic regex; static analysis plus a budget is
  defense in depth, not a hard sandbox.
- If `AUTH_ENABLED=false`, the deployment is open by design; production refuses this.
- ML-KEM decapsulation keys have no key id, so rotation requires re-encryption.
