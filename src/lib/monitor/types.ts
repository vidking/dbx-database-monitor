/**
 * Engine-neutral monitoring domain. `null` always means "not available" and is
 * never replaced by zero.
 */
import type { MessageKey } from "../i18n";

/** SQL lexical family, used to mask literals correctly. */
export type Dialect = "postgres" | "mysql" | "clickhouse" | "sqlserver" | "oracle" | "sqlite" | "duckdb" | "snowflake";

/** Process, thread or query identifier as the server names it. */
export type SessionId = number | string;

export type ExtraId = "analytics" | "scheduler" | "replication" | "variables" | "status";

export type UnavailableReason = "unsupportedVersion" | "privileges" | "performanceSchemaOff" | "instrumentOff" | "featureUnavailable";

export type ModuleId = ExtraId | "transactions" | "lockWaits" | "metadataLocks" | "lockList";

export interface ServerInfo {
  versionNum: number;
  version: string;
  database: string;
  user: string;
  /** False when the server hides other users' session details. */
  canReadAllStats: boolean;
  /** Product name as detected from the server, for example "Percona Server". */
  vendor: string;
  /** Modules known to be unavailable, with the reason. Absent means usable. */
  unavailable: Partial<Record<ModuleId, UnavailableReason>>;
  /** Engine-specific switches decided at detection time. */
  features: Record<string, boolean>;
}

export interface Overview {
  uptimeS: number | null;
  maxConnections: number | null;
  reservedConnections: number | null;
  role: "primary" | "standby" | "writable" | "readOnly" | null;
  clientConnections: number | null;
  active: number | null;
  idle: number | null;
  idleInTransaction: number | null;
  lockWaiting: number | null;
  /** Sessions whose details the current user is not allowed to read. */
  restrictedSessions: number | null;
  /** Raw counters and gauges that the engine's metric specs read. */
  values: Record<string, number | null>;
}

/** How one figure is derived from raw values. */
export type MetricSpec = {
  label: MessageKey;
  section?: "overview" | "innodb";
  chart?: boolean;
  digits?: number;
  unit?: "percent" | "bytes";
} & (
  | { kind: "value"; key: string }
  /** Per-second change of the sum of counters. */
  | { kind: "rate"; keys: string[] }
  /** Increase since the previous sample. */
  | { kind: "delta"; key: string }
  /** hits / (hits + misses) over the interval. */
  | { kind: "hitRatio"; hits: string; misses: string }
  /** 1 - misses / requests over the interval. */
  | { kind: "missRatio"; requests: string; misses: string }
  /** (total - free) / total, from gauges. */
  | { kind: "usedRatio"; total: string; free: string }
);

export interface TransactionDetail {
  state: string | null;
  isolation: string | null;
  rowsLocked: number | null;
  rowsModified: number | null;
  tablesLocked: number | null;
}

export interface Session {
  pid: SessionId;
  leaderPid: number | null;
  database: string | null;
  user: string | null;
  application: string | null;
  client: string | null;
  backendType: string | null;
  state: string | null;
  waitEventType: string | null;
  waitEvent: string | null;
  xactAgeS: number | null;
  queryAgeS: number | null;
  stateAgeS: number | null;
  backendAgeS: number | null;
  query: string | null;
  queryTruncated: boolean;
  restricted: boolean;
  /** Ids blocking this session. 0 stands for a prepared transaction. */
  blockedBy: SessionId[];
  /** CPU time of the running statement or session, only where the server reports it. */
  cpuS?: number | null;
  /** The row is a running statement, not a connection that outlives it. */
  statementOnly?: boolean;
  /** True for statements issued by Database Monitor itself. */
  isMonitor: boolean;
  /** Protocol command, for engines that report one. */
  command?: string | null;
  transaction?: TransactionDetail | null;
}

export interface Lock {
  pid: SessionId | null;
  lockType: string;
  mode: string;
  granted: boolean;
  database: string | null;
  relation: string | null;
  transactionId: string | null;
  waitAgeS: number | null;
}

export interface Digest {
  schema: string | null;
  text: string | null;
  calls: number | null;
  totalS: number | null;
  avgS: number | null;
  rowsExamined: number | null;
  rowsSent: number | null;
  tmpTables: number | null;
  tmpDiskTables: number | null;
  fullScans: number | null;
  noIndexUsed: number | null;
  lastSeen: string | null;
}

export interface ScheduledEvent {
  schema: string;
  name: string;
  definer: string | null;
  status: string | null;
  type: string | null;
  executeAt: string | null;
  intervalValue: string | null;
  intervalField: string | null;
  starts: string | null;
  ends: string | null;
  lastExecuted: string | null;
  timeZone: string | null;
  /** Seconds until the next run, only when it can be derived reliably. */
  nextInS: number | null;
  comment: string | null;
}

