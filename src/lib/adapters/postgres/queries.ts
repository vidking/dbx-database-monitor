/**
 * Every statement the PostgreSQL adapter sends. Each one must be a single
 * read-only SELECT that passes DBX's read-only gate (see lab/gate).
 */

/** Marks our own statements in pg_stat_activity. */
export const MONITOR_TAG = "/* dbx-database-monitor */";

export const versionQuery = () => `${MONITOR_TAG}
SELECT version() AS version`;

export const DIGEST_ROWS = 50;

/** Only used where the extension is already installed; it is never created. */
export const statementsQuery = (versionNum: number) => {
  // PostgreSQL 13 split planning from execution time.
  const time = versionNum >= 130000 ? "exec_time" : "time";
  return `${MONITOR_TAG}
SELECT d.datname AS database_name, left(s.query, 2000) AS digest_text, s.calls AS calls,
       s.total_${time} / 1000 AS total_s, s.mean_${time} / 1000 AS avg_s, s.rows AS rows_sent
FROM pg_stat_statements s
LEFT JOIN pg_catalog.pg_database d ON d.oid = s.dbid
WHERE s.query NOT LIKE '%dbx-database-monitor%'
ORDER BY s.total_${time} DESC
LIMIT ${DIGEST_ROWS}`;
};

export const standbysQuery = () => `${MONITOR_TAG}
SELECT application_name, pg_catalog.host(client_addr) AS client, state, sync_state,
       EXTRACT(EPOCH FROM replay_lag) AS lag_s
FROM pg_catalog.pg_stat_replication
ORDER BY application_name, client_addr`;

export const inactiveSlotsQuery = () => `${MONITOR_TAG}
SELECT slot_name, slot_type FROM pg_catalog.pg_replication_slots WHERE NOT active ORDER BY slot_name`;

/** Empty on a primary. Lag is zero when everything received has been replayed. */
export const receiverQuery = () => `${MONITOR_TAG}
SELECT r.status AS state, r.sender_host AS source, pg_catalog.pg_is_wal_replay_paused() AS paused,
       CASE WHEN pg_catalog.pg_last_wal_receive_lsn() = pg_catalog.pg_last_wal_replay_lsn() THEN 0
            ELSE EXTRACT(EPOCH FROM now() - pg_catalog.pg_last_xact_replay_timestamp()) END AS lag_s
FROM (SELECT 1 WHERE pg_catalog.pg_is_in_recovery()) standby
LEFT JOIN pg_catalog.pg_stat_wal_receiver r ON true`;

export const settingsQuery = () => `${MONITOR_TAG}
SELECT name, setting, unit, short_desc, boot_val, vartype, context
FROM pg_catalog.pg_settings
ORDER BY name`;

export const STATUS_COUNTERS = [
  "xact_commit", "xact_rollback", "blks_read", "blks_hit", "tup_returned", "tup_fetched",
  "tup_inserted", "tup_updated", "tup_deleted", "conflicts", "temp_files", "temp_bytes", "deadlocks",
];

export const statusQuery = () => `${MONITOR_TAG}
SELECT EXTRACT(EPOCH FROM now() - pg_catalog.pg_postmaster_start_time())::bigint AS uptime_s,
       pg_catalog.sum(numbackends) AS numbackends,
       ${STATUS_COUNTERS.map((name) => `pg_catalog.sum(${name})::text AS ${name}`).join(",\n       ")}
FROM pg_catalog.pg_stat_database`;

export const MIN_SERVER_VERSION = 120000;
export const QUERY_TEXT_LIMIT = 4000;

export function capabilitiesQuery(): string {
  return `${MONITOR_TAG}
SELECT current_setting('server_version_num') AS version_num,
       current_setting('server_version') AS version,
       current_database() AS database_name,
       current_user AS user_name,
       pg_has_role(current_user, 'pg_read_all_stats', 'USAGE') AS can_read_all_stats,
       to_regclass('pg_stat_statements') IS NOT NULL AS has_statements`;
}

