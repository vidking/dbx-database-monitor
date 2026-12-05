import { describe, expect, it } from "vitest";
import { postgresAdapter } from "../src/lib/adapters/postgres/adapter";
import { sqliteAdapter } from "../src/lib/adapters/sqlite/adapter";
import { NO_DIAGNOSTICS, type MonitorState } from "../src/lib/monitor/controller";
import { errorCounters, indicators } from "../src/lib/monitor/health";
import { overview, session } from "./fixtures";

const state = (patch: Partial<MonitorState> = {}): MonitorState => ({
  info: null, metrics: null, history: [], extras: {}, events: [], error: null, sampling: false, slow: false,
  diagnostics: { ...NO_DIAGNOSTICS, lastSuccessAt: 1 },
  snapshot: {
    takenAt: 1,
    locks: null,
    overview: { ok: true, truncated: false, data: { ...overview(), clientConnections: 90, maxConnections: 100, idleInTransaction: null, values: { rollbacks: 7 } } },
    sessions: { ok: true, truncated: false, data: [session({ pid: 1, state: "active", queryAgeS: 90, blockedBy: [2] }), session({ pid: 2, state: "idle" })] },
  },
  ...patch,
});
const byId = (list: ReturnType<typeof indicators>) => Object.fromEntries(list.map((item) => [item.id, [item.value, item.level]]));

describe("health", () => {
  it("grades only what was read", () => {
    expect(byId(indicators(postgresAdapter, state(), 60))).toEqual({
      reachability: [1, "ok"], connectionUse: [0.9, "critical"], blocked: [1, "critical"], longQueries: [1, "warning"],
      longest: [90, null], idleInTx: [null, null], replication: [null, null],
    });
    expect(byId(indicators(postgresAdapter, state({ error: { kind: "closed", message: "x" } }), 60)).reachability).toEqual([0, "critical"]);
  });

  it("does not take replication or server threads for running queries", () => {
    const base = state();
    const threads = ["walsender", "replication", "system"].map((backendType, index) => session({ pid: index + 1, state: "active", queryAgeS: 9000, backendType }));
    const result = byId(indicators(postgresAdapter, { ...base, snapshot: { ...base.snapshot!, sessions: { ok: true, truncated: false, data: threads } } }, 60));
    expect([result.longQueries, result.longest]).toEqual([[0, "ok"], [null, null]]);
  });

  it("judges no sessions for a file database", () => {
    expect(byId(indicators(sqliteAdapter, state(), 60)).blocked).toEqual([null, null]);
  });

  it("lists server error counters with unknown increases left unknown", () => {
    expect(errorCounters(postgresAdapter, state())).toEqual([
      { name: "rollbacks", total: 7, delta: null },
      { name: "deadlocks", total: null, delta: null },
    ]);
  });
});
