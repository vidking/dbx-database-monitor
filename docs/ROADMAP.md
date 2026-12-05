# Roadmap

Nothing here is promised. A feature is done only after verification inside DBX.

## 0.2.0 (current, unreleased)

Global Server Monitor for PostgreSQL, MySQL, MariaDB and Percona Server.

## Next

- Certify on Windows, macOS, Flatpak and native Wayland.
- Database Health summary.
- Timeline: filters by server, user and severity; export.
- Optionally hide the monitor's own pooled sessions from the process list.
- PostgreSQL query analytics (`pg_stat_statements`, only where already installed)
  and replication.
- Galera and multi-node replication tests.

## Engines

- P1: SQL Server, Oracle, ClickHouse, Snowflake.
- P2: Redis, MongoDB, Elasticsearch — blocked until DBX offers an API
  ([proposals](proposals/DBX_API.md)).

## Blocked by DBX

Cancel query, kill session, edit variables.
