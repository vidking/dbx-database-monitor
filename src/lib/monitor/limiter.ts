/**
 * First-in, first-out cap on concurrent statements. DBX rejects more than four
 * `queryData` calls at once per workbench, whatever the number of servers.
 */
export const HOST_QUERY_LIMIT = 4;

export class Cancelled extends Error {
  override readonly name = "Cancelled";
  constructor() {
    super("Monitoring of this connection was stopped");
  }
}

export class Limiter {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly max = HOST_QUERY_LIMIT) {}

  /** `cancelled` is checked when the task's turn comes, so stopped work is never sent. */
  async run<T>(task: () => Promise<T>, cancelled: () => boolean = () => false): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active += 1;
    try {
      if (cancelled()) throw new Cancelled();
      return await task();
    } finally {
      const next = this.waiting.shift();
      // The slot passes straight to the next task.
      if (next) next();
      else this.active -= 1;
    }
  }
}
