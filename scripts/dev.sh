#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p .run
export JWT_SECRET="${JWT_SECRET:-dev-secret-change-me}"

if [[ -f .run/auth.pid ]]; then
  echo "already started, logs in .run/"
  exit 0
fi

start() {
  local name="$1"
  local port="$2"
  shift 2
  env PORT="$port" JWT_SECRET="$JWT_SECRET" "$@" npx tsx "services/${name}/index.ts" > ".run/${name}.log" 2>&1 &
  echo $! > ".run/${name}.pid"
  echo "$name pid $(cat ".run/${name}.pid")"
}

start auth 3001 DATABASE_URL="${DATABASE_URL_AUTH:-postgres://127.0.0.1:5432/wms_auth}"
start warehouse 3002 DATABASE_URL="${DATABASE_URL_WAREHOUSE:-postgres://127.0.0.1:5432/wms_warehouse}"
start fulfillment 3003 \
  DATABASE_URL="${DATABASE_URL_FULFILLMENT:-postgres://127.0.0.1:5432/wms_fulfillment}" \
  WAREHOUSE_URL="${WAREHOUSE_URL:-http://127.0.0.1:3002}"
start gateway 4000 \
  AUTH_URL="${AUTH_URL:-http://127.0.0.1:3001}" \
  WAREHOUSE_URL="${WAREHOUSE_URL:-http://127.0.0.1:3002}" \
  FULFILLMENT_URL="${FULFILLMENT_URL:-http://127.0.0.1:3003}"

for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -sf http://127.0.0.1:4000/health >/dev/null; then
    echo "gateway ready"
    exit 0
  fi
  sleep 0.4
done
echo "gateway did not become ready, see .run/*.log" >&2
exit 1
