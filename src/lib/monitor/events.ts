/**
 * Derives a timeline from successive samples. This is not a capture of server
 * activity: anything that starts and ends between two samples is never seen.
 *
 * - "observed": a sample showed the condition.
 * - "inferred": something a previous sample showed is no longer there.
 * - "counter": a server counter increased; what happened in detail is unknown.
 */
import { restarted, delta, type CounterSample } from "./rates";
import { compareIds } from "./ids";
import { isRunningStatement } from "./views";
import type { Replication, Session, SessionId, Snapshot } from "./types";

export type EventType =
  | "session_started"
  | "session_gone"
  | "query_detected"
  | "long_query"
  | "query_gone"
  | "transaction_detected"
  | "blocking_detected"
  | "blocking_resolved"
  | "saturation"
  | "saturation_cleared"
  | "slow_queries"
  | "deadlocks"
  | "replication_degraded"
  | "replication_recovered"
  | "connection_lost"
  | "connection_recovered";

export type Evidence = "observed" | "inferred" | "counter";

export type Severity = "critical" | "warning" | "info";

const CRITICAL: EventType[] = ["blocking_detected", "connection_lost", "saturation", "deadlocks", "replication_degraded"];
const WARNING: EventType[] = ["long_query", "slow_queries"];

export const severityOf = (type: EventType): Severity => (CRITICAL.includes(type) ? "critical" : WARNING.includes(type) ? "warning" : "info");

export interface MonitorEvent {
  /** Set only in timelines that merge several servers. */
  server?: string;
  dialect?: import("./types").Dialect;
  key?: string;
  /** The session belongs to the account the monitor reads with. */
  ownAccount?: boolean;
  id: number;
  type: EventType;
  evidence: Evidence;
  /** Time of the sample that revealed the event. */
  at: number;
  /** Time of the previous good sample; the change happened after it. */
  since: number | null;
  pid: SessionId | null;
  user: string | null;
  database: string | null;
  application: string | null;
  query: string | null;
  blockedBy: SessionId[];
  /** Age reported by the server for the query or transaction. */
  ageS: number | null;
  /** Short figure or name for server-wide events, such as "+2" or "85%". */
  detail: string | null;
}

export const EVENT_LIMIT = 500;
export const SATURATION_RATIO = 0.85;
/** Clears well below the trigger so a value hovering around it stays quiet. */
const SATURATION_CLEAR_RATIO = 0.8;
export const REPLICATION_LAG_S = 60;
const QUERY_TEXT_LIMIT = 500;
/** Start times are estimated from ages, so they jitter with sampling latency. */
const SESSION_TOLERANCE_MS = 10_000;
const STATEMENT_TOLERANCE_MS = 2_000;
/** A transaction this much older than its current statement spans several. */
const EXPLICIT_TRANSACTION_S = 1;

interface Tracked {
  session: Session;
  backendStart: number | null;
  /** Null when no statement was running in the last sample. */
  query: { start: number | null; text: string | null; ageS: number | null; longReported: boolean } | null;
  transactionStart: number | null;
  blockers: string;
  /** Sticky: pool sessions that ran monitor statements raise no session events. */
  monitor: boolean;
}

const startOf = (takenAt: number, ageS: number | null) => (ageS === null ? null : takenAt - ageS * 1000);
const same = (a: number | null, b: number | null, tolerance: number) => a === null || b === null || Math.abs(a - b) <= tolerance;
const isClient = (session: Session) => session.backendType === "client backend" || (session.backendType === null && session.database !== null);

export class EventTracker {
  private tracked = new Map<SessionId, Tracked>();
  private previousAt: number | null = null;
  private lostAt: number | null = null;
  private nextId = 1;
  private counters: CounterSample | null = null;
  private saturated = false;
  private readonly degraded = new Map<string, boolean>();

  /** Reports an outage once. The next good sample starts a new baseline. */
  lost(at: number): MonitorEvent[] {
    if (this.previousAt === null || this.lostAt !== null) return [];
    const since = this.previousAt;
    this.lostAt = at;
    this.tracked.clear();
    this.counters = null;
    return [this.event("connection_lost", "observed", at, since)];
  }

  /** Server-wide conditions: connection saturation and counter increases. */
  observeServer(snapshot: Snapshot): MonitorEvent[] {
    if (!snapshot.overview.ok) {
      this.counters = null;
      return [];
    }
    const { values, uptimeS, clientConnections, maxConnections } = snapshot.overview.data;
    const at = snapshot.takenAt;
    const current: CounterSample = { takenAt: at, values, uptimeS };
    const previous = this.counters && !restarted(this.counters, current) ? this.counters : null;
    this.counters = current;
    const since = previous?.takenAt ?? null;
    const events: MonitorEvent[] = [];
    const add = (type: EventType, evidence: Evidence, detail: string) =>
      events.push(this.event(type, evidence, at, since, undefined, { detail }));

    if (clientConnections !== null && maxConnections) {
      const ratio = clientConnections / maxConnections;
      const percent = `${Math.round(ratio * 100)}% (${clientConnections}/${maxConnections})`;
      if (!this.saturated && ratio >= SATURATION_RATIO) add("saturation", "observed", percent);
      else if (this.saturated && ratio < SATURATION_CLEAR_RATIO) add("saturation_cleared", "observed", percent);
      this.saturated = ratio >= (this.saturated ? SATURATION_CLEAR_RATIO : SATURATION_RATIO);
    }
    for (const [type, key] of [["slow_queries", "Slow_queries"], ["deadlocks", "deadlocks"]] as const) {
      const increase = previous ? delta(values[key], previous.values[key]) : null;
      if (increase) add(type, "counter", `+${increase}`);
    }
    return events;
  }

