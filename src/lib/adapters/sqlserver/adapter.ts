/** Microsoft SQL Server 2016 and newer, through its dynamic management views. */
import { statusItem, variable } from "../../monitor/catalog";
import { list, section, UnsupportedServerError } from "../../monitor/errors";
import { redactSql } from "../../monitor/redact";
import type { Lock, MetricSpec, MonitorAdapter, Overview, QueryRunner, ReplicationChannel, ServerInfo, Session, Snapshot } from "../../monitor/types";
import { toBool, toNumber, toText } from "../../monitor/value";
import { MONITOR_TAG } from "../postgres/queries";
import * as q from "./queries";

type Row = Record<string, unknown>;

export function parseServerInfo(row: Row | undefined): ServerInfo {
  const version = toText(row?.version);
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  if (!row || !version || !match) throw new UnsupportedServerError("The server did not report a SQL Server version");
  // 13 is SQL Server 2016, the oldest with secondary_lag_seconds.
  if (Number(match[1]) < 13) throw new UnsupportedServerError(`SQL Server 2016 or newer is required (server reports ${version})`);
  const canView = toNumber(row.view_state) === 1;
  return {
    versionNum: Number(match[1]) * 10000 + Number(match[2]),
    version,
    database: toText(row.database_name) ?? "",
    user: toText(row.user_name) ?? "",
    canReadAllStats: canView,
    vendor: "SQL Server",
    unavailable: canView ? {} : { replication: "privileges", analytics: "privileges", status: "privileges", transactions: "privileges", lockList: "privileges" },
    features: {},
  };
}

const seconds = (value: unknown) => {
  const number = toNumber(value);
  // Clock adjustments can make a difference slightly negative.
  return number === null ? null : Math.max(0, number);
};

export function parseSession(row: Row): Session | null {
  const id = toNumber(row.session_id);
  if (id === null) return null;
  const running = toText(row.request_status) !== null;
  const open = toNumber(row.open_transaction_count) ?? 0;
  const state = running ? "active" : open > 0 ? "idle in transaction" : "idle";
  const query = toText(row.query_text) || null;
  const wait = running ? toText(row.wait_type) || null : null;
  const blocker = toNumber(row.blocking_session_id);
  const address = toText(row.client_net_address) || toText(row.host_name) || null;
  const port = toNumber(row.client_tcp_port);
  const cpu = toNumber(row.cpu_ms);
  return {
    pid: id,
    leaderPid: null,
    database: toText(row.database_name),
    user: toText(row.login_name),
    application: toText(row.program_name) || null,
    client: address && port ? `${address}:${port}` : address,
    backendType: "client backend",
    state,
    waitEventType: wait ? (wait.startsWith("LCK_") ? "Lock" : "Wait") : null,
    waitEvent: wait,
    xactAgeS: null,
    queryAgeS: running ? seconds(row.query_age_s) : null,
    stateAgeS: seconds(running ? row.query_age_s : row.idle_age_s),
    backendAgeS: seconds(row.session_age_s),
    query,
    queryTruncated: toBool(row.query_truncated) === true,
    restricted: false,
    // -2 stands for an orphaned distributed transaction; other negatives name no session.
    blockedBy: blocker === null || blocker === id ? [] : blocker > 0 ? [blocker] : blocker === -2 ? [0] : [],
    cpuS: cpu === null ? null : cpu / 1000,
    isMonitor: running && query?.includes(MONITOR_TAG) === true,
    command: toText(row.command),
  };
}

export function parseLock(row: Row): Lock {
  return {
    pid: toNumber(row.session_id),
    lockType: toText(row.resource_type) ?? "",
    mode: toText(row.request_mode) ?? "",
    granted: toText(row.request_status) === "GRANT",
    database: toText(row.database_name),
    relation: toText(row.relation),
    transactionId: null,
    waitAgeS: toNumber(row.wait_duration_ms) === null ? null : toNumber(row.wait_duration_ms)! / 1000,
  };
}

export function parseOverview(server: Row | undefined, counters: Row[], sessions: Session[] | null): Overview {
  if (!server) throw new Error("The server returned no system information");
  const values = Object.fromEntries(q.OVERVIEW_COUNTERS.map((name) => [name, null as number | null]));
  for (const row of counters) values[String(row.name)] = toNumber(row.value);
  const ratio = values["Buffer cache hit ratio"];
  const base = values["Buffer cache hit ratio base"];
  values.bufferHit = ratio != null && base ? ratio / base : null;
  const others = sessions?.filter((session) => !session.isMonitor) ?? null;
  const count = (test: (session: Session) => boolean) => (others ? others.filter(test).length : null);
  const updateability = toText(server.updateability);
  return {
    uptimeS: toNumber(server.uptime_s),
    maxConnections: toNumber(server.max_connections),
    reservedConnections: null,
    role: updateability === "READ_WRITE" ? "writable" : updateability === "READ_ONLY" ? "readOnly" : null,
    clientConnections: values["User Connections"] ?? null,
    active: count((session) => session.state === "active"),
    idle: count((session) => session.state === "idle"),
    idleInTransaction: count((session) => session.state === "idle in transaction"),
    lockWaiting: count((session) => session.waitEventType === "Lock"),
    restrictedSessions: null,
    values: { ...values, deadlocks: values["Number of Deadlocks/sec"] ?? null },
  };
}

