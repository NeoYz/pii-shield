# Application Management V2.1 - Audit

Date: 2026-12-19. Baseline commit: `59ea29b` (clean tree). Scope: correctness,
completeness, usability and runtime enforcement of the existing Application V2
module. No platform-wide refactor, no PostgreSQL/Kubernetes/quota work.

## Gap analysis

| Area | V2 state | V2.1 result |
| --- | --- | --- |
| Configuration mutations | Legacy field endpoints updated columns directly and bumped the version without history | All mutations go through one validate -> policy-check -> atomic snapshot -> immutable version -> audit pipeline |
| Initial history | New apps had no v1 row | Repository writes a v1 snapshot on creation; migration `0021` backfills existing apps |
| Drafts | Only explicit publish | Draft save/get/diff/discard/publish, isolated from live traffic |
| Defaults | Permissive for every new app | Secure defaults for new production drafts; legacy/development unchanged |
| Model/detector semantics | Empty list was implicitly "everything" | Explicit `modelAccess` (`inherit`/`allowlist`/`deny`) and `nerMode` (`inherit`/`restricted`/`disabled`) |
| Candidate validation | Active document + a few checks | Candidate checked against taxonomy, model catalog, NER readiness/coverage, retention, parent policy, restoration |
| Runtime enforcement | Lifecycle, models, streaming, restore, timeout, output cap | Added structured outputs, tool calling, detector mode, retention; matrix documented |
| Audit | Raw allow-list values and comments written to `audit_log` | Counts, field names, type names, versions only; regression test |
| Detector provenance | Playground guessed `PERSON -> ner` | Real recognizer/category/model/revision/sources from the engine |
| Playground | Detect/anonymize | Adds policy actions, simulation, provenance, latency, config version |
| Policy editor | Deep link only | Deep link + effective layers/locks/conflicts + draft editor with diff/publish/rollback |
| API compatibility | `GET /apps` shape changed silently | Contract documented and tested; pagination limits verified |
| App-scoped SDK E2E | Missing (platform keys only) | Official OpenAI TS/Python SDKs with an application-bound credential, real NER, rotation and disablement |

## P0 - implemented

1. **Unified mutation pipeline** (`AppsService.applyConfigurationSnapshot`):
   candidate -> `validateConfiguration` (includes parent policy when available)
   -> optimistic version check/retry -> `AppsRepository.publish` in one
   immediate transaction -> audit. Legacy endpoints (`/config`,
   `/allow-list`, `/entity-type-allow-list`,
   `/entity-keyword-allow-list`, `/ner-backends`, `/settings`) all use it.
   Direct repository mutators were removed.
2. **Immutable history**: `app_config_versions` (v1 on create, migration
   `0021` for existing apps), one published row per app, drafts are separate.
3. **Draft lifecycle**: save/get/diff/discard/publish, expected-version
   conflict, rollback revalidation.
4. **Secure defaults**: `SECURE_DRAFT_SETTINGS` for new production drafts
   (`modelAccess=allowlist`, `nerMode=restricted`, no streaming, structured
   output, tools or restoration). Activation requires at least one model in
   allowlist mode (or explicit `deny`).
5. **Candidate validation** as listed above, with errors vs warnings.
6. **Runtime enforcement** (matrix in `APPLICATION_RUNTIME_ENFORCEMENT.md`).
7. **Privacy-safe audit**: allow-list values, keywords and free-text comments
   are never written.
8. **Application-scoped E2E** with official SDKs and real NER (see
   `APPLICATION_SCOPED_E2E.md`).

## P1 - implemented

- Integrated policy experience: effective layers/locks/conflicts, deep link to
  the existing editor, draft editor with diff/publish/discard/rollback.
- Real detector provenance (`recognizer`, `detectorCategory`, `model`,
  `revision`, fused `sources`) with backward-compatible optional fields.
- Playground: policy action per entity, policy simulation, provenance,
  latency, configuration version.
- Provider/model catalog and explicit "Test provider connection" / "Test
  gateway" actions (synthetic input, user-initiated).
- API compatibility contract and tests.
- Persian translations for the new strings; RTL preserved by the existing
  layout.

## Files changed

Backend: `apps/apps.dto.ts`, `apps.repository.ts`, `apps.service.ts`,
`apps.controller.ts`, `apps.module.ts`, `application-templates.ts`,
`audit/audit.service.ts`, `auth/api-keys.*`, `auth/auth.module.ts`,
`auth/principal.ts`, `auth/auth.service.ts`, `projects/tenant.interceptor.ts`,
`gateway/provider.module.ts` (new), `gateway/provider-registry.ts`,
`gateway/openai-gateway.*`, `gateway/gateway.dto.ts`, `main.ts`,
`policy/policy.module.ts`, `policy/policy.service.ts`,
`policy/policy.controller.ts`, `pii/recognizers/transformers-ner.ts`,
`database/migrations/0020..0022`.
Core: `engine/types.ts`, `engine/engine.ts`, `engine/pipeline.ts`,
`engine/ner-backend.ts`.
Web: `features/applications/*`, `features/policies/policy-page.tsx`,
`features/playground/playground-page.tsx`, `components/custom/*`,
`lib/types.ts`, `locales/fa/translation.json`.
Tests: `application-v2*.test.ts`, `engine.test.ts`,
`openai-gateway.test.ts`, `ner-backends.test.ts`, `tests-sdk/*`,
`tests-e2e/*`.

## Known limitations

- `defaultModel` is a UI/integration default, not a runtime fallback: OpenAI
  requests always carry `model`.
- `loggingEnabled` is reserved: the platform always logs metadata only and
  never request content; the field is not exposed as a security toggle.
- `languages` is advisory; NER quality varies by language.
- Application analytics remain limited to persisted aggregates (usage,
  tokens, cost, endpoints, audit). Latency/blocked/entity distributions are
  not persisted and are shown as unavailable.
- Per-entity policy editing inside the app page is a deep link to the existing
  policy studio, not an embedded duplicate.
- Provider capability metadata is limited to the model catalog; all providers
  use the same OpenAI-compatible adapter.
- PostgreSQL metadata, Kubernetes, distributed quotas and real external
  provider verification remain out of scope/open.

## Security notes

- A credential bound to an application now carries `project_id`, so callers
  need no project membership but cannot select another project.
- Rotation preserves the tenant and gives the old key a bounded grace period.
- Unauthorized session/conversation access remains denied by owner scoping.
