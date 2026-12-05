/**
 * Every statement the MySQL-family adapter sends. Each one must be a single
 * read-only statement that passes DBX's read-only gate (see lab/gate). SHOW is
 * preferred for status and variables because it works on every version without
 * performance_schema.
 */
import { MONITOR_TAG } from "../postgres/queries.ts";

export const QUERY_TEXT_LIMIT = 4000;
export const MAX_ROWS = 1000;
// One extra row tells the host that the result was cut.
const ROW_CAP = `LIMIT ${MAX_ROWS + 1}`;

const tagged = (sql: string) => `${MONITOR_TAG}\n${sql}`;
const quoted = (names: string[]) => names.map((name) => `'${name}'`).join(", ");

export const STATUS_NAMES = [
  "Uptime", "Threads_connected", "Threads_running", "Max_used_connections", "Connections", "Aborted_connects", "Aborted_clients",
  "Questions", "Com_commit", "Com_rollback", "Slow_queries", "Bytes_received", "Bytes_sent",
  "Created_tmp_disk_tables",
  "Innodb_buffer_pool_read_requests", "Innodb_buffer_pool_reads",
  "Innodb_buffer_pool_pages_total", "Innodb_buffer_pool_pages_free",
  "Innodb_data_reads", "Innodb_data_writes", "Innodb_data_read", "Innodb_data_written",
  "Innodb_rows_read", "Innodb_rows_inserted", "Innodb_rows_updated", "Innodb_rows_deleted",
  "Innodb_row_lock_waits", "Innodb_row_lock_time", "Innodb_row_lock_current_waits",
  // Reported by MariaDB and some Percona builds; MySQL keeps it in INNODB_METRICS.
  "Innodb_deadlocks",
];

export const VARIABLE_NAMES = [
  "max_connections", "innodb_buffer_pool_size", "read_only", "super_read_only", "event_scheduler",
  "wsrep_provider", "gtid_mode", "gtid_executed", "gtid_binlog_pos", "gtid_slave_pos",
];

export const WSREP_NAMES = [
  "wsrep_cluster_size", "wsrep_cluster_status", "wsrep_connected", "wsrep_ready", "wsrep_local_state_comment",
  "wsrep_flow_control_paused", "wsrep_local_recv_queue_avg", "wsrep_local_send_queue_avg", "wsrep_cert_deps_distance",
];

export const versionQuery = () => `${MONITOR_TAG}
SELECT VERSION() AS version`;

export const identityQuery = () =>
  tagged(`SELECT VERSION() AS version, @@version_comment AS version_comment, CURRENT_USER() AS user_name,
       DATABASE() AS database_name, @@performance_schema AS performance_schema`);

export const statusQuery = () => tagged(`SHOW GLOBAL STATUS WHERE Variable_name IN (${quoted(STATUS_NAMES)})`);
export const variablesQuery = () => tagged(`SHOW GLOBAL VARIABLES WHERE Variable_name IN (${quoted(VARIABLE_NAMES)})`);
export const VARIABLE_ROWS = 2000;

export const allStatusQuery = () => tagged("SHOW GLOBAL STATUS");
export const allVariablesQuery = () => tagged("SHOW GLOBAL VARIABLES");

/** MariaDB 10.1 and later describe their variables. */
export const mariaVariablesQuery = () =>
  tagged(`SELECT LOWER(VARIABLE_NAME) AS name, GLOBAL_VALUE AS value, DEFAULT_VALUE AS default_value,
       VARIABLE_COMMENT AS description, VARIABLE_TYPE AS type, READ_ONLY AS read_only
FROM information_schema.SYSTEM_VARIABLES
WHERE GLOBAL_VALUE IS NOT NULL
ORDER BY VARIABLE_NAME
LIMIT ${VARIABLE_ROWS}`);

export const clusterQuery = () => tagged(`SHOW GLOBAL STATUS WHERE Variable_name IN (${quoted(WSREP_NAMES)})`);

