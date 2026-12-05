/**
 * Snowflake statements, written from Snowflake's documentation and NEVER run
 * against an account: see docs/COMPATIBILITY.md.
 */
import { MONITOR_TAG } from "../postgres/queries.ts";

export const MAX_ROWS = 1000;
export const VARIABLE_ROWS = 3000;

export const identityQuery = () => `${MONITOR_TAG}
SELECT CURRENT_VERSION() AS version, CURRENT_USER() AS user_name, CURRENT_DATABASE() AS database_name`;

/** The limit applies before the filter, so it must be generous. */
export const runningQuery = () => `${MONITOR_TAG}
SELECT query_id, query_text, user_name, database_name, warehouse_name, session_id, execution_status, query_type, total_elapsed_time
FROM TABLE(INFORMATION_SCHEMA.QUERY_HISTORY(RESULT_LIMIT => 10000))
WHERE LOWER(execution_status) IN ('running', 'queued', 'blocked', 'resuming_warehouse')
ORDER BY total_elapsed_time DESC`;

export const locksQuery = () => `${MONITOR_TAG}
SHOW LOCKS`;

export const parametersQuery = () => `${MONITOR_TAG}
SHOW PARAMETERS`;
