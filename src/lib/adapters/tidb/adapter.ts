/** TiDB: sessions, transactions and row lock waits across its SQL instances. */
import { statusItem, variable } from "../../monitor/catalog";
import { classifyError, list, section, UnsupportedServerError } from "../../monitor/errors";
import type { Lock, MonitorAdapter, Overview, QueryRunner, ServerInfo, Session, Snapshot } from "../../monitor/types";
import { toBool, toNumber, toText } from "../../monitor/value";
import { MONITOR_TAG } from "../postgres/queries";
import * as q from "./queries";

type Row = Record<string, unknown>;

export function parseServerInfo(row: Row | undefined, canReadLocks: boolean): ServerInfo {
  const match = /TiDB-v(\d+)\.(\d+)\.(\d+)/i.exec(toText(row?.version) ?? "");
  if (!row || !match) throw new UnsupportedServerError("The server did not report a TiDB version");
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const max = toNumber(row.max_connections);
  return {
    versionNum: major * 10000 + minor * 100 + patch,
    version: `${major}.${minor}.${patch}`,
    database: toText(row.database_name) ?? "",
    user: toText(row.user_name) ?? "",
    // The lock and transaction tables need PROCESS, which also shows other users' sessions.
    canReadAllStats: canReadLocks,
    vendor: "TiDB",
    unavailable: canReadLocks ? {} : { transactions: "privileges", lockWaits: "privileges" },
    // 0 means unlimited.
    features: { limited: max !== null && max > 0 },
  };
}

export function parseSession(row: Row): Session | null {
  const id = toText(row.id);
  if (!id) return null;
  const command = toText(row.command);
  const inTransaction = /in transaction/i.test(toText(row.state) ?? "");
  const state = command === "Sleep" ? (inTransaction ? "idle in transaction" : "idle") : "active";
  const time = toNumber(row.time_s);
  const query = toText(row.query_text) || null;
  return {
    pid: id,
    leaderPid: null,
    database: toText(row.database_name) || null,
    user: toText(row.user_name) || null,
    application: null,
    client: toText(row.client) || null,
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
    transaction: null,
  };
}

/** Joins transaction ages and lock waits onto the sessions that own them. */
export function attach(sessions: Session[], transactions: Row[], waits: Row[]): Lock[] {
  const byId = new Map(sessions.map((session) => [String(session.pid), session]));
  for (const row of transactions) {
    const session = byId.get(String(row.session_id));
    if (!session) continue;
    const waiting = toText(row.state) === "LockWaiting";
    // Autocommit statements are transactions too; only open or waiting ones matter.
    if (!waiting && session.state !== "idle in transaction" && session.state !== "active") continue;
    session.xactAgeS = toNumber(row.age_s);
    session.transaction = { state: toText(row.state), isolation: null, rowsLocked: null, rowsModified: null, tablesLocked: null };
    if (waiting) {
      session.waitEventType = "Lock";
      session.waitEvent = "row lock";
    }
  }
  const locks: Lock[] = [];
  for (const row of waits) {
    const waiter = byId.get(String(row.waiter));
    const holder = toText(row.holder);
    if (!waiter || !holder) continue;
    const blocker = byId.get(holder)?.pid ?? holder;
    if (!waiter.blockedBy.includes(blocker)) waiter.blockedBy.push(blocker);
    let key: { db_name?: string; table_name?: string } = {};
    try {
      key = JSON.parse(toText(row.key_info) ?? "{}") as typeof key;
    } catch {
      // The key description is optional.
    }
    locks.push({
      pid: waiter.pid,
      lockType: "row",
      mode: "",
      granted: false,
      database: key.db_name ?? null,
      relation: key.table_name ?? null,
      transactionId: null,
      waitAgeS: toNumber(row.waiting_s),
    });
  }
  return locks;
}

export function overviewOf(sessions: Session[], uptimeS: number | null, maxConnections: number | null, complete: boolean): Overview {
  const others = sessions.filter((session) => !session.isMonitor);
  const count = (test: (session: Session) => boolean) => (complete ? others.filter(test).length : null);
  return {
    uptimeS,
    maxConnections,
    reservedConnections: null,
    role: null,
    clientConnections: complete ? sessions.length : null,
    active: count((session) => session.state === "active"),
    idle: count((session) => session.state === "idle"),
    idleInTransaction: count((session) => session.state === "idle in transaction"),
    lockWaiting: count((session) => session.waitEventType === "Lock"),
    restrictedSessions: null,
    values: {},
  };
}

export const tidbAdapter: MonitorAdapter = {
  engine: "tidb",
  visibilityHint: "needsProcess",
  dialect: "mysql",
  metrics: [],
  notes: { analytics: "analyticsNoteTidb" },
  extras: {
    variables: {
      intervalMs: 300_000,
      background: false,
      collect: async (run) => list(await run(q.variablesQuery(), q.VARIABLE_ROWS), (row) => variable(String(row.Variable_name), toText(row.Value))),
    },
    status: {
      intervalMs: 10_000,
      background: false,
      collect: async (run) => {
        const result = await run(q.statusQuery(), q.VARIABLE_ROWS);
        const items = result.rows.map((row) => statusItem(String(row.Variable_name), toText(row.Value), "gauge"));
        return { data: { uptimeS: toNumber(items.find((item) => item.name === "Uptime")?.value), items }, truncated: result.truncated };
      },
    },
    analytics: {
      intervalMs: 30_000,
      background: false,
      collect: async (run) =>
        list(await run(q.digestsQuery(), q.DIGEST_ROWS), (row) => ({
          schema: toText(row.schema_name),
          text: toText(row.digest_text),
          calls: toNumber(row.calls),
          totalS: toNumber(row.total_s),
          avgS: toNumber(row.avg_s),
          rowsExamined: null,
          rowsSent: null,
          tmpTables: null,
          tmpDiskTables: null,
          fullScans: null,
          noIndexUsed: null,
          lastSeen: toText(row.last_seen),
        })),
    },
  },

  async detect(run: QueryRunner) {
    const [row] = (await run(q.identityQuery(), 1)).rows;
    let canReadLocks = true;
    try {
      await run(q.lockWaitsQuery(), 1);
    } catch (error) {
      if (classifyError(error) !== "permission") throw error;
      canReadLocks = false;
    }
    return parseServerInfo(row, canReadLocks);
  },

  async sample(run: QueryRunner, info: ServerInfo, options): Promise<Snapshot> {
    let locks: Lock[] = [];
    const sessions = await section(async () => {
      const result = list(await run(q.sessionsQuery(), q.MAX_ROWS), parseSession);
      if (info.canReadAllStats) {
        const transactions = await run(q.transactionsQuery(), q.MAX_ROWS);
        const waits = await run(q.lockWaitsQuery(), q.MAX_ROWS);
        locks = attach(result.data, transactions.rows, waits.rows);
      }
      return result;
    });
    const overview = await section(async () => {
      const uptime = toNumber((await run(q.uptimeQuery(), 1)).rows[0]?.Value);
      const max = info.features.limited ? toNumber((await run(q.identityQuery(), 1)).rows[0]?.max_connections) : null;
      const complete = info.canReadAllStats && sessions.ok && !sessions.truncated;
      return { data: overviewOf(sessions.ok ? sessions.data : [], uptime, max, complete), truncated: false };
    });
    if (!overview.ok && !sessions.ok) throw new Error(sessions.error);
    return {
      takenAt: Date.now(),
      overview,
      sessions,
      locks: !options.includeLocks ? null : info.canReadAllStats ? { ok: true, data: locks, truncated: false } : { ok: false, error: "PROCESS", reason: "privileges" },
    };
  },
};
