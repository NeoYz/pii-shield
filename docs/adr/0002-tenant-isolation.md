# ADR-0002: Application-level tenant scoping first, database RLS later

- **Status:** accepted
- **Context:** every tenant table already carries `project_id`, but several queries
  omitted the predicate. PostgreSQL row-level security is available only after the
  storage migration.
- **Decision:** enforce `project_id` in every request-path query, resolve the tenant
  through verified membership (never an implicit fallback), and test cross-tenant
  denial. Treat RLS as defense in depth once PostgreSQL is the primary store - not as a
  replacement for application authorization.
- **Consequences:** SQLite deployments get real isolation now; RLS remains in the P1 plan.
