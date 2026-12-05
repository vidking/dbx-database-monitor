/**
 * Monitors several connections at once: one controller per server, so errors,
 * backoff and counters stay independent, and one shared limiter for DBX's cap
 * on concurrent statements.
 */
import { createRunner } from "../adapters/registry";
import type { HostConnection, QueryDataRequest, QueryDataResult } from "../host/dbx";
import { MonitorController, NO_DIAGNOSTICS, type MonitorState } from "../monitor/controller";
import { classifyError, errorMessage } from "../monitor/errors";
import { Cancelled, Limiter } from "../monitor/limiter";
import type { Intervals } from "../monitor/schedule";
import type { ExtraId, MonitorAdapter } from "../monitor/types";

export interface ServerEntry {
  connection: HostConnection;
  adapter: MonitorAdapter;
  controller: MonitorController;
  state: MonitorState;
  /** Waiting for DBX to answer the first statement, which may ask for consent. */
  admitting: boolean;
}

export interface ManagerOptions {
  queryData: (request: QueryDataRequest) => Promise<QueryDataResult>;
  adapterFor: (dbType: string) => MonitorAdapter | null;
  onChange: (entries: ServerEntry[]) => void;
  intervals: Intervals;
  /** Random variation of each server's interval. */
  jitter?: number;
  /** Delay between the first samples of connections started together. */
  staggerMs?: number;
}

const EMPTY: MonitorState = { diagnostics: NO_DIAGNOSTICS, info: null, snapshot: null, metrics: null, history: [], extras: {}, events: [], error: null, sampling: false, slow: false };
/** State changes arriving together are rendered once. */
const NOTIFY_MS = 80;
/**
 * Answers from many servers arrive spread out, and each redraw covers all of
 * them: with more servers, samples are gathered for longer before redrawing.
 */
const MAX_NOTIFY_MS = 1000;
export const sampleNotifyMs = (servers: number) => (servers <= 1 ? NOTIFY_MS : Math.min(MAX_NOTIFY_MS, servers * 100));

type Hold = "user" | "manual" | "hidden";

export class ServerMonitorManager {
  private readonly entries = new Map<string, ServerEntry>();
  private readonly aborted = new WeakSet<ServerEntry>();
  private readonly limiter = new Limiter();
  private readonly holds = new Set<Hold>();
  private admissions: Promise<void> = Promise.resolve();
  /**
   * Connections DBX has let through since this monitor opened. Only used to skip
   * the one-at-a-time admission; never stored, and forgotten on refusal.
   */
  private readonly admitted = new Set<string>();
  private intervals: Intervals;
  private longQueryS = 60;
  private extra: ExtraId | null = null;
  private notifyTimer: ReturnType<typeof setTimeout> | undefined;
  private notifyDue = 0;
  private disposed = false;

  constructor(private readonly options: ManagerOptions) {
    this.intervals = options.intervals;
  }

  list(): ServerEntry[] {
    return [...this.entries.values()];
  }

