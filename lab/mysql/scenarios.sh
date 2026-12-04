#!/usr/bin/env bash
# For $1 seconds (default 300): a long query, an idle transaction holding a row
# lock with a two-level chain behind it, and a metadata lock wait.
set -euo pipefail
source "$(dirname "$0")/common.sh"
seconds="${1:-300}"

background() { # user, SQL
  docker compose exec -T -d db sh -c \
    'client=$(command -v mariadb || command -v mysql); MYSQL_PWD=lab_only_password exec "$client" -u"$0" lab -e "$1"' "$1" "$2"
}
# The client stays connected, so the transaction stays open between statements.
held() { # user, SQL
  docker compose exec -T -d db sh -c \
    'client=$(command -v mariadb || command -v mysql); { echo "$1"; sleep "$2"; } | MYSQL_PWD=lab_only_password "$client" -u"$0" lab' "$1" "$2" "$seconds"
}

background lab_long "SELECT SLEEP($seconds)"
held lab_blocker "BEGIN; UPDATE accounts SET balance = balance + 1 WHERE id = 1;"
sleep 1
background lab_waiter "SET innodb_lock_wait_timeout = $seconds; BEGIN; UPDATE accounts SET balance = 1 WHERE id = 2; UPDATE accounts SET balance = 1 WHERE id = 1; COMMIT"
sleep 1
background lab_second "SET innodb_lock_wait_timeout = $seconds; UPDATE accounts SET balance = 2 WHERE id = 2"
held lab_reader "BEGIN; SELECT * FROM catalog;"
sleep 1
background lab_ddl "SET lock_wait_timeout = $seconds; ALTER TABLE catalog ADD COLUMN note text"
echo "SELECT SLEEP(1.2); SELECT * FROM lab.accounts WHERE id = 3;" | sql db root >/dev/null
echo "Scenarios running for ${seconds}s. Stop them with: docker compose -f lab/mysql/docker-compose.yml down"