/** Cheap probes: each fails when the object or the privilege is missing. */
export const probes = {
  transactions: () => tagged("SELECT trx_id FROM information_schema.INNODB_TRX LIMIT 1"),
  dataLockWaits: () => tagged("SELECT ENGINE FROM performance_schema.data_lock_waits LIMIT 1"),
  legacyLockWaits: () => tagged("SELECT requesting_trx_id FROM information_schema.INNODB_LOCK_WAITS LIMIT 1"),
  metadataLocks: () =>
    tagged(`SELECT i.ENABLED AS enabled FROM performance_schema.setup_instruments i
WHERE i.NAME = 'wait/lock/metadata/sql/mdl'
  AND EXISTS (SELECT 1 FROM performance_schema.metadata_locks)
  AND EXISTS (SELECT 1 FROM performance_schema.threads)`),
  analytics: () => tagged("SELECT DIGEST FROM performance_schema.events_statements_summary_by_digest LIMIT 1"),
  connectAttributes: () => tagged("SELECT PROCESSLIST_ID FROM performance_schema.session_connect_attrs LIMIT 1"),
};

export function sessionsQuery(options: { timeMs: boolean; programName: boolean }): string {
  const join = options.programName
    ? `\nLEFT JOIN performance_schema.session_connect_attrs a ON a.PROCESSLIST_ID = p.ID AND a.ATTR_NAME = 'program_name'`
    : "";
  // Busy and old statements first, so a truncated result keeps what matters.
  return tagged(`SELECT p.ID AS pid, p.USER AS user_name, p.HOST AS client, p.DB AS database_name,
       p.COMMAND AS command, ${options.timeMs ? "p.TIME_MS / 1000" : "p.TIME"} AS time_s, p.STATE AS thread_state,
       LEFT(p.INFO, ${QUERY_TEXT_LIMIT}) AS query, CHAR_LENGTH(p.INFO) > ${QUERY_TEXT_LIMIT} AS query_truncated,
       ${options.programName ? "a.ATTR_VALUE" : "NULL"} AS application_name
FROM information_schema.PROCESSLIST p${join}
WHERE p.ID <> CONNECTION_ID()
ORDER BY p.COMMAND = 'Sleep', p.TIME DESC, p.ID
${ROW_CAP}`);
}

// InnoDB stores these times in the server's system time zone.
const SERVER_NOW = "CONVERT_TZ(NOW(), @@session.time_zone, 'SYSTEM')";

export const transactionsQuery = () =>
  tagged(`SELECT trx_mysql_thread_id AS pid, trx_state, trx_isolation_level AS isolation,
       trx_rows_locked AS rows_locked, trx_rows_modified AS rows_modified, trx_tables_locked AS tables_locked,
       TIMESTAMPDIFF(SECOND, trx_started, ${SERVER_NOW}) AS age_s
FROM information_schema.INNODB_TRX
ORDER BY trx_started
${ROW_CAP}`);

/** Who waits for whom on InnoDB row and table locks. */
export function lockWaitsQuery(dataLocks: boolean): string {
  const source = dataLocks ? "performance_schema.data_lock_waits" : "information_schema.INNODB_LOCK_WAITS";
  const requesting = dataLocks ? "w.REQUESTING_ENGINE_TRANSACTION_ID" : "w.requesting_trx_id";
  const blocking = dataLocks ? "w.BLOCKING_ENGINE_TRANSACTION_ID" : "w.blocking_trx_id";
  return tagged(`SELECT r.trx_mysql_thread_id AS waiter, b.trx_mysql_thread_id AS blocker
FROM ${source} w
JOIN information_schema.INNODB_TRX r ON r.trx_id = ${requesting}
JOIN information_schema.INNODB_TRX b ON b.trx_id = ${blocking}`);
}

/**
 * Metadata lock waits. A pending request is blocked by a conflicting granted
 * lock, or by an exclusive request queued ahead of it.
 */
