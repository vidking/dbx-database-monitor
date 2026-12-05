/**
 * Runs the real adapter SQL against the lab OceanBase.
 *
 *   lab/oceanbase/up.sh && lab/oceanbase/scenarios.sh && npm run test:lab:oceanbase
 */
/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { mysqlAdapter } from "../src/lib/adapters/mysql/adapter";
import { buildBlockingTree } from "../src/lib/monitor/blocking";
import type { QueryRunner } from "../src/lib/monitor/types";
import { parseXml } from "./xml";

const runnerFor =
  (user: string, password: string): QueryRunner =>
  async (sql, maxRows) => {
    const output = execFileSync(
      "docker",
      ["compose", "-f", "lab/oceanbase/docker-compose.yml", "exec", "-T", "-e", `MYSQL_PWD=${password}`, "client",
        "mysql", "-hdb", "-P2881", `-u${user}@test`, "--xml", "--comments", "--default-character-set=utf8mb4", "-e", sql],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
    );
    const rows = parseXml(output);
    return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
  };

const must = <T extends { ok: boolean }>(value: T | null | undefined) => {
  if (!value?.ok) throw new Error(JSON.stringify(value));
  return value as Extract<T, { ok: true }>;
};

describe.runIf(import.meta.env.MODE === "lab")("OceanBase lab", () => {
  const run = runnerFor("lab_monitor", "lab_only_password");

  it("is recognised through the MySQL connection type and shows the row lock wait", async () => {
    const adapter = await mysqlAdapter.refine!(run);
    expect(adapter.engine).toBe("oceanbase");
    const info = await adapter.detect(run);
    console.info(`${info.vendor} ${info.version}`);
    expect(info.canReadAllStats).toBe(true);
    const snapshot = await adapter.sample(run, info, { includeLocks: true });
    const sessions = must(snapshot.sessions).data;
    const overview = must(snapshot.overview).data;
    expect(overview.uptimeS).toBeGreaterThan(0);
    expect(overview.lockWaiting).toBe(1);
    const tree = buildBlockingTree(sessions);
    expect(tree[0]?.session?.query).toContain("SLEEP");
    expect(tree[0]?.blocked[0]?.session?.query).toMatch(/UPDATE t SET v = 3/i);
    expect(tree[0]?.blocked[0]?.session?.xactAgeS).toBeGreaterThan(0);
    expect(must(snapshot.locks).data[0]).toMatchObject({ lockType: "TR", granted: false });
    expect(sessions.some((item) => item.isMonitor)).toBe(true);
  }, 60_000);

  it("reads variables, status and statement shapes", async () => {
    const adapter = await mysqlAdapter.refine!(run);
    const info = await adapter.detect(run);
    const variables = await adapter.extras.variables!.collect(run, info);
    expect(variables.truncated).toBe(false);
    expect((variables.data as unknown[]).length).toBeGreaterThan(300);
    const status = await adapter.extras.status!.collect(run, info);
    expect((status.data as { uptimeS: number }).uptimeS).toBeGreaterThan(0);
    const analytics = await adapter.extras.analytics!.collect(run, info);
    expect((analytics.data as unknown[]).length).toBeGreaterThan(0);
  }, 60_000);

  it("shows only its own session to a user without PROCESS", async () => {
    const limited = runnerFor("lab_limited", "lab_only_password");
    const adapter = await mysqlAdapter.refine!(limited);
    const info = await adapter.detect(limited);
    expect(info.canReadAllStats).toBe(false);
    const snapshot = await adapter.sample(limited, info, { includeLocks: true });
    expect(must(snapshot.sessions).data.every((item) => item.user === "lab_limited")).toBe(true);
    expect(must(snapshot.overview).data.active).toBeNull();
    expect(snapshot.locks).toMatchObject({ ok: false, reason: "privileges" });
  }, 60_000);
});
