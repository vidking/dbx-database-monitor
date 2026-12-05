/** Products that share a DBX connection type with MySQL or PostgreSQL. */
import { describe, expect, it } from "vitest";
import { cockroachAdapter, parseSession as cockroachSession, parseTime } from "../src/lib/adapters/cockroach/adapter";
import { mysqlAdapter } from "../src/lib/adapters/mysql/adapter";
import { postgresAdapter } from "../src/lib/adapters/postgres/adapter";
import { attach, parseSession as tidbSession, tidbAdapter } from "../src/lib/adapters/tidb/adapter";
import type { QueryRunner } from "../src/lib/monitor/types";

const answers =
  (version: string): QueryRunner =>
  async () => ({ rows: [{ version }], truncated: false });

describe("handover", () => {
  it("follows what the server says it is", async () => {
    expect(await mysqlAdapter.refine!(answers("8.0.11-TiDB-v7.5.1"))).toBe(tidbAdapter);
    expect(await mysqlAdapter.refine!(answers("8.4.3"))).toBe(mysqlAdapter);
    expect((await mysqlAdapter.refine!(answers("5.7.25-OceanBase_CE-v4.4.2.1"))).engine).toBe("oceanbase");
    expect(await postgresAdapter.refine!(answers("CockroachDB CCL v26.4.2 (x86_64)"))).toBe(cockroachAdapter);
    expect(await postgresAdapter.refine!(answers("PostgreSQL 17.2"))).toBe(postgresAdapter);
  });
});

describe("TiDB", () => {
  const session = (id: string, command: string, state: string) => tidbSession({ id, command, state, time_s: "4", query_text: null })!;

  it("tells an open transaction from an idle connection", () => {
    expect(session("1", "Sleep", "in transaction").state).toBe("idle in transaction");
    expect(session("1", "Sleep", "autocommit").state).toBe("idle");
    expect(session("1", "Query", "autocommit")).toMatchObject({ state: "active", queryAgeS: 4 });
  });

  it("links a waiter to its blocker", () => {
    const sessions = [session("2", "Query", "in transaction"), session("1", "Sleep", "in transaction")];
    const locks = attach(
      sessions,
      [{ session_id: "2", state: "LockWaiting", age_s: "3" }],
      [{ waiter: "2", holder: "1", key_info: '{"db_name":"d","table_name":"t"}' }, { waiter: "2", holder: "1", key_info: "not json" }],
    );
    expect(sessions[0]).toMatchObject({ blockedBy: ["1"], waitEventType: "Lock", xactAgeS: 3 });
    expect(locks[0]).toMatchObject({ pid: "2", database: "d", relation: "t", granted: false });
  });
});

describe("CockroachDB", () => {
  it("derives ages from the server's clock", () => {
    const now = parseTime("2026-12-05 01:00:10.5+00")!;
    const row = { session_id: "s", user_name: "u", active_queries: "SELECT 1", session_start: "2026-12-05 01:00:00.123456+00", active_query_start: "2026-12-05 01:00:08+00" };
    expect(cockroachSession(row, now)).toMatchObject({ state: "active", queryAgeS: 2.5 });
    expect(cockroachSession(row, now)!.backendAgeS).toBeCloseTo(10.377, 2);
    expect(cockroachSession({ ...row, active_queries: "", last_active_query: "SELECT 2" }, now)).toMatchObject({ state: "idle", query: "SELECT 2", queryAgeS: null });
    expect(cockroachSession(row, null)!.queryAgeS).toBeNull();
  });
});
