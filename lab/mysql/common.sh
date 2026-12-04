# Shared by the MySQL-family lab scripts.
cd "$(dirname "${BASH_SOURCE[0]}")"

# sql <service> <user> [client options...]  (statements on stdin)
sql() {
  local service="$1" user="$2"
  shift 2
  docker compose exec -T "$service" sh -c \
    'client=$(command -v mariadb || command -v mysql); MYSQL_PWD=lab_only_password exec "$client" -u"$0" "$@"' "$user" "$@"
}

is_mariadb() { echo 'SELECT VERSION()' | sql "${1:-db}" root -N | grep -qi mariadb; }
