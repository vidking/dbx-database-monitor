/**
 * Runs the real adapter SQL against the lab Oracle Database Free. SQL*Plus
 * stands in for the DBX data API.
 *
 *   lab/oracle/up.sh && lab/oracle/scenarios.sh && npm run test:lab:oracle
 */
/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { oracleAdapter } from "../src/lib/adapters/oracle/adapter";
import { buildBlockingTree } from "../src/lib/monitor/blocking";
import type { QueryRunner } from "../src/lib/monitor/types";

const decode = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** SQL*Plus XML markup keeps values with spaces and newlines apart. */
function parseTable(html: string): Record<string, unknown>[] {
  const cells = (row: string, tag: string) =>
    [...row.matchAll(new RegExp(`<${tag}[^>]*>\\n?([\\s\\S]*?)\\n?</${tag}>`, "g"))].map((match) => decode(match[1]!).replace(/ /g, " ").trim());
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((match) => match[1]!);
  const header = rows.map((row) => cells(row, "th")).find((names) => names.length) ?? [];
  return rows
    .map((row) => cells(row, "td"))
    .filter((values) => values.length === header.length && values.length > 0)
    .map((values) => Object.fromEntries(header.map((name, index) => [name, values[index] === "" ? null : values[index]])));
}

const runnerFor =
  (user: string): QueryRunner =>
  async (sql, maxRows) => {
    const output = execFileSync(
      "docker",
      ["compose", "-f", "lab/oracle/docker-compose.yml", "exec", "-T", "db", "sqlplus", "-s", "-M", "HTML ON", `${user}/Lab_only_password1@//localhost/FREEPDB1`],
      { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, input: `SET SQLBLANKLINES ON FEEDBACK OFF PAGESIZE 50000 DEFINE OFF LONG 4000\n${sql};\nEXIT\n` },
    );
    const error = /ORA-\d{5}[^<\n]*/.exec(output);
    if (error) throw new Error(error[0]);
    const rows = parseTable(output);
    return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
  };

const must = <T extends { ok: boolean }>(value: T | null | undefined) => {
  if (!value?.ok) throw new Error(JSON.stringify(value));
  return value as Extract<T, { ok: true }>;
};

describe.runIf(import.meta.env.MODE === "lab")("Oracle lab", () => {
  const run = runnerFor("lab_monitor");

  it("shows sessions, CPU time, transactions, locks and the blocking chain", async () => {
    const info = await oracleAdapter.detect(run);
    console.info(`${info.vendor} ${info.version}`);
    const snapshot = await oracleAdapter.sample(run, info, { includeLocks: true });
    const sessions = must(snapshot.sessions).data;
    const overview = must(snapshot.overview).data;
    expect(overview.uptimeS).toBeGreaterThan(0);
    expect(overview.maxConnections).toBeGreaterThan(50);
    expect(overview.role).toBe("writable");
    expect(overview.values["user commits"]).toBeGreaterThanOrEqual(0);
    expect(overview.lockWaiting).toBe(1);
    const root = buildBlockingTree(sessions).find((node) => node.session?.user === "LAB");
    expect(root?.session?.xactAgeS).toBeGreaterThanOrEqual(0);
    expect(root?.session?.cpuS).toBeGreaterThanOrEqual(0);
    expect(root?.blocked[0]?.session?.query).toContain("SET v = 3");
    expect(root?.blocked[0]?.session?.waitEvent).toContain("row lock");
    expect(must(snapshot.locks).data.some((lock) => !lock.granted)).toBe(true);
    expect(sessions.some((item) => item.isMonitor)).toBe(true);
  }, 90_000);

  it("reads parameters, statistics, standby destinations and cached statements", async () => {
    const info = await oracleAdapter.detect(run);
    const variables = await oracleAdapter.extras.variables!.collect(run, info);
    expect((variables.data as { name: string }[]).map((item) => item.name)).toContain("processes");
    const status = await oracleAdapter.extras.status!.collect(run, info);
    expect(status.truncated).toBe(false);
    expect((status.data as { items: unknown[] }).items.length).toBeGreaterThan(500);
    expect((await oracleAdapter.extras.replication!.collect(run, info)).data).toMatchObject({ role: "none" });
    const analytics = await oracleAdapter.extras.analytics!.collect(run, info);
    expect((analytics.data as unknown[]).length).toBeGreaterThan(0);
  }, 90_000);

  it("reports missing privileges instead of an empty server", async () => {
    const limited = runnerFor("lab_limited");
    const info = await oracleAdapter.detect(limited);
    await expect(oracleAdapter.sample(limited, info, { includeLocks: false })).rejects.toThrow(/ORA-00942/);
  }, 90_000);
});
