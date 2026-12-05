# Compatibility

An engine counts as supported only when it has an adapter that was run against a
real server. Appearing in the connection list means nothing by itself.

## DBX and platforms

| Environment | Status |
| --- | --- |
| DBX 0.6.77, Linux (Arch, `dbx-bin`, WebKitGTK on X11) | Certified by hand |
| Native Wayland, GPU rendering, Flatpak | Not tested |
| Windows, macOS | Not tested (CI only builds and unit-tests there) |
| Other DBX versions | Not tested. The manifest asks for Host API 1.4 or later |

## Engines

"Lab" means the adapter's statements ran against a real server through the
engine's command-line client (`node:sqlite` for SQLite). "In DBX" means it was
seen working inside DBX Desktop through DBX's own driver. Only a row with both is
certified.

| Engine | DBX type | Lab versions | In DBX | CI |
| --- | --- | --- | --- | --- |
| PostgreSQL | `postgres` | 12, 14, 17, 18 | 17.12 | Yes |
| MySQL | `mysql` | 5.7.44, 8.0.46, 8.4.13, 9.7.4 | 8.4.13 | Yes |
| MariaDB | `mysql` | 10.6.28, 10.11.20, 11.4.14, 13.1.2 | 11.4.14 | Yes |
| Percona Server | `mysql` | 8.0.46-37, 8.4.13-13 | 8.0.46 | Yes |
| Percona XtraDB Cluster | `mysql` | 8.0.46, one node only | No | No |
| SQL Server | `sqlserver` | 2022 CU28 (16.0.4325) | 16.0.4325 | No (licence) |
| ClickHouse | `clickhouse` | 24.8.14, 25.8.33 | 25.8.33 | Yes |
| SQLite | `sqlite` | Node's bundled SQLite | 3.51.3 | Yes |
| DuckDB | `duckdb` | 2.0.1 | No | Yes |
| Oracle | `oracle` | Free 23.26.4 | No | No (licence) |
| TiDB | `mysql` (detected) | 7.5.1 | No | Yes |
| CockroachDB | `postgres` (detected) | 25.4.0, 26.4.2 | No | Yes |
| OceanBase, MySQL mode | `mysql` (detected) | CE 4.4.2.1 | No | No |
| Snowflake | `snowflake` | **Never run** (experimental) | No | Parsing only |

## Features per engine

| Engine | Sessions | Blocking | Transactions | Variables | Status | Statement statistics | Replication | CPU per session |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PostgreSQL | Yes | Yes | Yes | Yes | Totals | With `pg_stat_statements` | Yes | No |
| MySQL, Percona, MariaDB | Yes | Yes | Yes | Yes | Yes | `performance_schema` | Yes | No |
| SQL Server | Yes | Yes | Yes | Yes | Counters | DMVs | Always On, untested | Yes |
| Oracle | Yes | Yes | Yes | Yes | Counters | `v$sqlstats` | Data Guard, untested | Yes |
| ClickHouse | Running queries only | No | No | Yes | Yes | `query_log` | Replicated tables | Yes |
| TiDB | Yes | Yes | Yes | Yes | Few counters | Statement summary | No | No |
| CockroachDB | Yes | No | No | Yes | No | No | No | No |
| OceanBase | Yes | Row locks | Yes | Yes | Counters | `GV$OB_SQLSTAT` | No | No |
| SQLite, DuckDB | None exist | No | No | Pragmas/settings | Size, memory | No | No | No |
| Snowflake | Running queries | Lock list | No | Parameters | No | No | No | No |

## Privileges

| Engine | Recommended grant | Without it |
| --- | --- | --- |
| PostgreSQL | `pg_monitor` | Other users' session detail hidden |
| MySQL family | `PROCESS`, `REPLICATION CLIENT`, `SELECT ON performance_schema.*` (MariaDB also `SLAVE MONITOR`) | Own sessions only |
| SQL Server 2016+ | `VIEW SERVER STATE` | Reduced process list |
| Oracle 12.2+ | `SELECT_CATALOG_ROLE` | Views unavailable |
| ClickHouse | `SELECT` on `system.processes`, `metrics`, `events`, `asynchronous_metrics`, `settings`, `server_settings`, `replicas`, `query_log`; `SHOW TABLES` for replicas | That section unavailable |
| TiDB | `PROCESS` | Own sessions only |
| CockroachDB | `SYSTEM VIEWACTIVITY` | Own sessions only |
| OceanBase | `PROCESS`, `SELECT ON oceanbase.*` | Own sessions only |

The statements sent are in `src/lib/adapters/<engine>/queries.ts`; every one is
checked against DBX's read-only classifier (`lab/gate/run.sh`). Missing
privileges or instrumentation show a reason, never a zero.

## Known limits

- CockroachDB: `crdb_internal` is restricted and `pg_stat_activity`/`pg_locks`
  are empty, so only `SHOW` statements are used.
- ClickHouse, Snowflake: a "session" is a running statement.
- Oracle: no AWR or ASH. Oracle needs DBX's agent driver.
- OceanBase Oracle-mode tenants: no adapter.

## The rest of the DBX catalog

DBX 0.6.77 declares 89 connection types (`plugins/connection-types/`).

**SQL-capable, no adapter, not supported.** Nothing here is written or tested;
speaking the MySQL or PostgreSQL protocol is not support. `access`, `argo`,
`bigquery`, `cassandra`, `cloudflare-d1`, `cnosdb`, `consul`, `dameng`,
`databend`, `databricks`, `db2`, `doris`, `dynamodb`, `exasol`, `firebird`,
`gaussdb`, `gbase`, `gbase8c`, `gbase8s`, `goldendb`, `h2`, `hbase`, `highgo`,
`hive`, `ignite`, `ignite3`, `impala`, `informix`, `iotdb`, `iris`, `jdbc`,
`kingbase`, `kwdb`, `kylin`, `kyuubi`, `manticoresearch`, `meilisearch`,
`nacos`, `oceanbase-oracle`, `opengauss`, `oscar`, `prestosql`, `questdb`,
`redshift`, `rqlite`, `salesforce`, `saphana`, `spanner`, `spark`, `starrocks`,
`sundb`, `tdengine`, `teradata`, `transwarp`, `trino`, `turso`, `uxdb`,
`vastbase`, `vertica`, `xugu`, `yashandb`, `zookeeper`.

**Blocked by the plugin API.** `queryData` refuses non-SQL connections:
`chromadb`, `couchdb`, `easysearch`, `elasticsearch`, `etcd`, `influxdb`,
`influxdb3`, `milvus`, `mongodb`, `nebula`, `neo4j`, `qdrant`, `redis`, `solr`,
`victoriametrics`, `weaviate`; also `mq`, `mqtt`, `plugin`. See
[proposals](proposals/DBX_API.md).
