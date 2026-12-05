/**
 * MySQL, MariaDB and Percona Server. DBX reports all of them as "mysql", so the
 * product and version come from the server, and each optional source is probed.
 */
import { statusItem, variable } from "../../monitor/catalog";
import { classifyError, list, section, UnsupportedServerError } from "../../monitor/errors";
import type {
  Lock,
  MetricSpec,
  ModuleId,
  MonitorAdapter,
  Overview,
  QueryRunner,
  Replication,
  ServerInfo,
  Session,
  Snapshot,
  UnavailableReason,
} from "../../monitor/types";
import { toBool, toNumber, toText } from "../../monitor/value";
import { MONITOR_TAG } from "../postgres/queries";
import { oceanbaseAdapter } from "../oceanbase/adapter";
import { tidbAdapter } from "../tidb/adapter";
import * as parse from "./parse";
import * as q from "./queries";

type Row = Record<string, unknown>;

export type Family = "mysql" | "mariadb";

export interface Product {
  family: Family;
  vendor: string;
  version: string;
  versionNum: number;
}

export function parseProduct(versionText: string, comment: string): Product {
  // MariaDB behind some proxies reports "5.5.5-10.x.y-MariaDB".
  const text = versionText.replace(/^5\.5\.5-(?=\d+\.\d+\.\d+.*mariadb)/i, "");
  const other = /tidb|oceanbase|starrocks|doris|vitess|singlestore|greatsql/i.exec(`${text} ${comment}`);
  if (other) throw new UnsupportedServerError(`${other[0]} is MySQL-compatible but not supported yet (server reports ${versionText}).`);
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(text);
  if (!match) throw new UnsupportedServerError(`Unrecognised server version: ${versionText}`);
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const versionNum = major * 10000 + minor * 100 + patch;
  const family: Family = /mariadb/i.test(`${text} ${comment}`) ? "mariadb" : "mysql";
  if (family === "mysql" ? versionNum < 50700 : versionNum < 100000) {
    throw new UnsupportedServerError(`Server version ${versionText} is older than the minimum supported (MySQL 5.7, MariaDB 10.0).`);
  }
  const vendor =
    family === "mariadb" ? "MariaDB" : /xtradb cluster/i.test(comment) ? "Percona XtraDB Cluster" : /percona/i.test(comment) ? "Percona Server" : "MySQL";
  return { family, vendor, version: `${major}.${minor}.${patch}`, versionNum };
}

/** Runs a capability probe. Returns why it is unusable, or null with its rows. */
async function probe(run: QueryRunner, sql: string): Promise<{ reason: UnavailableReason | null; rows: Row[] }> {
  try {
    return { reason: null, rows: (await run(sql, 5)).rows };
  } catch (error) {
    const kind = classifyError(error);
    if (kind === "permission") return { reason: "privileges", rows: [] };
    if (kind === "other") return { reason: "featureUnavailable", rows: [] };
    throw error;
  }
}

async function readVariables(run: QueryRunner, sql: string): Promise<Map<string, string>> {
  const result = await run(sql, 200);
  return new Map(result.rows.map((row) => [String(row.Variable_name).toLowerCase(), toText(row.Value) ?? ""]));
}

/** Server totals that only grow; every other value is shown without a rate. */
const COUNTER =
  /^(com_|handler_|bytes_|created_|select_|sort_|aborted_|table_locks_|ssl_(accepts|finished)|connections$|questions$|queries$|slow_queries$|innodb_(buffer_pool_(read|write)|data_(reads|writes|read|written|fsyncs)$|rows_|row_lock_(waits|time)$|deadlocks$|log_(writes|write_requests|waits)$|pages_(created|read|written)$|os_log_(written|fsyncs)$))/i;

export const statusKind = (name: string) => (COUNTER.test(name) ? "counter" : "gauge");

export async function collectStatus(run: QueryRunner) {
  const result = await run(q.allStatusQuery(), q.VARIABLE_ROWS);
  const items = result.rows.map((row) => {
    const name = String(row.Variable_name);
    return statusItem(name, toText(row.Value), statusKind(name));
  });
  const uptime = items.find((item) => item.name === "Uptime");
  return { data: { uptimeS: toNumber(uptime?.value), items }, truncated: result.truncated };
}

export async function collectVariables(run: QueryRunner, info: ServerInfo) {
  if (info.features.mariadb && info.versionNum >= 100100) {
    return list(await run(q.mariaVariablesQuery(), q.VARIABLE_ROWS), (row) => {
      const name = toText(row.name);
      if (name === null) return null;
      const readOnly = toText(row.read_only);
      return variable(name, toText(row.value), {
        description: toText(row.description) || null,
        defaultValue: toText(row.default_value),
        type: toText(row.type),
        modifiable: readOnly === null ? null : !/^yes$/i.test(readOnly),
      });
    });
  }
  return list(await run(q.allVariablesQuery(), q.VARIABLE_ROWS), (row) => variable(String(row.Variable_name), toText(row.Value)));
}

