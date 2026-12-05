#!/usr/bin/env bash
# Starts Oracle Database Free and creates the lab users and objects.
set -euo pipefail
cd "$(dirname "$0")"
docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
docker compose up -d
for _ in $(seq 150); do docker compose logs db 2>&1 | grep -q 'DATABASE IS READY' && break; sleep 2; done
docker compose exec -T db sqlplus -s system/Lab_only_password1@//localhost/FREEPDB1 <<'SQL'
WHENEVER SQLERROR EXIT FAILURE
CREATE USER lab_monitor IDENTIFIED BY Lab_only_password1;
GRANT CREATE SESSION, SELECT_CATALOG_ROLE TO lab_monitor;
CREATE USER lab_limited IDENTIFIED BY Lab_only_password1;
GRANT CREATE SESSION TO lab_limited;
CREATE USER lab IDENTIFIED BY Lab_only_password1 QUOTA UNLIMITED ON users;
GRANT CREATE SESSION, CREATE TABLE TO lab;
CREATE TABLE lab.t (id INT PRIMARY KEY, v INT);
INSERT INTO lab.t VALUES (1, 1);
COMMIT;
EXIT
SQL
