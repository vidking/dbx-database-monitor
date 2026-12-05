/** Parsing and pacing only: there is no Snowflake account to test against. */
import { describe, expect, it, vi } from "vitest";
import { parseLock, parseQuery, SNOWFLAKE_MIN_INTERVAL_MS, snowflakeAdapter } from "../src/lib/adapters/snowflake/adapter";
import { MonitorController } from "../src/lib/monitor/controller";
import { redactSql } from "../src/lib/monitor/redact";
import { every } from "./fixtures";

describe("Snowflake adapter (unverified)", () => {
  it("maps documented query and lock rows", () => {
    expect(parseQuery({ query_id: "q", execution_status: "RUNNING", total_elapsed_time: "1500", session_id: 1 })).toMatchObject({ pid: "q", state: "active", queryAgeS: 1.5 });
    expect(parseQuery({ query_id: "q", execution_status: "blocked" })).toMatchObject({ state: "blocked", waitEventType: "Lock" });
    expect(parseLock({ query_id: "q", status: "WAITING", resource: "d.s.t" })).toMatchObject({ granted: false, relation: "d.s.t" });
  });

  it("masks backslash-escaped and dollar-quoted literals", () => {
    const masked = redactSql("select 'it\\'s secret', $$also secret$$, 42 // secret\nfrom \"T\" where id = :1", "snowflake");
    expect(masked).not.toMatch(/secret|42/);
    expect(masked).toContain('from "T" where id = :1');
  });

  it("is never polled faster than once a minute", async () => {
    vi.useFakeTimers();
    let statements = 0;
    const controller = new MonitorController(
      snowflakeAdapter,
      async (sql) => {
        if (sql.includes("QUERY_HISTORY")) statements += 1;
        return { rows: sql.includes("CURRENT_VERSION") ? [{ VERSION: "9.1.0" }] : [], truncated: false };
      },
      every(1),
      () => {},
    );
    controller.start();
    controller.setSchedule(every(1));
    await vi.advanceTimersByTimeAsync(SNOWFLAKE_MIN_INTERVAL_MS - 1000);
    expect(statements).toBe(1);
    controller.dispose();
    vi.useRealTimers();
  });
});
