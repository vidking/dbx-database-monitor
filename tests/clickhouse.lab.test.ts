/**
 * Runs the real adapter SQL against the lab ClickHouse. Its HTTP interface
 * stands in for the DBX data API, so this checks SQL and parsing, not DBX.
 *
 *   lab/clickhouse/up.sh && npm run test:lab:clickhouse
 */
/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { clickhouseAdapter } from "../src/lib/adapters/clickhouse/adapter";
import type { QueryRunner } from "../src/lib/monitor/types";

const url = `http://127.0.0.1:${process.env.LAB_CLICKHOUSE_PORT ?? 58123}/`;

const runnerFor =
  (user: string): QueryRunner =>
  async (sql, maxRows) => {
    const response = await fetch(`${url}?default_format=JSON`, {
      method: "POST",
      headers: { "X-ClickHouse-User": user, "X-ClickHouse-Key": "lab_only_password" },
      body: sql,
    });
    const body = await response.text();
    if (!response.ok) throw new Error(body);
    const rows = (JSON.parse(body) as { data: Record<string, unknown>[] }).data;
    return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
  };

const must = <T extends { ok: boolean }>(value: T | null | undefined) => {
  if (!value?.ok) throw new Error(JSON.stringify(value));
  return value as Extract<T, { ok: true }>;
};

describe.runIf(import.meta.env.MODE === "lab")("ClickHouse lab", () => {
  const run = runnerFor("lab_monitor");

  it("samples overview and other users' running statements with their CPU time", async () => {
    const info = await clickhouseAdapter.detect(run);
    console.info(`${info.vendor} ${info.version}`);
    const slow = runnerFor("lab_admin")("SELECT sleepEachRow(1) FROM numbers(8) SETTINGS max_block_size = 1", 10);
    let sessions, overview;
    for (let attempt = 0; attempt < 20; attempt++) {
      const snapshot = await clickhouseAdapter.sample(run, info, { includeLocks: false });
      sessions = must(snapshot.sessions).data;
      overview = must(snapshot.overview).data;
      if (sessions.some((item) => item.query?.includes("sleepEachRow"))) break;
    }
    const other = sessions!.find((item) => item.query?.includes("sleepEachRow"));
    expect(other?.user).toBe("lab_admin");
    expect(other?.cpuS).toBeGreaterThanOrEqual(0);
    expect(other?.queryAgeS).toBeGreaterThanOrEqual(0);
    expect(sessions!.some((item) => item.isMonitor)).toBe(true);
    expect(overview!.uptimeS).toBeGreaterThan(0);
    expect(overview!.maxConnections).toBeGreaterThan(0);
    expect(overview!.clientConnections).toBeGreaterThan(0);
    expect(overview!.values["events.Query"]).toBeGreaterThan(0);
    expect(overview!.values.MemoryTracking).toBeGreaterThan(0);
    await slow;
  }, 60_000);

  it("reads variables, status, replicated tables and statement shapes", async () => {
    const info = await clickhouseAdapter.detect(run);
    const variables = await clickhouseAdapter.extras.variables!.collect(run, info);
    const status = await clickhouseAdapter.extras.status!.collect(run, info);
    const replication = await clickhouseAdapter.extras.replication!.collect(run, info);
    const analytics = await clickhouseAdapter.extras.analytics!.collect(run, info);
    expect(variables.truncated).toBe(false);
    expect((variables.data as { name: string }[]).map((item) => item.name)).toEqual(expect.arrayContaining(["max_threads", "max_connections"]));
    expect(status.truncated).toBe(false);
    expect((status.data as { items: unknown[] }).items.length).toBeGreaterThan(100);
    const channel = (replication.data as { channels: { name: string; applierRunning: boolean; receiverRunning: boolean }[] }).channels[0];
    expect(channel).toMatchObject({ name: "lab.events", applierRunning: true, receiverRunning: true });
    console.info("statement shapes", analytics.data instanceof Array ? analytics.data.length : analytics.data);
  }, 60_000);

  it("keeps the process list when everything else is refused", async () => {
    const limited = runnerFor("lab_limited");
    const info = await clickhouseAdapter.detect(limited);
    const snapshot = await clickhouseAdapter.sample(limited, info, { includeLocks: false });
    expect(snapshot.sessions.ok).toBe(true);
    expect(snapshot.overview).toMatchObject({ ok: false, reason: "privileges" });
    await expect(clickhouseAdapter.extras.replication!.collect(limited, info)).rejects.toThrow(/ACCESS_DENIED/);
  }, 60_000);
});
