#!/usr/bin/env bash
# Starts TiDB and creates the lab users and objects.
set -euo pipefail
cd "$(dirname "$0")"
docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
docker compose up -d
sql() { docker compose exec -T client mysql -hdb -P4000 -uroot "$@"; }
for _ in $(seq 60); do sql -e 'SELECT 1' >/dev/null 2>&1 && break; sleep 2; done
sql <<'SQL'
CREATE DATABASE lab;
CREATE TABLE lab.t (id INT PRIMARY KEY, v INT);
INSERT INTO lab.t VALUES (1, 1);
CREATE USER lab_monitor IDENTIFIED BY 'lab_only_password';
GRANT PROCESS ON *.* TO lab_monitor;
GRANT SELECT ON lab.* TO lab_monitor;
CREATE USER lab_limited IDENTIFIED BY 'lab_only_password';
GRANT SELECT ON lab.* TO lab_limited;
SQL
