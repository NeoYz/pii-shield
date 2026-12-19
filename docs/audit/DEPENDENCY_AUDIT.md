# Dependency and Supply-Chain Audit

## 1. Method

- Lockfile: `bun.lock` (Bun 1.3.14), workspaces `packages/*`, `packages/server/*`,
  `packages/vendor/*`.
- Command: `bun audit` (consults the registry advisory database for the installed tree).
- Install reproducibility: `bun install --frozen-lockfile`.
- No dependency was added for the security work; all fixes use Node built-ins
  (`node:crypto`) or existing packages.

## 2. Baseline result (`e526fe1`)

```
7 vulnerabilities (1 high, 6 moderate)

path-to-regexp  >=8.0.0 <8.4.0        (high + moderate)
  @nestjs/core, @nestjs/platform-express, @nestjs/platform-fastify, @nestjs/swagger
  GHSA-j3q9-mxjg-w52f  DoS via sequential optional groups
  GHSA-27v5-c462-wpq7  ReDoS via multiple wildcards

minimatch  >=7.0.0 <11.0.1           (2 moderate)
  eslint, typescript-eslint, @nestjs/cli, @fastify/static
  GHSA-g3hv-75wg-m249  globparts amplification
  GHSA-c859-jr93-m5j4  escape() mismatch

glob  >=9.0.0 <13.0.7                (3 moderate)
  @fastify/static, @nestjs/cli
  GHSA-3g3m-2fjr-6pw4  AbortSignal cancellation bypass
  GHSA-qxr8-q827-836c  ignore braceExpandMax
  GHSA-c6wh-w8c3-cv3g  absolute ignore bypass
```

## 3. Remediation applied

- `package.json` override `path-to-regexp` raised from `8.3.0` to `8.4.0`
  (same major, compatible with Nest 11).
- `bun install` refreshed `bun.lock`.

## 4. Result after remediation

```
5 vulnerabilities (5 moderate)
remaining: minimatch (2), glob (3)
```

The remaining advisories are transitive through build tooling (`@nestjs/cli`,
`eslint`) and static-file serving (`@fastify/static`). Their published fixes require
major-version jumps of `minimatch`/`glob`; forcing those across unrelated consumers
risks breaking the toolchain. They are moderate denial-of-service issues rather than
code execution, and none is reachable from untrusted request content in the API
runtime except via `@fastify/static` path handling. Tracked as residual risk.

## 5. Supply-chain observations

| Item | State |
| --- | --- |
| Single lockfile | yes (`bun.lock`); Dockerfiles previously referenced a non-existent `package-lock.json` (fixed) |
| Frozen installs | CI and Docker use `bun install --frozen-lockfile` |
| `trustedDependencies` | only `privacy-redact` (postinstall asset copy) |
| Vendored code | `packages/vendor/privacy-redact` is in-repo (Apache-2.0), not fetched at install time |
| Base images | `oven/bun:1.3.14`, `node:22`, `nginxinc/nginx-unprivileged:1.27-alpine`; the dev observability stack still uses `grafana/otel-lgtm:latest` - pin a digest for production |
| Python deps | `packages/sidecar/requirements*.txt` are not hash-pinned; a constraints/lock file is recommended |
| Secret scanning | gitleaks added to CI |
| SBOM / container scan | Trivy + Syft steps added to CI |

## 6. Recommended next actions

1. Pin all Docker base images by digest and the LGTM image by version/digest.
2. Generate a Python lock (`uv lock` or `pip-compile --generate-hashes`).
3. Revisit `minimatch`/`glob` when `@nestjs/cli` and `@fastify/static` publish
   compatible updates.
4. Enable GitHub dependency review / Dependabot for continuous monitoring.
