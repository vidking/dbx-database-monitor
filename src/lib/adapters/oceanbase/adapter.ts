/** OceanBase (MySQL mode): sessions, transactions and row lock waits. */
import { statusItem, variable } from "../../monitor/catalog";
import { classifyError, list, section, UnsupportedServerError } from "../../monitor/errors";
import { redactSql } from "../../monitor/redact";
import type { Lock, MetricSpec, MonitorAdapter, Overview, QueryRunner, ServerInfo, Session, Snapshot } from "../../monitor/types";
import { toBool, toNumber, toText } from "../../monitor/value";
import { MONITOR_TAG } from "../postgres/queries";
import * as q from "./queries";

type Row = Record<string, unknown>;

export function parseServerInfo(row: Row | undefined, canReadViews: boolean): ServerInfo {
  const match = /OceanBase.*?-v(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/i.exec(toText(row?.version) ?? "");
  if (!row || !match) throw new UnsupportedServerError("The server did not report an OceanBase version");
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (major < 4) throw new UnsupportedServerError(`OceanBase 4 or newer is required (server reports ${toText(row.version)})`);
  return {
    versionNum: major * 10000 + minor * 100 + patch,
    version: [major, minor, patch, match[4]].filter((part) => part !== undefined).join("."),
    database: toText(row.database_name) ?? "",
    user: toText(row.user_name) ?? "",
    canReadAllStats: canReadViews,
    vendor: "OceanBase",
    unavailable: canReadViews ? {} : { transactions: "privileges", lockWaits: "privileges", analytics: "privileges", status: "privileges" },
    features: {},
  };
}

export function parseSession(row: Row): Session | null {
  const id = toText(row.id ?? row.Id);
  if (!id) return null;
  const command = toText(row.command ?? row.Command);
  const open = toText(row.trans_state) === "ACTIVE";
  const state = command === "Sleep" ? (open ? "idle in transaction" : "idle") : "active";
  const time = toNumber(row.time_s ?? row.Time);
  const query = toText(row.query_text ?? row.Info) || null;
  const client = toText(row.client);
  return {
    pid: id,
    leaderPid: null,
    database: toText(row.database_name ?? row.db),
    user: toText(row.user_name ?? row.User),
    application: null,
    client: client && client !== ":" ? client : toText(row.host ?? row.Host),
    backendType: "client backend",
    state,
    waitEventType: null,
    waitEvent: null,
    xactAgeS: null,
    queryAgeS: state === "active" ? time : null,
    stateAgeS: time,
    backendAgeS: null,
    query,
    queryTruncated: toBool(row.query_truncated) === true,
    restricted: false,
    blockedBy: [],
    isMonitor: query?.startsWith(MONITOR_TAG) === true,
    command,
  };
}

/** `transactionIds` maps a session to the transaction its process row names. */
export function attach(sessions: Session[], transactionIds: Map<string, string>, transactions: Row[], waits: Row[]): Lock[] {
  const byId = new Map(sessions.map((session) => [String(session.pid), session]));
  const byTransaction = new Map([...transactionIds].map(([session, transaction]) => [transaction, byId.get(session)]));
  for (const row of transactions) {
    const session = byId.get(String(row.session_id));
    if (!session) continue;
    const age = toNumber(row.age_s);
    session.xactAgeS = age === null ? session.xactAgeS : Math.max(age, session.xactAgeS ?? 0);
  }
  const locks: Lock[] = [];
  for (const row of waits) {
    const waiter = byTransaction.get(String(row.waiter_trans));
    const holder = toText(row.holder);
    if (!waiter || !holder) continue;
    const blocker = byId.get(holder)?.pid ?? holder;
    if (!waiter.blockedBy.includes(blocker)) waiter.blockedBy.push(blocker);
    waiter.waitEventType = "Lock";
    waiter.waitEvent = "row lock";
    const waited = toNumber(row.wait_us);
    locks.push({
      pid: waiter.pid,
      lockType: toText(row.lock_type) ?? "",
      mode: toText(row.mode) ?? "",
      granted: false,
      database: null,
      relation: null,
      transactionId: toText(row.waiter_trans),
      waitAgeS: waited === null ? null : waited / 1_000_000,
    });
  }
  return locks;
}

export function overviewOf(sessions: Session[], uptimeS: number | null, maxConnections: number | null, values: Overview["values"], complete: boolean): Overview {
  const others = sessions.filter((session) => !session.isMonitor);
  const count = (test: (session: Session) => boolean) => (complete ? others.filter(test).length : null);
  return {
    uptimeS,
    // The default is the largest 32-bit integer: no limit.
    maxConnections: maxConnections !== null && maxConnections < 2_147_483_647 ? maxConnections : null,
    reservedConnections: null,
    role: null,
    clientConnections: complete ? sessions.length : null,
    active: count((session) => session.state === "active"),
    idle: count((session) => session.state === "idle"),
    idleInTransaction: count((session) => session.state === "idle in transaction"),
    lockWaiting: count((session) => session.waitEventType === "Lock"),
    restrictedSessions: null,
    values,
  };
}

const METRICS: MetricSpec[] = [
  { label: "tps", kind: "rate", keys: ["trans commit count", "trans rollback count"], digits: 1, chart: true },
  { label: "selectsPerSec", kind: "rate", keys: ["sql select count"], digits: 1, chart: true },
  { label: "insertsPerSec", kind: "rate", keys: ["sql insert count"], digits: 1 },
  { label: "rollbacks", kind: "rate", keys: ["trans rollback count"], digits: 1 },
];

export const oceanbaseAdapter: MonitorAdapter = {
  engine: "oceanbase",
  dialect: "mysql",
  visibilityHint: "grantOceanbase",
  metrics: METRICS,
  errorCounters: ["trans rollback count"],
  grantHints: { analytics: "grantOceanbase", status: "grantOceanbase", transactions: "grantOceanbase", lockWaits: "grantOceanbase" },
  extras: {
    variables: {
      intervalMs: 300_000,
      background: false,
      collect: async (run) => list(await run(q.variablesQuery(), q.VARIABLE_ROWS), (row) => variable(String(row.Variable_name), toText(row.Value))),
    },
    status: {
      intervalMs: 5_000,
      background: false,
      collect: async (run) => {
        const uptime = toNumber((await run(q.uptimeQuery(), 1)).rows[0]?.Value);
        const result = await run(q.statusQuery(), q.VARIABLE_ROWS);
        // The view mixes counters and gauges without saying which is which.
        const items = result.rows.map((row) => statusItem(String(row.name), toText(row.value), /count|time|bytes/i.test(String(row.name)) ? "counter" : "gauge"));
        return { data: { uptimeS: uptime, items }, truncated: result.truncated };
      },
    },
    analytics: {
      intervalMs: 30_000,
      background: false,
      collect: async (run) =>
        list(await run(q.digestsQuery(), q.DIGEST_ROWS), (row) => {
          const text = toText(row.digest_text);
          return {
            schema: null,
            text: text === null ? null : redactSql(text, "mysql"),
            calls: toNumber(row.calls),
            totalS: toNumber(row.total_s),
            avgS: toNumber(row.avg_s),
            rowsExamined: null,
            rowsSent: null,
            tmpTables: null,
            tmpDiskTables: null,
            fullScans: null,
            noIndexUsed: null,
            lastSeen: null,
          };
        }),
    },
  },

  async detect(run: QueryRunner) {
    const [row] = (await run(q.identityQuery(), 1)).rows;
    let canReadViews = true;
    try {
      await run(q.lockWaitsQuery(), 1);
    } catch (error) {
      if (classifyError(error) !== "permission") throw error;
      canReadViews = false;
    }
    return parseServerInfo(row, canReadViews);
  },

  async sample(run: QueryRunner, info: ServerInfo, options: { includeLocks: boolean }): Promise<Snapshot> {
    let locks: Lock[] = [];
    const full = info.canReadAllStats;
    const sessions = await section(async () => {
      const result = await run(full ? q.sessionsQuery() : q.ownSessionsQuery(), q.MAX_ROWS);
      const parsed = list(result, parseSession);
      if (full) {
        const ids = new Map(result.rows.filter((row) => toText(row.trans_id) !== "0").map((row) => [String(row.id), String(row.trans_id)]));
        const transactions = await run(q.transactionsQuery(), q.MAX_ROWS);
        const waits = await run(q.lockWaitsQuery(), q.MAX_ROWS);
        locks = attach(parsed.data, ids, transactions.rows, waits.rows);
      }
      return parsed;
    });
    const overview = await section(async () => {
      const uptime = toNumber((await run(q.uptimeQuery(), 1)).rows[0]?.Value);
      const max = toNumber((await run(q.identityQuery(), 1)).rows[0]?.max_connections);
      const values = Object.fromEntries(q.OVERVIEW_STATISTICS.map((name) => [name, null as number | null]));
      if (full) for (const row of (await run(q.overviewStatisticsQuery(), 100)).rows) values[String(row.name)] = toNumber(row.value);
      return { data: overviewOf(sessions.ok ? sessions.data : [], uptime, max, values, full && sessions.ok && !sessions.truncated), truncated: false };
    });
    if (!overview.ok && !sessions.ok) throw new Error(sessions.error);
    return {
      takenAt: Date.now(),
      overview,
      sessions,
      locks: !options.includeLocks ? null : full ? { ok: true, data: locks, truncated: false } : { ok: false, error: "oceanbase.*", reason: "privileges" },
    };
  },
};
