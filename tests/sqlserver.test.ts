import { describe, expect, it } from "vitest";
import { parseOverview, parseServerInfo, parseSession } from "../src/lib/adapters/sqlserver/adapter";
import { classifyError } from "../src/lib/monitor/errors";

const row = { session_id: 55, login_name: "u", session_status: "sleeping", open_transaction_count: 1, cpu_ms: 2500, blocking_session_id: null };

describe("SQL Server adapter", () => {
  it("derives the state from the running request and open transactions", () => {
    expect(parseSession(row)).toMatchObject({ state: "idle in transaction", cpuS: 2.5, blockedBy: [], queryAgeS: null });
    expect(parseSession({ ...row, open_transaction_count: 0 })!.state).toBe("idle");
    expect(parseSession({ ...row, request_status: "suspended", wait_type: "LCK_M_X", blocking_session_id: 60, query_age_s: -1 })).toMatchObject({ state: "active", waitEventType: "Lock", blockedBy: [60], queryAgeS: 0 });
    expect(parseSession({ ...row, blocking_session_id: -2 })!.blockedBy).toEqual([0]);
    expect(parseSession({ ...row, blocking_session_id: -4 })!.blockedBy).toEqual([]);
  });

  it("leaves session counts unavailable without full visibility", () => {
    const overview = parseOverview({ uptime_s: 5, max_connections: 100 }, [{ name: "User Connections", value: "3" }], null);
    expect([overview.active, overview.clientConnections, overview.values.bufferHit]).toEqual([null, 3, null]);
  });

  it("refuses old versions and recognises permission errors", () => {
    expect(() => parseServerInfo({ version: "12.0.6000.1" })).toThrow(/2016/);
    expect(classifyError(new Error("The user does not have permission to perform this action."))).toBe("permission");
  });
});