export const metadataWaitsQuery = () =>
  tagged(`SELECT DISTINCT wt.PROCESSLIST_ID AS waiter, ht.PROCESSLIST_ID AS blocker
FROM performance_schema.metadata_locks w
JOIN performance_schema.metadata_locks h
  ON h.OBJECT_TYPE = w.OBJECT_TYPE AND h.OBJECT_SCHEMA <=> w.OBJECT_SCHEMA AND h.OBJECT_NAME <=> w.OBJECT_NAME
 AND h.OWNER_THREAD_ID <> w.OWNER_THREAD_ID
JOIN performance_schema.threads wt ON wt.THREAD_ID = w.OWNER_THREAD_ID
JOIN performance_schema.threads ht ON ht.THREAD_ID = h.OWNER_THREAD_ID
WHERE w.LOCK_STATUS = 'PENDING'
  AND ((h.LOCK_STATUS = 'GRANTED' AND (w.LOCK_TYPE = 'EXCLUSIVE'
          OR h.LOCK_TYPE IN ('EXCLUSIVE', 'SHARED_NO_WRITE', 'SHARED_NO_READ_WRITE')))
    OR (h.LOCK_STATUS = 'PENDING' AND h.LOCK_TYPE = 'EXCLUSIVE' AND w.LOCK_TYPE <> 'EXCLUSIVE'))`);

export const deadlockMetricQuery = () =>
  tagged("SELECT `COUNT` AS deadlocks FROM information_schema.INNODB_METRICS WHERE NAME = 'lock_deadlocks'");

export function lockListQuery(dataLocks: boolean): string {
  if (dataLocks) {
    return tagged(`SELECT t.trx_mysql_thread_id AS pid, l.LOCK_TYPE AS lock_type, l.LOCK_MODE AS mode,
       l.LOCK_STATUS = 'GRANTED' AS granted, l.OBJECT_SCHEMA AS database_name,
       CONCAT_WS('.', l.OBJECT_NAME, l.INDEX_NAME) AS relation, l.ENGINE_TRANSACTION_ID AS transaction_id,
       CASE WHEN l.LOCK_STATUS <> 'GRANTED' THEN TIMESTAMPDIFF(SECOND, t.trx_wait_started, ${SERVER_NOW}) END AS wait_age_s
FROM performance_schema.data_locks l
LEFT JOIN information_schema.INNODB_TRX t ON t.trx_id = l.ENGINE_TRANSACTION_ID
ORDER BY l.LOCK_STATUS = 'GRANTED', t.trx_mysql_thread_id
${ROW_CAP}`);
  }
  // Older servers expose only the locks involved in a wait.
  return tagged(`SELECT t.trx_mysql_thread_id AS pid, l.lock_type, l.lock_mode AS mode,
       COALESCE(t.trx_requested_lock_id <> l.lock_id, 1) AS granted, NULL AS database_name,
       CONCAT_WS(' ', l.lock_table, l.lock_index) AS relation, l.lock_trx_id AS transaction_id,
       CASE WHEN t.trx_requested_lock_id = l.lock_id THEN TIMESTAMPDIFF(SECOND, t.trx_wait_started, ${SERVER_NOW}) END AS wait_age_s
FROM information_schema.INNODB_LOCKS l
LEFT JOIN information_schema.INNODB_TRX t ON t.trx_id = l.lock_trx_id
ORDER BY granted, t.trx_mysql_thread_id
${ROW_CAP}`);
}

export const metadataLockListQuery = () =>
  tagged(`SELECT t.PROCESSLIST_ID AS pid, 'METADATA' AS lock_type, m.LOCK_TYPE AS mode,
       m.LOCK_STATUS = 'GRANTED' AS granted, m.OBJECT_SCHEMA AS database_name, m.OBJECT_NAME AS relation,
       NULL AS transaction_id, NULL AS wait_age_s
FROM performance_schema.metadata_locks m
JOIN performance_schema.threads t ON t.THREAD_ID = m.OWNER_THREAD_ID
WHERE m.OBJECT_TYPE = 'TABLE' AND t.PROCESSLIST_ID <> CONNECTION_ID()
  AND m.OBJECT_SCHEMA NOT IN ('performance_schema', 'information_schema')
ORDER BY m.LOCK_STATUS = 'GRANTED', t.PROCESSLIST_ID
${ROW_CAP}`);

export const ANALYTICS_LIMIT = 100;

