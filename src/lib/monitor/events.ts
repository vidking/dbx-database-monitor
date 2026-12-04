/**
 * Derives a timeline from successive samples. This is not a capture of server
 * activity: anything that starts and ends between two samples is never seen.
 *
 * - "observed": a sample showed the condition.
 * - "inferred": something a previous sample showed is no longer there.
 */
import type { Session, Snapshot } from "./types";

export type EventType =
  | "session_started"
  | "session_gone"
  | "query_detected"
  | "long_query"
  | "query_gone"
  | "transaction_detected"
  | "blocking_detected"
  | "blocking_resolved"
  | "connection_lost"
  | "connection_recovered";

export type Evidence = "observed" | "inferred";

export interface MonitorEvent {
  id: number;
  type: EventType;
  evidence: Evidence;
  /** Time of the sample that revealed the event. */
  at: number;
  /** Time of the previous good sample; the change happened after it. */
  since: number | null;
  pid: number | null;
  user: string | null;
  database: string | null;
  application: string | null;
  query: string | null;
  blockedBy: number[];
  /** Age reported by the server for the query or transaction. */
  ageS: number | null;
}

export const EVENT_LIMIT = 500;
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
  private tracked = new Map<number, Tracked>();
  private previousAt: number | null = null;
  private lostAt: number | null = null;
  private nextId = 1;

  /** Reports an outage once. The next good sample starts a new baseline. */
  lost(at: number): MonitorEvent[] {
    if (this.previousAt === null || this.lostAt !== null) return [];
    const since = this.previousAt;
    this.lostAt = at;
    this.tracked.clear();
    return [this.event("connection_lost", "observed", at, since)];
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

    const seen = new Set<number>();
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
      if (!before && !baseline && !monitor) emit("session_started", "observed");

      let query: Tracked["query"] = null;
      if (session.state === "active" && !session.restricted && !session.isMonitor) {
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

      const blockers = [...session.blockedBy].sort((a, b) => a - b).join(",");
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
    if (!entry.monitor) events.push(this.event("session_gone", "inferred", at, since, session, { query: null }));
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
      ...extra,
    };
  }
}
