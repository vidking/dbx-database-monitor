import { afterEach, describe, expect, it, vi } from "vitest";
import { adapterFor } from "../src/lib/adapters/registry";
import { MonitorController, type MonitorState } from "../src/lib/monitor/controller";
import { percentile } from "../src/lib/monitor/health";
import { Limiter } from "../src/lib/monitor/limiter";
import { Poller } from "../src/lib/monitor/poller";
import { clampSeconds, cooldownMs, isDue, isStale, PROFILES, resolveIntervals } from "../src/lib/monitor/schedule";
import type { QueryRunner } from "../src/lib/monitor/types";
import { sampleNotifyMs } from "../src/lib/server/manager";
import { hasRetiredKeys, parsePreferences } from "../src/lib/server/prefs";
import { every } from "./fixtures";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("schedule", () => {
  it("keeps custom values inside their limits and allows manual only where it makes sense", () => {
    expect(resolveIntervals("balanced")).toEqual(PROFILES.balanced);
    expect(resolveIntervals("custom", { processes: 0, variables: 0, analytics: 1 })).toMatchObject({ processes: 1, variables: 0, analytics: 15, status: 10 });
    expect(clampSeconds("status", Number.NaN)).toBe(10);
    expect(clampSeconds("processes", 999_999)).toBe(3600);
  });

  it("reads manual collectors once and tolerates an early timer", () => {
    expect(isDue(null, 0, 1000)).toBe(true);
    expect(isDue(0, 0, 10_000_000)).toBe(false);
    expect(isDue(0, 10, 9_600)).toBe(true);
    expect(isDue(0, 10, 9_000)).toBe(false);
  });

  it("calls data stale after three missed process lists, never before 15 s", () => {
    expect(isStale(0, every(2), 14_000)).toBe(false);
    expect(isStale(0, every(2), 16_000)).toBe(true);
    expect(isStale(0, every(30), 80_000)).toBe(false);
    expect(isStale(null, every(2), 80_000)).toBe(false);
  });

  it("keeps the interval chosen in 0.3.0", () => {
    expect(parsePreferences({ intervalS: 30 })).toMatchObject({ profile: "custom", custom: { processes: 30 } });
    expect(parsePreferences({ intervalS: 5 })).toMatchObject({ profile: "balanced" });
  });

  it("reports nearest-rank percentiles", () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([30, 10, 20, 40], 50)).toBe(20);
    expect(percentile([30, 10, 20, 40], 99)).toBe(40);
  });
});

describe("shared queue", () => {
  const gate = () => {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => (release = resolve));
    return { wait, release };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("sends process lists before extra collectors", async () => {
    const limiter = new Limiter(1);
    const first = gate();
    const order: string[] = [];
    const note = (name: string) => async () => void order.push(name);
    const all = [
      limiter.run(() => first.wait),
      limiter.run(note("extra"), undefined, { extra: true }),
      limiter.run(note("core")),
    ];
    first.release();
    await Promise.all(all);
    expect(order).toEqual(["core", "extra"]);
  });

  it("never lets slow servers take every slot", async () => {
    const limiter = new Limiter(4, 2);
    const hung = gate();
    let slowStarted = 0;
    let healthy = 0;
    const slow = Array.from({ length: 5 }, () => limiter.run(() => (slowStarted++, hung.wait), undefined, { slow: true }));
    const fast = Array.from({ length: 6 }, () => limiter.run(async () => void healthy++));
    await settle();
    expect(slowStarted).toBe(2);
    await Promise.all(fast);
    expect(healthy).toBe(6);
    hung.release();
    await Promise.all(slow);
    expect(slowStarted).toBe(5);
  });

  it("does not starve extra collectors", async () => {
    const limiter = new Limiter(1);
    const order: string[] = [];
    const first = gate();
    const all = [limiter.run(() => first.wait), limiter.run(async () => void order.push("extra"), undefined, { extra: true })];
    for (let i = 0; i < 20; i++) all.push(limiter.run(async () => void order.push("core")));
    first.release();
    await Promise.all(all);
    expect(order.indexOf("extra")).toBeLessThanOrEqual(8);
  });
});

