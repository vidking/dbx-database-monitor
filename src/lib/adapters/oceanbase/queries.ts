/**
 * OceanBase, MySQL-mode tenants. Its own views in the `oceanbase` database need
 * SELECT there.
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
SELECT CAST(ID AS CHAR) AS id, USER AS user_name, CONCAT(USER_CLIENT_IP, ':', USER_CLIENT_PORT) AS client, HOST AS host,
       DB AS database_name, COMMAND AS command, TIME AS time_s, STATE AS state, TRANS_STATE AS trans_state,
       CAST(TRANS_ID AS CHAR) AS trans_id, SUBSTRING(INFO, 1, ${TEXT_LIMIT}) AS query_text,
       CHAR_LENGTH(INFO) > ${TEXT_LIMIT} AS query_truncated
FROM oceanbase.GV$OB_PROCESSLIST
ORDER BY TIME DESC`;

/** What a user without the views can still list: its own sessions. */
export const ownSessionsQuery = () => `${MONITOR_TAG}
SHOW FULL PROCESSLIST`;

export const transactionsQuery = () => `${MONITOR_TAG}
SELECT CAST(SESSION_ID AS CHAR) AS session_id, TIMESTAMPDIFF(MICROSECOND, CTX_CREATE_TIME, NOW(6)) / 1000000 AS age_s
FROM oceanbase.GV$OB_TRANSACTION_PARTICIPANTS`;

/** A waiting row lock names the holder's session in ID2. */
export const lockWaitsQuery = () => `${MONITOR_TAG}
SELECT CAST(TRANS_ID AS CHAR) AS waiter_trans, CAST(ID2 AS CHAR) AS holder, TYPE AS lock_type, REQUEST AS mode, CTIME AS wait_us
FROM oceanbase.GV$OB_LOCKS
WHERE BLOCK = 1 AND TYPE = 'TR'`;

export const variablesQuery = () => `${MONITOR_TAG}
SHOW GLOBAL VARIABLES`;

export const OVERVIEW_STATISTICS = ["trans commit count", "trans rollback count", "sql select count", "sql insert count", "sql update count", "sql delete count"] as const;

export const overviewStatisticsQuery = () => `${MONITOR_TAG}
SELECT name AS name, SUM(value) AS value FROM oceanbase.GV$SYSSTAT
WHERE name IN (${OVERVIEW_STATISTICS.map((name) => `'${name}'`).join(", ")})
GROUP BY name`;

export const statusQuery = () => `${MONITOR_TAG}
SELECT name AS name, SUM(value) AS value FROM oceanbase.GV$SYSSTAT GROUP BY name ORDER BY name`;

export const digestsQuery = () => `${MONITOR_TAG}
SELECT SUBSTRING(MAX(QUERY_SQL), 1, 2000) AS digest_text, SUM(EXECUTIONS_TOTAL) AS calls,
       SUM(ELAPSED_TIME_TOTAL) / 1000000 AS total_s,
       SUM(ELAPSED_TIME_TOTAL) / 1000000 / NULLIF(SUM(EXECUTIONS_TOTAL), 0) AS avg_s
FROM oceanbase.GV$OB_SQLSTAT
WHERE QUERY_SQL NOT LIKE '%dbx-database-monitor%'
GROUP BY SQL_ID
ORDER BY total_s DESC
LIMIT ${DIGEST_ROWS}`;
