/**
 * SQL Server statements: single SELECTs over catalog views and dynamic
 * management views. Most DMVs need VIEW SERVER STATE (VIEW SERVER PERFORMANCE
 * STATE from 2022).
 */
import { MONITOR_TAG, QUERY_TEXT_LIMIT } from "../postgres/queries.ts";

export const MAX_ROWS = 1000;
export const VARIABLE_ROWS = 3000;
export const DIGEST_ROWS = 50;

export const identityQuery = () => `${MONITOR_TAG}
SELECT CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(128)) AS version,
       CAST(SERVERPROPERTY('Edition') AS nvarchar(128)) AS edition,
       SUSER_SNAME() AS user_name, DB_NAME() AS database_name,
       HAS_PERMS_BY_NAME(NULL, NULL, 'VIEW SERVER STATE') AS view_state`;

/**
 * Statement texts and client addresses need the server permission, so a login
 * without it gets the same list without those columns.
 */
export const sessionsQuery = (full: boolean) => `${MONITOR_TAG}
SELECT s.session_id, s.login_name, s.host_name, ${full ? "c.client_net_address, c.client_tcp_port" : "NULL AS client_net_address, NULL AS client_tcp_port"}, s.program_name,
       DB_NAME(COALESCE(r.database_id, s.database_id)) AS database_name,
       r.status AS request_status, s.status AS session_status, r.command, s.open_transaction_count,
       s.cpu_time AS cpu_ms, r.wait_type, r.blocking_session_id,
       DATEDIFF(second, r.start_time, GETDATE()) AS query_age_s,
       DATEDIFF(second, s.last_request_end_time, GETDATE()) AS idle_age_s,
       DATEDIFF(second, s.login_time, GETDATE()) AS session_age_s,
       ${full ? `SUBSTRING(t.text, 1, ${QUERY_TEXT_LIMIT})` : "NULL"} AS query_text,
       ${full ? `CASE WHEN LEN(t.text) > ${QUERY_TEXT_LIMIT} THEN 1 ELSE 0 END` : "0"} AS query_truncated
FROM sys.dm_exec_sessions s
LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id
${full ? `LEFT JOIN sys.dm_exec_connections c ON c.session_id = s.session_id AND c.parent_connection_id IS NULL
OUTER APPLY sys.dm_exec_sql_text(COALESCE(r.sql_handle, c.most_recent_sql_handle)) t
` : ""}WHERE s.is_user_process = 1
ORDER BY s.session_id`;

export const transactionsQuery = () => `${MONITOR_TAG}
SELECT st.session_id, DATEDIFF(second, MIN(a.transaction_begin_time), GETDATE()) AS age_s
FROM sys.dm_tran_session_transactions st
JOIN sys.dm_tran_active_transactions a ON a.transaction_id = st.transaction_id
WHERE st.is_user_transaction = 1
GROUP BY st.session_id`;

export const locksQuery = () => `${MONITOR_TAG}
SELECT l.request_session_id AS session_id, l.resource_type, l.request_mode, l.request_status,
       DB_NAME(l.resource_database_id) AS database_name,
       CASE WHEN l.resource_type = 'OBJECT' THEN OBJECT_NAME(l.resource_associated_entity_id, l.resource_database_id) END AS relation,
       w.wait_duration_ms
FROM sys.dm_tran_locks l
LEFT JOIN sys.dm_os_waiting_tasks w ON w.resource_address = l.lock_owner_address
WHERE l.resource_type <> 'DATABASE'
ORDER BY l.request_status DESC, l.request_session_id`;

export const serverQuery = () => `${MONITOR_TAG}
SELECT DATEDIFF(second, sqlserver_start_time, GETDATE()) AS uptime_s, @@MAX_CONNECTIONS AS max_connections,
       CAST(DATABASEPROPERTYEX(DB_NAME(), 'Updateability') AS nvarchar(32)) AS updateability
FROM sys.dm_os_sys_info`;

export const OVERVIEW_COUNTERS = [
  "Batch Requests/sec", "SQL Compilations/sec", "Transactions/sec", "Number of Deadlocks/sec", "User Connections",
  "Processes blocked", "Page life expectancy", "Page reads/sec", "Page writes/sec", "Total Server Memory (KB)",
  "Buffer cache hit ratio", "Buffer cache hit ratio base",
] as const;

export const overviewCountersQuery = () => `${MONITOR_TAG}
SELECT RTRIM(counter_name) AS name, cntr_value AS value
FROM sys.dm_os_performance_counters
WHERE RTRIM(counter_name) IN (${OVERVIEW_COUNTERS.map((name) => `'${name}'`).join(", ")})
  AND (RTRIM(instance_name) = '' OR instance_name = '_Total')`;

/** Plain values (65792) and cumulative counts (272696576); ratios need a base. */
export const statusQuery = () => `${MONITOR_TAG}
SELECT RTRIM(SUBSTRING(object_name, CHARINDEX(':', object_name) + 1, 128)) AS object_name,
       RTRIM(counter_name) AS name, RTRIM(instance_name) AS instance_name, cntr_value AS value, cntr_type
FROM sys.dm_os_performance_counters
WHERE cntr_type IN (65792, 272696576)
  AND (RTRIM(instance_name) = '' OR instance_name = '_Total')
ORDER BY object_name, counter_name`;

export const uptimeQuery = () => `${MONITOR_TAG}
SELECT DATEDIFF(second, sqlserver_start_time, GETDATE()) AS uptime_s FROM sys.dm_os_sys_info`;

export const configurationQuery = () => `${MONITOR_TAG}
SELECT name, CAST(value_in_use AS nvarchar(256)) AS value, description,
       CAST(minimum AS nvarchar(64)) AS minimum, CAST(maximum AS nvarchar(64)) AS maximum, is_dynamic
FROM sys.configurations
ORDER BY name`;

export const replicasQuery = () => `${MONITOR_TAG}
SELECT DB_NAME(database_id) AS database_name, CAST(replica_id AS nvarchar(40)) AS replica_id, is_local, is_primary_replica,
       synchronization_state_desc, synchronization_health_desc, is_suspended, suspend_reason_desc, secondary_lag_seconds
FROM sys.dm_hadr_database_replica_states
ORDER BY database_name`;

/** Texts come with their literals; the adapter masks them before keeping them. */
export const digestsQuery = () => `${MONITOR_TAG}
SELECT TOP (${DIGEST_ROWS}) DB_NAME(t.dbid) AS database_name, SUBSTRING(t.text, 1, 2000) AS digest_text,
       s.execution_count AS calls, s.total_elapsed_time / 1000000.0 AS total_s,
       s.total_elapsed_time / 1000000.0 / NULLIF(s.execution_count, 0) AS avg_s,
       s.total_rows AS rows_sent, CONVERT(nvarchar(30), s.last_execution_time, 126) AS last_seen
FROM sys.dm_exec_query_stats s
CROSS APPLY sys.dm_exec_sql_text(s.sql_handle) t
WHERE t.text NOT LIKE '%dbx-database-monitor%'
ORDER BY s.total_elapsed_time DESC`;
