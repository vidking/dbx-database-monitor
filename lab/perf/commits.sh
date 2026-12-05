#!/bin/sh
# Server-side count of work done, independent of what the plugin reports.
# DBX runs each plugin query as one autocommit transaction.
#   commits.sh <count> > before          # "server epoch commits" per line
#   commits.sh <count> before            # rates since that file
set -eu
now() {
  i=1
  while [ "$i" -le "$1" ]; do
    printf '%s ' "$i"
    docker exec "$(printf 'dbxmon-perf-%03d' "$i")" psql -tAF ' ' -U postgres -c \
      "SELECT extract(epoch FROM now()), xact_commit FROM pg_stat_database WHERE datname = 'postgres'"
    i=$((i + 1))
  done
}
if [ -z "${2:-}" ]; then
  now "$1"
else
  now "$1" | awk 'NR == FNR { t[$1] = $2; c[$1] = $3; next }
    { r = ($3 - c[$1]) / ($2 - t[$1]); total += r; n++; if (min == "" || r < min) min = r; if (r > max) max = r }
    END { printf "servers=%d tx_per_s_total=%.2f per_server_min=%.3f mean=%.3f max=%.3f\n", n, total, min, total / n, max }' "$2" -
fi
