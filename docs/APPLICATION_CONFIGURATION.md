# Application Configuration

Every application has one configuration document plus one effective policy
resolved at request time. This document explains what is configurable, how it
is validated and versioned, and what is actually enforced.

## Configuration document

```jsonc
{
  "strategies": { "EMAIL_ADDRESS": "replace", "CREDIT_CARD": "redact" },
  "allowList": ["Contoso Bank"],
  "entityTypeAllowList": [],
  "entityKeywordAllowList": { "PERSON": ["customer"] },
  "nerBackends": ["transformers"],
  "settings": {
    "languages": ["en", "fa"],
    "allowedModels": ["llama3.1"],
    "defaultModel": "llama3.1",
    "streamingEnabled": true,
    "structuredOutputs": true,
    "toolCalling": true,
    "restoreEnabled": false,
    "requestTimeoutMs": 20000,
    "maxOutputTokens": 2048,
    "retentionSeconds": 86400,
    "loggingEnabled": true
  }
}
```

`settings` bounds enforced by DTOs: timeout 100 ms..10 min, max output tokens
1..1,000,000, retention 0..365 days.

## Templates

Templates (`application-templates.ts`) are versioned and return suggested
strategies, policy actions, enforcement mode, retention, detector requirements
and restoration restrictions. Applied at creation only; they never override
parent policy. Regulatory compliance is not implied by a template.

## Validation

`POST /apps/:appId/validate` accepts a candidate document and returns
`{ valid, errors, warnings, effective }`.

Errors (block publish/activation):

- unknown strategy;
- unknown NER backend;
- `defaultModel` not contained in `allowedModels`.

Warnings (visible, non-blocking):

- model availability is checked at runtime by the provider registry;
- malformed BCP-47 language tags;
- restoration disabled;
- configured-but-unavailable NER backend.

Policy-level restrictions are validated by the policy engine
(`validatePolicyDocument`, monotonic merge).

## Versioning and publishing

- `apps.config_version` is the active snapshot.
- `app_config_versions` stores immutable published documents
  (migration `0020`), one `published` row per application.
- `POST /apps/:appId/publish` requires `expectedVersion`; a stale editor gets
  **409 Conflict** (optimistic concurrency), never a lost update.
- The history row, published pointer and active columns are written in one
  immediate SQLite transaction.
- `POST /apps/:appId/rollback/:version` revalidates the old document against
  current parent restrictions before publishing it as a new version.
- Policy history remains in `policy_versions`; the two are not duplicated.
- Legacy per-field endpoints (`/config`, `/allow-list`, `/entity-type-allow-list`,
  `/entity-keyword-allow-list`, `/ner-backends`) still work and bump
  `config_version`.

## Effective policy

`GET /policies/effective/:appId` merges, from most authoritative:

1. platform policy (`platform:platform`),
2. project policy (`project:<projectId>`),
3. application policy (`application:<appId>`).

It returns each layer with its version, the merged effective policy, fields
locked by the platform layer, and conflicts where several layers set the same
field. Merge rules are monotonic: stronger strategy/action wins, mandatory
recognizers union, thresholds/coverage take the maximum, allow-lists and
destinations intersect, retention takes the minimum. A lower layer cannot
weaken a parent.

## Runtime enforcement

| Setting | Enforced in |
| --- | --- |
| lifecycle status | `AppsService.find` on every data-plane path |
| `allowedModels` | OpenAI gateway (before egress) |
| `streamingEnabled` | gateway streaming |
| `restoreEnabled` | gateway/proxy restoration, `/deanonymize`, tool arguments |
| `maxOutputTokens` | gateway request body and rejection above the cap |
| `requestTimeoutMs` | gateway upstream timeout (bounded by platform timeout) |
| strategies/allow-lists | `PrivacyPipeline` options |
| NER backends/coverage | `NerCoordinator` + `assertDetectionCoverage` |
| policy actions/restore roles | `PrivacyPipeline`, `PolicyService` |

A setting that has no runtime effect is not exposed in the UI.

## Detector configuration

The Detection tab lists the real registries: built-in regex/contextual
recognizers, regional packs, custom recognizers, Transformers.js ONNX,
Presidio sidecar and LLM NER. Model readiness comes from the backend
(`/ready`, `NerCoordinator.readiness`): `unloaded`, `loading`, `ready`,
`failed`, `disabled`. Configured is not the same as verified.

## Gateway configuration

The AI gateway tab references models from the provider registry
(`GET /v1/models`); provider credentials stay in deployment configuration and
are never sent to the console. Empty `allowedModels` means every model the
deployment advertises. An application can never select a model outside this
list at runtime.

## Limits and open items

- Per-application entity-specific overrides beyond strategies/allow-lists are
  represented by the policy engine, not by a second config store.
- Application row-level retention is enforced through sessions/policy; usage
  rows follow project retention.
- Analytics are aggregate-only; no raw PII is stored for them.