describe("after a timeout", () => {
  it("waits longer each time before asking again", () => {
    expect([1, 2, 3, 9].map(cooldownMs)).toEqual([30_000, 60_000, 120_000, 300_000]);
  });

  it("holds the poller, even through a hidden and shown tab", async () => {
    vi.useFakeTimers();
    const task = vi.fn(async () => {
      throw new Error("timed out");
    });
    const poller = new Poller(task, { intervalMs: 1000, cooldown: () => 30_000 });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(poller.coolingDown).toBe(true);
    poller.pause("hidden");
    poller.resume("hidden");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(task).toHaveBeenCalledTimes(2);
    poller.dispose();
  });

  /** A PostgreSQL server whose statements matching `slow` time out. */
  function server(slow: RegExp | null) {
    const seen: string[] = [];
    const run: QueryRunner = async (sql) => {
      seen.push(sql);
      if (slow?.test(sql)) throw new Error("Query timed out after 10 seconds");
      if (sql.includes("pg_has_role")) return { rows: [{ version_num: "170002", version: "17.2", database_name: "app", user_name: "mon", can_read_all_stats: true }], truncated: false };
      return { rows: [], truncated: false };
    };
    return { run, count: (needle: RegExp) => seen.filter((sql) => needle.test(sql)).length };
  }

  it("does not re-send a timed-out statement at the polling interval, nor when a view asks", async () => {
    vi.useFakeTimers();
    const fake = server(/pg_stat_activity/);
    let state: MonitorState | undefined;
    const controller = new MonitorController(adapterFor("postgres")!, fake.run, every(1), (next) => (state = next));
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    const sent = fake.count(/./);
    controller.setIncludeLocks(true);
    controller.setActiveExtra("status");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(fake.count(/./)).toBe(sent);
    expect(state?.error?.kind).toBe("timeout");
    expect(state?.diagnostics.timeouts).toBe(1);
    controller.dispose();
  });

  it("quarantines only the extra collector that timed out", async () => {
    vi.useFakeTimers();
    const fake = server(/pg_stat_replication/);
    let state: MonitorState | undefined;
    const controller = new MonitorController(adapterFor("postgres")!, fake.run, every(1), (next) => (state = next));
    controller.start();
    await vi.advanceTimersByTimeAsync(25_000);
    expect(state?.error).toBeNull();
    expect(state?.extras.replication?.section.ok).toBe(false);
    expect(fake.count(/pg_stat_replication/)).toBe(1);
    expect(state!.diagnostics.cycles).toBeGreaterThan(20);
    controller.dispose();
  });

  it("reads locks at their own pace and keeps the last ones on screen", async () => {
    vi.useFakeTimers();
    const fake = server(null);
    let state: MonitorState | undefined;
    const controller = new MonitorController(adapterFor("postgres")!, fake.run, { ...every(1), locks: 5 }, (next) => (state = next));
    controller.start();
    controller.setIncludeLocks(true);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(fake.count(/pg_locks/)).toBeLessThanOrEqual(4);
    expect(fake.count(/pg_locks/)).toBeGreaterThanOrEqual(2);
    expect(state?.snapshot?.locks?.ok).toBe(true);
    controller.setIncludeLocks(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(state?.snapshot?.locks).toBeNull();
    controller.dispose();
  });
});

describe("retired preferences", () => {
  it("are noticed so they can be removed, and never survive parsing", () => {
    const stored = { authorized: ["a"], intervalS: 5, favorites: ["a"] };
    expect(hasRetiredKeys(stored)).toBe(true);
    expect(Object.keys(parsePreferences(stored))).not.toContain("authorized");
    expect(hasRetiredKeys(parsePreferences(stored))).toBe(false);
    expect(hasRetiredKeys(null)).toBe(false);
  });
});

describe("redraws", () => {
  it("gathers samples for longer when there are more servers, never over a second", () => {
    expect([1, 4, 10, 500].map(sampleNotifyMs)).toEqual([80, 400, 1000, 1000]);
  });
});
