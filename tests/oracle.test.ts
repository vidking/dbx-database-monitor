import { describe, expect, it } from "vitest";
import { lower, parseInterval, parseLock, parseOverview, parseSession } from "../src/lib/adapters/oracle/adapter";

describe("Oracle adapter", () => {
  it("reads upper-case columns, states and CPU centiseconds", () => {
    const row = lower({ SID: "12", STATUS: "INACTIVE", XACT_AGE_S: "4.2", CPU_CS: "250", WAIT_CLASS: "Idle", WAIT_STATE: "WAITING", EVENT: "SQL*Net message from client" });
    expect(parseSession(row)).toMatchObject({ pid: 12, state: "idle in transaction", cpuS: 2.5, waitEvent: null });
    const blocked = parseSession(lower({ SID: 3, STATUS: "ACTIVE", WAIT_STATE: "WAITING", WAIT_CLASS: "Application", EVENT: "enq: TX - row lock contention", BLOCKER: 12 }));
    expect(blocked).toMatchObject({ state: "active", waitEventType: "Lock", blockedBy: [12] });
  });

  it("names lock modes and requested locks", () => {
    expect(parseLock({ sid: 1, lock_type: "TX", held: 0, requested: 6, age_s: 9 })).toMatchObject({ granted: false, mode: "exclusive", waitAgeS: 9 });
    expect(parseLock({ sid: 1, lock_type: "TM", held: 3, requested: 0, age_s: 9 })).toMatchObject({ granted: true, mode: "row exclusive", waitAgeS: null });
  });

  it("leaves the cache ratio unavailable without both counters", () => {
    expect(parseOverview({ uptime_s: 1 }, [{ name: "db block gets from cache", value: 5 }], null).values.cacheRequests).toBeNull();
  });

  it("reads Data Guard intervals", () => {
    expect([parseInterval("+00 00:01:05"), parseInterval("+01 02:00:00"), parseInterval(null)]).toEqual([65, 93600, null]);
  });
});
