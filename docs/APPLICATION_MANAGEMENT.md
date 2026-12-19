# Application Management

Applications are the unit of privacy configuration in PII Shield. Each one
belongs to exactly one project, owns its detection/gateway settings, and is the
scope for credentials, playground runs, analytics and audit history.

## Domain model

| Field | Notes |
| --- | --- |
| `appId` | Immutable UUID (legacy identifier, still accepted as `app_id` in storage) |
| project | Implicit from the authenticated tenant; every query filters on it |
| `appName`, `slug`, `description` | Display and integration metadata; slug unique per project |
| `appType` | `general`, `customer-support`, `hr`, `healthcare`, `financial`, `legal`, `developer`, `custom` |
| `environment` | `development`, `staging`, `production` (default `production` for existing rows) |
| `status` | `draft`, `active`, `disabled`, `archived` |
| `tags` | Free-form labels |
| `createdBy`, `updatedBy`, `createdAt`, `updatedAt` | Provenance |
| `configVersion` | Active configuration snapshot |
| `settings` | Gateway/detection settings (see [Configuration](APPLICATION_CONFIGURATION.md)) |
| policy | Application-scoped policy lives in the existing policy engine (`application:<appId>`), not duplicated here |

Existing applications are backfilled as `active` / `production` so behaviour
does not change until an operator transitions them.

## Lifecycle

Transitions are enforced by the backend (`AppsService.setLifecycle`):

```
draft --activate--> active --disable--> disabled --enable--> active
  |                    |                  |                    |
  +----- archive -----+------------------+----- archive -------+--> archived
```

- `archived` is terminal (clone the application to start again).
- Only `active` applications process data-plane requests. `draft`,
  `disabled` and `archived` are rejected with 403 by every runtime path
  (REST anonymize/detect/deanonymize, proxy, OpenAI gateway, streaming).
- `activate`/`enable` run configuration validation first.
- Management endpoints (`GET /apps/:id`, settings, policy, audit, metrics)
  still work for non-active applications.
- Deletion requires the application to be non-active; bound credentials are
  revoked first.

## List page

`/apps` supports search (name, slug, id, description), status/environment/type
filters, sorting (name, created, updated, status, environment), ascending or
descending order, and server-side pagination. Each row shows name, slug,
environment, lifecycle status, number of configured strategies, NER backends,
last activity, and actions: open, clone, disable/enable, archive, delete.

Metrics that the backend does not store are never invented: the analytics tab
lists them as unavailable.

## Creation wizard

Five steps, all state kept while navigating back:

1. **General** - name, slug, description, environment, type.
2. **Template** - project defaults or one of the versioned templates.
3. **Detection** - NER backends and expected languages.
4. **AI integration** - allowed/default models, streaming, restoration, tool
   calling, max output tokens, request timeout.
5. **Review** - summary and validation; save as draft or create + activate.

Activation runs the same backend validation as the API. If it fails, the
application is removed (no half-created record).

## Templates

`GET /apps/templates` returns versioned templates: General AI Assistant,
Customer Support, HR, Healthcare, Financial Services, Legal and Documents,
Developer Sandbox, Custom. A template seeds initial strategies, settings,
detector requirements and retention suggestions only. It can never override
mandatory platform/project policy, and selecting one makes no compliance claim.

## Details layout

`/apps/:appId` uses tabs (deep-linkable through the tab state, responsive,
RTL-aware):

| Tab | Purpose |
| --- | --- |
| Overview | Effective configuration, detector health, real metrics, recent activity, integration endpoint |
| Privacy policy | Effective policy layers/locks/conflicts, link to the policy editor, configuration versions and rollback |
| Strategies / Allow-lists / NER | Existing detection configuration |
| AI gateway | Allowed/default models, streaming, structured output, tools, restoration, timeout, output cap, languages |
| API keys | Application-scoped credentials, create/revoke/rotate (secret shown once) |
| Playground | App-scoped detect/anonymize using the effective configuration, no external transmission |
| Analytics | Real aggregates from `usage_events` + `audit_log`, with explicit unavailable list |
| Audit log | Filterable, paginated, privacy-safe application events |
| Integration | Generated OpenAI Python/TypeScript/cURL examples plus a credential test |
| Settings | General metadata, lifecycle actions, clone |
| Danger zone | Delete (with confirmation) |

## Credentials

Credentials reuse the platform API-key infrastructure, bound to the
application (`api_keys.app_id`):

- scopes such as `gateway:chat`, `pii:detect`, `pii:anonymize`, `pii:restore`,
  `gateway:models` (the existing scope names are `proxy:use`, `pii:process`,
  ...; see `auth/scopes.ts`);
- optional expiry, last-used timestamp, revocation;
- rotation creates a replacement and gives the previous key a grace period
  (default 24h, max 7 days);
- the full secret is returned exactly once;
- a key bound to app A is rejected for app B (`authorizedAppId`), and
  disabling an application rejects its requests at runtime.

## Clone and portability

`POST /apps/:id/clone` copies configuration, settings and tags into a new
draft. It never copies credentials, sessions, conversations or usage.
`GET /apps/:id/export` emits schema-versioned configuration only;
`POST /apps/import` creates a draft after validating the schema.

## Analytics and audit

`GET /apps/:id/metrics?since=` aggregates usage events, tokens, cost, endpoint
breakdown and audit counts for one application in one project. Latency, entity
distribution and blocked-request counters are reported as unavailable because
they are not persisted.

`GET /apps/:id/audit?action=&limit=` returns audit entries for the application.
Details never contain API secrets, original PII or restored values.

## API summary

```
GET    /apps?search=&status=&environment=&appType=&sort=&order=&page=&pageSize=
GET    /apps/templates
POST   /apps
POST   /apps/import
GET    /apps/:appId
PATCH  /apps/:appId
DELETE /apps/:appId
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
GET    /apps/:appId/api-keys
POST   /apps/:appId/api-keys
DELETE /apps/:appId/api-keys/:keyId
POST   /apps/:appId/api-keys/:keyId/rotate?graceSeconds=
GET    /policies/effective/:appId
```

Mutations require the project `admin` role; reads require an authenticated
user. All operations are scoped to the active project.
