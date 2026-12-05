#!/usr/bin/env bash
# Holds a row lock and makes a second session wait for it, for $1 seconds.
set -euo pipefail
cd "$(dirname "$0")"
seconds="${1:-60}"
sql() { docker compose exec -d db /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P Lab_only_password1 -d lab -Q "$1"; }
sql "BEGIN TRAN; UPDATE t SET v = 2 WHERE id = 1; WAITFOR DELAY '00:$((seconds / 60)):$((seconds % 60))'; COMMIT"
sleep 3
sql "UPDATE t SET v = 3 WHERE id = 1"
sleep 3
