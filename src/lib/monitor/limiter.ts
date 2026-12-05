/**
 * The one queue every statement goes through. DBX rejects more than four
 * `queryData` calls at once per workbench, whatever the number of servers.
 *
 * Process lists go before extra collectors, and servers that are answering
 * slowly share a narrow lane so they cannot occupy every slot.
 */
export const HOST_QUERY_LIMIT = 4;
export const SLOW_LANE = 2;
/** A waiting task is passed over at most this many times. */
const MAX_BYPASS = 8;

export class Cancelled extends Error {
  override readonly name = "Cancelled";
  constructor() {
    super("Monitoring of this connection was stopped");
  }
}

export interface Lane {
  /** Runs after process-list work when both are waiting. */
  extra?: boolean;
  /** The server has been answering slowly or timing out. */
  slow?: boolean;
}

interface Waiter extends Lane {
  bypassed: number;
  start: () => void;
}

export class Limiter {
  private active = 0;
  private activeSlow = 0;
  private readonly waiting: Waiter[] = [];

  constructor(
    private readonly max = HOST_QUERY_LIMIT,
    private readonly slowMax = Math.min(SLOW_LANE, max),
  ) {}

  get queued(): number {
    return this.waiting.length;
  }

  /** `cancelled` is checked when the task's turn comes, so stopped work is never sent. */
  async run<T>(task: () => Promise<T>, cancelled: () => boolean = () => false, lane: Lane = {}): Promise<T> {
    const slow = lane.slow === true;
    await new Promise<void>((start) => {
      this.waiting.push({ ...lane, slow, bypassed: 0, start });
      this.dispatch();
    });
    try {
      if (cancelled()) throw new Cancelled();
      return await task();
    } finally {
      this.active -= 1;
      if (slow) this.activeSlow -= 1;
      this.dispatch();
    }
  }

  private dispatch(): void {
    while (this.active < this.max) {
      const eligible = this.waiting.filter((waiter) => !waiter.slow || this.activeSlow < this.slowMax);
      if (eligible.length === 0) return;
      const next = eligible.find((waiter) => waiter.bypassed >= MAX_BYPASS) ?? eligible.find((waiter) => !waiter.extra) ?? eligible[0]!;
      for (const waiter of eligible) {
        if (waiter === next) break;
        waiter.bypassed += 1;
      }
      this.waiting.splice(this.waiting.indexOf(next), 1);
      this.active += 1;
      if (next.slow) this.activeSlow += 1;
      next.start();
    }
  }
}
