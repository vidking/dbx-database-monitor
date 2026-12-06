#!/usr/bin/env bash
# Adds a replica of the running lab server (run up.sh first).
set -euo pipefail
source "$(dirname "$0")/common.sh"
case "${MYSQL_IMAGE:-}" in percona/*) export MYSQL_UID=1001 ;; esac
docker compose --profile replication up -d --wait replica

echo "CREATE USER IF NOT EXISTS lab_repl@'%' IDENTIFIED BY 'lab_only_password'; GRANT REPLICATION SLAVE ON *.* TO lab_repl@'%';" | sql db root
# A scenario's ALTER TABLE still waiting for its metadata lock makes the dump
# below fail with a deadlock, so end it first.
echo "SELECT CONCAT('KILL ', id, ';') FROM information_schema.processlist WHERE user = 'lab_ddl';" | sql db root -N | sql db root
# The replica needs the data as it was at the position it starts from.
dump_flags='--single-transaction --databases lab'
if is_mariadb; then dump_flags="$dump_flags --master-data=2"
elif [[ $(echo 'SELECT VERSION()' | sql db root -N) == 8.4.* || $(echo 'SELECT VERSION()' | sql db root -N) == 9.* ]]; then dump_flags="$dump_flags --source-data=2"
else dump_flags="$dump_flags --master-data=2"; fi
dump=$(docker compose exec -T db sh -c 'tool=$(command -v mariadb-dump || command -v mysqldump); MYSQL_PWD=lab_only_password exec "$tool" -uroot '"$dump_flags")
file=$(grep -m1 -o "_LOG_FILE='[^']*'" <<<"$dump" | cut -d"'" -f2)
position=$(grep -m1 -o '_LOG_POS=[0-9]*' <<<"$dump" | cut -d= -f2)
{ echo 'SET SESSION sql_log_bin=0;'; echo "$dump"; } | sql replica root

if is_mariadb; then
  start="CHANGE MASTER TO MASTER_HOST='db', MASTER_USER='lab_repl', MASTER_PASSWORD='lab_only_password', MASTER_LOG_FILE='$file', MASTER_LOG_POS=$position; START SLAVE;"
else
  version=$(echo 'SELECT VERSION()' | sql db root -N)
  if [[ $version == 5.* ]]; then
    start="CHANGE MASTER TO MASTER_HOST='db', MASTER_USER='lab_repl', MASTER_PASSWORD='lab_only_password', MASTER_LOG_FILE='$file', MASTER_LOG_POS=$position; START SLAVE;"
  else
    start="CHANGE REPLICATION SOURCE TO SOURCE_HOST='db', SOURCE_USER='lab_repl', SOURCE_PASSWORD='lab_only_password', SOURCE_LOG_FILE='$file', SOURCE_LOG_POS=$position, GET_SOURCE_PUBLIC_KEY=1; START REPLICA;"
  fi
fi
echo "$start" | sql replica root
# Replica-side copy of the monitoring user (it was created before the position).
echo "CREATE USER IF NOT EXISTS lab_monitor@'%' IDENTIFIED BY 'lab_only_password'; GRANT PROCESS, REPLICATION CLIENT ON *.* TO lab_monitor@'%'; GRANT SELECT ON performance_schema.* TO lab_monitor@'%'; GRANT SELECT ON lab.* TO lab_monitor@'%';" | sql replica root
if is_mariadb; then echo "GRANT SLAVE MONITOR ON *.* TO lab_monitor@'%';" | sql replica root 2>/dev/null || true; fi
# Fail loudly instead of leaving a stopped replica behind.
sleep 3
# --vertical instead of \G: newer clients ignore backslash commands on stdin.
status=$(echo 'SHOW SLAVE STATUS' | sql replica root --vertical 2>/dev/null || true)
[[ -n $status ]] || status=$(echo 'SHOW REPLICA STATUS' | sql replica root --vertical)
grep -qE '(Slave|Replica)_SQL_Running: Yes' <<<"$status" || { echo "Replica SQL thread is not running" >&2; exit 1; }
echo "Replica running."
