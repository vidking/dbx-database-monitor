import { describe, expect, it } from "vitest";
import { buildBlockingTree } from "../src/lib/monitor/blocking";
import { classifyError } from "../src/lib/monitor/errors";
import { formatDuration, formatNumber } from "../src/lib/monitor/format";
import { computeRates } from "../src/lib/monitor/rates";
import { redactSql } from "../src/lib/monitor/redact";
import { toNumber } from "../src/lib/monitor/value";
import { selectSessions, waitSummary, type SessionFilter } from "../src/lib/monitor/views";
import { counters, session } from "./fixtures";

describe("unavailable is not zero", () => {
  it("parses only real numbers", () => {
    expect(toNumber("0")).toBe(0);
    expect(toNumber("9007199254740993")).toBeGreaterThan(0);
    for (const value of [null, undefined, "", "n/a", NaN]) expect(toNumber(value)).toBeNull();
    expect(formatNumber(null)).toBe("—");
    expect(formatNumber(0)).toBe("0");
    expect(formatDuration(null)).toBe("—");
  });

  it("reports no rates without a previous sample or after a counter reset", () => {
    const first = { takenAt: 0, counters: counters({ commits: 100 }) };
    expect(computeRates(null, first).transactionsPerS).toBeNull();
    const reset = { takenAt: 2000, counters: counters({ commits: 1 }) };
    expect(computeRates(first, reset).transactionsPerS).toBeNull();
  });

  it("computes rates from deltas", () => {
    const rates = computeRates(
      { takenAt: 0, counters: counters({ commits: 10, blocksRead: 0, blocksHit: 0 }) },
      { takenAt: 2000, counters: counters({ commits: 30, rollbacks: 2, blocksRead: 1, blocksHit: 3 }) },
    );
    expect(rates.transactionsPerS).toBe(11);
    expect(rates.cacheHitRatio).toBe(0.75);
    expect(rates.newDeadlocks).toBe(0);
  });
});

describe("blocking tree", () => {
  it("nests waiters under the root blocker", () => {
    const tree = buildBlockingTree([session({ pid: 1 }), session({ pid: 2, blockedBy: [1] }), session({ pid: 3, blockedBy: [2] })]);
    expect(tree.map((node) => node.pid)).toEqual([1]);
    expect(tree[0]?.blocked[0]?.blocked[0]?.pid).toBe(3);
  });

  it("keeps prepared transactions and cuts cycles", () => {
    expect(buildBlockingTree([session({ pid: 5, blockedBy: [0] })])[0]).toMatchObject({ pid: 0, session: null });
    const cycle = buildBlockingTree([session({ pid: 1, blockedBy: [2] }), session({ pid: 2, blockedBy: [1] })]);
    expect(cycle).toHaveLength(1);
    expect(cycle[0]?.blocked[0]?.blocked[0]).toMatchObject({ pid: 1, cycle: true });
  });
});

describe("SQL redaction", () => {
  it.each([
    ["SELECT * FROM users WHERE email = 'a@b.com' AND id = 42", "SELECT * FROM users WHERE email = '?' AND id = ?"],
    ["select 'it''s', E'a\\'b', $$secret$$, $x$ s $x$", "select '?', '?', '?', '?'"],
    ['select "col 1", t1.c2 from t1 where a = $1', 'select "col 1", t1.c2 from t1 where a = $1'],
    ["select 1 -- password=hunter2\n/* token */", "select ? --…\n/*…*/"],
    ["update t set secret = 'cut off in the mid", "update t set secret = '?'"],
    ["select 'a\\', 'secret'", "select '?', '?'"],
  ])("masks %s", (input, expected) => {
    expect(redactSql(input)).toBe(expected);
  });
});

describe("session views", () => {
  const base: SessionFilter = { view: "sessions", search: "", showMonitor: false, sortKey: "duration", descending: true };
  const sessions = [
    session({ pid: 1, queryAgeS: 5 }),
    session({ pid: 2, state: "idle in transaction", stateAgeS: 90, xactAgeS: 100 }),
    session({ pid: 3, backendType: "walwriter", database: null, state: null }),
    session({ pid: 4, isMonitor: true }),
    session({ pid: 5, queryAgeS: null, waitEventType: "Lock", waitEvent: "relation" }),
  ];
  const pids = (filter: Partial<SessionFilter>) => selectSessions(sessions, { ...base, ...filter }).map((item) => item.pid);

  it("filters by view", () => {
    expect(pids({})).toEqual([2, 1, 5]);
    expect(pids({ view: "queries" })).toEqual([1, 5]);
    expect(pids({ view: "transactions" })).toEqual([2]);
    expect(pids({ view: "processes" })).toContain(3);
    expect(pids({ showMonitor: true })).toContain(4);
  });

  it("keeps unavailable values last in both directions and searches", () => {
    expect(pids({ descending: false })).toEqual([1, 2, 5]);
    expect(pids({ search: "relation" })).toEqual([5]);
  });

  it("summarises waits of active sessions only", () => {
    expect(waitSummary(sessions)).toEqual([{ type: "Lock", event: "relation", count: 1 }]);
  });
});

describe("error classification", () => {
  it.each([
    ["Data access to this connection was denied", "denied"],
    ["Connection is not open", "closed"],
    ["Query timed out after 10s", "timeout"],
    ["ERROR: permission denied for view pg_locks", "permission"],
    ["syntax error", "other"],
  ])("%s → %s", (message, kind) => {
    expect(classifyError(new Error(message))).toBe(kind);
  });
});
