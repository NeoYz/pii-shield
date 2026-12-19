# syntax=docker/dockerfile:1
# Build from the repository root:
#   docker build -f packages/web/Dockerfile -t pii-shield-admin .

FROM oven/bun:1.3.14 AS build
WORKDIR /app

COPY package.json bun.lock bunfig.toml turbo.json ./
COPY packages/web/package.json packages/web/
COPY packages/server/api/package.json packages/server/api/
COPY packages/tests-e2e/package.json packages/tests-e2e/
COPY packages/vendor/privacy-redact/package.json packages/vendor/privacy-redact/
RUN bun install --frozen-lockfile

COPY packages/web packages/web
COPY packages/vendor/privacy-redact packages/vendor/privacy-redact
WORKDIR /app/packages/web
RUN bun run build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY --from=build /app/packages/web/dist /usr/share/nginx/html
COPY packages/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080
