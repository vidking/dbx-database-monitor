/**
 * Runs the real adapter SQL against the lab SQL Server. sqlcmd stands in for
 * the DBX data API; rows travel as JSON so that texts survive intact.
 *
 *   lab/sqlserver/up.sh && lab/sqlserver/scenarios.sh && npm run test:lab:sqlserver
 */
/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { sqlserverAdapter } from "../src/lib/adapters/sqlserver/adapter";
import { buildBlockingTree } from "../src/lib/monitor/blocking";
import type { QueryRunner } from "../src/lib/monitor/types";

/** Asks the server to return the statement's rows as one JSON document. */
const asJson = (sql: string) => `SET NOCOUNT ON; ${sql} FOR JSON PATH, INCLUDE_NULL_VALUES`;

const runnerFor =
  (user: string): QueryRunner =>
  async (sql, maxRows) => {
    let output: string;
    try {
      output = execFileSync(
      "docker",
      ["compose", "-f", "lab/sqlserver/docker-compose.yml", "exec", "-T", "db", "/opt/mssql-tools18/bin/sqlcmd", "-C", "-b", "-S", "localhost",
        "-U", user, "-P", "Lab_only_password1", "-y", "0", "-Q", asJson(sql)],
      { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
    );
    } catch (error) {
      // sqlcmd reports server errors on stdout.
      throw new Error((error as { stdout?: string }).stdout || String(error));
    }
    // sqlcmd splits long documents across lines of fixed length.
    const document = output.split(/\r?\n/).join("").trim();
    if (document && !document.startsWith("[")) throw new Error(document);
    const rows = document ? (JSON.parse(document) as Record<string, unknown>[]) : [];
    return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
  };

const must = <T extends { ok: boolean }>(value: T | null | undefined) => {
  if (!value?.ok) throw new Error(JSON.stringify(value));
  return value as Extract<T, { ok: true }>;
};

describe.runIf(import.meta.env.MODE === "lab")("SQL Server lab", () => {
  const run = runnerFor("lab_monitor");

  it("shows sessions, CPU time, transactions, locks and the blocking chain", async () => {
    const info = await sqlserverAdapter.detect(run);
    console.info(`${info.vendor} ${info.version}`);
    expect(info.canReadAllStats).toBe(true);
    const snapshot = await sqlserverAdapter.sample(run, info, { includeLocks: true });
    const sessions = must(snapshot.sessions).data;
    const overview = must(snapshot.overview).data;
    expect(overview.uptimeS).toBeGreaterThanOrEqual(0);
    expect(overview.clientConnections).toBeGreaterThanOrEqual(3);
    expect(overview.values["Batch Requests/sec"]).toBeGreaterThan(0);
    expect(overview.values.bufferHit).toBeGreaterThan(0);
    expect(overview.lockWaiting).toBe(1);
    expect(overview.role).toBe("writable");
    const [root] = buildBlockingTree(sessions);
    expect(root?.session?.query).toContain("WAITFOR");
    expect(root?.session?.xactAgeS).toBeGreaterThanOrEqual(0);
    expect(root?.session?.cpuS).toBeGreaterThanOrEqual(0);
    // Simple statements arrive auto-parameterised by the server.
    expect(root?.blocked[0]?.session?.query).toMatch(/UPDATE \[t\]/);
    expect(root?.blocked[0]?.session?.waitEvent).toMatch(/^LCK_/);
    expect(must(snapshot.locks).data.some((lock) => !lock.granted)).toBe(true);
    expect(sessions.some((item) => item.isMonitor)).toBe(true);
  }, 90_000);

  it("reads configuration, counters, availability replicas and cached statements", async () => {
    const info = await sqlserverAdapter.detect(run);
    const variables = await sqlserverAdapter.extras.variables!.collect(run, info);
    expect((variables.data as { name: string }[]).map((item) => item.name)).toContain("max degree of parallelism");
    const status = await sqlserverAdapter.extras.status!.collect(run, info);
    expect(status.truncated).toBe(false);
    expect((status.data as { items: unknown[] }).items.length).toBeGreaterThan(100);
    const replication = await sqlserverAdapter.extras.replication!.collect(run, info);
    expect(replication.data).toMatchObject({ role: "none", channels: [] });
    const analytics = await sqlserverAdapter.extras.analytics!.collect(run, info);
    expect((analytics.data as unknown[]).length).toBeGreaterThan(0);
  }, 90_000);

  it("says what a login without VIEW SERVER STATE cannot see", async () => {
    const limited = runnerFor("lab_limited");
    const info = await sqlserverAdapter.detect(limited);
    expect(info.canReadAllStats).toBe(false);
    const snapshot = await sqlserverAdapter.sample(limited, info, { includeLocks: false });
    expect(must(snapshot.sessions).data.every((item) => item.user === "lab_limited")).toBe(true);
    expect(snapshot.overview).toMatchObject({ ok: false, reason: "privileges" });
  }, 90_000);
});
