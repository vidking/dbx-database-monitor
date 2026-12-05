/**
 * Every statement the ClickHouse adapter sends. Each one must be a single
 * read-only SELECT that passes DBX's read-only gate (see lab/gate).
 */
import { MONITOR_TAG, QUERY_TEXT_LIMIT } from "../postgres/queries.ts";

export const MAX_SESSION_ROWS = 1000;
export const VARIABLE_ROWS = 3000;
export const REPLICA_ROWS = 200;
export const DIGEST_ROWS = 50;

export const identityQuery = () => `${MONITOR_TAG}
SELECT version() AS version, currentUser() AS user_name, currentDatabase() AS database_name`;

export const sessionsQuery = () => `${MONITOR_TAG}
SELECT query_id, user, toString(address) AS client_address, port AS client_port, current_database AS database_name,
       elapsed, query_kind, client_name, memory_usage,
       ProfileEvents['OSCPUVirtualTimeMicroseconds'] AS cpu_us,
       substringUTF8(query, 1, ${QUERY_TEXT_LIMIT}) AS query_text,
       lengthUTF8(query) > ${QUERY_TEXT_LIMIT} AS query_truncated
FROM system.processes
ORDER BY elapsed DESC`;

const list = (names: readonly string[]) => names.map((name) => `'${name}'`).join(", ");

export const CONNECTION_METRICS = ["TCPConnection", "HTTPConnection", "MySQLConnection", "PostgreSQLConnection"] as const;
export const GAUGES = [...CONNECTION_METRICS, "Query", "MemoryTracking", "BackgroundMergesAndMutationsPoolTask", "DelayedInserts"] as const;
/** system.events omits counters that are still zero. */
export const COUNTERS = ["Query", "SelectQuery", "InsertQuery", "FailedQuery", "SelectedRows", "InsertedRows"] as const;

export const uptimeQuery = () => `${MONITOR_TAG}
SELECT uptime() AS uptime_s`;

export const gaugesQuery = () => `${MONITOR_TAG}
SELECT metric AS name, value FROM system.metrics WHERE metric IN (${list(GAUGES)})`;

export const countersQuery = () => `${MONITOR_TAG}
SELECT event AS name, value FROM system.events WHERE event IN (${list(COUNTERS)})`;

export const maxConnectionsQuery = () => `${MONITOR_TAG}
SELECT value FROM system.server_settings WHERE name = 'max_connections'`;

export const eventsStatusQuery = () => `${MONITOR_TAG}
SELECT event AS name, toString(value) AS value FROM system.events ORDER BY event`;

export const metricsStatusQuery = () => `${MONITOR_TAG}
SELECT metric AS name, toString(value) AS value FROM system.metrics ORDER BY metric`;

export const asyncStatusQuery = () => `${MONITOR_TAG}
SELECT metric AS name, toString(value) AS value FROM system.asynchronous_metrics ORDER BY metric`;

/** Values as they apply to the monitoring session. */
export const settingsQuery = () => `${MONITOR_TAG}
SELECT name, value, description, \`default\` AS default_value, type, readonly
FROM system.settings ORDER BY name`;

export const serverSettingsQuery = () => `${MONITOR_TAG}
SELECT name, value, description, \`default\` AS default_value, type
FROM system.server_settings ORDER BY name`;

export const replicasQuery = () => `${MONITOR_TAG}
SELECT database AS database_name, \`table\` AS table_name, zookeeper_path, is_readonly, is_session_expired,
       absolute_delay, queue_size, active_replicas, total_replicas, last_queue_update_exception, zookeeper_exception
FROM system.replicas
ORDER BY database, \`table\``;

/** Statement shapes of the last day; normalizeQuery replaces literals. */
export const digestsQuery = () => `${MONITOR_TAG}
SELECT any(current_database) AS database_name,
       substringUTF8(any(normalizeQuery(query)), 1, 2000) AS digest_text,
       count() AS calls,
       sum(query_duration_ms) / 1000 AS total_s,
       avg(query_duration_ms) / 1000 AS avg_s,
       sum(read_rows) AS rows_examined,
       sum(result_rows) AS rows_sent,
       toString(max(event_time)) AS last_seen
FROM system.query_log
WHERE type = 'QueryFinish' AND is_initial_query AND event_time > now() - INTERVAL 1 DAY
  AND query NOT LIKE '${MONITOR_TAG}%'
GROUP BY normalized_query_hash
ORDER BY total_s DESC
LIMIT ${DIGEST_ROWS}`;