async function detect(run: QueryRunner): Promise<ServerInfo> {
  const [row] = (await run(q.identityQuery(), 1)).rows;
  if (!row) throw new Error("The server did not report its version.");
  const product = parseProduct(toText(row.version) ?? "", toText(row.version_comment) ?? "");
  const performanceSchema = toBool(row.performance_schema) === true || toNumber(row.performance_schema) === 1;
  const variables = await readVariables(run, q.variablesQuery());
  const unavailable: Partial<Record<ModuleId, UnavailableReason>> = {};
  const note = (module: ModuleId, reason: UnavailableReason | null) => {
    if (reason) unavailable[module] = reason;
  };

  const transactions = await probe(run, q.probes.transactions());
  note("transactions", transactions.reason);
  const canReadAllStats = transactions.reason !== "privileges";

  const dataLocks = product.family === "mysql" && product.versionNum >= 80000;
  let waits: UnavailableReason | null;
  if (dataLocks && !performanceSchema) waits = "performanceSchemaOff";
  else waits = (await probe(run, dataLocks ? q.probes.dataLockWaits() : q.probes.legacyLockWaits())).reason;
  // Both strategies resolve transaction ids through INNODB_TRX.
  waits ??= transactions.reason;
  note("lockWaits", waits);
  note("lockList", waits);

  let metadata: UnavailableReason | null = "performanceSchemaOff";
  if (performanceSchema) {
    const result = await probe(run, q.probes.metadataLocks());
    metadata = result.reason ?? (result.rows.some((item) => String(item.enabled).toUpperCase() === "YES") ? null : "instrumentOff");
  }
  note("metadataLocks", metadata);

  note("analytics", performanceSchema ? (await probe(run, q.probes.analytics())).reason : "performanceSchemaOff");
  const programName = performanceSchema && (await probe(run, q.probes.connectAttributes())).reason === null;

  // wsrep_on is session-only on XtraDB Cluster; the provider is global everywhere.
  const provider = variables.get("wsrep_provider") ?? "";
  const wsrep = provider !== "" && provider.toLowerCase() !== "none";
  return {
    versionNum: product.versionNum,
    version: product.version,
    vendor: wsrep && product.vendor === "Percona Server" ? "Percona XtraDB Cluster" : product.vendor,
    database: toText(row.database_name) ?? "",
    user: toText(row.user_name) ?? "",
    canReadAllStats,
    unavailable,
    features: {
      mariadb: product.family === "mariadb",
      dataLocks,
      programName,
      wsrep,
      showReplica: product.family === "mysql" && product.versionNum >= 80022,
    },
  };
}

const waitPairs = (rows: Row[], into: Map<number, Set<number>>) => {
  for (const row of rows) {
    const waiter = toNumber(row.waiter);
    const blocker = toNumber(row.blocker);
    if (waiter === null || blocker === null || waiter === blocker) continue;
    (into.get(waiter) ?? into.set(waiter, new Set()).get(waiter)!).add(blocker);
  }
};

/** Metadata waits are only meaningful while some thread says it is waiting. */
const waitsForMetadata = (session: Session) => /waiting for .*(metadata|table level) lock/i.test(session.waitEvent ?? "");

async function sampleSessions(run: QueryRunner, info: ServerInfo): Promise<{ data: Session[]; truncated: boolean }> {
  const result = await run(q.sessionsQuery({ timeMs: info.features.mariadb!, programName: info.features.programName! }), q.MAX_ROWS);
  const sessions = list(result, (row) => parse.session(row, MONITOR_TAG));
  const byPid = new Map(sessions.data.map((item) => [item.pid as number, item]));

  // A privilege or feature lost since detection hides that detail, not the list.
  const optional = async (sql: string, maxRows: number): Promise<Row[]> => {
    const outcome = await section(async () => {
      const rows = await run(sql, maxRows);
      return { data: rows.rows, truncated: rows.truncated };
    });
    return outcome.ok ? outcome.data : [];
  };

  if (!info.unavailable.transactions) {
    for (const row of await optional(q.transactionsQuery(), q.MAX_ROWS)) parse.attachTransaction(byPid, row);
  }
  const blockers = new Map<number, Set<number>>();
  if (!info.unavailable.lockWaits && sessions.data.some((item) => item.transaction)) {
    waitPairs(await optional(q.lockWaitsQuery(info.features.dataLocks!), q.MAX_ROWS), blockers);
  }
  if (!info.unavailable.metadataLocks && sessions.data.some(waitsForMetadata)) {
    waitPairs(await optional(q.metadataWaitsQuery(), q.MAX_ROWS), blockers);
  }
  for (const [pid, set] of blockers) {
    const waiter = byPid.get(pid);
    if (waiter) waiter.blockedBy = [...set].sort((a, b) => a - b);
  }
  return sessions;
}

