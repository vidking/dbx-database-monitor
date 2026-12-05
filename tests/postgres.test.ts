import { describe, expect, it, vi } from "vitest";
import { parseOverview, parseServerInfo, parseSession, postgresAdapter, parseReplication, parseStatement } from "../src/lib/adapters/postgres/adapter";
import { locksQuery, MONITOR_TAG, sessionsQuery } from "../src/lib/adapters/postgres/queries";
import { createRunner } from "../src/lib/adapters/registry";
import { MonitorController, type MonitorState } from "../src/lib/monitor/controller";
import { UnsupportedServerError } from "../src/lib/monitor/errors";
import type { QueryRunner } from "../src/lib/monitor/types";
import { every } from "./fixtures";

const infoRow = { version_num: "170002", version: "17.2", database_name: "app", user_name: "mon", can_read_all_stats: true };
const overviewRow = { max_connections: "100", client_connections: 3, active: 1, restricted_sessions: 0, commits: "10" };

function fakeRunner(fail: Partial<Record<"sessions" | "locks", string>> = {}): QueryRunner {
  return async (sql) => {
    if (sql.includes("pg_has_role")) return { rows: [infoRow], truncated: false };
    if (/pg_stat_replication|pg_stat_wal_receiver|pg_replication_slots/.test(sql)) return { rows: [], truncated: false };
    if (sql.includes("pg_locks")) {
      if (fail.locks) throw new Error(fail.locks);
      return { rows: [], truncated: false };
    }
    if (sql.includes("pg_postmaster_start_time")) return { rows: [overviewRow], truncated: false };
    if (fail.sessions) throw new Error(fail.sessions);
    return { rows: [{ pid: 7, query: "select 1", blocked_by: "3,4" }], truncated: true };
  };
}

describe("PostgreSQL adapter", () => {
  it("rejects servers older than 12", () => {
    expect(() => parseServerInfo({ ...infoRow, version_num: "110000" })).toThrow(UnsupportedServerError);
  });

  it("selects version-specific columns", () => {
    expect(sessionsQuery(120000)).not.toContain("leader_pid AS leader_pid");
    expect(sessionsQuery(130000)).toContain("a.leader_pid");
    expect(locksQuery(130000)).not.toContain("waitstart");
    expect(locksQuery(140000)).toContain("l.waitstart");
  });

  it("publishes state counts as unavailable when sessions are hidden", () => {
    const hidden = parseOverview({ ...overviewRow, restricted_sessions: 2, idle: 0, lock_waiting: 0 });
    expect(hidden).toMatchObject({ active: null, idle: null, lockWaiting: null, clientConnections: 3 });
    expect(parseOverview({ ...overviewRow, idle: 0 }).idle).toBe(0);
  });

  it("parses blockers, restricted rows and its own statements", () => {
    expect(parseSession({ pid: 7, blocked_by: "3,0" })?.blockedBy).toEqual([3, 0]);
    expect(parseSession({ pid: 7, query: "<insufficient privilege>" })).toMatchObject({ restricted: true, query: null });
    expect(parseSession({ pid: 7, query: `${MONITOR_TAG}\nSELECT 1` })?.isMonitor).toBe(true);
  });

  it("isolates a failing section but fails the cycle on a closed connection", async () => {
    const info = parseServerInfo(infoRow);
    const partial = await postgresAdapter.sample(fakeRunner({ locks: "permission denied" }), info, { includeLocks: true });
    expect(partial.sessions.ok).toBe(true);
    expect(partial.locks).toEqual({ ok: false, error: "permission denied", reason: "privileges" });
    await expect(postgresAdapter.sample(fakeRunner({ sessions: "Connection is not open" }), info, { includeLocks: false })).rejects.toThrow("not open");
  });
});

describe("host runner", () => {
  it("keys rows by column and omits an empty database", async () => {
    const queryData = vi.fn(async () => ({ dbType: "postgres", columns: [{ name: "pid" }], rows: [[1]], truncated: false, elapsedMs: 1 }));
    const result = await createRunner(queryData, "c1", "")("SELECT 1", 10);
    expect(result.rows).toEqual([{ pid: 1 }]);
    expect(queryData).toHaveBeenCalledWith({ connectionId: "c1", sql: "SELECT 1", maxRows: 10, timeoutMs: 10_000 });
  });
});

describe("monitor controller", () => {
  it("halts after the user denies access", async () => {
    vi.useFakeTimers();
    const run = vi.fn<QueryRunner>(async () => {
      throw new Error("Data access to this connection was denied");
    });
    let state: MonitorState | undefined;
    const controller = new MonitorController(postgresAdapter, run, every(1), (next) => (state = next));
    controller.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(state?.error?.kind).toBe("denied");
    vi.useRealTimers();
  });

  it("keeps the server description beside stale values while the connection is closed", async () => {
    vi.useFakeTimers();
    const healthy = fakeRunner();
    let closed = false;
    let state: MonitorState | undefined;
    const controller = new MonitorController(
      postgresAdapter,
      (sql, maxRows) => (closed ? Promise.reject(new Error("Connection is not open")) : healthy(sql, maxRows)),
      every(1),
      (next) => (state = next),
    );
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    closed = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(state?.error?.kind).toBe("closed");
    expect(state?.info?.version).toBe("17.2");
    expect(state?.events.map((event) => event.type)).toEqual(["connection_lost"]);
    closed = false;
    await vi.advanceTimersByTimeAsync(4000);
    expect(state?.error).toBeNull();
    expect(state?.events.map((event) => event.type)).toContain("connection_recovered");
    controller.dispose();
    vi.useRealTimers();
  });

  it("publishes nothing and sends nothing more after disposal", async () => {
    let release!: () => void;
    const inner = fakeRunner();
    const run = vi.fn<QueryRunner>(async (sql, maxRows) => {
      await new Promise<void>((resolve) => (release = resolve));
      return inner(sql, maxRows);
    });
    const onState = vi.fn();
    const controller = new MonitorController(postgresAdapter, run, every(1), onState);
    controller.start();
    controller.dispose();
    const published = onState.mock.calls.length;
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onState).toHaveBeenCalledTimes(published);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("PostgreSQL replication and statements", () => {
  it("tells the roles apart and flags a slot nobody reads", () => {
    expect(parseReplication([], [], []).role).toBe("none");
    expect(parseReplication([{ state: "streaming", lag_s: null }], [], [])).toMatchObject({ role: "source", replicas: 1 });
    expect(parseReplication([], [{ state: null, paused: true }], []).channels[0]).toMatchObject({ receiverRunning: false, applierRunning: false });
    expect(parseReplication([], [], [{ slot_name: "s" }]).channels[0]).toMatchObject({ name: "slot s", receiverRunning: false });
  });

  it("masks constants left in utility statements", () => {
    expect(parseStatement({ digest_text: "SET application_name = 'secret'" }).text).not.toContain("secret");
  });
});
