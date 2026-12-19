# syntax=docker/dockerfile:1
# Build from the repository root:
#   docker build -f packages/server/api/Dockerfile -t pii-shield-api .
# The monorepo lockfile is the single source of truth for dependencies.

FROM oven/bun:1.3.14 AS build
WORKDIR /app

# Workspace manifests first, so dependency layers cache across source edits.
COPY package.json bun.lock bunfig.toml turbo.json ./
COPY packages/server/api/package.json packages/server/api/
COPY packages/core/package.json packages/core/
COPY packages/sdk/package.json packages/sdk/
COPY packages/web/package.json packages/web/
COPY packages/tests-e2e/package.json packages/tests-e2e/
COPY packages/vendor/privacy-redact/package.json packages/vendor/privacy-redact/
RUN bun install --frozen-lockfile

COPY packages/server/api packages/server/api
COPY packages/core packages/core
COPY packages/sdk packages/sdk
COPY packages/vendor/privacy-redact packages/vendor/privacy-redact
WORKDIR /app/packages/core
RUN bun run build
WORKDIR /app/packages/sdk
RUN bun run build
WORKDIR /app/packages/server/api
RUN bun run build

# Fresh production-only dependency tree (bun 1.3 has no `prune`).
FROM build AS production-deps
WORKDIR /app
RUN rm -rf node_modules packages/*/node_modules packages/server/*/node_modules packages/vendor/*/node_modules
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.3.14 AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN groupadd --system pii \
    && useradd --system --gid pii --uid 10001 --home-dir /app pii \
    && mkdir -p /data \
    && chown -R pii:pii /data /app

COPY --from=production-deps --chown=pii:pii /app/node_modules ./node_modules
COPY --from=production-deps --chown=pii:pii /app/package.json ./package.json
COPY --from=production-deps --chown=pii:pii /app/packages ./packages

USER pii
WORKDIR /app/packages/server/api
EXPOSE 8000
CMD ["bun", "dist/main.js"]
