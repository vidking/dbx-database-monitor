/**
 * CockroachDB statements. Only supported interfaces: crdb_internal is
 * restricted in current versions, and pg_stat_activity stays empty.
 */
import { MONITOR_TAG } from "../postgres/queries.ts";

export const MAX_SESSION_ROWS = 1000;
export const VARIABLE_ROWS = 3000;

export const identityQuery = () => `${MONITOR_TAG}
SELECT version() AS version, current_user AS user_name, current_database() AS database_name,
       has_system_privilege(current_user, 'VIEWACTIVITY') AS view_activity,
       has_system_privilege(current_user, 'VIEWACTIVITYREDACTED') AS view_redacted`;

export const nowQuery = () => `${MONITOR_TAG}
SELECT now() AS now`;

/** The server drops comments from the statements it reports. */
export const SESSIONS_STATEMENT = "SHOW CLUSTER SESSIONS";
export const sessionsQuery = () => `${MONITOR_TAG}
${SESSIONS_STATEMENT}`;

export const sessionVariablesQuery = () => `${MONITOR_TAG}
SHOW ALL`;

export const clusterSettingsQuery = () => `${MONITOR_TAG}
SHOW CLUSTER SETTINGS`;
