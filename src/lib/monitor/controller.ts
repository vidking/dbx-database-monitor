import { withRates } from "./catalog";
import { classifyError, errorMessage, section, type ErrorKind } from "./errors";
import { EVENT_LIMIT, EventTracker, type MonitorEvent } from "./events";
import { Poller } from "./poller";
import { computeMetrics, type CounterSample } from "./rates";
import type { ExtraCollector, ExtraId, Extras, Metrics, MonitorAdapter, QueryRunner, ServerInfo, Snapshot, StatusData } from "./types";

/** Chart series: metric labels plus the session counts. */
export interface HistoryPoint {
  takenAt: number;
  values: Metrics;
}

export const HISTORY_LIMIT = 120;
/** After this long without an answer, what is on screen is no longer current. */
export const SLOW_CYCLE_MS = 10_000;
export const SESSION_SERIES = ["active", "connections", "lockWaiting"] as const;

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
}

export const NO_DIAGNOSTICS: Diagnostics = { startedAt: null, cycles: 0, failures: 0, statements: 0, lastCycleMs: null, lastSuccessAt: null, lastIntervalMs: null };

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
  private forceExtra = false;
  private longQueryS = 60;
  private redetect = false;
  private readonly tracker = new EventTracker();
  private disposed = false;

  private refined = false;
  private current: MonitorAdapter;

  constructor(
    private readonly base: MonitorAdapter,
    private readonly run: QueryRunner,
    intervalMs: number,
    private readonly onState: (state: MonitorState) => void,
  ) {
    this.current = base;
    this.poller = new Poller(() => this.cycle(), { intervalMs: Math.max(intervalMs, base.minIntervalMs ?? 0) });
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

  setInterval(intervalMs: number): void {
    this.poller.setInterval(Math.max(intervalMs, this.current.minIntervalMs ?? 0));
  }

  /** Locks are only queried while a view needs them. */
  setIncludeLocks(include: boolean): void {
    if (this.includeLocks === include) return;
    this.includeLocks = include;
    if (include && !this.poller.pausedFor("hidden")) void this.poller.refresh();
  }

  /** The module on screen; foreground-only collectors run for it alone. */
  setActiveExtra(id: ExtraId | null): void {
    if (this.activeExtra === id) return;
    this.activeExtra = id;
    if (id && !this.poller.pausedFor("hidden")) void this.poller.refresh();
  }

  /** Manual refresh also re-reads the module on screen. */
  refresh(): Promise<void> {
    this.forceExtra = true;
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
    const run: QueryRunner = (sql, maxRows) => {
      if (this.disposed) return Promise.reject(new Error("Monitor disposed"));
      statements += 1;
      return this.run(sql, maxRows);
    };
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
      const snapshot = await this.current.sample(run, info, { includeLocks: this.includeLocks });
      this.accept(snapshot);
      await this.collectExtras(run, info);
      this.publish({ sampling: false, slow: false, diagnostics: diagnose(false) });
    } catch (error) {
      const kind = classifyError(error);
      // Rates across an outage would be misleading.
      this.previous = null;
      // After a reconnect the server may be a different version or role. The
      // old description stays on screen next to the stale values meanwhile.
      if (kind === "closed") this.redetect = true;
      // Denial and missing privileges say nothing about the server being reachable.
      const outage = kind === "closed" || kind === "timeout" || kind === "other";
      const events = outage ? this.record(this.tracker.lost(Date.now())) : this.state.events;
      // Access that was refused or revoked takes the data read with it.
      const forget: Partial<MonitorState> = kind === "denied" ? { info: null, snapshot: null, metrics: null, history: [], extras: {}, events: [] } : {};
      this.publish({ sampling: false, slow: false, error: { kind, message: errorMessage(error) }, events, diagnostics: diagnose(true), ...forget });
      if (kind === "denied" || kind === "unsupported") this.poller.pause("halted");
      throw error;
    } finally {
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
  private async collectExtras(run: QueryRunner, info: ServerInfo): Promise<void> {
    const force = this.forceExtra;
    this.forceExtra = false;
    for (const [id, collector] of Object.entries(this.current.extras) as [ExtraId, ExtraCollector<ExtraId>][]) {
      const active = id === this.activeExtra;
      if (info.unavailable[id] || (!active && !collector.background)) continue;
      const last = this.state.extras[id];
      if (last && !(force && active) && Date.now() - last.takenAt < collector.intervalMs) continue;
      let result = await section(() => collector.collect(run, info));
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
