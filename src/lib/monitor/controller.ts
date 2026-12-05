import { withRates } from "./catalog";
import { classifyError, errorMessage, section, type ErrorKind } from "./errors";
import { EVENT_LIMIT, EventTracker, type MonitorEvent } from "./events";
import { Poller } from "./poller";
import type { Lane } from "./limiter";
import { cooldownMs, isDue, type Intervals } from "./schedule";
import { computeMetrics, type CounterSample } from "./rates";
import type { ExtraCollector, ExtraData, ExtraId, Extras, Metrics, MonitorAdapter, QueryRunner, Section, ServerInfo, Snapshot, StatusData } from "./types";

/** Chart series: metric labels plus the session counts. */
export interface HistoryPoint {
  takenAt: number;
  values: Metrics;
}

export const HISTORY_LIMIT = 120;
/** After this long without an answer, what is on screen is no longer current. */
export const SLOW_CYCLE_MS = 10_000;
export const SESSION_SERIES = ["active", "connections", "lockWaiting"] as const;
/** A cycle this long puts the server in the slow lane. */
export const SLOW_LANE_MS = 3_000;
/** Cycle durations kept for percentiles. */
export const LATENCY_WINDOW = 200;

/** What monitoring this connection has cost and how it has gone. */
export interface Diagnostics {
  startedAt: number | null;
  cycles: number;
  failures: number;
  /** Statements sent through DBX, including the ones that failed. */
  statements: number;
  /** Duration of the last finished cycle. */
  lastCycleMs: number | null;
  lastSuccessAt: number | null;
  /** Time between the last two good samples: the polling rate actually reached. */
  lastIntervalMs: number | null;
  /** Durations of the most recent cycles, oldest first. */
  latencies: number[];
  /** Statements that DBX reported as timed out. */
  timeouts: number;
  /** Rows received, and roughly how many bytes their values take as text. */
  rows: number;
  bytes: number;
}

export const NO_DIAGNOSTICS: Diagnostics = { startedAt: null, cycles: 0, failures: 0, statements: 0, lastCycleMs: null, lastSuccessAt: null, lastIntervalMs: null, latencies: [], timeouts: 0, rows: 0, bytes: 0 };

export interface MonitorState {
  diagnostics: Diagnostics;
  info: ServerInfo | null;
  snapshot: Snapshot | null;
  metrics: Metrics | null;
  history: HistoryPoint[];
  /** Data of the modules that are sampled at their own pace. */
  extras: Extras;
  /** Timeline derived from samples; kept in memory only. */
  events: MonitorEvent[];
  error: { kind: ErrorKind; message: string } | null;
  /** Set while a cycle is in flight. */
  sampling: boolean;
  /** The cycle in flight has not answered for a while. */
  slow: boolean;
}

const EMPTY: MonitorState = { diagnostics: NO_DIAGNOSTICS, info: null, snapshot: null, metrics: null, history: [], extras: {}, events: [], error: null, sampling: false, slow: false };

/**
 * Owns the sampling lifecycle of one connection. Switching connections means
 * disposing this instance and creating another, so late results from the old
 * connection can never reach the new view.
 */
export class MonitorController {
  private state: MonitorState = EMPTY;
  private previous: CounterSample | null = null;
  private readonly poller: Poller;
  private includeLocks = false;
  private activeExtra: ExtraId | null = null;
  private forced = false;
  private locksAt: number | null = null;
  /** Extra collectors that timed out wait here before being asked again. */
  private readonly quarantine = new Map<ExtraId, { timeouts: number; until: number }>();
  private timeouts = 0;
  private inExtras = false;
  private longQueryS = 60;
  private redetect = false;
  private readonly tracker = new EventTracker();
  private disposed = false;

  private refined = false;
  private current: MonitorAdapter;

  private intervals: Intervals;

  constructor(
    private readonly base: MonitorAdapter,
    private readonly run: QueryRunner,
    intervals: Intervals,
    private readonly onState: (state: MonitorState) => void,
    options: { jitter?: number } = {},
  ) {
    this.current = base;
    this.intervals = intervals;
    this.poller = new Poller(() => this.cycle(), {
      intervalMs: this.tickMs(),
      jitter: options.jitter ?? 0,
      cooldown: (error) => (classifyError(error) === "timeout" ? cooldownMs(this.timeouts) : 0),
    });
  }