  observeReplication(replication: Replication, at: number): MonitorEvent[] {
    const events: MonitorEvent[] = [];
    for (const channel of replication.channels) {
      const bad =
        channel.receiverRunning === false || channel.applierRunning === false || (channel.lagS !== null && channel.lagS >= REPLICATION_LAG_S);
      const before = this.degraded.get(channel.name) ?? false;
      this.degraded.set(channel.name, bad);
      if (bad === before) continue;
      const parts = [
        channel.name || channel.source,
        channel.receiverRunning === false ? "IO stopped" : null,
        channel.applierRunning === false ? "SQL stopped" : null,
        channel.lagS === null ? null : `lag ${channel.lagS} s`,
      ];
      events.push(
        this.event(bad ? "replication_degraded" : "replication_recovered", "observed", at, null, undefined, {
          detail: parts.filter(Boolean).join(", "),
        }),
      );
    }
    return events;
  }

  observe(snapshot: Snapshot, longQueryS: number): MonitorEvent[] {
    const section = snapshot.sessions;
    if (!section.ok) return [];
    const at = snapshot.takenAt;
    const events: MonitorEvent[] = [];
    let since = this.previousAt;
    // The first sample, and the first after an outage, only describe what is there.
    const baseline = since === null || this.lostAt !== null;
    if (this.lostAt !== null) {
      events.push(this.event("connection_recovered", "observed", at, this.lostAt));
      this.lostAt = null;
      since = null;
    }

    const seen = new Set<SessionId>();
    for (const session of section.data) {
      if (!isClient(session)) continue;
      seen.add(session.pid);
      let before = this.tracked.get(session.pid);
      const backendStart = startOf(at, session.backendAgeS);
      // A reused PID is a different session.
      if (before && !same(before.backendStart, backendStart, SESSION_TOLERANCE_MS)) {
        this.forget(before, at, since, events);
        before = undefined;
      }
      const emit = (type: EventType, evidence: Evidence, extra: Partial<MonitorEvent> = {}) =>
        events.push(this.event(type, evidence, at, since, session, extra));

      const monitor = (before?.monitor ?? false) || session.isMonitor;
      if (!before && !baseline && !monitor && !session.statementOnly) emit("session_started", "observed");

      let query: Tracked["query"] = null;
      if (isRunningStatement(session) && !session.restricted && !session.isMonitor) {
        const start = startOf(at, session.queryAgeS);
        const previous = before?.query ?? null;
        const continued =
          previous !== null && (start === null ? previous.text === session.query : same(previous.start, start, STATEMENT_TOLERANCE_MS));
        query = { start, text: session.query, ageS: session.queryAgeS, longReported: continued && previous.longReported };
        if (!continued) {
          if (previous) events.push(this.event("query_gone", "inferred", at, since, before!.session, { ageS: previous.ageS }));
          if (!baseline) emit("query_detected", "observed", { ageS: session.queryAgeS });
        }
        if (!query.longReported && session.queryAgeS !== null && session.queryAgeS >= longQueryS) {
          query.longReported = true;
          emit("long_query", "observed", { ageS: session.queryAgeS });
        }
      } else if (before?.query) {
        events.push(this.event("query_gone", "inferred", at, since, before.session, { ageS: before.query.ageS }));
      }

      // Only transactions that outlive a single statement; autocommit would double every query.
      const explicit =
        session.xactAgeS !== null &&
        (session.state?.startsWith("idle in transaction") === true ||
          (session.queryAgeS !== null && session.xactAgeS - session.queryAgeS > EXPLICIT_TRANSACTION_S));
      let transactionStart = session.xactAgeS === null ? null : (before?.transactionStart ?? null);
      if (explicit && !session.isMonitor) {
        const start = startOf(at, session.xactAgeS)!;
        if (transactionStart === null || !same(transactionStart, start, STATEMENT_TOLERANCE_MS)) {
          if (!baseline) emit("transaction_detected", "observed", { ageS: session.xactAgeS });
        }
        transactionStart = start;
      }

      const blockers = [...session.blockedBy].sort(compareIds).join(",");
      if (blockers && blockers !== before?.blockers) emit("blocking_detected", "observed", { blockedBy: session.blockedBy });
      else if (!blockers && before?.blockers) emit("blocking_resolved", "inferred");

      this.tracked.set(session.pid, { session, backendStart, query, transactionStart, blockers, monitor });
    }

    // A truncated sample cannot show that anything is gone.
    if (!section.truncated) {
      for (const [pid, entry] of this.tracked) {
        if (seen.has(pid)) continue;
        this.forget(entry, at, since, events);
      }
    }
    this.previousAt = at;
    return events;
  }

  private forget(entry: Tracked, at: number, since: number | null, events: MonitorEvent[]): void {
    const { session } = entry;
    if (entry.query) events.push(this.event("query_gone", "inferred", at, since, session, { ageS: entry.query.ageS }));
    if (entry.blockers) events.push(this.event("blocking_resolved", "inferred", at, since, session));
    if (!entry.monitor && !session.statementOnly) events.push(this.event("session_gone", "inferred", at, since, session, { query: null }));
    this.tracked.delete(session.pid);
  }

  private event(
    type: EventType,
    evidence: Evidence,
    at: number,
    since: number | null,
    session?: Session,
    extra: Partial<MonitorEvent> = {},
  ): MonitorEvent {
    return {
      id: this.nextId++,
      type,
      evidence,
      at,
      since,
      pid: session?.pid ?? null,
      user: session?.user ?? null,
      database: session?.database ?? null,
      application: session?.application ?? null,
      query: session && !session.restricted ? (session.query?.slice(0, QUERY_TEXT_LIMIT) ?? null) : null,
      blockedBy: [],
      ageS: null,
      detail: null,
      ...extra,
    };
  }
}
