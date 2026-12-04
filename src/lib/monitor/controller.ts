import { classifyError, errorMessage, type ErrorKind } from "./errors";
import { EVENT_LIMIT, EventTracker, type MonitorEvent } from "./events";
import { Poller } from "./poller";
import { computeRates, type CounterSample } from "./rates";
import type { MonitorAdapter, QueryRunner, Rates, ServerInfo, Snapshot } from "./types";

export interface HistoryPoint {
  takenAt: number;
  transactionsPerS: number | null;
  active: number | null;
  clientConnections: number | null;
  lockWaiting: number | null;
}

export const HISTORY_LIMIT = 120;

export interface MonitorState {
  info: ServerInfo | null;
  snapshot: Snapshot | null;
  rates: Rates | null;
  history: HistoryPoint[];
  /** Timeline derived from samples; kept in memory only. */
  events: MonitorEvent[];
  error: { kind: ErrorKind; message: string } | null;
  /** Set while a cycle is in flight. */
  sampling: boolean;
}

const EMPTY: MonitorState = { info: null, snapshot: null, rates: null, history: [], events: [], error: null, sampling: false };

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
  private longQueryS = 60;
  private redetect = false;
  private readonly tracker = new EventTracker();
  private disposed = false;

  constructor(
    private readonly adapter: MonitorAdapter,
    private readonly run: QueryRunner,
    intervalMs: number,
    private readonly onState: (state: MonitorState) => void,
  ) {
    this.poller = new Poller(() => this.cycle(), { intervalMs });
  }

  start(): void {
    this.poller.start();
  }

  pause(reason: "user" | "hidden"): void {
    this.poller.pause(reason);
  }

  resume(reason: "user" | "hidden"): void {
    this.poller.resume(reason);
  }

  setLongQueryThreshold(seconds: number): void {
    this.longQueryS = seconds;
  }

  clearEvents(): void {
    this.publish({ events: [] });
  }

  setInterval(intervalMs: number): void {
    this.poller.setInterval(intervalMs);
  }

  /** Locks are only queried while a view needs them. */
  setIncludeLocks(include: boolean): void {
    if (this.includeLocks === include) return;
    this.includeLocks = include;
    if (include && !this.poller.pausedFor("hidden")) void this.poller.refresh();
  }

  refresh(): Promise<void> {
    return this.poller.refresh();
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
    const run: QueryRunner = (sql, maxRows) => (this.disposed ? Promise.reject(new Error("Monitor disposed")) : this.run(sql, maxRows));
    try {
      const info = this.state.info && !this.redetect ? this.state.info : await this.adapter.detect(run);
      this.redetect = false;
      this.publish({ info });
      const snapshot = await this.adapter.sample(run, info, { includeLocks: this.includeLocks });
      this.accept(snapshot);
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
      this.publish({ sampling: false, error: { kind, message: errorMessage(error) }, events });
      if (kind === "denied") this.poller.pause("halted");
      throw error;
    }
  }

  private accept(snapshot: Snapshot): void {
    let rates: Rates | null = null;
    const overview = snapshot.overview.ok ? snapshot.overview.data : null;
    if (overview) {
      const sample = { takenAt: snapshot.takenAt, counters: overview.counters };
      rates = computeRates(this.previous, sample);
      this.previous = sample;
    } else {
      this.previous = null;
    }
    const point: HistoryPoint = {
      takenAt: snapshot.takenAt,
      transactionsPerS: rates?.transactionsPerS ?? null,
      active: overview?.active ?? null,
      clientConnections: overview?.clientConnections ?? null,
      lockWaiting: overview?.lockWaiting ?? null,
    };
    const events = this.record(this.tracker.observe(snapshot, this.longQueryS));
    this.publish({ snapshot, rates, events, history: [...this.state.history, point].slice(-HISTORY_LIMIT), error: null, sampling: false });
  }

  private record(added: MonitorEvent[]): MonitorEvent[] {
    return added.length === 0 ? this.state.events : [...this.state.events, ...added].slice(-EVENT_LIMIT);
  }
}
