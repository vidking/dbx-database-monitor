#!/usr/bin/env bash
# Holds a row lock and makes a second session wait for it, for $1 seconds.
set -euo pipefail
cd "$(dirname "$0")"
seconds="${1:-60}"
sql() { docker compose exec -d db bash -c "printf '%s\n' $1 EXIT | sqlplus -s lab/Lab_only_password1@//localhost/FREEPDB1"; }
sql "'UPDATE t SET v = 2 WHERE id = 1;' 'EXEC DBMS_SESSION.SLEEP($seconds)' 'COMMIT;'"
sleep 3
sql "'UPDATE t SET v = 3 WHERE id = 1;' 'COMMIT;'"
sleep 3