async function sampleOverview(run: QueryRunner, info: ServerInfo, sessions: Session[] | null) {
  const status = await readVariables(run, q.statusQuery());
  const variables = await readVariables(run, q.variablesQuery());
  let deadlocks = toNumber(status.get("innodb_deadlocks"));
  if (deadlocks === null && info.canReadAllStats) {
    const metric = await section(async () => {
      const result = await run(q.deadlockMetricQuery(), 1);
      return { data: toNumber(result.rows[0]?.deadlocks), truncated: false };
    });
    deadlocks = metric.ok ? metric.data : null;
  }
  const values: Overview["values"] = Object.fromEntries(q.STATUS_NAMES.map((name) => [name, toNumber(status.get(name.toLowerCase()))]));
  values.deadlocks = deadlocks;
  values.innodb_buffer_pool_size = toNumber(variables.get("innodb_buffer_pool_size"));

  const readOnly = variables.get("read_only");
  // Without PROCESS the list holds only this user's threads: counts would lie.
  const clients = info.canReadAllStats ? (sessions?.filter((item) => item.backendType === "client backend" && !item.isMonitor) ?? null) : null;
  const count = (predicate: (item: Session) => boolean) => (clients === null ? null : clients.filter(predicate).length);
  const waitsKnown = !info.unavailable.lockWaits;
  const data: Overview = {
    uptimeS: values.Uptime ?? null,
    maxConnections: toNumber(variables.get("max_connections")),
    reservedConnections: null,
    role: readOnly === undefined ? null : /^(on|1)$/i.test(readOnly) ? "readOnly" : "writable",
    clientConnections: values.Threads_connected ?? null,
    active: count((item) => item.state === "active"),
    idle: count((item) => item.state === "idle"),
    idleInTransaction: info.unavailable.transactions ? null : count((item) => item.state === "idle in transaction"),
    lockWaiting: clients !== null && waitsKnown ? count((item) => item.blockedBy.length > 0) : (values.Innodb_row_lock_current_waits ?? null),
    restrictedSessions: null,
    values,
  };
  return { data, truncated: false };
}

async function sampleLocks(run: QueryRunner, info: ServerInfo): Promise<{ data: Lock[]; truncated: boolean }> {
  const queries: string[] = [];
  if (!info.unavailable.metadataLocks) queries.push(q.metadataLockListQuery());
  if (!info.unavailable.lockList) queries.push(q.lockListQuery(info.features.dataLocks!));
  const data: Lock[] = [];
  let truncated = false;
  for (const sql of queries) {
    const result = list(await run(sql, q.MAX_ROWS), parse.lock);
    data.push(...result.data);
    truncated ||= result.truncated;
  }
  // Waiting requests first, whatever their source.
  data.sort((a, b) => Number(a.granted) - Number(b.granted));
  return { data, truncated };
}

const GLOBAL_METRICS: MetricSpec[] = [
  { label: "qps", kind: "rate", keys: ["Questions"], digits: 1, chart: true },
  { label: "explicitTps", kind: "rate", keys: ["Com_commit", "Com_rollback"], digits: 1 },
  { label: "threadsRunning", kind: "value", key: "Threads_running", chart: true },
  { label: "slowQueries", kind: "delta", key: "Slow_queries" },
  { label: "bytesIn", kind: "rate", keys: ["Bytes_received"], unit: "bytes", chart: true },
  { label: "bytesOut", kind: "rate", keys: ["Bytes_sent"], unit: "bytes", chart: true },
  { label: "maxUsedConnections", kind: "value", key: "Max_used_connections" },
  { label: "abortedConnects", kind: "delta", key: "Aborted_connects" },
];

