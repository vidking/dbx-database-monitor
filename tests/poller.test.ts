import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Poller } from "../src/lib/monitor/poller";

describe("Poller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("never overlaps runs, even when refreshed during one", async () => {
    let finish!: () => void;
    const task = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const poller = new Poller(task, { intervalMs: 1000 });
    poller.start();
    void poller.refresh();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(task).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("backs off after failures up to the cap and recovers", async () => {
    let fail = true;
    const task = vi.fn(() => (fail ? Promise.reject(new Error("down")) : Promise.resolve()));
    const poller = new Poller(task, { intervalMs: 1000, maxBackoffMs: 4000 });
    poller.start();
    await vi.advanceTimersByTimeAsync(1999);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4000);
    expect(task).toHaveBeenCalledTimes(3);
    fail = false;
    await vi.advanceTimersByTimeAsync(4000);
    expect(task).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1000);
    expect(task).toHaveBeenCalledTimes(5);
  });

  it("resumes only when every pause reason is cleared", async () => {
    const task = vi.fn(() => Promise.resolve());
    const poller = new Poller(task, { intervalMs: 1000 });
    poller.start();
    poller.pause("user");
    poller.pause("hidden");
    poller.resume("user");
    await vi.advanceTimersByTimeAsync(5000);
    expect(task).toHaveBeenCalledTimes(1);
    poller.resume("hidden");
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("stops for good once disposed, and stays halted on refresh", async () => {
    const task = vi.fn(() => Promise.resolve());
    const poller = new Poller(task, { intervalMs: 1000 });
    poller.start();
    poller.pause("halted");
    await poller.refresh();
    expect(task).toHaveBeenCalledTimes(1);
    poller.dispose();
    poller.resume("halted");
    await vi.advanceTimersByTimeAsync(5000);
    expect(task).toHaveBeenCalledTimes(1);
  });
});
