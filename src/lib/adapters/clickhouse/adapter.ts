/**
 * ClickHouse. Its process list holds running statements only: there are no idle
 * sessions, transactions or lock views to show.
 */
import { statusItem, variable } from "../../monitor/catalog";
import { classifyError, list, section, UnsupportedServerError } from "../../monitor/errors";
import type { MetricSpec, MonitorAdapter, Overview, QueryRunner, ReplicationChannel, ServerInfo, Session, Snapshot, StatusItem, Variable } from "../../monitor/types";
import { toBool, toNumber, toText } from "../../monitor/value";
import { MONITOR_TAG } from "../postgres/queries";
import * as q from "./queries";

type Row = Record<string, unknown>;

export function parseServerInfo(row: Row | undefined): ServerInfo {
  const version = toText(row?.version);
  const match = /^(\d+)\.(\d+)/.exec(version ?? "");
  if (!row || !version || !match) throw new UnsupportedServerError("The server did not report a ClickHouse version");
  return {
    versionNum: Number(match[1]) * 10000 + Number(match[2]) * 100,
    version,
    database: toText(row.database_name) ?? "",
    user: toText(row.user_name) ?? "",
    // Reading system.processes at all shows every user's statements.
    canReadAllStats: true,
    vendor: "ClickHouse",
    unavailable: {},
    features: {},
  };
}

export function parseSession(row: Row): Session | null {
  const id = toText(row.query_id);
  if (!id) return null;
  const text = toText(row.query_text) || null;
  const address = toText(row.client_address)?.replace(/^::ffff:/, "") || null;
  const port = toNumber(row.client_port);
  const elapsed = toNumber(row.elapsed);
  const cpu = toNumber(row.cpu_us);
  return {
    pid: id,
    leaderPid: null,
    database: toText(row.database_name) || null,
    user: toText(row.user) || null,
    application: toText(row.client_name) || null,
    client: address && port ? `${address}:${port}` : address,
    backendType: null,
    state: "active",
    waitEventType: null,
    waitEvent: null,
    xactAgeS: null,
    queryAgeS: elapsed,
    stateAgeS: elapsed,
    backendAgeS: null,
    query: text,
    queryTruncated: toBool(row.query_truncated) === true,
    restricted: false,
    blockedBy: [],
    cpuS: cpu === null ? null : cpu / 1_000_000,
    statementOnly: true,
    isMonitor: text?.startsWith(MONITOR_TAG) === true,
    command: toText(row.query_kind) || null,
  };
}

const named = (rows: Row[]) => new Map(rows.map((row) => [String(row.name), toNumber(row.value)]));

export function parseOverview(uptime: number | null, gauges: Row[], counters: Row[], maxConnections: number | null, running: number | null): Overview {
  const metric = named(gauges);
  const event = named(counters);
  const connections = q.CONNECTION_METRICS.map((name) => metric.get(name)).filter((value): value is number => value != null);
  return {
    uptimeS: uptime,
    maxConnections,
    reservedConnections: null,
    role: null,
    clientConnections: connections.length ? connections.reduce((a, b) => a + b, 0) : null,
    active: running,
    idle: null,
    idleInTransaction: null,
    lockWaiting: null,
    restrictedSessions: null,
    values: {
      ...Object.fromEntries(q.GAUGES.map((name) => [name, metric.get(name) ?? null])),
      // A counter that never happened is not listed.
      ...Object.fromEntries(q.COUNTERS.map((name) => [`events.${name}`, event.get(name) ?? 0])),
    },
  };
}

/** Optional detail that a missing grant hides without failing its panel. */
async function optional(run: QueryRunner, sql: string, maxRows: number): Promise<{ rows: Row[]; truncated: boolean }> {
  try {
    return await run(sql, maxRows);
  } catch (error) {
    if (classifyError(error) !== "permission") throw error;
    return { rows: [], truncated: false };
  }
}

export function parseReplica(row: Row): ReplicationChannel {
  const expired = toBool(row.is_session_expired);
  const readonly = toBool(row.is_readonly);
  return {
    name: `${toText(row.database_name)}.${toText(row.table_name)}`,
    source: toText(row.zookeeper_path),
    receiverRunning: expired === null ? null : !expired,
    receiverState: `queue ${toText(row.queue_size) ?? "?"}, ${toText(row.active_replicas) ?? "?"}/${toText(row.total_replicas) ?? "?"} active`,
    applierRunning: readonly === null ? null : !readonly,
    lagS: toNumber(row.absolute_delay),
    lastError: toText(row.last_queue_update_exception) || toText(row.zookeeper_exception) || null,
    gtid: null,
  };
}

