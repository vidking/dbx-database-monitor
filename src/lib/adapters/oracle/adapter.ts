/** Oracle Database 12.2 and newer, through its dynamic performance views. */
import { statusItem, variable } from "../../monitor/catalog";
import { list, section, UnsupportedServerError } from "../../monitor/errors";
import { redactSql } from "../../monitor/redact";
import type { Lock, MetricSpec, MonitorAdapter, Overview, QueryRunner, ReplicationChannel, ServerInfo, Session, Snapshot } from "../../monitor/types";
import { toNumber, toText } from "../../monitor/value";
import { MONITOR_TAG } from "../postgres/queries";
import * as q from "./queries";

type Row = Record<string, unknown>;

/** Oracle reports column names in upper case. */
export const lower = (row: Row): Row => Object.fromEntries(Object.entries(row).map(([name, value]) => [name.toLowerCase(), value]));

const runLower = (run: QueryRunner): QueryRunner => async (sql, maxRows) => {
  const result = await run(sql, maxRows);
  return { ...result, rows: result.rows.map(lower) };
};

export function parseServerInfo(row: Row | undefined): ServerInfo {
  const version = toText(row?.version);
  const match = /^(\d+)\.(\d+)/.exec(version ?? "");
  if (!row || !version || !match) throw new UnsupportedServerError("The server did not report an Oracle version");
  const versionNum = Number(match[1]) * 10000 + Number(match[2]) * 100;
  if (versionNum < 120200) throw new UnsupportedServerError(`Oracle 12.2 or newer is required (server reports ${version})`);
  return {
    versionNum,
    version,
    database: toText(row.database_name) ?? "",
    user: toText(row.user_name) ?? "",
    // The views are all or nothing: without the grant the query fails.
    canReadAllStats: true,
    vendor: "Oracle Database",
    unavailable: {},
    features: {},
  };
}

const age = (value: unknown) => {
  const number = toNumber(value);
  return number === null ? null : Math.max(0, number);
};

export function parseSession(row: Row): Session | null {
  const sid = toNumber(row.sid);
  if (sid === null) return null;
  const xactAge = age(row.xact_age_s);
  const running = toText(row.status) === "ACTIVE";
  const state = running ? "active" : xactAge !== null ? "idle in transaction" : "idle";
  const waitClass = toText(row.wait_class);
  const waiting = running && toText(row.wait_state) === "WAITING" && waitClass !== "Idle";
  const blocker = toNumber(row.blocker);
  const event = toText(row.event);
  const query = toText(row.query_text) || null;
  const cpu = toNumber(row.cpu_cs);
  const undo = toNumber(row.undo_records);
  return {
    pid: sid,
    leaderPid: null,
    database: toText(row.schema_name),
    user: toText(row.user_name),
    application: toText(row.program) || null,
    client: toText(row.machine) || null,
    backendType: "client backend",
    state,
    waitEventType: waiting ? (blocker !== null || event?.startsWith("enq:") ? "Lock" : waitClass) : null,
    waitEvent: waiting ? event : null,
    xactAgeS: xactAge,
    queryAgeS: running ? age(row.last_call_s) : null,
    stateAgeS: age(row.last_call_s),
    backendAgeS: age(row.session_age_s),
    query,
    queryTruncated: false,
    restricted: false,
    blockedBy: blocker === null ? [] : [blocker],
    cpuS: cpu === null ? null : cpu / 100,
    isMonitor: running && query?.includes(MONITOR_TAG) === true,
    transaction: xactAge === null ? null : { state: null, isolation: null, rowsLocked: null, rowsModified: undo, tablesLocked: null },
  };
}

const MODES = ["none", "null", "row share", "row exclusive", "share", "share row exclusive", "exclusive"];

export function parseLock(row: Row): Lock {
  const requested = toNumber(row.requested) ?? 0;
  const mode = requested > 0 ? requested : (toNumber(row.held) ?? 0);
  return {
    pid: toNumber(row.sid),
    lockType: toText(row.lock_type) ?? "",
    mode: MODES[mode] ?? String(mode),
    granted: requested === 0,
    database: null,
    relation: toText(row.relation),
    transactionId: null,
    waitAgeS: requested > 0 ? toNumber(row.age_s) : null,
  };
}

export function parseOverview(instance: Row | undefined, statistics: Row[], sessions: Session[] | null): Overview {
  if (!instance) throw new Error("The server returned no instance information");
  const values = Object.fromEntries(q.OVERVIEW_STATISTICS.map((name) => [name, null as number | null]));
  for (const row of statistics) values[String(row.name)] = toNumber(row.value);
  const gets = [values["db block gets from cache"], values["consistent gets from cache"]];
  values.cacheRequests = gets.every((value) => value != null) ? gets[0]! + gets[1]! : null;
  values.deadlocks = values["enqueue deadlocks"] ?? null;
  const others = sessions?.filter((session) => !session.isMonitor) ?? null;
  const count = (test: (session: Session) => boolean) => (others ? others.filter(test).length : null);
  const standby = toText(instance.database_role)?.includes("STANDBY");
  const open = toText(instance.open_mode);
  return {
    uptimeS: age(instance.uptime_s),
    maxConnections: toNumber(instance.max_sessions),
    reservedConnections: null,
    role: standby ? "standby" : open === "READ WRITE" ? "writable" : open ? "readOnly" : null,
    clientConnections: sessions ? sessions.length : null,
    active: count((session) => session.state === "active"),
    idle: count((session) => session.state === "idle"),
    idleInTransaction: count((session) => session.state === "idle in transaction"),
    lockWaiting: count((session) => session.waitEventType === "Lock"),
    restrictedSessions: null,
    values,
  };
}

