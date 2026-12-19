# ADR-0006: Monotonic hierarchical policy engine

- **Status:** accepted
- **Context:** policy can be set at platform, project, application and request
  level. A lower level (especially a request) must never weaken a protection
  mandated above it, but naive "last write wins" merging does exactly that.
- **Decision:**
  - Every merge rule is monotonic: strategies/actions take the strongest value,
    thresholds and coverage take the maximum, exemptions/destinations/restoration
    roles take the intersection, retention takes the minimum, classification takes
    the highest rank.
  - `undefined` (not specified) is distinct from `[]` (explicitly nothing allowed).
  - Policies are versioned rows; publishing supersedes the previous published
    version under a partial unique index, and rollback publishes a copy of an old
    document as a new version so history is never rewritten.
  - Dry-run simulation is pure and persists nothing.
- **Consequences:** lower layers can only tighten. Administrators must publish
  explicitly, and there is always exactly one active version per scope.