export function parseReplica(row: Row): ReplicationChannel & { local: boolean; primary: boolean } {
  const state = toText(row.synchronization_state_desc);
  const suspended = toBool(row.is_suspended);
  return {
    name: `${toText(row.database_name)} (${(toText(row.replica_id) ?? "").slice(0, 8)})`,
    source: null,
    receiverRunning: state === null ? null : state !== "NOT SYNCHRONIZING",
    receiverState: [state, toText(row.synchronization_health_desc)].filter(Boolean).join(", ") || null,
    applierRunning: suspended === null ? null : !suspended,
    lagS: toNumber(row.secondary_lag_seconds),
    lastError: toText(row.suspend_reason_desc),
    gtid: null,
    local: toBool(row.is_local) === true,
    primary: toBool(row.is_primary_replica) === true,
  };
}

const METRICS: MetricSpec[] = [
  { label: "batchRequests", kind: "rate", keys: ["Batch Requests/sec"], digits: 1, chart: true },
  { label: "tps", kind: "rate", keys: ["Transactions/sec"], digits: 1, chart: true },
  { label: "compilations", kind: "rate", keys: ["SQL Compilations/sec"], digits: 1 },
  { label: "cacheHit", kind: "value", key: "bufferHit", unit: "percent" },
  { label: "pageLife", kind: "value", key: "Page life expectancy" },
  { label: "dataReads", kind: "rate", keys: ["Page reads/sec"], digits: 1 },
  { label: "dataWrites", kind: "rate", keys: ["Page writes/sec"], digits: 1 },
  { label: "serverMemoryKb", kind: "value", key: "Total Server Memory (KB)" },
  { label: "deadlocks", kind: "delta", key: "deadlocks" },
];

export const sqlserverAdapter: MonitorAdapter = {
  engine: "sqlserver",
  visibilityHint: "grantSqlserver",
  dialect: "sqlserver",
  errorCounters: ["deadlocks"],
  metrics: METRICS,
  notes: { analytics: "analyticsNoteSqlserver" },
  grantHints: {
    analytics: "grantSqlserver", replication: "grantSqlserver", status: "grantSqlserver",
    transactions: "grantSqlserver", lockList: "grantSqlserver",
  },
  extras: {
    variables: {
      intervalMs: 300_000,
      background: false,
      collect: async (run) =>
        list(await run(q.configurationQuery(), q.VARIABLE_ROWS), (row) => {
          const name = toText(row.name);
          return name === null
            ? null
            : variable(name, toText(row.value), {
                description: toText(row.description),
                type: `${toText(row.minimum)} … ${toText(row.maximum)}`,
              });
        }),
    },
    status: {
      intervalMs: 4_000,
      background: false,
      collect: async (run) => {
        const uptime = toNumber((await run(q.uptimeQuery(), 1)).rows[0]?.uptime_s);
        const result = await run(q.statusQuery(), q.VARIABLE_ROWS);
        const items = result.rows.map((row) => {
          const instance = toText(row.instance_name);
          const name = `${toText(row.object_name)}: ${toText(row.name)}${instance ? ` [${instance}]` : ""}`;
          return statusItem(name, toText(row.value), toNumber(row.cntr_type) === 272696576 ? "counter" : "gauge");
        });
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
            schema: toText(row.database_name),
            text: text === null ? null : redactSql(text, "sqlserver"),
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
        const result = list(await run(q.replicasQuery(), q.MAX_ROWS), parseReplica);
        const local = result.data.filter((item) => item.local);
        const role = !local.length ? ("none" as const) : local.some((item) => item.primary) ? ("source" as const) : ("replica" as const);
        const channels = result.data.map(({ local: _local, primary: _primary, ...channel }) => channel);
        return { data: { role, channels, replicas: null, cluster: null }, truncated: result.truncated };
      },
    },
  },

  async detect(run: QueryRunner) {
    return parseServerInfo((await run(q.identityQuery(), 1)).rows[0]);
  },

  async sample(run: QueryRunner, info: ServerInfo, options: { includeLocks: boolean }): Promise<Snapshot> {
    const sessions = await section(async () => {
      const result = list(await run(q.sessionsQuery(info.canReadAllStats), q.MAX_ROWS), parseSession);
      if (info.canReadAllStats) {
        const ages = new Map((await run(q.transactionsQuery(), q.MAX_ROWS)).rows.map((row) => [toNumber(row.session_id), seconds(row.age_s)]));
        for (const session of result.data) session.xactAgeS = ages.get(session.pid as number) ?? null;
      }
      return result;
    });
    const overview = await section(async () => {
      const server = (await run(q.serverQuery(), 1)).rows[0];
      const counters = await run(q.overviewCountersQuery(), 100);
      const complete = info.canReadAllStats && sessions.ok && !sessions.truncated ? sessions.data : null;
      return { data: parseOverview(server, counters.rows, complete), truncated: false };
    });
    const locks = options.includeLocks ? await section(async () => list(await run(q.locksQuery(), q.MAX_ROWS), parseLock)) : null;
    if (!overview.ok && !sessions.ok) throw new Error(sessions.error);
    return { takenAt: Date.now(), overview, sessions, locks };
  },
};
