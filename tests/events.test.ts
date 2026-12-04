import { describe, expect, it } from "vitest";
import { EventTracker, type MonitorEvent } from "../src/lib/monitor/events";
import type { Session, Snapshot } from "../src/lib/monitor/types";
import { overview, session } from "./fixtures";

const sample = (takenAt: number, sessions: Session[], truncated = false): Snapshot => ({
  takenAt,
  overview: { ok: false, error: "unused" },
  sessions: { ok: true, data: sessions, truncated },
  locks: null,
});
const types = (events: MonitorEvent[]) => events.map((event) => event.type);
/** A session that has existed since t=0 with a statement started at `queryStart`. */
const running = (pid: number, at: number, queryStart: number, overrides: Partial<Session> = {}) =>
  session({
    pid,
    backendAgeS: at / 1000,
    queryAgeS: (at - queryStart) / 1000,
    xactAgeS: (at - queryStart) / 1000,
    ...overrides,
  });
const idle = (pid: number, at: number) => session({ pid, state: "idle", backendAgeS: at / 1000 });

describe("event timeline", () => {
  it("treats the first sample as a baseline but reports present problems", () => {
    const events = new EventTracker().observe(
      sample(100_000, [running(1, 100_000, 0, { blockedBy: [2] }), idle(2, 100_000)]),
      60,
    );
    expect(types(events)).toEqual(["long_query", "blocking_detected"]);
  });

  it("marks appearances as observed and disappearances as inferred", () => {
    const tracker = new EventTracker();
    tracker.observe(sample(10_000, []), 60);
    const started = tracker.observe(sample(15_000, [running(1, 15_000, 14_000)]), 60);
    expect(types(started)).toEqual(["session_started", "query_detected"]);
    expect(started.every((event) => event.evidence === "observed" && event.since === 10_000)).toBe(true);
    const gone = tracker.observe(sample(20_000, []), 60);
    expect(types(gone)).toEqual(["query_gone", "session_gone"]);
    expect(gone.every((event) => event.evidence === "inferred")).toBe(true);
  });

  it("does not repeat a running statement and reports it long once", () => {
    const tracker = new EventTracker();
    tracker.observe(sample(10_000, [running(1, 10_000, 9_000)]), 30);
    expect(tracker.observe(sample(15_000, [running(1, 15_000, 9_000)]), 30)).toEqual([]);
    expect(types(tracker.observe(sample(45_000, [running(1, 45_000, 9_000)]), 30))).toEqual(["long_query"]);
    expect(tracker.observe(sample(50_000, [running(1, 50_000, 9_000)]), 30)).toEqual([]);
  });

  it("separates a new statement on the same session", () => {
    const tracker = new EventTracker();
    tracker.observe(sample(10_000, [running(1, 10_000, 9_000)]), 60);
    expect(types(tracker.observe(sample(20_000, [running(1, 20_000, 19_000)]), 60))).toEqual(["query_gone", "query_detected"]);
  });

  it("recognises a reused PID", () => {
    const tracker = new EventTracker();
    tracker.observe(sample(100_000, [idle(1, 100_000)]), 60);
    const events = tracker.observe(sample(105_000, [session({ pid: 1, state: "idle", backendAgeS: 1 })]), 60);
    expect(types(events)).toEqual(["session_gone", "session_started"]);
  });

  it("detects and resolves blocking", () => {
    const tracker = new EventTracker();
    tracker.observe(sample(10_000, [idle(1, 10_000), idle(2, 10_000)]), 60);
    const blocked = tracker.observe(sample(15_000, [idle(1, 15_000), running(2, 15_000, 12_000, { blockedBy: [1] })]), 60);
    expect(types(blocked)).toContain("blocking_detected");
    expect(blocked.find((event) => event.type === "blocking_detected")?.blockedBy).toEqual([1]);
    expect(types(tracker.observe(sample(20_000, [idle(1, 20_000), idle(2, 20_000)]), 60))).toContain("blocking_resolved");
  });

  it("reports open transactions, not autocommit statements", () => {
    const tracker = new EventTracker();
    tracker.observe(sample(10_000, [idle(1, 10_000)]), 60);
    const held = session({ pid: 1, state: "idle in transaction", backendAgeS: 15, xactAgeS: 3 });
    expect(types(tracker.observe(sample(15_000, [held]), 60))).toEqual(["transaction_detected"]);
    expect(tracker.observe(sample(20_000, [{ ...held, backendAgeS: 20, xactAgeS: 8 }]), 60)).toEqual([]);
  });

  it("never claims something disappeared from a truncated or failed sample", () => {
    const tracker = new EventTracker();
    tracker.observe(sample(10_000, [idle(1, 10_000)]), 60);
    expect(tracker.observe(sample(15_000, [], true), 60)).toEqual([]);
    expect(tracker.observe({ ...sample(20_000, []), sessions: { ok: false, error: "x" } }, 60)).toEqual([]);
  });

  const server = (takenAt: number, values: Record<string, number | null>, clientConnections = 1, uptimeS = takenAt / 1000): Snapshot => ({
    ...sample(takenAt, []),
    overview: { ok: true, truncated: false, data: overview({ values, clientConnections, uptimeS }) },
  });

  it("labels counter increases and ignores restarts", () => {
    const tracker = new EventTracker();
    expect(tracker.observeServer(server(10_000, { Slow_queries: 4, deadlocks: 1 }))).toEqual([]);
    const events = tracker.observeServer(server(15_000, { Slow_queries: 6, deadlocks: 2 }));
    expect(events.map((event) => [event.type, event.evidence, event.detail])).toEqual([
      ["slow_queries", "counter", "+2"],
      ["deadlocks", "counter", "+1"],
    ]);
    expect(tracker.observeServer(server(20_000, { Slow_queries: 9, deadlocks: 9 }, 1, 1))).toEqual([]);
    expect(tracker.observeServer(server(25_000, { Slow_queries: null, deadlocks: null }))).toEqual([]);
  });

  it("reports connection saturation once, with hysteresis", () => {
    const tracker = new EventTracker();
    expect(types(tracker.observeServer(server(10_000, {}, 90)))).toEqual(["saturation"]);
    expect(tracker.observeServer(server(15_000, {}, 82))).toEqual([]);
    expect(types(tracker.observeServer(server(20_000, {}, 10)))).toEqual(["saturation_cleared"]);
  });

  it("reports replication degradation and recovery", () => {
    const tracker = new EventTracker();
    const channel = { name: "", source: "db:3306", receiverRunning: true, receiverState: null, applierRunning: true, lagS: 0, lastError: null, gtid: null };
    const state = (overrides: object) => ({ role: "replica" as const, replicas: 0, cluster: null, channels: [{ ...channel, ...overrides }] });
    expect(tracker.observeReplication(state({}), 1)).toEqual([]);
    expect(types(tracker.observeReplication(state({ applierRunning: false, lagS: null }), 2))).toEqual(["replication_degraded"]);
    expect(tracker.observeReplication(state({ applierRunning: false, lagS: null }), 3)).toEqual([]);
    expect(types(tracker.observeReplication(state({}), 4))).toEqual(["replication_recovered"]);
  });

  it("stays silent about the monitor's own pooled sessions", () => {
    const tracker = new EventTracker();
    tracker.observe(sample(10_000, []), 60);
    const own = session({ pid: 9, state: "idle", backendAgeS: 1, isMonitor: true });
    expect(tracker.observe(sample(15_000, [own]), 60)).toEqual([]);
    expect(tracker.observe(sample(20_000, []), 60)).toEqual([]);
  });

  it("reports an outage once and starts over afterwards", () => {
    const tracker = new EventTracker();
    expect(tracker.lost(1_000)).toEqual([]);
    tracker.observe(sample(10_000, [idle(1, 10_000)]), 60);
    expect(types(tracker.lost(15_000))).toEqual(["connection_lost"]);
    expect(tracker.lost(20_000)).toEqual([]);
    const back = tracker.observe(sample(30_000, [idle(7, 5_000)]), 60);
    expect(types(back)).toEqual(["connection_recovered"]);
  });
});
