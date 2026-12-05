import { list, section, UnsupportedServerError } from "../../monitor/errors";
import type { Lock, MetricSpec, MonitorAdapter, Overview, QueryRunner, Replication, ReplicationChannel, ServerInfo, Session, Snapshot } from "../../monitor/types";
import { toBool, toNumber, toText } from "../../monitor/value";
import { cockroachAdapter } from "../cockroach/adapter";
import { capabilitiesQuery, locksQuery, MIN_SERVER_VERSION, MONITOR_TAG, overviewQuery, sessionsQuery, settingsQuery, STATUS_COUNTERS, statusQuery, versionQuery, DIGEST_ROWS, inactiveSlotsQuery, receiverQuery, standbysQuery, statementsQuery } from "./queries";
import { statusItem, variable } from "../../monitor/catalog";
import { redactSql } from "../../monitor/redact";

export const MAX_SESSION_ROWS = 1000;
export const MAX_LOCK_ROWS = 1000;
const RESTRICTED = "<insufficient privilege>";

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
    vendor: "PostgreSQL",
    unavailable: toBool(row.has_statements) === true ? {} : { analytics: "featureUnavailable" },
    features: {},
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
    role: toBool(row.in_recovery) === null ? null : toBool(row.in_recovery) ? "standby" : "primary",
    clientConnections: toNumber(row.client_connections),
    active: visible(row.active),
    idle: visible(row.idle),
    idleInTransaction: visible(row.idle_in_transaction),
    lockWaiting: visible(row.lock_waiting),
    restrictedSessions: restricted,
    values: {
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

export const parseStatement = (row: Row) => {
  const text = toText(row.digest_text);
  return {
    schema: toText(row.database_name),
    // Constants are already replaced, except in utility statements.
    text: text === null ? null : redactSql(text, "postgres"),
    calls: toNumber(row.calls),
    totalS: toNumber(row.total_s),
    avgS: toNumber(row.avg_s),
    rowsExamined: null,
    rowsSent: toNumber(row.rows_sent),
    tmpTables: null,
    tmpDiskTables: null,
    fullScans: null,
    noIndexUsed: null,
    lastSeen: null,
  };
};

export function parseReplication(standbys: Row[], receiver: Row[], slots: Row[]): Replication {
  const channels: ReplicationChannel[] = standbys.map((row) => ({
    name: toText(row.application_name) || toText(row.client) || "standby",
    source: toText(row.client),
    receiverRunning: toText(row.state) === null ? null : toText(row.state) === "streaming",
    receiverState: [toText(row.state), toText(row.sync_state)].filter(Boolean).join(", ") || null,
    applierRunning: null,
    lagS: toNumber(row.lag_s),
    lastError: null,
    gtid: null,
  }));
  for (const row of receiver) {
    const paused = toBool(row.paused);
    channels.push({
      name: "wal receiver",
      source: toText(row.source),
      receiverRunning: toText(row.state) === "streaming",
      receiverState: toText(row.state),
      applierRunning: paused === null ? null : !paused,
      lagS: toNumber(row.lag_s),
      lastError: null,
      gtid: null,
    });
  }
  // A slot nobody reads from holds back WAL.
  for (const row of slots) {
    channels.push({
      name: `slot ${toText(row.slot_name)}`,
      source: toText(row.slot_type),
      receiverRunning: false,
      receiverState: "inactive",
      applierRunning: null,
      lagS: null,
      lastError: null,
      gtid: null,
    });
  }
  const downstream = standbys.length + slots.length > 0;
  const role = receiver.length ? (downstream ? "both" : "replica") : downstream ? "source" : "none";
  return { role, channels, replicas: standbys.length, cluster: null };
}

export const VARIABLE_ROWS = 2000;

export const parseSetting = (row: Row) => {
  const name = toText(row.name);
  if (name === null) return null;
  const context = toText(row.context);
  return variable(name, toText(row.setting), {
    unit: toText(row.unit),
    description: toText(row.short_desc),
    defaultValue: toText(row.boot_val),
    type: toText(row.vartype),
    modifiable: context === null ? null : context !== "internal",
  });
};

export function parseStatus(row: Row | undefined) {
  if (!row) throw new Error("The server returned no statistics row");
  return {
    uptimeS: toNumber(row.uptime_s),
    items: [
      statusItem("uptime_s", toText(row.uptime_s), "gauge"),
      statusItem("numbackends", toText(row.numbackends), "gauge"),
      ...STATUS_COUNTERS.map((name) => statusItem(name, toText(row[name]), "counter")),
    ],
  };
}

const METRICS: MetricSpec[] = [
  { label: "tps", kind: "rate", keys: ["commits", "rollbacks"], digits: 1, chart: true },
  { label: "rollbacks", kind: "rate", keys: ["rollbacks"], digits: 1 },
  { label: "cacheHit", kind: "hitRatio", hits: "blocksHit", misses: "blocksRead", unit: "percent" },
  { label: "rowsReturned", kind: "rate", keys: ["rowsReturned"] },
  { label: "rowsWritten", kind: "rate", keys: ["rowsWritten"] },
  { label: "deadlocks", kind: "delta", key: "deadlocks" },
];

export const postgresAdapter: MonitorAdapter = {
  engine: "postgres",
  visibilityHint: "needsStats",
  dialect: "postgres",
  errorCounters: ["rollbacks", "deadlocks"],
  metrics: METRICS,
  extras: {
    analytics: {
      intervalMs: 30_000,
      background: false,
      collect: async (run, info) => list(await run(statementsQuery(info.versionNum), DIGEST_ROWS), parseStatement),
    },
    replication: {
      intervalMs: 15_000,
      background: true,
      collect: async (run) => {
        const standbys = await run(standbysQuery(), 100);
        const receiver = await run(receiverQuery(), 1);
        const slots = await run(inactiveSlotsQuery(), 100);
        return { data: parseReplication(standbys.rows, receiver.rows, slots.rows), truncated: standbys.truncated || slots.truncated };
      },
    },
    variables: {
      intervalMs: 300_000,
      background: false,
      collect: async (run) => list(await run(settingsQuery(), VARIABLE_ROWS), parseSetting),
    },
    status: {
      intervalMs: 4_000,
      background: false,
      collect: async (run) => ({ data: parseStatus((await run(statusQuery(), 1)).rows[0]), truncated: false }),
    },
  },

  /** CockroachDB connections are "postgres" to DBX. */
  async refine(run: QueryRunner): Promise<MonitorAdapter> {
    const version = toText((await run(versionQuery(), 1)).rows[0]?.version);
    return version?.includes("CockroachDB") ? cockroachAdapter : postgresAdapter;
  },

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
