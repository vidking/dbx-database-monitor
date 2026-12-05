#!/usr/bin/env bash
# Holds a row lock and makes a second session wait for it, for $1 seconds.
set -euo pipefail
cd "$(dirname "$0")"
seconds="${1:-60}"
sql() { docker compose exec -d client mysql -hdb -P4000 -uroot lab -e "$1"; }
sql "BEGIN PESSIMISTIC; UPDATE t SET v = 2 WHERE id = 1; SELECT SLEEP($seconds); COMMIT"
sleep 2
sql "BEGIN PESSIMISTIC; UPDATE t SET v = 3 WHERE id = 1; COMMIT"
sleep 2