/** Digest texts are normalised by the server: literals are already replaced. */
export const analyticsQuery = () =>
  tagged(`SELECT SCHEMA_NAME AS schema_name, LEFT(DIGEST_TEXT, 2000) AS digest_text, COUNT_STAR AS calls,
       SUM_TIMER_WAIT / 1000000000000 AS total_s, AVG_TIMER_WAIT / 1000000000000 AS avg_s,
       SUM_ROWS_EXAMINED AS rows_examined, SUM_ROWS_SENT AS rows_sent,
       SUM_CREATED_TMP_TABLES AS tmp_tables, SUM_CREATED_TMP_DISK_TABLES AS tmp_disk_tables,
       SUM_SELECT_SCAN AS full_scans, SUM_NO_INDEX_USED AS no_index_used, CAST(LAST_SEEN AS CHAR) AS last_seen
FROM performance_schema.events_statements_summary_by_digest
ORDER BY SUM_TIMER_WAIT DESC
LIMIT ${ANALYTICS_LIMIT}`);

const UNIT_SECONDS = "CASE INTERVAL_FIELD WHEN 'SECOND' THEN 1 WHEN 'MINUTE' THEN 60 WHEN 'HOUR' THEN 3600 WHEN 'DAY' THEN 86400 WHEN 'WEEK' THEN 604800 END";
const EVENT_NOW = "CONVERT_TZ(NOW(), @@session.time_zone, TIME_ZONE)";

/**
 * The next run is only derived for enabled recurring events with a fixed-length
 * unit; months and compound intervals stay unknown.
 */
export const eventsQuery = () => {
  const period = `(${UNIT_SECONDS} * CAST(INTERVAL_VALUE AS UNSIGNED))`;
  return tagged(`SELECT EVENT_SCHEMA AS event_schema, EVENT_NAME AS event_name, DEFINER AS definer, STATUS AS status,
       EVENT_TYPE AS event_type, CAST(EXECUTE_AT AS CHAR) AS execute_at, CAST(INTERVAL_VALUE AS CHAR) AS interval_value,
       INTERVAL_FIELD AS interval_field, CAST(STARTS AS CHAR) AS starts, CAST(ENDS AS CHAR) AS ends,
       CAST(LAST_EXECUTED AS CHAR) AS last_executed, TIME_ZONE AS time_zone, EVENT_COMMENT AS event_comment,
       CASE
         WHEN STATUS <> 'ENABLED' OR (ENDS IS NOT NULL AND ENDS < ${EVENT_NOW}) THEN NULL
         WHEN EVENT_TYPE = 'ONE TIME' THEN NULLIF(GREATEST(TIMESTAMPDIFF(SECOND, ${EVENT_NOW}, EXECUTE_AT), -1), -1)
         WHEN STARTS > ${EVENT_NOW} THEN TIMESTAMPDIFF(SECOND, ${EVENT_NOW}, STARTS)
         ELSE ${period} - MOD(TIMESTAMPDIFF(SECOND, STARTS, ${EVENT_NOW}), ${period})
       END AS next_in_s
FROM information_schema.EVENTS
ORDER BY EVENT_SCHEMA, EVENT_NAME
${ROW_CAP}`);
};

const hex = (text: string) => Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();

/** Names are compared as hex so no identifier can change the statement. */
export const eventDefinitionQuery = (schema: string, name: string) =>
  tagged(`SELECT LEFT(EVENT_DEFINITION, ${QUERY_TEXT_LIMIT}) AS definition
FROM information_schema.EVENTS
WHERE HEX(EVENT_SCHEMA) = '${hex(schema)}' AND HEX(EVENT_NAME) = '${hex(name)}'`);

export type ReplicaStatement = "replica" | "slave" | "allSlaves";

export const replicaStatusQuery = (statement: ReplicaStatement) =>
  tagged({ replica: "SHOW REPLICA STATUS", slave: "SHOW SLAVE STATUS", allSlaves: "SHOW ALL SLAVES STATUS" }[statement]);

export const replicaCountQuery = () =>
  tagged("SELECT COUNT(*) AS replicas FROM information_schema.PROCESSLIST WHERE COMMAND LIKE 'Binlog Dump%'");
