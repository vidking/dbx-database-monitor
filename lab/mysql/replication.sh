#!/usr/bin/env bash
# Adds a replica of the running lab server (run up.sh first).
set -euo pipefail
source "$(dirname "$0")/common.sh"
case "${MYSQL_IMAGE:-}" in percona/*) export MYSQL_UID=1001 ;; esac
docker compose --profile replication up -d --wait replica

echo "CREATE USER IF NOT EXISTS lab_repl@'%' IDENTIFIED BY 'lab_only_password'; GRANT REPLICATION SLAVE ON *.* TO lab_repl@'%';" | sql db root
if is_mariadb; then
  read -r file position _ < <(echo 'SHOW MASTER STATUS' | sql db root -N)
  start="CHANGE MASTER TO MASTER_HOST='db', MASTER_USER='lab_repl', MASTER_PASSWORD='lab_only_password', MASTER_LOG_FILE='$file', MASTER_LOG_POS=$position; START SLAVE;"
else
  version=$(echo 'SELECT VERSION()' | sql db root -N)
  # 8.4 removed SHOW MASTER STATUS and CHANGE MASTER.
  if [[ $version == 5.* || $version == 8.0.* ]]; then status='SHOW MASTER STATUS'; else status='SHOW BINARY LOG STATUS'; fi
  read -r file position _ < <(echo "$status" | sql db root -N)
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
echo "Replica running."