const INNODB_METRICS: MetricSpec[] = (
  [
    { label: "bufferPoolSize", kind: "value", key: "innodb_buffer_pool_size", unit: "bytes" },
    { label: "bufferPoolUse", kind: "usedRatio", total: "Innodb_buffer_pool_pages_total", free: "Innodb_buffer_pool_pages_free", unit: "percent" },
    { label: "bufferPoolHit", kind: "missRatio", requests: "Innodb_buffer_pool_read_requests", misses: "Innodb_buffer_pool_reads", unit: "percent" },
    { label: "dataReads", kind: "rate", keys: ["Innodb_data_reads"], digits: 1, chart: true },
    { label: "dataWrites", kind: "rate", keys: ["Innodb_data_writes"], digits: 1, chart: true },
    { label: "dataReadBytes", kind: "rate", keys: ["Innodb_data_read"], unit: "bytes" },
    { label: "dataWrittenBytes", kind: "rate", keys: ["Innodb_data_written"], unit: "bytes" },
    { label: "innodbRowsRead", kind: "rate", keys: ["Innodb_rows_read"], digits: 1 },
    { label: "innodbRowsInserted", kind: "rate", keys: ["Innodb_rows_inserted"], digits: 1 },
    { label: "innodbRowsUpdated", kind: "rate", keys: ["Innodb_rows_updated"], digits: 1 },
    { label: "innodbRowsDeleted", kind: "rate", keys: ["Innodb_rows_deleted"], digits: 1 },
    { label: "rowLockWaits", kind: "delta", key: "Innodb_row_lock_waits" },
    { label: "rowLockTime", kind: "delta", key: "Innodb_row_lock_time" },
    { label: "rowLockCurrent", kind: "value", key: "Innodb_row_lock_current_waits" },
    { label: "deadlocks", kind: "delta", key: "deadlocks" },
    { label: "tmpDiskTables", kind: "delta", key: "Created_tmp_disk_tables" },
  ] satisfies MetricSpec[]
).map((spec) => ({ ...spec, section: "innodb" as const }));

async function sampleReplication(run: QueryRunner, info: ServerInfo): Promise<{ data: Replication; truncated: boolean }> {
  const statement: q.ReplicaStatement = info.features.mariadb ? "allSlaves" : info.features.showReplica ? "replica" : "slave";
  const channels = list(await run(q.replicaStatusQuery(statement), 100), parse.channel);
  let replicas: number | null = null;
  if (info.canReadAllStats) replicas = toNumber((await run(q.replicaCountQuery(), 1)).rows[0]?.replicas);
  const cluster = info.features.wsrep ? Object.fromEntries(await readVariables(run, q.clusterQuery())) : null;
  const replica = channels.data.length > 0;
  const source = replicas !== null && replicas > 0;
  return {
    data: {
      role: replica && source ? "both" : replica ? "replica" : source ? "source" : replicas === null ? null : "none",
      channels: channels.data,
      replicas,
      cluster,
    },
    truncated: channels.truncated,
  };
}

export const mysqlAdapter: MonitorAdapter = {
  engine: "mysql",
  visibilityHint: "needsProcess",
  dialect: "mysql",
  errorCounters: ["Aborted_connects", "Aborted_clients", "deadlocks", "Slow_queries"],
  metrics: [...GLOBAL_METRICS, ...INNODB_METRICS],
  /** TiDB and OceanBase connections are "mysql" to DBX. */
  async refine(run: QueryRunner): Promise<MonitorAdapter> {
    const version = toText((await run(q.versionQuery(), 1)).rows[0]?.version);
    if (version?.includes("TiDB")) return tidbAdapter;
    return version?.includes("OceanBase") ? oceanbaseAdapter : mysqlAdapter;
  },

  detect,

  async sample(run, info, { includeLocks }): Promise<Snapshot> {
    // Sequential on purpose: one pooled connection is enough for monitoring.
    const sessions = await section(() => sampleSessions(run, info));
    const overview = await section(() => sampleOverview(run, info, sessions.ok ? sessions.data : null));
    let locks: Snapshot["locks"] = null;
    if (includeLocks) {
      locks =
        info.unavailable.lockList && info.unavailable.metadataLocks
          ? { ok: false, error: "", reason: info.unavailable.lockList }
          : await section(() => sampleLocks(run, info));
    }
    // Nothing readable at all is a failed cycle: the server is reported as failing
    // and the poller backs off.
    if (!overview.ok && !sessions.ok) throw new Error(sessions.error);
    return { takenAt: Date.now(), overview, sessions, locks };
  },

  extras: {
    variables: { intervalMs: 300_000, background: false, collect: collectVariables },
    status: { intervalMs: 4_000, background: false, collect: collectStatus },
    replication: { intervalMs: 15_000, background: true, collect: sampleReplication },
    analytics: {
      intervalMs: 30_000,
      background: false,
      collect: async (run) => list(await run(q.analyticsQuery(), q.ANALYTICS_LIMIT), parse.digest),
    },
    scheduler: {
      intervalMs: 15_000,
      background: false,
      async collect(run) {
        const variables = await readVariables(run, q.variablesQuery());
        const events = list(await run(q.eventsQuery(), q.MAX_ROWS), parse.scheduledEvent);
        return { data: { status: variables.get("event_scheduler") ?? null, events: events.data }, truncated: events.truncated };
      },
    },
  },

  async eventDefinition(run, schema, name) {
    return toText((await run(q.eventDefinitionQuery(schema, name), 1)).rows[0]?.definition);
  },
};
