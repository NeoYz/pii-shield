# Application Management V2 - Implementation

Date: 2026-12-19. Starting HEAD: `c5e1260` (the previous phase's changes were
still uncommitted and were preserved). Nothing was rewritten wholesale.

## Gap analysis (before)

| Area | State |
| --- | --- |
| Application identity | `app_id`, name, created_at only |
| Lifecycle / environment / type / tags | Missing |
| Owner, description, slug, updated-by | Missing |
| List API | Flat array, no filters/sort/pagination |
| Configuration validation | Missing |
| Configuration versioning / publish / rollback | Missing (policy versioning existed separately) |
| Effective policy viewer | Missing (policy editor existed for application scope) |
| Runtime enforcement of app settings | Missing (only tenant + app binding) |
| App-scoped credentials | API keys existed with app binding, but no app management endpoints |
| Templates | Missing |
| Clone / export / import | Missing |
| Metrics / audit per application | Audit storage existed; no app endpoints |
| Console | List with search, detail with 4 tabs |

## Reused (not duplicated)

- `PolicyService` / `policy_versions` / monotonic merge and simulation.
- `PrivacyPipeline` for effective options, mandatory recognizers, coverage,
  block/quarantine.
- `NerCoordinator` / `NerModelService` / real Transformers.js NER.
- `RecognizerRegistryService` and the recognizer taxonomy.
- `ProviderRegistry` and the OpenAI-compatible gateway.
- `ApiKeysService` / `api_keys` table and scope enforcement.
- `AuditService` / `audit_log`.
- `usage_events` aggregates.
- Existing React/Tailwind component library, routing, i18n, RTL handling.

## Implemented

### Backend

- Migration `0020-application-management`: slug, description, type,
  environment, status, tags, created/updated by/at, config version, settings;
  backfill for existing rows; unique `(project_id, slug)`; `app_config_versions`.
- Extended `AppResponse`, list query and creation/update/lifecycle/clone/
  validate/publish/versions/rollback/metrics/audit/export/import DTOs.
- `AppsService`: lifecycle transition table, activation validation, runtime
  guard, settings enforcement, detector readiness, effective configuration,
  atomic publish with optimistic concurrency, rollback revalidation, clone,
  credentials (create/revoke/rotate with grace), metrics, audit, portability.
- `AppsRepository`: server-side filtering/sorting/pagination, ownership by
  project, config-version history, aggregate metrics.
- Runtime enforcement in the OpenAI gateway and secure proxy: lifecycle,
  allowed models, streaming, restoration, output cap and timeout.
- Restoration restrictions in `/deanonymize` and tool-argument disclosure.
- `GET /policies/effective/:appId` with layers, versions, locked fields and
  conflicts.
- CORS now allows PUT/PATCH/DELETE and the platform headers (the console's
  application management needs them; the previous default was GET/HEAD/POST).
- `/ready` reports NER backend readiness and fails on a failed enabled backend.

### Frontend

- Applications list: server-side search/filter/sort/pagination, lifecycle and
  clone actions, status/environment badges, honest detector/activity columns.
- Five-step creation wizard with back navigation and backend activation.
- Template picker from the real template registry.
- Detail tabs: Overview, Privacy policy, Strategies, Allow-lists, NER, AI
  gateway, API keys, Playground, Analytics, Audit log, Integration, Settings,
  Danger zone.
- Effective policy viewer with layers/locks/conflicts and configuration
  version history with rollback.
- Credential management with one-time secret display, revoke and rotate.
- App-scoped playground (detect/anonymize through the real API with
  `X-App-Id`), analytics with unavailable metrics listed, audit filtering,
  generated OpenAI Python/TS/cURL snippets, settings/lifecycle forms.
- Deep-linkable policy page (`/policies?scope=application&appId=...`).
- Persian translations added for the new interface strings (English fallback
  remains for anything not yet translated).

## API changes

Additive; legacy endpoints kept:

```
GET    /apps (query filters; response is now {items,total,page,pageSize})
GET    /apps/templates
POST   /apps (CreateApplicationDto; legacy {appName} still works)
POST   /apps/import
PATCH  /apps/:appId
POST   /apps/:appId/lifecycle
POST   /apps/:appId/clone
GET    /apps/:appId/effective-config
POST   /apps/:appId/validate
POST   /apps/:appId/publish
GET    /apps/:appId/config-versions
POST   /apps/:appId/rollback/:version
GET    /apps/:appId/metrics
GET    /apps/:appId/audit
GET    /apps/:appId/export
GET/POST /apps/:appId/api-keys
DELETE /apps/:appId/api-keys/:keyId
POST   /apps/:appId/api-keys/:keyId/rotate
PATCH  /apps/:appId/settings
GET    /policies/effective/:appId
```

**Breaking shape change:** `GET /apps` now returns a paginated envelope. All
in-repo console call sites were updated. `POST /apps` keeps `{appName}` and now
returns the extended record.

## Migration

`0020-application-management` is additive and idempotent (checks existing
columns). Existing rows get defaults (`active`, `production`, `general`,
`configVersion=1`) and a generated unique slug. Run through the normal
`DatabaseService` startup; no manual step.

## Runtime enforcement (verified by tests)

- Non-active applications are rejected by the gateway (403) while remaining
  manageable through `/apps/:id`.
- `allowedModels`, `streamingEnabled`, `restoreEnabled`, `maxOutputTokens`
  and `requestTimeoutMs` affect actual requests.
- A model outside the application's list never reaches the provider.
- Restoration-disabled applications keep placeholders and refuse
  `/deanonymize`.
- Parent policy remains authoritative (the effective policy is merged, never
  replaced by the application document).

## Known limitations / deferred

- Full per-entity policy editor inside the application page: the existing
  policy editor is reused via deep link; the app page shows the effective
  result and version history.
- Application configuration history starts with the first explicit publish;
  pre-existing field mutations bump the version without a history row.
- Analytics: latency, blocked requests, entity/action distribution, detector
  and model usage are not persisted, so they are reported as unavailable.
- Row-level security and PostgreSQL metadata storage remain out of scope.
- Team/owner metadata is a free-form `owner` field in the update DTO; there is
  no team model.
- `app_config_versions` is SQLite-only like the rest of the metadata.
- The Playground entity "source" column is a heuristic based on entity type
  (the detection response does not carry the recognizer name).

---

## V2.1 update (2026-12-19, baseline `59ea29b`)

See `APPLICATION_V2_1_AUDIT.md` for the full gap analysis. Summary:

- One configuration mutation pipeline for every legacy and new endpoint
  (validate -> parent policy -> optimistic concurrency -> immutable snapshot ->
  audit). Direct repository mutators were removed.
- Initial v1 snapshot on creation and migration `0021` for existing apps;
  draft save/get/diff/discard/publish; rollback revalidation.
- Secure defaults for new production drafts plus explicit `modelAccess` and
  `nerMode` semantics.
- Candidate validation against the entity taxonomy, real model catalog, NER
  readiness/coverage, retention and parent policy.
- Runtime enforcement extended to structured outputs, tool calling, detector
  mode and retention; matrix in `APPLICATION_RUNTIME_ENFORCEMENT.md`.
- Audit no longer stores allow-list values, keywords or comments.
- Real detector provenance and policy actions/simulation in the playground.
- Application-scoped official SDK + real NER E2E (`APPLICATION_SCOPED_E2E.md`).
- Application-scoped credentials now carry their project (migration `0022`).
