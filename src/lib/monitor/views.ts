import { compareIds } from "./ids";
import type { Session } from "./types";

export type SessionView = "sessions" | "queries" | "transactions" | "processes";

export type SortKey = "pid" | "database" | "user" | "application" | "state" | "wait" | "duration" | "xact";

export interface SessionFilter {
  view: SessionView;
  search: string;
  showMonitor: boolean;
  sortKey: SortKey;
  descending: boolean;
}

const isClient = (session: Session) => session.backendType === "client backend" || (session.backendType === null && session.database !== null);

export const isIdleInTransaction = (session: Session) => session.state?.startsWith("idle in transaction") === true;

/**
 * Time that matters for a session: running time for active statements, time
 * since the state changed otherwise. `query_start` of an idle session only says
 * when its last statement began.
 */
export function durationOf(session: Session): number | null {
  return session.state === "active" ? session.queryAgeS : session.stateAgeS;
}

/**
 * Replication and server threads report themselves as active for as long as they
 * live, even while they only wait: PostgreSQL's walsender, an idle MySQL applier.
 */
const SERVICE_TYPES = new Set(["walsender", "replication", "system"]);

export const isRunningStatement = (session: Session) => session.state === "active" && !SERVICE_TYPES.has(session.backendType ?? "");

export function isLongRunning(session: Session, thresholdS: number): boolean {
  return isRunningStatement(session) && session.queryAgeS !== null && session.queryAgeS >= thresholdS;
}

export function isStaleIdleTransaction(session: Session, thresholdS: number): boolean {
  return isIdleInTransaction(session) && session.stateAgeS !== null && session.stateAgeS >= thresholdS;
}

function inView(session: Session, view: SessionView): boolean {
  switch (view) {
    case "processes":
      return true;
    case "sessions":
      return isClient(session);
    case "queries":
      return isClient(session) && session.state === "active";
    case "transactions":
      return session.xactAgeS !== null;
  }
}

function sortValue(session: Session, key: SortKey): string | number | null {
  switch (key) {
    case "pid":
      return session.pid;
    case "database":
      return session.database;
    case "user":
      return session.user;
    case "application":
      return session.application;
    case "state":
      return session.state;
    case "wait":
      return session.waitEvent;
    case "duration":
      return durationOf(session);
    case "xact":
      return session.xactAgeS;
  }
}

export function selectSessions(sessions: Session[], filter: SessionFilter): Session[] {
  const needle = filter.search.trim().toLowerCase();
  const matches = (session: Session) =>
    needle === "" ||
    [session.pid, session.database, session.user, session.application, session.client, session.state, session.waitEvent, session.backendType, session.query]
      .some((value) => value !== null && String(value).toLowerCase().includes(needle));
  const direction = filter.descending ? -1 : 1;
  return sessions
    .filter((session) => (filter.showMonitor || !session.isMonitor) && inView(session, filter.view) && matches(session))
    .sort((a, b) => {
      const left = sortValue(a, filter.sortKey);
      const right = sortValue(b, filter.sortKey);
      // Unavailable values stay at the bottom in both directions.
      if (left === null || right === null) return left === right ? compareIds(a.pid, b.pid) : left === null ? 1 : -1;
      const order = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right));
      return order === 0 ? compareIds(a.pid, b.pid) : order * direction;
    });
}

export interface WaitGroup {
  type: string;
  event: string;
  count: number;
}

/** Waits of sessions that are executing; idle sessions wait on the client by design. */
export function waitSummary(sessions: Session[]): WaitGroup[] {
  const groups = new Map<string, WaitGroup>();
  for (const session of sessions) {
    if (session.isMonitor || session.state !== "active" || !session.waitEventType) continue;
    const key = `${session.waitEventType}/${session.waitEvent}`;
    const group = groups.get(key) ?? { type: session.waitEventType, event: session.waitEvent ?? "", count: 0 };
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.event.localeCompare(b.event));
}
