# ADR-0007: Extract `@pii-shield/core` with migration shims

- **Status:** accepted
- **Context:** the PII engine lived inside the NestJS API package, so SDKs and
  workers could not reuse it without pulling in NestJS and the database layer.
  A big-bang move would have touched ~50 import sites and the runtime setup at once.
- **Decision:**
  - New workspace `packages/core` (`@pii-shield/core`) owns the engine, pipeline,
    operators, restoration, global allow-list and the `TenantContext` primitive.
  - It has no NestJS/HTTP/database dependency; its only runtime dependencies are
    `compromise` and `@noble/post-quantum` (used by the engine's NER and PQC
    operators).
  - The API keeps its old import paths as one-line re-export shims during the
    migration. Shims are deleted as callers move.
  - Core is compiled to `dist/` (CommonJS + declarations) because the API runs
    compiled JavaScript under Node as well as Bun. Turbo task dependencies
    (`^build` for build/lint/test/serve) and the API Dockerfile build core first.
  - `TenantService` in the API extends `TenantContext`, keeping the NestJS
    injectable while the AsyncLocalStorage lives in core.
- **Consequences:** the engine is reusable and independently buildable; the shims
  are temporary debt tracked in the implementation plan. Core must be rebuilt when
  its sources change during development (turbo does it before dependent tasks).
- **Follow-up:** the same pattern extracted `@pii-shield/sdk` (`packages/sdk`) for the
  conversation stores, codecs, streaming restoration and middleware. The API shims
  were then removed, so every import points at the workspace package directly.
