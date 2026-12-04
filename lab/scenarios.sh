#!/usr/bin/env bash
# Creates a long-running query, an idle transaction and a two-level lock chain
# for $1 seconds (default 300).
set -euo pipefail
cd "$(dirname "$0")"
seconds="${1:-300}"

session() { # name, then SQL on stdin
  docker compose exec -T -d postgres sh -c "PGAPPNAME=$1 psql -U lab_admin -d lab -c \"\$0\"" "$(cat)"
}
# Interactive psql keeps the transaction open between statements.
held_session() { # name, SQL
  docker compose exec -T -d postgres sh -c "{ echo \"\$0\"; sleep $seconds; } | PGAPPNAME=$1 psql -U lab_admin -d lab" "$2"
}

echo "SELECT pg_sleep($seconds);" | session lab_long_query
held_session lab_blocker "BEGIN; UPDATE accounts SET balance = balance + 1 WHERE id = 1;"
sleep 1
echo "BEGIN; UPDATE accounts SET balance = 1 WHERE id = 2; UPDATE accounts SET balance = 1 WHERE id = 1; COMMIT;" | session lab_waiter
sleep 1
echo "UPDATE accounts SET balance = 2 WHERE id = 2;" | session lab_second_waiter
echo "Scenarios running for ${seconds}s. Stop them with: docker compose -f lab/docker-compose.yml down"
