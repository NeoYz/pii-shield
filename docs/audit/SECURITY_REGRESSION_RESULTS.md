# Security Regression Results

Executed on 2026-12-19 against the working tree on top of
`1199b5bd325741ae9ae751d9978a1cff72c11302`.

Command: `cd packages/server/api && ENCRYPTION_BACKEND=aes npx tsx --test test/*.test.ts`
Result: **303 tests, 295 pass, 8 skipped, 0 fail**.
PQC: `ENCRYPTION_BACKEND=pqc npx tsx --test test/pqc.test.ts test/tenant-encryption.test.ts` - **6/6 pass**.

## New regression coverage in this pass

| Area | Test file | Cases | Result |
| --- | --- | --- | --- |
| Ownership / authorization | `test/ownership-security.test.ts` | 6 | PASS |
| Session ownership / quarantine / migration / rotation / production guard | `test/sessions-security.test.ts` | 11 | PASS |
| Gateway privacy (fake upstream capture, block, quarantine, pipeline) | `test/gateway-privacy.test.ts` | 4 | PASS |
| Tool disclosure registry | `test/tool-disclosure.test.ts` | 10 | PASS |
| Egress / SSRF classification | `test/egress-policy.test.ts` | 7 | PASS |
| Hard regex timeout / input cap | `test/regex-safety.test.ts` | 5 | PASS |

## What each area proves

### Cross-tenant and cross-principal access

- Cross-project session read/delete returns null/false.
- Cross-project conversation replay does not restore PII.
- Cross-application conversation replay does not restore PII.
- Cross-user (same project and app) replay does not restore PII.
- Cross-API-key replay does not restore PII.
- 20 concurrent requests from two owners never cross-restore.
- Possessing a session/conversation id is never sufficient.

### Explicit sharing

- `X-Conversation-Shared` plus a project-management role maps to one shared
  namespace.
- A plain member's shared request stays private.
- Shared state cannot see a private mapping.
- Session managers (`manage: true`) may read owner-less legacy rows and other
  owners' rows; ordinary members may not.

### Legacy storage

- Plaintext columns are detected by counts only, never printed.
- Dry-run writes nothing; the real run is idempotent.
- Original request text is cleared.
- Expired rows are removed; rows with an unknown key id are preserved.
- Old-key ciphertext is rotated to the current key and remains readable after
  the old key is removed from the ring.
- Production startup guard is implemented in `SessionsRepository.onModuleInit`
  (not separately unit-tested; the migration path it depends on is).

### Outbound privacy

- System, developer, user, assistant history, tool call arguments, tool
  results, tool definitions, parameter schemas, defaults, structured content
  and an attachment URL are anonymized before reaching the fake upstream.
- Block (422) and quarantine (409) prevent the upstream call entirely.
- Policy strategies/thresholds are applied by the shared pipeline.

### Tool restoration

- Unknown tools, duplicate identities, server mismatch, destination
  substitution, app/role restrictions and approval-required are denied.
- Entity-type and JSON-path restrictions are enforced.
- Malformed JSON is returned untouched.
- Tokens absent from the conversation mapping are not restored.
- Schema mismatches are denied.

### Egress

- Metadata (`169.254.169.254`, `fd00:ec2::254`), loopback, private, CGNAT,
  link-local, ULA, multicast and IPv4-mapped addresses are blocked.
- Mixed public/private DNS answers are blocked (rebinding style).
- Private self-hosted providers require explicit approval.
- Non-http(s) schemes, embedded credentials and fragments are rejected.
- Production fails closed when DNS resolution fails.

### Regex

- `(a+)+$` on adversarial input is terminated by the V8 watchdog (50 ms
  configured) and the process remains usable.
- Oversized input for an untrusted pattern is rejected.

## Skipped tests

Eight tests are skipped by the existing suite (environment-dependent, e.g.
optional model/backend availability). Skips are counted as unverified, not as
passes.

## Not covered

- Real NER model execution in the gateway.
- Live PostgreSQL / Redis integration.
- Browser E2E.
- Load/soak behaviour.
