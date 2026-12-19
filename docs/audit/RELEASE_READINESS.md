# Release Readiness

Date: 2026-12-19. Baseline `1199b5bd...` plus this pass's changes.

## Verdict

**NOT RELEASE-READY for a general production claim.** It is a materially
hardened candidate for a **single-instance, SQLite-backed deployment**, with
six release blockers still open or blocked (see
[RELEASE_BLOCKERS.md](RELEASE_BLOCKERS.md)).

## Acceptance criteria

| Criterion | Status | Evidence |
| --- | --- | --- |
| No unauthorized cross-project/application/user access | **PASS** | `ownership-security.test.ts`, `sessions-security.test.ts` |
| No known plaintext legacy session records after verified migration | **PASS (tooling)** | Migration + CLI verified; live-data migration is an operator step |
| No unauthorized tool argument restoration | **PASS (with residual)** | `tool-disclosure.test.ts`; MCP attestation/approval remain open |
| No prohibited egress in security tests | **PASS (partial coverage)** | `egress-policy.test.ts`; not every outbound URL is wired |
| Consistent mandatory privacy policies across endpoints | **PARTIAL** | Shared pipeline; gateway NER not executed with a real backend |
| Strict-mode failure handling prevents unsafe upstream requests | **PASS (tested paths)** | Block/quarantine/coverage; NER strict behavior covered at coordinator level |
| Bounded regex execution | **PASS** | Hard V8 timeout verified |
| Verified encrypted storage and key rotation | **PASS** | Vault/PQC rotation suites |
| Reproducible production container builds | **BLOCKED** | Build killed by disk exhaustion |
| Successful production-stack integration tests | **BLOCKED** | Stack not started |
| Measured detection quality on independent held-out data | **MISSING** | Regression benchmark only |
| Documented capacity and performance limits | **MISSING** | Load tests not executed |
| Accurate documentation and known limitations | **PASS** | This pass's audit documents + capability registry |

## What is safe to claim

- Reversible PII in sessions and conversations is encrypted at rest with
  versioned, tenant-bound AEAD; legacy rows have an explicit migration path.
- Conversation and session state is scoped to the authenticated principal;
  sharing is explicit and role-gated.
- Outbound LLM traffic is anonymized across the supported gateway fields, and
  policy block/quarantine actions stop transmission.
- Tool-argument restoration is default-deny and constrained by registry,
  schema, path and entity type.
- Untrusted regex execution is hard-bounded.

## What must not be claimed

- "Production verified", "Kubernetes-ready", "horizontally scalable" or
  "multi-instance" - metadata storage is SQLite and the deployment was not
  validated.
- "Anonymized" in the irreversible sense: the output is **pseudonymized and
  reversible** by design; only `redact`-style transformations are
  irreversible.
- Detection accuracy beyond the synthetic regression benchmark.
- Capacity, RPS or latency numbers.
- That sensitive information can *never* reach a third party. The controls
  reduce and gate egress; they are not an absolute guarantee.

## Recommended next steps (in order)

1. Re-run the production image build and Compose validation on a host with
   adequate disk (RB-01).
2. Execute the k6 matrix against the running stack (RB-03).
3. Validate the Helm chart in kind/k3d (RB-02).
4. Complete the PostgreSQL metadata backend or explicitly scope the release to
   single instance (RB-04).
5. Build the independent held-out evaluation (RB-06) before publishing any
   accuracy claim.
6. Exercise the gateway with the OpenAI SDKs, Ollama and vLLM (RB-07).
7. Close the egress and tool-attestation residuals (RB-08, RB-09).
