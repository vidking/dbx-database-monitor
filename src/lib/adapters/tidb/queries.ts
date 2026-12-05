/**
 * TiDB statements. TiDB speaks the MySQL protocol but its monitoring sources
 * are its own information_schema tables.
 */
import { MONITOR_TAG } from "../postgres/queries.ts";

export const MAX_ROWS = 1000;
export const VARIABLE_ROWS = 3000;
export const DIGEST_ROWS = 50;
const TEXT_LIMIT = 4000;

export const identityQuery = () => `${MONITOR_TAG}
SELECT VERSION() AS version, CURRENT_USER() AS user_name, DATABASE() AS database_name,
       @@global.max_connections AS max_connections`;

export const uptimeQuery = () => `${MONITOR_TAG}
SHOW GLOBAL STATUS LIKE 'Uptime'`;

export const sessionsQuery = () => `${MONITOR_TAG}
SELECT INSTANCE AS instance, CAST(ID AS CHAR) AS id, USER AS user_name, HOST AS client, DB AS database_name,
       COMMAND AS command, TIME AS time_s, STATE AS state, MEM AS memory_bytes,
       SUBSTRING(INFO, 1, ${TEXT_LIMIT}) AS query_text, CHAR_LENGTH(INFO) > ${TEXT_LIMIT} AS query_truncated
FROM information_schema.cluster_processlist
ORDER BY TIME DESC`;

export const transactionsQuery = () => `${MONITOR_TAG}
SELECT CAST(SESSION_ID AS CHAR) AS session_id, STATE AS state, WAITING_TIME AS waiting_s,
       TIMESTAMPDIFF(MICROSECOND, START_TIME, NOW(6)) / 1000000 AS age_s
FROM information_schema.cluster_tidb_trx`;

export const lockWaitsQuery = () => `${MONITOR_TAG}
SELECT CAST(w.SESSION_ID AS CHAR) AS waiter, CAST(h.SESSION_ID AS CHAR) AS holder, l.KEY_INFO AS key_info, w.WAITING_TIME AS waiting_s
FROM information_schema.data_lock_waits l
JOIN information_schema.cluster_tidb_trx w ON w.ID = l.TRX_ID
JOIN information_schema.cluster_tidb_trx h ON h.ID = l.CURRENT_HOLDING_TRX_ID`;

export const variablesQuery = () => `${MONITOR_TAG}
SHOW GLOBAL VARIABLES`;

export const statusQuery = () => `${MONITOR_TAG}
SHOW GLOBAL STATUS`;

export const digestsQuery = () => `${MONITOR_TAG}
SELECT SCHEMA_NAME AS schema_name, SUBSTRING(DIGEST_TEXT, 1, 2000) AS digest_text, EXEC_COUNT AS calls,
       SUM_LATENCY / 1000000000 AS total_s, AVG_LATENCY / 1000000000 AS avg_s, LAST_SEEN AS last_seen
FROM information_schema.cluster_statements_summary
ORDER BY SUM_LATENCY DESC
LIMIT ${DIGEST_ROWS}`;