const METRICS: MetricSpec[] = [
  { label: "qps", kind: "rate", keys: ["events.Query"], digits: 1, chart: true },
  { label: "selectsPerSec", kind: "rate", keys: ["events.SelectQuery"], digits: 1 },
  { label: "insertsPerSec", kind: "rate", keys: ["events.InsertQuery"], digits: 1 },
  { label: "rowsReturned", kind: "rate", keys: ["events.SelectedRows"], chart: true },
  { label: "rowsWritten", kind: "rate", keys: ["events.InsertedRows"] },
  { label: "failedQueries", kind: "delta", key: "events.FailedQuery" },
  { label: "memoryUsed", kind: "value", key: "MemoryTracking", unit: "bytes", chart: true },
  { label: "activeMerges", kind: "value", key: "BackgroundMergesAndMutationsPoolTask" },
  { label: "delayedInserts", kind: "value", key: "DelayedInserts" },
];

export const clickhouseAdapter: MonitorAdapter = {
  engine: "clickhouse",
  dialect: "clickhouse",
  errorCounters: ["events.FailedQuery"],
  metrics: METRICS,
  omitTabs: ["sessions", "transactions", "locks", "waits"],
  notes: { analytics: "analyticsNoteClickhouse", variables: "variablesNoteSession" },
  grantHints: { analytics: "grantClickhouse", replication: "grantClickhouse", variables: "grantClickhouse", status: "grantClickhouse" },
  extras: {
    variables: {
      intervalMs: 300_000,
      background: false,
      collect: async (run) => {
        const settings = list(await run(q.settingsQuery(), q.VARIABLE_ROWS), (row): Variable | null => {
          const name = toText(row.name);
          if (name === null) return null;
          const readonly = toNumber(row.readonly);
          return variable(name, toText(row.value), {
            description: toText(row.description) || null,
            defaultValue: toText(row.default_value),
            type: toText(row.type),
            modifiable: readonly === null ? null : readonly === 0,
          });
        });
        const server = list(await optional(run, q.serverSettingsQuery(), q.VARIABLE_ROWS), (row) => {
          const name = toText(row.name);
          if (name === null) return null;
          return variable(name, toText(row.value), {
            description: toText(row.description) || null,
            defaultValue: toText(row.default_value),
            type: toText(row.type),
          });
        });
        const names = new Set(settings.data.map((item) => item.name));
        return {
          data: [...settings.data, ...server.data.filter((item) => !names.has(item.name))],
          truncated: settings.truncated || server.truncated,
        };
      },
    },
    status: {
      intervalMs: 4_000,
      background: false,
      collect: async (run) => {
        const uptime = toNumber((await run(q.uptimeQuery(), 1)).rows[0]?.uptime_s);
        const items: StatusItem[] = [statusItem("Uptime", uptime === null ? null : String(uptime), "gauge")];
        let truncated = false;
        for (const [sql, kind] of [[q.eventsStatusQuery(), "counter"], [q.metricsStatusQuery(), "gauge"], [q.asyncStatusQuery(), "gauge"]] as const) {
          const result = await run(sql, q.VARIABLE_ROWS);
          truncated ||= result.truncated;
          for (const row of result.rows) items.push(statusItem(String(row.name), toText(row.value), kind));
        }
        return { data: { uptimeS: uptime, items }, truncated };
      },
    },
    analytics: {
      intervalMs: 30_000,
      background: false,
      collect: async (run) =>
        list(await run(q.digestsQuery(), q.DIGEST_ROWS), (row) => ({
          schema: toText(row.database_name),
          text: toText(row.digest_text),
          calls: toNumber(row.calls),
          totalS: toNumber(row.total_s),
          avgS: toNumber(row.avg_s),
          rowsExamined: toNumber(row.rows_examined),
          rowsSent: toNumber(row.rows_sent),
          tmpTables: null,
          tmpDiskTables: null,
          fullScans: null,
          noIndexUsed: null,
          lastSeen: toText(row.last_seen),
        })),
    },
    replication: {
      intervalMs: 15_000,
      background: true,
      collect: async (run) => {
        const channels = list(await run(q.replicasQuery(), q.REPLICA_ROWS), parseReplica);
        return {
          data: { role: channels.data.length ? ("replica" as const) : ("none" as const), channels: channels.data, replicas: null, cluster: null },
          truncated: channels.truncated,
        };
      },
    },
  },

  async detect(run) {
    return parseServerInfo((await run(q.identityQuery(), 1)).rows[0]);
  },

  async sample(run): Promise<Snapshot> {
    const sessions = await section(async () => list(await run(q.sessionsQuery(), q.MAX_SESSION_ROWS), parseSession));
    const overview = await section(async () => {
      const uptime = toNumber((await run(q.uptimeQuery(), 1)).rows[0]?.uptime_s);
      const gauges = await run(q.gaugesQuery(), 100);
      const counters = await run(q.countersQuery(), 100);
      const max = toNumber((await optional(run, q.maxConnectionsQuery(), 1)).rows[0]?.value);
      const running = sessions.ok && !sessions.truncated ? sessions.data.filter((session) => !session.isMonitor).length : null;
      return { data: parseOverview(uptime, gauges.rows, counters.rows, max, running), truncated: false };
    });
    if (!overview.ok && !sessions.ok) throw new Error(sessions.error);
    return { takenAt: Date.now(), overview, sessions, locks: null };
  },
};