  /** Where this server's next statement belongs in the shared queue. */
  get lane(): Lane {
    const last = this.state.diagnostics.lastCycleMs;
    return { extra: this.inExtras, slow: this.state.slow || this.state.error?.kind === "timeout" || (last !== null && last >= SLOW_LANE_MS) };
  }

  private tickMs(): number {
    return Math.max(this.intervals.processes * 1000, this.current.minIntervalMs ?? 0);
  }

  /** The adapter in use, which may be more specific than the initial one. */
  get adapter(): MonitorAdapter {
    return this.current;
  }

  start(): void {
    this.poller.start();
  }

  pause(reason: "user" | "manual" | "hidden"): void {
    this.poller.pause(reason);
  }

  resume(reason: "user" | "manual" | "hidden"): void {
    this.poller.resume(reason);
  }

  setLongQueryThreshold(seconds: number): void {
    this.longQueryS = seconds;
  }

  clearEvents(): void {
    this.publish({ events: [] });
  }

  setSchedule(intervals: Intervals): void {
    this.intervals = intervals;
    this.poller.setInterval(this.tickMs());
  }

  /** Locks are only queried while a view needs them. */
  setIncludeLocks(include: boolean): void {
    if (this.includeLocks === include) return;
    this.includeLocks = include;
    if (!include) this.locksAt = null;
    else this.sampleNow();
  }

  /** The module on screen; foreground-only collectors run for it alone. */
  setActiveExtra(id: ExtraId | null): void {
    if (this.activeExtra === id) return;
    this.activeExtra = id;
    if (id) this.sampleNow();
  }

  /** Brings the next cycle forward for a view that needs data, unless the server must be left alone. */
  private sampleNow(): void {
    if (!this.poller.pausedFor("hidden") && !this.poller.coolingDown) void this.poller.refresh();
  }

  /** Manual refresh also re-reads the module on screen. */
  refresh(): Promise<void> {
    this.forced = true;
    return this.poller.refresh();
  }

  /** One scheduled event's source, on explicit request. */
  eventDefinition(schema: string, name: string): Promise<string | null> {
    if (this.disposed || !this.current.eventDefinition) return Promise.resolve(null);
    return this.current.eventDefinition(this.run, schema, name);
  }

  dispose(): void {
    this.disposed = true;
    this.poller.dispose();
  }

  private publish(patch: Partial<MonitorState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    this.onState(this.state);
  }

  private async cycle(): Promise<void> {
    this.publish({ sampling: true });
    // A disposed controller must not issue further statements mid-cycle.
    let statements = 0;
    let rows = 0;
    let bytes = 0;
    let timeouts = 0;
    const run: QueryRunner = async (sql, maxRows) => {
      if (this.disposed) throw new Error("Monitor disposed");
      statements += 1;
      try {
        const result = await this.run(sql, maxRows);
        rows += result.rows.length;
        for (const row of result.rows) for (const value of Object.values(row)) bytes += value === null ? 0 : String(value).length;
        return result;
      } catch (error) {
        if (classifyError(error) === "timeout") timeouts += 1;
        throw error;
      }
    };
    const force = this.forced;
    this.forced = false;
    const began = Date.now();
    const diagnose = (failed: boolean): Diagnostics => {
      const before = this.state.diagnostics;
      const now = Date.now();
      return {
        startedAt: before.startedAt ?? began,
        cycles: before.cycles + 1,
        failures: before.failures + (failed ? 1 : 0),
        statements: before.statements + statements,
        lastCycleMs: now - began,
        lastSuccessAt: failed ? before.lastSuccessAt : now,
        lastIntervalMs: failed || before.lastSuccessAt === null ? (failed ? before.lastIntervalMs : null) : now - before.lastSuccessAt,
        latencies: [...before.latencies, now - began].slice(-LATENCY_WINDOW),
        timeouts: before.timeouts + timeouts,
        rows: before.rows + rows,
        bytes: before.bytes + bytes,
      };
    };
    const slow = setTimeout(() => this.publish({ slow: true }), SLOW_CYCLE_MS);
    try {
      if (!this.refined || this.redetect) {
        // Only awaited when there is something to ask the server.
        if (this.base.refine) this.current = await this.base.refine(run);
        this.refined = true;
      }
      const info = this.state.info && !this.redetect ? this.state.info : await this.current.detect(run);
      this.redetect = false;
      this.publish({ info });
      const includeLocks = this.includeLocks && (force || isDue(this.locksAt, this.intervals.locks, Date.now()));
      const snapshot = await this.current.sample(run, info, { includeLocks });
      if (includeLocks) this.locksAt = snapshot.takenAt;
      // Between lock reads the last one stays on screen.
      else if (this.includeLocks) snapshot.locks = this.state.snapshot?.locks ?? null;
      this.accept(snapshot);
      this.timeouts = 0;
      this.inExtras = true;
      await this.collectExtras(run, info, force);
      this.publish({ sampling: false, slow: false, diagnostics: diagnose(false) });
    } catch (error) {
      const kind = classifyError(error);
      // Rates across an outage would be misleading.
      this.previous = null;
      // After a reconnect the server may be a different version or role. The
      // old description stays on screen next to the stale values meanwhile.
      if (kind === "closed") this.redetect = true;
      if (kind === "timeout") this.timeouts += 1;
      // Denial and missing privileges say nothing about the server being reachable.
      const outage = kind === "closed" || kind === "timeout" || kind === "other";
      const events = outage ? this.record(this.tracker.lost(Date.now())) : this.state.events;
      // Access that was refused or revoked takes the data read with it.
      const forget: Partial<MonitorState> = kind === "denied" ? { info: null, snapshot: null, metrics: null, history: [], extras: {}, events: [] } : {};
      this.publish({ sampling: false, slow: false, error: { kind, message: errorMessage(error) }, events, diagnostics: diagnose(true), ...forget });
      this.locksAt = null;
      if (kind === "denied" || kind === "unsupported") this.poller.pause("halted");
      throw error;
    } finally {
      this.inExtras = false;
      clearTimeout(slow);
    }
  }

