#!/usr/bin/env bash
# Starts ClickHouse and creates the lab users and objects.
set -euo pipefail
cd "$(dirname "$0")"
docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
docker compose up -d --wait db
docker compose exec -T db clickhouse-client -u lab_admin --password lab_only_password --multiquery <<'SQL'
CREATE DATABASE lab;
CREATE TABLE lab.events (id UInt64, note String) ENGINE = ReplicatedMergeTree('/lab/events', 'r1') ORDER BY id;
INSERT INTO lab.events SELECT number, 'lab' FROM numbers(1000);
CREATE USER lab_monitor IDENTIFIED BY 'lab_only_password';
GRANT SELECT ON system.processes TO lab_monitor;
GRANT SELECT ON system.metrics TO lab_monitor;
GRANT SELECT ON system.events TO lab_monitor;
GRANT SELECT ON system.asynchronous_metrics TO lab_monitor;
GRANT SELECT ON system.settings TO lab_monitor;
GRANT SELECT ON system.server_settings TO lab_monitor;
GRANT SELECT ON system.replicas TO lab_monitor;
GRANT SELECT ON system.query_log TO lab_monitor;
-- system.replicas only lists tables the user may see.
GRANT SHOW TABLES ON lab.* TO lab_monitor;
-- Sees running statements and little else.
CREATE USER lab_limited IDENTIFIED BY 'lab_only_password';
GRANT SELECT ON system.processes TO lab_limited;
SQL
