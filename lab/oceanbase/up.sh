#!/usr/bin/env bash
# Starts OceanBase and creates the lab users and objects in the "test" tenant.
set -euo pipefail
cd "$(dirname "$0")"
docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
docker compose up -d
for _ in $(seq 300); do docker compose logs db 2>&1 | grep -q 'boot success' && break; sleep 2; done
docker compose exec -T client mysql -hdb -P2881 -uroot@test <<'SQL'
CREATE DATABASE IF NOT EXISTS lab;
CREATE TABLE lab.t (id INT PRIMARY KEY, v INT);
INSERT INTO lab.t VALUES (1, 1);
CREATE USER lab_monitor IDENTIFIED BY 'lab_only_password';
GRANT PROCESS ON *.* TO lab_monitor;
GRANT SELECT ON oceanbase.* TO lab_monitor;
GRANT SELECT ON lab.* TO lab_monitor;
CREATE USER lab_limited IDENTIFIED BY 'lab_only_password';
GRANT SELECT ON lab.* TO lab_limited;
SQL