  private accept(snapshot: Snapshot): void {
    let metrics: Metrics | null = null;
    const overview = snapshot.overview.ok ? snapshot.overview.data : null;
    if (overview) {
      const sample = { takenAt: snapshot.takenAt, values: overview.values, uptimeS: overview.uptimeS };
      metrics = computeMetrics(this.previous, sample, this.current.metrics);
      this.previous = sample;
    } else {
      this.previous = null;
    }
    const point: HistoryPoint = {
      takenAt: snapshot.takenAt,
      values: {
        ...metrics,
        active: overview?.active ?? null,
        connections: overview?.clientConnections ?? null,
        lockWaiting: overview?.lockWaiting ?? null,
      },
    };
    const events = this.record([...this.tracker.observe(snapshot, this.longQueryS), ...this.tracker.observeServer(snapshot)]);
    this.publish({ snapshot, metrics, events, history: [...this.state.history, point].slice(-HISTORY_LIMIT), error: null });
  }

  /** Runs the collectors that are due, one at a time, after the core sample. */
  private async collectExtras(run: QueryRunner, info: ServerInfo, force: boolean): Promise<void> {
    for (const [id, collector] of Object.entries(this.current.extras) as [ExtraId, ExtraCollector<ExtraId>][]) {
      const active = id === this.activeExtra;
      if (info.unavailable[id] || (!active && !collector.background)) continue;
      const last = this.state.extras[id];
      const held = this.quarantine.get(id);
      if (held && Date.now() < held.until && !(force && active)) continue;
      // Rate-limited engines keep their own, longer, pace.
      const seconds = this.current.minIntervalMs ? Math.max(this.intervals[id], collector.intervalMs / 1000) : this.intervals[id];
      if (!(force && active) && !isDue(last?.takenAt ?? null, seconds, Date.now())) continue;
      let result: Section<ExtraData[ExtraId]>;
      try {
        result = await section(() => collector.collect(run, info));
        this.quarantine.delete(id);
      } catch (error) {
        // One slow module must not stop the process list of its server.
        if (classifyError(error) !== "timeout") throw error;
        const timeouts = (held?.timeouts ?? 0) + 1;
        this.quarantine.set(id, { timeouts, until: Date.now() + cooldownMs(timeouts) });
        result = { ok: false, error: errorMessage(error) };
      }
      const takenAt = Date.now();
      if (id === "status" && result.ok) {
        const previous = last?.section.ok ? { takenAt: last.takenAt, data: last.section.data as StatusData } : null;
        result = { ...result, data: withRates(previous, result.data as StatusData, takenAt) };
      }
      this.publish({ extras: { ...this.state.extras, [id]: { takenAt, section: result } } });
      if (id === "replication" && result.ok) {
        this.publish({ events: this.record(this.tracker.observeReplication(result.data as never, takenAt)) });
      }
    }
  }

  private record(added: MonitorEvent[]): MonitorEvent[] {
    return added.length === 0 ? this.state.events : [...this.state.events, ...added].slice(-EVENT_LIMIT);
  }
}
