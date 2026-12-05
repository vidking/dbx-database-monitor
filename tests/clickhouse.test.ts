import { describe, expect, it } from "vitest";
import { parseOverview, parseReplica, parseServerInfo, parseSession } from "../src/lib/adapters/clickhouse/adapter";
import { classifyError } from "../src/lib/monitor/errors";
import { EventTracker } from "../src/lib/monitor/events";
import { redactSql } from "../src/lib/monitor/redact";
import type { Snapshot } from "../src/lib/monitor/types";

const row = { query_id: "5abc", user: "app", client_address: "::ffff:10.0.0.1", client_port: 40000, database_name: "lab", elapsed: "2.5", cpu_us: "1500000", query_text: "SELECT 1", query_truncated: 0 };

describe("ClickHouse adapter", () => {
  it("reads a running statement with its CPU time", () => {
    expect(parseSession(row)).toMatchObject({ pid: "5abc", client: "10.0.0.1:40000", state: "active", queryAgeS: 2.5, cpuS: 1.5, statementOnly: true, backendAgeS: null });
    expect(parseSession({ ...row, cpu_us: null })?.cpuS).toBeNull();
  });

  it("treats an unlisted counter as zero and an unlisted gauge as unavailable", () => {
    const overview = parseOverview(10, [{ name: "TCPConnection", value: "3" }], [], null, 1);
    expect(overview.values["events.FailedQuery"]).toBe(0);
    expect(overview.values.MemoryTracking).toBeNull();
    expect([overview.clientConnections, overview.maxConnections, overview.idle]).toEqual([3, null, null]);
  });

  it("maps replicated tables to channels", () => {
    expect(parseReplica({ database_name: "d", table_name: "t", is_readonly: 1, is_session_expired: 0, absolute_delay: "7" })).toMatchObject({ name: "d.t", receiverRunning: true, applierRunning: false, lagS: 7 });
  });

  it("refuses a server without a version and recognises refusals", () => {
    expect(() => parseServerInfo({})).toThrow();
    expect(classifyError(new Error("Code: 497. DB::Exception: u: Not enough privileges. (ACCESS_DENIED)"))).toBe("permission");
  });

  it("raises no login events for statements that are not connections", () => {
    const tracker = new EventTracker();
    const sample = (takenAt: number, ids: string[]): Snapshot => ({
      takenAt,
      overview: { ok: false, error: "unused" },
      sessions: { ok: true, truncated: false, data: ids.map((id) => parseSession({ ...row, query_id: id })!) },
      locks: null,
    });
    tracker.observe(sample(1000, []), 60);
    expect(tracker.observe(sample(2000, ["a"]), 60).map((event) => event.type)).toEqual(["query_detected"]);
    expect(tracker.observe(sample(3000, []), 60).map((event) => event.type)).toEqual(["query_gone"]);
  });
});

describe("masking of the other dialects", () => {
  it.each([
    ["clickhouse", "SELECT \"a1\", `b2` FROM t WHERE s = 'x\\'y' AND n = 42 -- note", 'SELECT "a1", `b2` FROM t WHERE s = \'?\' AND n = ? --…'],
    ["sqlserver", "SELECT [o'1], @p1 FROM t WHERE s = N'it''s' AND n = 7", "SELECT [o'1], @p1 FROM t WHERE s = '?' AND n = ?"],
    ["oracle", "SELECT q'[it's]', q'!a!', :1, :b2 FROM t WHERE n = 5", "SELECT '?', '?', :1, :b2 FROM t WHERE n = ?"],
    ["sqlite", "SELECT [a1], `b2`, ?1 FROM t WHERE s = 'v' AND n = 3", "SELECT [a1], `b2`, ?1 FROM t WHERE s = '?' AND n = ?"],
    ["duckdb", "SELECT $1 FROM t WHERE s = $$secret$$", "SELECT $1 FROM t WHERE s = '?'"],
  ] as const)("%s", (dialect, sql, masked) => {
    expect(redactSql(sql, dialect)).toBe(masked);
  });
});
