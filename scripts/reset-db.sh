#!/bin/bash
set -euo pipefail
PSQL="${PSQL:-psql}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

for db in wms_auth wms_warehouse wms_fulfillment; do
  "$PSQL" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS ${db} WITH (FORCE);"
  "$PSQL" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE ${db};"
done

"$PSQL" -d wms_auth -v ON_ERROR_STOP=1 -f "$ROOT/sql/auth.sql"
"$PSQL" -d wms_warehouse -v ON_ERROR_STOP=1 -f "$ROOT/sql/warehouse.sql"
"$PSQL" -d wms_fulfillment -v ON_ERROR_STOP=1 -f "$ROOT/sql/fulfillment.sql"
echo "databases ready"
