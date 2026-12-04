/**
 * Engine-neutral monitoring domain. `null` always means "not available" and is
 * never replaced by zero.
 */

export interface ServerInfo {
  versionNum: number;
  version: string;
  database: string;
  user: string;
  /** False when the server hides other users' session details. */
  canReadAllStats: boolean;
}

export interface Counters {
  commits: number | null;
  rollbacks: number | null;
  blocksRead: number | null;
  blocksHit: number | null;
  rowsReturned: number | null;
  rowsWritten: number | null;
  deadlocks: number | null;
  tempBytes: number | null;
}

export interface Overview {
  uptimeS: number | null;
  maxConnections: number | null;
  reservedConnections: number | null;
  inRecovery: boolean | null;
  clientConnections: number | null;
  active: number | null;
  idle: number | null;
  idleInTransaction: number | null;
  lockWaiting: number | null;
  /** Sessions whose details the current user is not allowed to read. */
  restrictedSessions: number | null;
  counters: Counters;
}

export interface Session {
  pid: number;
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
  /** PIDs blocking this session. 0 stands for a prepared transaction. */
  blockedBy: number[];
  /** True for statements issued by Database Monitor itself. */
  isMonitor: boolean;
}

export interface Lock {
  pid: number | null;
  lockType: string;
  mode: string;
  granted: boolean;
  database: string | null;
  relation: string | null;
  transactionId: string | null;
  waitAgeS: number | null;
}

/** One panel's data; a failing panel never hides the others. */
export type Section<T> = { ok: true; data: T; truncated: boolean } | { ok: false; error: string };

export interface Snapshot {
  takenAt: number;
  overview: Section<Overview>;
  sessions: Section<Session[]>;
  /** Null when locks were not requested in this cycle. */
  locks: Section<Lock[]> | null;
}

export interface Rates {
  transactionsPerS: number | null;
  rollbacksPerS: number | null;
  cacheHitRatio: number | null;
  rowsReturnedPerS: number | null;
  rowsWrittenPerS: number | null;
  newDeadlocks: number | null;
}

export interface QueryRows {
  rows: Record<string, unknown>[];
  truncated: boolean;
}

/** Runs one read-only statement on the monitored connection. */
export type QueryRunner = (sql: string, maxRows: number) => Promise<QueryRows>;

export interface MonitorAdapter {
  readonly engine: string;
  detect(run: QueryRunner): Promise<ServerInfo>;
  sample(run: QueryRunner, info: ServerInfo, options: { includeLocks: boolean }): Promise<Snapshot>;
}
