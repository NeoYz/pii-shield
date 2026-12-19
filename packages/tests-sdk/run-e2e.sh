#!/usr/bin/env bash
# End-to-end: official OpenAI SDKs -> PII Shield gateway -> controlled upstream.
#
# Starts the fake upstream and the built API in a temporary directory, runs the
# TypeScript and Python SDK suites, then tears everything down.
#
#   bash run-e2e.sh
#
# Optional: NER_ENABLED=true loads the real local ONNX NER model in the API.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
HERE="$ROOT/packages/tests-sdk"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/pii-shield-sdk-e2e.XXXXXX")
API_PORT=${API_PORT:-8199}
UPSTREAM_PORT=${UPSTREAM_PORT:-9100}
NER_ENABLED=${NER_ENABLED:-false}

API_PID=""
UP_PID=""
cleanup() {
  for pid in "$API_PID" "$UP_PID"; do
    [ -n "$pid" ] || continue
    # tsx spawns a child node process: terminate the tree, leaf first.
    pkill -TERM -P "$pid" 2>/dev/null || true
    kill -TERM "$pid" 2>/dev/null || true
  done
  sleep 1
  for pid in "$API_PID" "$UP_PID"; do
    [ -n "$pid" ] || continue
    pkill -KILL -P "$pid" 2>/dev/null || true
    kill -KILL "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT

echo "==> build"
bun run build >/dev/null

echo "==> controlled upstream on :$UPSTREAM_PORT"
(
  cd "$HERE"
  export UPSTREAM_PORT
  exec "$HERE/node_modules/.bin/tsx" fake-upstream.ts
) >"$TMP/upstream.log" 2>&1 &
UP_PID=$!

echo "==> API on :$API_PORT"
(
  cd "$ROOT/packages/server/api"
  PORT=$API_PORT \
  DATABASE_PATH="$TMP/api.db" \
  CONVERSATION_DB_PATH="$TMP/conversations.db" \
  PII_SHIELD_ENV=development \
  AUTH_ENABLED=true \
  AUTH_JWT_SECRET=0123456789abcdef0123456789abcdef0123456789abcdef \
  API_KEY_USER=test-key \
  API_KEY_ADMIN=admin-key \
  API_KEY_PLATFORM_ADMIN=platform-key \
  PII_VAULT_KEY="$(
    node -e "console.log(Buffer.alloc(32, 7).toString('base64'))"
  )" \
  ENCRYPTION_BACKEND=aes \
  CORS_ORIGIN=http://localhost:5173 \
  LLM_BASE_URL="http://127.0.0.1:$UPSTREAM_PORT/v1" \
  LLM_PROVIDER=default \
  LLM_MODEL=chat-normal \
  LLM_STRICT_MODELS=true \
  LLM_MAX_RETRIES=0 \
  LLM_TIMEOUT_MS=1000 \
  GATEWAY_REQUIRE_STREAM_DONE=true \
  LLM_MODEL_ROUTES='{"chat-normal":{"provider":"default"},"chat-stream":{"provider":"default"},"chat-stream-slow":{"provider":"default"},"chat-json":{"provider":"default"},"chat-tool":{"provider":"default"},"chat-tool-malformed":{"provider":"default"},"chat-slow":{"provider":"default"},"chat-rate-limit":{"provider":"default"},"chat-server-error":{"provider":"default"},"chat-stream-malformed":{"provider":"default"},"chat-stream-truncated":{"provider":"default"}}' \
  TRANSFORMERS_NER_ENABLED="$NER_ENABLED" \
  TRANSFORMERS_NER_MODEL="${NER_MODEL:-Xenova/bert-base-NER}" \
  TRANSFORMERS_NER_THRESHOLD="${NER_THRESHOLD:-0.5}" \
  TRANSFORMERS_NER_LABELS="${NER_LABELS:-}" \
  TRANSFORMERS_NER_DTYPE="${NER_DTYPE:-}" \
  LLM_NER_ENABLED=false \
  PRESIDIO_NER_ENABLED=false \
  exec node dist/main.js
) >"$TMP/api.log" 2>&1 &
API_PID=$!

echo "==> waiting for services"
for _ in $(seq 1 120); do
  if curl -sf "http://127.0.0.1:$API_PORT/health" >/dev/null 2>&1; then break; fi
  sleep 0.5
done
curl -sf "http://127.0.0.1:$API_PORT/health" >/dev/null || {
  echo "API did not become healthy"
  tail -50 "$TMP/api.log"
  exit 1
}
curl -sf "http://127.0.0.1:$UPSTREAM_PORT/__health" >/dev/null || {
  echo "upstream did not become healthy"
  tail -50 "$TMP/upstream.log"
  exit 1
}

export GATEWAY_URL="http://127.0.0.1:$API_PORT/v1"
# The platform key bypasses project membership; principal isolation itself is
# covered by packages/server/api/test/ownership-security.test.ts.
export GATEWAY_API_KEY=platform-key
export GATEWAY_PLATFORM_KEY=platform-key
export GATEWAY_ADMIN_KEY=admin-key
export UPSTREAM_URL="http://127.0.0.1:$UPSTREAM_PORT"

echo "==> TypeScript SDK tests"
(cd "$HERE" && npx tsx --test --test-concurrency=1 ts/gateway.test.ts ts/application-scoped.test.ts)

echo "==> Python SDK tests"
if [ ! -x "$HERE/python/.venv/bin/python" ]; then
  python3 -m venv "$HERE/python/.venv"
  "$HERE/python/.venv/bin/pip" install -q -r "$HERE/python/requirements.txt"
fi
(cd "$HERE" && python/.venv/bin/python -m unittest discover -s python -p 'test_*.py' -v)

echo "==> all SDK integration tests passed"
