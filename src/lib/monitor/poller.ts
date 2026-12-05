/**
 * Non-overlapping polling loop. The next run is scheduled only after the
 * previous one settles, failures back off exponentially, and independent pause
 * reasons (user, hidden surface, halted) must all clear before it resumes.
 */
export type PauseReason = "user" | "manual" | "hidden" | "halted";

export interface PollerOptions {
  intervalMs: number;
  maxBackoffMs?: number;
  /** Fraction of the delay that varies at random, so servers do not run in step. */
  jitter?: number;
  /** A minimum pause demanded by this failure, whatever the interval. */
  cooldown?: (error: unknown) => number;
}

export class Poller {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly reasons = new Set<PauseReason>();
  private readonly maxBackoffMs: number;
  private intervalMs: number;
  private failures = 0;
  private holdMs = 0;
  private holdUntil = 0;
  private running = false;
  private started = false;
  private disposed = false;

  constructor(
    private readonly task: () => Promise<void>,
    private readonly options: PollerOptions,
  ) {
    this.intervalMs = options.intervalMs;
    this.maxBackoffMs = options.maxBackoffMs ?? 60_000;
  }

  get paused(): boolean {
    return this.reasons.size > 0;
  }

  /** A failure asked for a pause that has not passed yet. */
  get coolingDown(): boolean {
    return Date.now() < this.holdUntil;
  }

  pausedFor(reason: PauseReason): boolean {
    return this.reasons.has(reason);
  }

  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    if (!this.paused) void this.run();
  }

  pause(reason: PauseReason): void {
    this.reasons.add(reason);
    this.clear();
  }

  resume(reason: PauseReason): void {
    if (!this.reasons.delete(reason) || this.paused) return;
    if (!this.started) return;
    if (this.coolingDown) this.schedule();
    else void this.run();
  }

  /** Runs now unless a run is already in flight. Works while user-paused. */
  async refresh(): Promise<void> {
    if (this.reasons.has("halted")) return;
    await this.run();
  }

  setInterval(intervalMs: number): void {
    this.intervalMs = intervalMs;
    if (!this.running) this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    this.clear();
  }

  private async run(): Promise<void> {
    if (this.running || this.disposed) return;
    this.running = true;
    this.clear();
    try {
      await this.task();
      this.failures = 0;
      this.holdMs = 0;
      this.holdUntil = 0;
    } catch (error) {
      this.failures += 1;
      this.holdMs = this.options.cooldown?.(error) ?? 0;
      this.holdUntil = Date.now() + this.holdMs;
    } finally {
      this.running = false;
      this.schedule();
    }
  }

  private schedule(): void {
    this.clear();
    if (!this.started || this.disposed || this.paused) return;
    const backoff = this.intervalMs * 2 ** Math.min(this.failures, 10);
    const base = this.failures === 0 ? this.intervalMs : Math.max(this.intervalMs, Math.min(backoff, this.maxBackoffMs));
    const spread = base * (this.options.jitter ?? 0) * (Math.random() * 2 - 1);
    const delay = Math.max(base + spread, this.holdUntil - Date.now());
    this.timer = setTimeout(() => void this.run(), delay);
  }

  private clear(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