export interface ReplicationChannel {
  name: string;
  source: string | null;
  receiverRunning: boolean | null;
  receiverState: string | null;
  applierRunning: boolean | null;
  lagS: number | null;
  lastError: string | null;
  gtid: string | null;
}

export interface Replication {
  role: "source" | "replica" | "both" | "none" | null;
  channels: ReplicationChannel[];
  /** Connected downstream replicas; null when they cannot be counted. */
  replicas: number | null;
  /** Galera (wsrep) status when the server is a cluster node. */
  cluster: Record<string, string> | null;
}

export interface SchedulerData {
  /** Server setting, e.g. "ON", "OFF" or "DISABLED". */
  status: string | null;
  events: ScheduledEvent[];
}

export interface Variable {
  name: string;
  /** Global value. Null when the server hides or does not set it. */
  value: string | null;
  unit: string | null;
  description: string | null;
  defaultValue: string | null;
  type: string | null;
  /** Whether the server lets it be changed; null when it does not say. */
  modifiable: boolean | null;
  /** The value may hold a secret and stays masked unless the user asks. */
  sensitive: boolean;
}

export interface StatusItem {
  name: string;
  value: string | null;
  /** Only counters get a per-second rate. */
  kind: "counter" | "gauge";
  delta: number | null;
  rate: number | null;
}

export interface StatusData {
  uptimeS: number | null;
  items: StatusItem[];
}

export interface ExtraData {
  variables: Variable[];
  status: StatusData;
  analytics: Digest[];
  scheduler: SchedulerData;
  replication: Replication;
}

/** One panel's data; a failing panel never hides the others. */
export type Section<T> = { ok: true; data: T; truncated: boolean } | { ok: false; error: string; reason?: UnavailableReason };

export type Extras = { [K in ExtraId]?: { takenAt: number; section: Section<ExtraData[K]> } };

export interface Snapshot {
  takenAt: number;
  overview: Section<Overview>;
  sessions: Section<Session[]>;
  /** Null when locks were not requested in this cycle. */
  locks: Section<Lock[]> | null;
}

/** Derived figures keyed by metric label. */
export type Metrics = Record<string, number | null>;

export interface QueryRows {
  rows: Record<string, unknown>[];
  truncated: boolean;
}

/** Runs one read-only statement on the monitored connection. */
export type QueryRunner = (sql: string, maxRows: number) => Promise<QueryRows>;

export type ExtraCollector<K extends ExtraId> = {
  intervalMs: number;
  /** Sampled even when its view is closed, to feed the timeline. */
  background: boolean;
  collect(run: QueryRunner, info: ServerInfo): Promise<{ data: ExtraData[K]; truncated: boolean }>;
};

export interface MonitorAdapter {
  readonly engine: string;
  readonly dialect: Dialect;
  /** Detail tabs that make no sense for this engine. */
  readonly omitTabs?: readonly ("sessions" | "processes" | "queries" | "transactions" | "locks" | "waits")[];
  /** A file database: there are no server sessions or connection limits. */
  readonly sessionless?: boolean;
  /**
   * Hands over to a more specific adapter once the server has identified
   * itself, for products that share a DBX connection type.
   */
  refine?(run: QueryRunner): Promise<MonitorAdapter>;
  /** Replaces the generic explanation shown above a module. */
  readonly notes?: Partial<Record<"analytics" | "variables", MessageKey>>;
  /** Which privilege to ask for when a module is refused. */
  readonly grantHints?: Partial<Record<ModuleId, MessageKey>>;
  /** Never polled faster than this, whatever interval the user picks. */
  readonly minIntervalMs?: number;
  /** Shown while a server of this engine is monitored. */
  readonly warning?: MessageKey;
  /** Overview values that count failures since the server started, by raw key. */
  readonly errorCounters?: readonly string[];
  /** What to say when the user's privileges hide part of the server. */
  readonly visibilityHint?: MessageKey;
  readonly metrics: MetricSpec[];
  readonly extras: { [K in ExtraId]?: ExtraCollector<K> };
  detect(run: QueryRunner): Promise<ServerInfo>;
  sample(run: QueryRunner, info: ServerInfo, options: { includeLocks: boolean }): Promise<Snapshot>;
  /** Source of one scheduled event, fetched only when the user asks for it. */
  eventDefinition?(run: QueryRunner, schema: string, name: string): Promise<string | null>;
}