export function overviewQuery(): string {
  return `${MONITOR_TAG}
SELECT extract(epoch FROM clock_timestamp() - pg_postmaster_start_time()) AS uptime_s,
       current_setting('max_connections') AS max_connections,
       current_setting('superuser_reserved_connections') AS reserved_connections,
       pg_is_in_recovery() AS in_recovery,
       a.client_connections, a.active, a.idle, a.idle_in_transaction, a.lock_waiting, a.restricted_sessions,
       d.commits, d.rollbacks, d.blocks_read, d.blocks_hit, d.rows_returned, d.rows_written, d.deadlocks, d.temp_bytes
FROM (
  SELECT count(*) FILTER (WHERE backend_type = 'client backend' OR (backend_type IS NULL AND datid IS NOT NULL)) AS client_connections,
         count(*) FILTER (WHERE backend_type = 'client backend' AND state = 'active' AND pid <> pg_backend_pid()) AS active,
         count(*) FILTER (WHERE backend_type = 'client backend' AND state = 'idle') AS idle,
         count(*) FILTER (WHERE backend_type = 'client backend' AND state LIKE 'idle in transaction%') AS idle_in_transaction,
         count(*) FILTER (WHERE wait_event_type = 'Lock') AS lock_waiting,
         count(*) FILTER (WHERE query = '<insufficient privilege>') AS restricted_sessions
  FROM pg_stat_activity
) a
CROSS JOIN (
  SELECT sum(xact_commit) AS commits,
         sum(xact_rollback) AS rollbacks,
         sum(blks_read) AS blocks_read,
         sum(blks_hit) AS blocks_hit,
         sum(tup_returned) AS rows_returned,
         sum(tup_inserted + tup_updated + tup_deleted) AS rows_written,
         sum(deadlocks) AS deadlocks,
         sum(temp_bytes) AS temp_bytes
  FROM pg_stat_database
) d`;
}

export function sessionsQuery(versionNum: number): string {
  const leader = versionNum >= 130000 ? "a.leader_pid" : "NULL";
  // pg_blocking_pids briefly locks the lock manager, so it only runs for
  // sessions that are actually waiting on a lock. Ordering keeps blockers and
  // old transactions when the row limit truncates the result.
  return `${MONITOR_TAG}
SELECT a.pid,
       ${leader} AS leader_pid,
       a.datname AS database_name,
       a.usename AS user_name,
       a.application_name,
       host(a.client_addr) AS client,
       a.backend_type,
       a.state,
       a.wait_event_type,
       a.wait_event,
       extract(epoch FROM clock_timestamp() - a.xact_start) AS xact_age_s,
       extract(epoch FROM clock_timestamp() - a.query_start) AS query_age_s,
       extract(epoch FROM clock_timestamp() - a.state_change) AS state_age_s,
       extract(epoch FROM clock_timestamp() - a.backend_start) AS backend_age_s,
       left(a.query, ${QUERY_TEXT_LIMIT}) AS query,
       length(a.query) > ${QUERY_TEXT_LIMIT} AS query_truncated,
       CASE WHEN a.wait_event_type = 'Lock' THEN array_to_string(pg_blocking_pids(a.pid), ',') END AS blocked_by
FROM pg_stat_activity a
WHERE a.pid <> pg_backend_pid()
ORDER BY a.xact_start ASC NULLS LAST, a.pid`;
}

export function locksQuery(versionNum: number): string {
  const waitAge = versionNum >= 140000 ? "extract(epoch FROM clock_timestamp() - l.waitstart)" : "NULL";
  // Relation names can only be resolved for the current database; elsewhere
  // the OID is shown. The regclass cast takes no lock on the relation.
  return `${MONITOR_TAG}
SELECT l.pid,
       l.locktype AS lock_type,
       l.mode,
       l.granted,
       d.datname AS database_name,
       CASE WHEN d.datname = current_database() THEN l.relation::regclass::text ELSE l.relation::text END AS relation,
       l.transactionid::text AS transaction_id,
       ${waitAge} AS wait_age_s
FROM pg_locks l
LEFT JOIN pg_database d ON d.oid = l.database
WHERE l.pid IS DISTINCT FROM pg_backend_pid()
  AND (l.locktype <> 'virtualxid' OR NOT l.granted)
ORDER BY l.granted, l.pid`;
}
