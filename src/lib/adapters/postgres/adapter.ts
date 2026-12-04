import { errorMessage, isCycleFatal } from "../../monitor/errors";
import type { Lock, MonitorAdapter, Overview, QueryRows, QueryRunner, Section, ServerInfo, Session, Snapshot } from "../../monitor/types";
import { toBool, toNumber, toText } from "../../monitor/value";
import { capabilitiesQuery, locksQuery, MIN_SERVER_VERSION, MONITOR_TAG, overviewQuery, sessionsQuery } from "./queries";

export const MAX_SESSION_ROWS = 1000;
export const MAX_LOCK_ROWS = 1000;
const RESTRICTED = "<insufficient privilege>";

export class UnsupportedServerError extends Error {}

type Row = Record<string, unknown>;

export function parseServerInfo(row: Row | undefined): ServerInfo {
  const versionNum = toNumber(row?.version_num);
  if (!row || versionNum === null) throw new UnsupportedServerError("The server did not report a PostgreSQL version");
  if (versionNum < MIN_SERVER_VERSION) throw new UnsupportedServerError(`PostgreSQL 12 or newer is required (server reports ${toText(row.version)})`);
  return {
    versionNum,
    version: toText(row.version) ?? String(versionNum),
    database: toText(row.database_name) ?? "",
    user: toText(row.user_name) ?? "",
    canReadAllStats: toBool(row.can_read_all_stats) === true,
  };
}

/**
 * Without pg_read_all_stats, state and wait columns of other users' sessions are
 * null, so counts derived from them would silently under-report. They are
 * published as unavailable instead.
 */
export function parseOverview(row: Row | undefined): Overview {
  if (!row) throw new Error("The server returned no overview row");
  const restricted = toNumber(row.restricted_sessions);
  const visible = (value: unknown) => (restricted !== null && restricted > 0 ? null : toNumber(value));
  return {
    uptimeS: toNumber(row.uptime_s),
    maxConnections: toNumber(row.max_connections),
    reservedConnections: toNumber(row.reserved_connections),
    inRecovery: toBool(row.in_recovery),
    clientConnections: toNumber(row.client_connections),
    active: visible(row.active),
    idle: visible(row.idle),
    idleInTransaction: visible(row.idle_in_transaction),
    lockWaiting: visible(row.lock_waiting),
    restrictedSessions: restricted,
    counters: {
      commits: toNumber(row.commits),
      rollbacks: toNumber(row.rollbacks),
      blocksRead: toNumber(row.blocks_read),
      blocksHit: toNumber(row.blocks_hit),
      rowsReturned: toNumber(row.rows_returned),
      rowsWritten: toNumber(row.rows_written),
      deadlocks: toNumber(row.deadlocks),
      tempBytes: toNumber(row.temp_bytes),
    },
  };
}

export function parseSession(row: Row): Session | null {
  const pid = toNumber(row.pid);
  if (pid === null) return null;
  const query = toText(row.query);
  const restricted = query === RESTRICTED;
  return {
    pid,
    leaderPid: toNumber(row.leader_pid),
    database: toText(row.database_name),
    user: toText(row.user_name),
    application: toText(row.application_name) || null,
    client: toText(row.client),
    backendType: toText(row.backend_type),
    state: toText(row.state),
    waitEventType: toText(row.wait_event_type),
    waitEvent: toText(row.wait_event),
    xactAgeS: toNumber(row.xact_age_s),
    queryAgeS: toNumber(row.query_age_s),
    stateAgeS: toNumber(row.state_age_s),
    backendAgeS: toNumber(row.backend_age_s),
    query: restricted ? null : query || null,
    queryTruncated: toBool(row.query_truncated) === true,
    restricted,
    blockedBy: (toText(row.blocked_by) ?? "")
      .split(",")
      .filter((part) => part !== "")
      .map(Number)
      .filter(Number.isInteger),
    isMonitor: query?.startsWith(MONITOR_TAG) === true,
  };
}

export function parseLock(row: Row): Lock {
  return {
    pid: toNumber(row.pid),
    lockType: toText(row.lock_type) ?? "",
    mode: toText(row.mode) ?? "",
    granted: toBool(row.granted) === true,
    database: toText(row.database_name),
    relation: toText(row.relation),
    transactionId: toText(row.transaction_id),
    waitAgeS: toNumber(row.wait_age_s),
  };
}

async function section<T>(load: () => Promise<{ data: T; truncated: boolean }>): Promise<Section<T>> {
  try {
    return { ok: true, ...(await load()) };
  } catch (error) {
    if (isCycleFatal(error)) throw error;
    return { ok: false, error: errorMessage(error) };
  }
}

const list = <T>(result: QueryRows, parse: (row: Row) => T | null) => ({
  data: result.rows.map(parse).filter((item): item is T => item !== null),
  truncated: result.truncated,
});

export const postgresAdapter: MonitorAdapter = {
  engine: "postgres",

  async detect(run: QueryRunner): Promise<ServerInfo> {
    return parseServerInfo((await run(capabilitiesQuery(), 1)).rows[0]);
  },

  /** Statements run one after another: they share the user's connection pool. */
  async sample(run: QueryRunner, info: ServerInfo, options: { includeLocks: boolean }): Promise<Snapshot> {
    const overview = await section(async () => ({ data: parseOverview((await run(overviewQuery(), 1)).rows[0]), truncated: false }));
    const sessions = await section(async () => list(await run(sessionsQuery(info.versionNum), MAX_SESSION_ROWS), parseSession));
    const locks = options.includeLocks
      ? await section(async () => list(await run(locksQuery(info.versionNum), MAX_LOCK_ROWS), parseLock))
      : null;
    // Nothing readable at all is a failed cycle, so the poller backs off.
    if (!overview.ok && !sessions.ok) throw new Error(sessions.error);
    return { takenAt: Date.now(), overview, sessions, locks };
  },
};
