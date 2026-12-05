/**
 * Oracle Database statements over dynamic performance views, which need
 * SELECT_CATALOG_ROLE or grants on the V_$ views. Nothing here reads AWR or
 * Active Session History, which are separately licensed.
 *
 * Oracle drops a leading comment from the SQL text it reports, so the monitor's
 * tag follows SELECT.
 */
import { MONITOR_TAG } from "../postgres/queries.ts";

export const MAX_ROWS = 1000;
export const VARIABLE_ROWS = 5000;
export const DIGEST_ROWS = 50;

export const identityQuery = () => `SELECT ${MONITOR_TAG} p.version_full AS version, SYS_CONTEXT('USERENV', 'SESSION_USER') AS user_name,
       SYS_CONTEXT('USERENV', 'CON_NAME') AS database_name
FROM product_component_version p
WHERE p.product LIKE 'Oracle%'`;

export const sessionsQuery = () => `SELECT ${MONITOR_TAG} s.sid AS sid, s.username AS user_name, s.status AS status, s.schemaname AS schema_name,
       s.machine AS machine, s.program AS program, s.event AS event, s.wait_class AS wait_class, s.state AS wait_state,
       s.last_call_et AS last_call_s, (SYSDATE - s.logon_time) * 86400 AS session_age_s,
       CASE WHEN s.blocking_session_status = 'VALID' THEN s.blocking_session END AS blocker,
       (SYSDATE - t.start_date) * 86400 AS xact_age_s, t.used_urec AS undo_records,
       c.value AS cpu_cs, q.sql_text AS query_text
FROM v$session s
LEFT JOIN v$transaction t ON t.addr = s.taddr
LEFT JOIN v$sesstat c ON c.sid = s.sid
  AND c.statistic# = (SELECT n.statistic# FROM v$statname n WHERE n.name = 'CPU used by this session')
LEFT JOIN v$sqlstats q ON q.sql_id = COALESCE(s.sql_id, s.prev_sql_id)
WHERE s.type = 'USER'
ORDER BY s.sid`;

export const locksQuery = () => `SELECT ${MONITOR_TAG} l.sid AS sid, l.type AS lock_type, l.lmode AS held, l.request AS requested, l.ctime AS age_s,
       o.owner || '.' || o.object_name AS relation
FROM v$lock l
LEFT JOIN all_objects o ON l.type = 'TM' AND o.object_id = l.id1
WHERE l.type IN ('TM', 'TX', 'UL')
ORDER BY l.request DESC, l.sid`;

export const instanceQuery = () => `SELECT ${MONITOR_TAG} (SYSDATE - i.startup_time) * 86400 AS uptime_s, d.database_role AS database_role, d.open_mode AS open_mode,
       (SELECT p.value FROM v$parameter p WHERE p.name = 'sessions') AS max_sessions
FROM v$instance i CROSS JOIN v$database d`;

export const OVERVIEW_STATISTICS = [
  "user commits", "user rollbacks", "execute count", "session logical reads", "physical reads", "redo size",
  "parse count (hard)", "enqueue deadlocks", "db block gets from cache", "consistent gets from cache", "physical reads cache",
] as const;

export const overviewStatisticsQuery = () => `SELECT ${MONITOR_TAG} name AS name, value AS value FROM v$sysstat
WHERE name IN (${OVERVIEW_STATISTICS.map((name) => `'${name}'`).join(", ")})`;

export const uptimeQuery = () => `SELECT ${MONITOR_TAG} (SYSDATE - startup_time) * 86400 AS uptime_s FROM v$instance`;

export const statusQuery = () => `SELECT ${MONITOR_TAG} name AS name, value AS value FROM v$sysstat ORDER BY name`;

export const parametersQuery = () => `SELECT ${MONITOR_TAG} name AS name, display_value AS value, description AS description, isdefault AS is_default,
       issys_modifiable AS modifiable, type AS type
FROM v$parameter
ORDER BY name`;

/** Standby destinations of a primary. */
export const destinationsQuery = () => `SELECT ${MONITOR_TAG} dest_name AS name, destination AS destination, status AS status, error AS error
FROM v$archive_dest
WHERE target = 'STANDBY' AND destination IS NOT NULL`;

/** Lags, reported on a standby only. */
export const dataguardQuery = () => `SELECT ${MONITOR_TAG} name AS name, value AS value FROM v$dataguard_stats WHERE name IN ('apply lag', 'transport lag')`;

/** Texts come with their literals; the adapter masks them before keeping them. */
export const digestsQuery = () => `SELECT ${MONITOR_TAG} sql_text AS digest_text, executions AS calls, elapsed_time / 1000000 AS total_s,
       elapsed_time / 1000000 / NULLIF(executions, 0) AS avg_s, rows_processed AS rows_sent,
       TO_CHAR(last_active_time, 'YYYY-MM-DD HH24:MI:SS') AS last_seen
FROM v$sqlstats
WHERE sql_text NOT LIKE '%dbx-database-monitor%'
ORDER BY elapsed_time DESC
FETCH FIRST ${DIGEST_ROWS} ROWS ONLY`;
