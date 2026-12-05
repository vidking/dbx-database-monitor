#!/usr/bin/env bash
# Prints, once a second, which lab servers are still running the probe query.
# Usage: lab/probe/watch.sh SECONDS name=container:client ...  (client: mysql, mariadb or psql)
seconds=$1; shift
for _ in $(seq "$seconds"); do
  line=$(date -u +%H:%M:%S)
  for target in "$@"; do
    name=${target%%=*}; rest=${target#*=}; container=${rest%:*}; client=${rest##*:}
    if [[ $client == psql ]]; then
      n=$(docker exec "$container" psql -U postgres -d lab -Atc "SELECT count(*) FROM pg_stat_activity WHERE state = 'active' AND query LIKE '%timeout-probe%' AND query NOT LIKE '%pg_stat_activity%'")
    else
      n=$(docker exec -e MYSQL_PWD=lab_only_password "$container" "$client" -uroot -N -e "SELECT COUNT(*) FROM information_schema.processlist WHERE info LIKE '%timeout-probe%' AND info NOT LIKE '%processlist%'")
    fi
    line+=" $name=$n"
  done
  echo "$line"
  read -t 1 <> <(:) || true
done
