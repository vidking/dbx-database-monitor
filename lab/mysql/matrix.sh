#!/usr/bin/env bash
# Runs the lab tests, then the replica test, against each image given.
set -uo pipefail
cd "$(dirname "$0")/../.."
for image in "$@"; do
  export MYSQL_IMAGE="$image"
  echo "=== $image"
  if ! lab/mysql/up.sh >"${TMPDIR:-/tmp}/dbx-monitor-lab-up.log" 2>&1; then echo "UP FAILED"; tail -5 "${TMPDIR:-/tmp}/dbx-monitor-lab-up.log"; continue; fi
  tail -1 "${TMPDIR:-/tmp}/dbx-monitor-lab-up.log"
  lab/mysql/scenarios.sh 90 >/dev/null 2>&1 || echo "SCENARIOS FAILED"
  sleep 2
  npm run -s test:lab:mysql 2>&1 | grep -v DBX_UI | grep -E '^(MySQL|MariaDB|Percona)|Tests |✓|×|Error|expected|Received|^ FAIL' | head -30
  if lab/mysql/replication.sh >"${TMPDIR:-/tmp}/dbx-monitor-lab-rep.log" 2>&1; then
    sleep 3
    LAB_REPLICA=1 npx vitest run tests/mysql.lab.test.ts --mode lab -t replica 2>&1 | grep -E 'Tests |Error|expected|Received|^ FAIL' | head -12
  else
    echo "REPLICATION SETUP FAILED"; tail -5 "${TMPDIR:-/tmp}/dbx-monitor-lab-rep.log"
  fi
done
docker compose -f lab/mysql/docker-compose.yml --profile replication down --volumes >/dev/null 2>&1
