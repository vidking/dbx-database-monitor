#!/usr/bin/env bash
# Starts the server named by MYSQL_IMAGE and creates the lab users and objects.
set -euo pipefail
source "$(dirname "$0")/common.sh"
# Percona images run mysqld as uid 1001.
case "${MYSQL_IMAGE:-}" in percona/*) export MYSQL_UID=1001 ;; esac
docker compose --profile replication down --volumes --remove-orphans >/dev/null 2>&1 || true
docker compose up -d --wait db

# lab_monitor has full visibility; lab_limited shows the restricted-user path.
# The other users own one scenario each so tests can recognise their sessions.
sql db root <<'SQL'
CREATE USER lab_monitor@'%' IDENTIFIED BY 'lab_only_password';
GRANT PROCESS, REPLICATION CLIENT ON *.* TO lab_monitor@'%';
GRANT SELECT ON performance_schema.* TO lab_monitor@'%';
GRANT SELECT, EVENT ON lab.* TO lab_monitor@'%';
CREATE USER lab_limited@'%' IDENTIFIED BY 'lab_only_password';
GRANT SELECT ON lab.* TO lab_limited@'%';
CREATE USER lab_long@'%' IDENTIFIED BY 'lab_only_password';
CREATE USER lab_blocker@'%' IDENTIFIED BY 'lab_only_password';
CREATE USER lab_waiter@'%' IDENTIFIED BY 'lab_only_password';
CREATE USER lab_second@'%' IDENTIFIED BY 'lab_only_password';
CREATE USER lab_reader@'%' IDENTIFIED BY 'lab_only_password';
CREATE USER lab_ddl@'%' IDENTIFIED BY 'lab_only_password';
GRANT ALL ON lab.* TO lab_long@'%', lab_blocker@'%', lab_waiter@'%', lab_second@'%', lab_reader@'%', lab_ddl@'%';

USE lab;
CREATE TABLE accounts (id int PRIMARY KEY, balance decimal(12,2) NOT NULL);
INSERT INTO accounts VALUES (1,100),(2,100),(3,100),(4,100);
CREATE TABLE audit (id int AUTO_INCREMENT PRIMARY KEY, at datetime NOT NULL);
CREATE TABLE catalog (id int PRIMARY KEY);
CREATE EVENT lab_every_minute ON SCHEDULE EVERY 1 MINUTE DO INSERT INTO audit (at) VALUES (NOW());
CREATE EVENT lab_once ON SCHEDULE AT NOW() + INTERVAL 1 DAY DO DELETE FROM audit WHERE at < NOW() - INTERVAL 7 DAY;
CREATE EVENT lab_disabled ON SCHEDULE EVERY 1 MONTH DISABLE COMMENT 'kept off' DO DELETE FROM audit;
SQL

# MariaDB split the replica status privilege out of REPLICATION CLIENT.
if is_mariadb; then
  echo "GRANT SLAVE MONITOR ON *.* TO lab_monitor@'%';" | sql db root 2>/dev/null || true
fi
echo "FLUSH PRIVILEGES;" | sql db root
echo "Lab ready: $(echo 'SELECT VERSION()' | sql db root -N)"
