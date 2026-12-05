#!/bin/sh
# Many small, independent PostgreSQL servers for load campaigns. Lab data only.
#   servers.sh up <count>     start servers 1..count (existing ones are kept)
#   servers.sh down           remove every one of them
# Server N listens on 127.0.0.1:(56000+N); user perf_monitor, password perf.
set -eu
prefix=dbxmon-perf
image=${PERF_IMAGE:-postgres:17-alpine}

name() { printf '%s-%03d' "$prefix" "$1"; }

case "${1:-}" in
up)
  count=$2
  i=1
  while [ "$i" -le "$count" ]; do
    n=$(name "$i")
    if [ -z "$(docker ps -aq -f "name=^$n\$")" ]; then
      docker run -d --name "$n" --label "$prefix" --memory 96m -p "127.0.0.1:$((56000 + i)):5432" \
        -e POSTGRES_PASSWORD=perf-admin "$image" \
        -c shared_buffers=16MB -c max_connections=40 -c fsync=off >/dev/null
    else
      docker start "$n" >/dev/null
    fi
    i=$((i + 1))
  done
  i=1
  while [ "$i" -le "$count" ]; do
    n=$(name "$i")
    until docker exec "$n" pg_isready -q -h 127.0.0.1 -U postgres; do read -r -t 1 _ </dev/zero || true; done
    docker exec "$n" psql -qU postgres -c "DO \$\$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'perf_monitor') THEN
        CREATE ROLE perf_monitor LOGIN PASSWORD 'perf'; GRANT pg_monitor TO perf_monitor;
      END IF; END \$\$"
    # A few busy sessions, so that process lists are not empty.
    if [ "$(docker exec "$n" psql -tAU postgres -c "select count(*) from pg_stat_activity where query like 'SELECT pg_sleep%'")" -lt 1 ]; then
      for _ in 1 2 3; do docker exec -d "$n" psql -qU postgres -c "SELECT pg_sleep(86400)"; done
    fi
    i=$((i + 1))
  done
  echo "$count servers ready"
  ;;
down)
  ids=$(docker ps -aq -f "label=$prefix")
  [ -z "$ids" ] || docker rm -fv $ids >/dev/null
  ;;
*)
  echo "usage: $0 up <count> | down" >&2
  exit 2
  ;;
esac
