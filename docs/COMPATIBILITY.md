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

## Supported engines

| Server | DBX type | Lab-tested versions (adapter SQL) | Seen inside DBX |
| --- | --- | --- | --- |
| PostgreSQL | `postgres` | 12, 14, 17, 18 | 17.12 |
| MySQL | `mysql` | 5.7.44, 8.0.46, 8.4.13, 9.7.4 | 8.4.13 |
| MariaDB | `mysql` (the MariaDB tile is a MySQL profile) | 10.6.28, 10.11.20, 11.4.14, 13.1.2 | 11.4.14 |
| Percona Server | `mysql` | 8.0.46-37, 8.4.13-13 | 8.0.46 |
| Percona XtraDB Cluster | `mysql` | 8.0.46, **one node only** | Not tested |

Lab tests use the engine's command-line client, not DBX's driver.

## Capabilities per family

| Capability | PostgreSQL | MySQL / Percona | MariaDB |
| --- | --- | --- | --- |
| Process list, long queries, blocking | Yes | Yes (needs `PROCESS`) | Yes (needs `PROCESS`) |
| Transactions, locks, blocking tree | Yes | Yes (InnoDB and metadata locks) | Yes; metadata locks need 10.5+ |
| Wait information | Wait events | Thread state and lock waits | Thread state and lock waits |
| Variables (read only) | `pg_settings` | `SHOW GLOBAL VARIABLES` | Adds metadata from `SYSTEM_VARIABLES` (10.1+) |
| Status counters and rates | `pg_stat_database` totals | `SHOW GLOBAL STATUS` | `SHOW GLOBAL STATUS` |
| InnoDB view | Not applicable | Yes | Yes |
| Query analytics | Not built | `performance_schema` digests | `performance_schema` digests, if enabled |
| Scheduled events | No native scheduler | Event Scheduler | Event Scheduler |
| Replication | Not built | Source and replica status | Source and replica status |
| CPU time per session | Not exposed | Not collected | Not collected |

Missing privileges or disabled instrumentation show a reason, never a zero.

## The rest of the DBX catalog

DBX 0.6.77 declares 89 connection types
(`plugins/connection-types/`). Two types, `postgres` and `mysql`, have an
adapter here; the `mysql` one covers MariaDB and Percona Server.

### SQL engines without an adapter (68)

DBX lets plugins send them read-only statements, so an adapter is possible. None
is written or tested.

Priority (P1): `clickhouse`, `oracle`, `snowflake`, `sqlserver`.

| Engine | Likely source of sessions (unverified) |
| --- | --- |
| SQL Server | `sys.dm_exec_requests`, `sys.dm_exec_sessions` |
| Oracle | `v$session`, `v$sql` |
| ClickHouse | `system.processes` |
| Snowflake | `QUERY_HISTORY` table functions |

Others: `access`, `argo`, `bigquery`, `cassandra`, `cloudflare-d1`, `cnosdb`, `consul`, `dameng`, `databend`, `databricks`, `db2`, `doris`, `duckdb`, `dynamodb`, `exasol`, `firebird`, `gaussdb`, `gbase`, `gbase8c`, `gbase8s`, `goldendb`, `h2`, `hbase`, `highgo`, `hive`, `ignite`, `ignite3`, `impala`, `informix`, `iotdb`, `iris`, `jdbc`, `kingbase`, `kwdb`, `kylin`, `kyuubi`, `manticoresearch`, `meilisearch`, `nacos`, `oceanbase-oracle`, `opengauss`, `oscar`, `prestosql`, `questdb`, `redshift`, `rqlite`, `salesforce`, `saphana`, `spanner`, `spark`, `sqlite`, `starrocks`, `sundb`, `tdengine`, `teradata`, `transwarp`, `trino`, `turso`, `uxdb`, `vastbase`, `vertica`, `xugu`, `yashandb`, `zookeeper`.

Wire compatibility is not support: an engine that speaks the MySQL or PostgreSQL
protocol may lack the views the adapter reads.

### Blocked by the DBX plugin API (19)

`queryData` refuses connections that are not SQL-capable
(`require_sql_connection`), so a plugin cannot read them at all:

- Non-SQL engines (P2): `chromadb`, `couchdb`, `easysearch`, `elasticsearch`, `etcd`, `influxdb`, `influxdb3`, `milvus`, `mongodb`, `nebula`, `neo4j`, `qdrant`, `redis`, `solr`, `victoriametrics`, `weaviate`.
- Not databases for this purpose: `mq`, `mqtt`, `plugin`.

Supporting them needs a new host API: see
[proposals](proposals/DBX_API.md).
