#!/bin/bash
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
SELECT 'CREATE DATABASE wms_auth' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'wms_auth')\gexec
SELECT 'CREATE DATABASE wms_warehouse' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'wms_warehouse')\gexec
SELECT 'CREATE DATABASE wms_fulfillment' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'wms_fulfillment')\gexec
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname wms_auth -f /schema/auth.sql
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname wms_warehouse -f /schema/warehouse.sql
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname wms_fulfillment -f /schema/fulfillment.sql
