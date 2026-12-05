#!/usr/bin/env bash
# Starts SQL Server and creates the lab logins and objects.
set -euo pipefail
cd "$(dirname "$0")"
docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
docker compose up -d
sql() { docker compose exec -T db /opt/mssql-tools18/bin/sqlcmd -C -b -S localhost -U sa -P Lab_only_password1 "$@"; }
for _ in $(seq 90); do sql -Q 'SELECT 1' >/dev/null 2>&1 && break; sleep 2; done
sql -Q "
CREATE DATABASE lab;"
sql -d lab -Q "
CREATE TABLE t (id int PRIMARY KEY, v int);
INSERT INTO t VALUES (1, 1);
CREATE LOGIN lab_monitor WITH PASSWORD = 'Lab_only_password1', DEFAULT_DATABASE = lab;
CREATE USER lab_monitor FOR LOGIN lab_monitor;
CREATE LOGIN lab_limited WITH PASSWORD = 'Lab_only_password1', DEFAULT_DATABASE = lab;
CREATE USER lab_limited FOR LOGIN lab_limited;"
sql -Q "GRANT VIEW SERVER STATE TO lab_monitor;"
