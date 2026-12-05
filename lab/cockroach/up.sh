#!/usr/bin/env bash
# Starts CockroachDB and creates the lab users.
set -euo pipefail
cd "$(dirname "$0")"
docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
docker compose up -d
sql() { docker compose exec -T db ./cockroach sql --insecure "$@"; }
for _ in $(seq 60); do sql -e 'SELECT 1' >/dev/null 2>&1 && break; sleep 2; done
sql -e 'CREATE USER lab_monitor' -e 'GRANT SYSTEM VIEWACTIVITY TO lab_monitor' -e 'CREATE USER lab_limited'