/** "+00 00:01:05" as seconds. */
export function parseInterval(value: unknown): number | null {
  const match = /^\+?(\d+) (\d+):(\d+):(\d+)/.exec(toText(value) ?? "");
  if (!match) return null;
  const [days, hours, minutes, secs] = match.slice(1).map(Number) as [number, number, number, number];
  return days * 86400 + hours * 3600 + minutes * 60 + secs;
}

/** Statistics that describe the present rather than accumulate. */
const GAUGE = /current|memory|\bmax\b/i;

const METRICS: MetricSpec[] = [
  { label: "tps", kind: "rate", keys: ["user commits", "user rollbacks"], digits: 1, chart: true },
  { label: "executions", kind: "rate", keys: ["execute count"], digits: 1, chart: true },
  { label: "hardParses", kind: "rate", keys: ["parse count (hard)"], digits: 1 },
  { label: "cacheHit", kind: "missRatio", requests: "cacheRequests", misses: "physical reads cache", unit: "percent" },
  { label: "logicalReads", kind: "rate", keys: ["session logical reads"], chart: true },
  { label: "physicalReads", kind: "rate", keys: ["physical reads"] },
  { label: "redoBytes", kind: "rate", keys: ["redo size"], unit: "bytes", chart: true },
  { label: "deadlocks", kind: "delta", key: "deadlocks" },
];

export const oracleAdapter: MonitorAdapter = {
  engine: "oracle",
  dialect: "oracle",
  errorCounters: ["deadlocks"],
  metrics: METRICS,
  notes: { analytics: "analyticsNoteOracle" },
  grantHints: { analytics: "grantOracle", replication: "grantOracle", status: "grantOracle", variables: "grantOracle", lockList: "grantOracle" },
  extras: {
    variables: {
      intervalMs: 300_000,
      background: false,
      collect: async (run) =>
        list(await runLower(run)(q.parametersQuery(), q.VARIABLE_ROWS), (row) => {
          const name = toText(row.name);
          const modifiable = toText(row.modifiable);
          return name === null
            ? null
            : variable(name, toText(row.value), {
                description: toText(row.description),
                modifiable: modifiable === null ? null : modifiable !== "FALSE",
              });
        }),
    },
    status: {
      intervalMs: 4_000,
      background: false,
      collect: async (run) => {
        const read = runLower(run);
        const uptime = age((await read(q.uptimeQuery(), 1)).rows[0]?.uptime_s);
        const result = await read(q.statusQuery(), q.VARIABLE_ROWS);
        const items = result.rows.map((row) => {
          const name = String(row.name);
          return statusItem(name, toText(row.value), GAUGE.test(name) ? "gauge" : "counter");
        });
        return { data: { uptimeS: uptime, items }, truncated: result.truncated };
      },
    },
    analytics: {
      intervalMs: 30_000,
      background: false,
      collect: async (run) =>
        list(await runLower(run)(q.digestsQuery(), q.DIGEST_ROWS), (row) => {
          const text = toText(row.digest_text);
          return {
            schema: null,
            text: text === null ? null : redactSql(text, "oracle"),
            calls: toNumber(row.calls),
            totalS: toNumber(row.total_s),
            avgS: toNumber(row.avg_s),
            rowsExamined: null,
            rowsSent: toNumber(row.rows_sent),
            tmpTables: null,
            tmpDiskTables: null,
            fullScans: null,
            noIndexUsed: null,
            lastSeen: toText(row.last_seen),
          };
        }),
    },
    replication: {
      intervalMs: 15_000,
      background: true,
      collect: async (run) => {
        const read = runLower(run);
        const lags = (await read(q.dataguardQuery(), 10)).rows;
        const destinations = await read(q.destinationsQuery(), 50);
        const channels: ReplicationChannel[] = destinations.rows.map((row) => ({
          name: toText(row.name) ?? "",
          source: toText(row.destination),
          receiverRunning: toText(row.status) === null ? null : toText(row.status) === "VALID",
          receiverState: toText(row.status),
          applierRunning: null,
          lagS: null,
          lastError: toText(row.error) || null,
          gtid: null,
        }));
        if (lags.length) {
          const lag = lags.find((row) => row.name === "apply lag") ?? lags[0];
          channels.push({ name: "standby", source: null, receiverRunning: null, receiverState: null, applierRunning: null, lagS: parseInterval(lag?.value), lastError: null, gtid: null });
        }
        const role = lags.length ? (destinations.rows.length ? ("both" as const) : ("replica" as const)) : destinations.rows.length ? ("source" as const) : ("none" as const);
        return { data: { role, channels, replicas: null, cluster: null }, truncated: destinations.truncated };
      },
    },
  },

  async detect(run: QueryRunner) {
    return parseServerInfo((await runLower(run)(q.identityQuery(), 1)).rows[0]);
  },

  async sample(run: QueryRunner, _info: ServerInfo, options: { includeLocks: boolean }): Promise<Snapshot> {
    const read = runLower(run);
    const sessions = await section(async () => list(await read(q.sessionsQuery(), q.MAX_ROWS), parseSession));
    const overview = await section(async () => {
      const instance = (await read(q.instanceQuery(), 1)).rows[0];
      const statistics = await read(q.overviewStatisticsQuery(), 100);
      return { data: parseOverview(instance, statistics.rows, sessions.ok && !sessions.truncated ? sessions.data : null), truncated: false };
    });
    const locks = options.includeLocks ? await section(async () => list(await read(q.locksQuery(), q.MAX_ROWS), parseLock)) : null;
    if (!overview.ok && !sessions.ok) throw new Error(sessions.error);
    return { takenAt: Date.now(), overview, sessions, locks };
  },
};
