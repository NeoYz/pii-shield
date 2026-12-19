# ADR-0001: Keep the existing stack and harden it in place

- **Status:** accepted
- **Context:** the repository is a Bun/Turbo monorepo with a NestJS/Fastify API, a React
  console, a Python sidecar and an embeddable TypeScript SDK. The task is an upgrade, not
  a rewrite.
- **Decision:** preserve the stack and module layout. Introduce security abstractions
  (`PiiVault`, `security-config`, `regex-safety`, restoration trie) inside the existing
  packages, and only split packages when a boundary is already clean (engine/SDK are
  framework-independent).
- **Consequences:** low migration risk and working features stay intact; some
  infrastructure (SQLite-only storage) remains until the P1 storage abstraction lands.
