#!/usr/bin/env bash
# Holds a row lock and makes a second session wait for it, for $1 seconds.
set -euo pipefail
cd "$(dirname "$0")"
seconds="${1:-60}"
sql() { docker compose exec -d client mysql -hdb -P2881 -uroot@test lab -e "SET ob_trx_timeout = 600000000; SET ob_query_timeout = 600000000; $1"; }
sql "BEGIN; UPDATE t SET v = 2 WHERE id = 1; SELECT SLEEP($seconds); COMMIT"
sleep 4
sql "BEGIN; UPDATE t SET v = 3 WHERE id = 1; COMMIT"
sleep 4