  /**
   * Starts the given connections that are not running yet. Connections DBX has
   * not let through in this session are admitted one at a time, so that permission
   * dialogs do not pile up.
   */
  start(connections: HostConnection[]): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const pending: Promise<void>[] = [];
    let position = 0;
    for (const connection of connections) {
      const adapter = this.options.adapterFor((connection.dbType ?? "").toLowerCase());
      if (!adapter || this.entries.has(connection.id)) continue;
      const entry = this.createEntry(connection, adapter);
      this.entries.set(connection.id, entry);
      // At most one process-list interval from first to last.
      const delay = Math.min(position++ * (this.options.staggerMs ?? 0), this.intervals.processes * 1000);
      const admit = () => this.admit(entry, delay);
      if (this.admitted.has(connection.id)) pending.push(admit());
      else pending.push((this.admissions = this.admissions.then(admit)));
    }
    this.notify();
    return Promise.all(pending).then(() => undefined);
  }

  stop(connectionId: string): void {
    const entry = this.entries.get(connectionId);
    if (!entry) return;
    this.aborted.add(entry);
    entry.controller.dispose();
    this.entries.delete(connectionId);
    this.notify();
  }

  stopAll(): void {
    for (const id of [...this.entries.keys()]) this.stop(id);
  }

  dispose(): void {
    this.stopAll();
    this.disposed = true;
    clearTimeout(this.notifyTimer);
  }

  hold(reason: Hold, on: boolean): void {
    if (this.holds.has(reason) === on) return;
    if (on) this.holds.add(reason);
    else this.holds.delete(reason);
    for (const entry of this.entries.values()) {
      if (on) entry.controller.pause(reason);
      else entry.controller.resume(reason);
    }
  }

  refresh(): void {
    for (const entry of this.entries.values()) {
      // A refusal lasts for this DBX session; asking again only repeats it.
      if (!entry.admitting && entry.state.error?.kind !== "denied") void entry.controller.refresh();
    }
  }

  setSchedule(intervals: Intervals): void {
    this.intervals = intervals;
    for (const entry of this.entries.values()) entry.controller.setSchedule(intervals);
  }

  setLongQueryThreshold(seconds: number): void {
    this.longQueryS = seconds;
    for (const entry of this.entries.values()) entry.controller.setLongQueryThreshold(seconds);
  }

  /** The module every server samples while a consolidated view shows it. */
  setActiveExtra(id: ExtraId | null): void {
    this.extra = id;
    for (const entry of this.entries.values()) entry.controller.setActiveExtra(id);
  }

  private createEntry(connection: HostConnection, adapter: MonitorAdapter): ServerEntry {
    let entry: ServerEntry;
    let controller: MonitorController | undefined;
    const run = createRunner(
      (request) => this.limiter.run(() => this.options.queryData(request), () => this.aborted.has(entry), controller?.lane),
      connection.id,
      connection.database ?? "",
    );
    controller = new MonitorController(
      adapter,
      run,
      this.intervals,
      (state) => {
        entry.state = state;
        entry.adapter = controller!.adapter;
        if (state.error?.kind === "denied") this.admitted.delete(connection.id);
        // A denial removes data from the screen without waiting.
        this.notify(state.error?.kind === "denied" ? NOTIFY_MS : sampleNotifyMs(this.entries.size));
      },
      { jitter: this.options.jitter ?? 0 },
    );
    entry = { connection, adapter, controller, state: EMPTY, admitting: true };
    controller.setLongQueryThreshold(this.longQueryS);
    if (this.extra) controller.setActiveExtra(this.extra);
    for (const reason of this.holds) controller.pause(reason);
    return entry;
  }

  private async admit(entry: ServerEntry, delayMs: number): Promise<void> {
    if (this.aborted.has(entry)) return;
    try {
      await this.limiter.run(
        () => this.options.queryData({ connectionId: entry.connection.id, sql: "SELECT 1", maxRows: 1, timeoutMs: 10_000 }),
        () => this.aborted.has(entry),
      );
      this.admitted.add(entry.connection.id);
    } catch (error) {
      if (error instanceof Cancelled || this.aborted.has(entry)) return;
      const kind = classifyError(error);
      // A refusal is final; anything else is retried by the controller.
      if (kind === "denied") {
        this.admitted.delete(entry.connection.id);
        entry.state = { ...EMPTY, error: { kind, message: errorMessage(error) } };
        entry.admitting = false;
        this.notify();
        return;
      }
    }
    if (this.aborted.has(entry)) return;
    entry.admitting = false;
    const start = () => {
      if (!this.aborted.has(entry)) entry.controller.start();
    };
    // Not awaited: the next connection's consent must not wait for this delay.
    if (delayMs > 0) setTimeout(start, delayMs);
    else start();
    this.notify();
  }

  /** What the user does shows at once; samples may wait for each other. */
  private notify(delayMs = NOTIFY_MS): void {
    const due = Date.now() + delayMs;
    if (this.disposed || (this.notifyTimer !== undefined && this.notifyDue <= due)) return;
    clearTimeout(this.notifyTimer);
    this.notifyDue = due;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = undefined;
      // New objects, so views that compare by identity see the change.
      this.options.onChange(this.list().map((entry) => ({ ...entry })));
    }, delayMs);
  }
}
