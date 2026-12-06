/**
 * Health indicators of one server, each taken from something that was read.
 * There is no overall score: nothing is combined or estimated.
 */
import type { MonitorState } from "./controller";
import { REPLICATION_LAG_S, SATURATION_RATIO } from "./events";
import type { MonitorAdapter, Replication } from "./types";
import { isLongRunning, isRunningStatement } from "./views";

export type Level = "ok" | "warning" | "critical";

/** Why a server is or is not being read; one of these always applies once monitoring started. */
export type Reachability = "healthy" | "stale" | "denied" | "revoked" | "closed" | "timeout" | "privileges" | "unsupported" | "unavailable";

/**
 * The refusal code is the same whether the user declined or revoked access
 * later; having read data before is what tells them apart.
 */
export function reachability(state: MonitorState): Reachability | null {
  const error = state.error;
  if (error) {
    if (error.kind === "denied") return state.diagnostics.lastSuccessAt === null ? "denied" : "revoked";
    if (error.kind === "closed" || error.kind === "timeout" || error.kind === "unsupported") return error.kind;
    return error.kind === "permission" ? "privileges" : "unavailable";
  }
  if (state.diagnostics.lastSuccessAt === null) return null;
  return state.slow ? "stale" : "healthy";
}

export interface Indicator {
  /** Only for the reachability indicator. */
  status?: Reachability | null;
  id: "reachability" | "connectionUse" | "blocked" | "longQueries" | "longest" | "idleInTx" | "replication";
  /** Null when the engine or the user's privileges do not provide it. */
  value: number | null;
  level: Level | null;
}

export interface ErrorCounter {
  name: string;
  total: number | null;
  /** Increase since the previous sample. */
  delta: number | null;
}

const level = (value: number | null, test: (value: number) => Level): Level | null => (value === null ? null : test(value));

function replicationProblems(data: Replication): number | null {
  if (data.role === null || data.role === "none") return null;
  return data.channels.filter(
    (channel) => channel.receiverRunning === false || channel.applierRunning === false || (channel.lagS !== null && channel.lagS >= REPLICATION_LAG_S),
  ).length;
}

export function indicators(adapter: MonitorAdapter, state: MonitorState, longQueryS: number): Indicator[] {
  const overview = state.snapshot?.overview.ok ? state.snapshot.overview.data : null;
  const sessions = state.snapshot?.sessions.ok ? state.snapshot.sessions.data.filter((session) => !session.isMonitor) : null;
  // A sessionless engine has no sessions to judge.
  const listed = adapter.sessionless ? null : sessions;
  const status = reachability(state);
  const reachable = status === null ? null : status === "healthy" || status === "stale" ? 1 : 0;
  const use = overview?.clientConnections != null && overview.maxConnections ? overview.clientConnections / overview.maxConnections : null;
  const blocked = listed ? listed.filter((session) => session.blockedBy.length > 0).length : null;
  const long = listed ? listed.filter((session) => isLongRunning(session, longQueryS)).length : null;
  const ages = listed?.filter((session) => isRunningStatement(session) && session.queryAgeS !== null).map((session) => session.queryAgeS!) ?? null;
  const replication = state.extras.replication?.section;
  const lagging = replication?.ok ? replicationProblems(replication.data as Replication) : null;
  return [
    { id: "reachability", status, value: reachable, level: status === null ? null : status === "healthy" ? "ok" : status === "stale" ? "warning" : "critical" },
    { id: "connectionUse", value: use, level: level(use, (v) => (v >= SATURATION_RATIO ? "critical" : "ok")) },
    { id: "blocked", value: blocked, level: level(blocked, (v) => (v > 0 ? "critical" : "ok")) },
    { id: "longQueries", value: long, level: level(long, (v) => (v > 0 ? "warning" : "ok")) },
    { id: "longest", value: ages?.length ? Math.max(...ages) : null, level: null },
    { id: "idleInTx", value: overview?.idleInTransaction ?? null, level: level(overview?.idleInTransaction ?? null, (v) => (v > 0 ? "warning" : "ok")) },
    { id: "replication", value: lagging, level: level(lagging, (v) => (v > 0 ? "critical" : "ok")) },
  ];
}

/** Totals since the server started, with the increase over the last interval. */
export function errorCounters(adapter: MonitorAdapter, state: MonitorState): ErrorCounter[] {
  const overview = state.snapshot?.overview.ok ? state.snapshot.overview.data : null;
  const points = state.history;
  return (adapter.errorCounters ?? []).map((name) => {
    const total = overview?.values[name] ?? null;
    const spec = adapter.metrics.find((item) => item.kind === "delta" && item.key === name);
    return { name, total, delta: spec ? (points.at(-1)?.values[spec.label] ?? null) : null };
  });
}

/** Nearest-rank percentile; null without samples. */
export function percentile(samples: readonly number[], p: number): number | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}
