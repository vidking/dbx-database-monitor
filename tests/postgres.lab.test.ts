/**
 * Runs the real adapter SQL against the lab server. psql stands in for the DBX
 * data API, so this checks SQL and parsing, not DBX itself.
 *
 *   docker compose -f lab/docker-compose.yml up -d --wait && lab/scenarios.sh
 *   npm run test:lab
 */
/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { postgresAdapter } from "../src/lib/adapters/postgres/adapter";
import { buildBlockingTree } from "../src/lib/monitor/blocking";
import type { QueryRunner, Replication } from "../src/lib/monitor/types";

function runnerFor(user: string, service = "postgres"): QueryRunner {
  return async (sql) => {
    // default_transaction_read_only makes any accidental write fail loudly.
    const output = execFileSync(
      "docker",
      [
        "compose", "-f", "lab/docker-compose.yml", "--profile", "replication", "exec", "-T",
        "-e", "PGOPTIONS=-c default_transaction_read_only=on",
        service, "psql", "-U", user, "-d", "lab", "-X", "-At", "-v", "ON_ERROR_STOP=1",
        "-c", `SELECT coalesce(json_agg(q), '[]'::json) FROM (${sql}\n) q`,
      ],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    return { rows: JSON.parse(output) as Record<string, unknown>[], truncated: false };
  };
}

describe.runIf(import.meta.env.MODE === "lab")("PostgreSQL lab", () => {
  it("reads overview, sessions, locks and the blocking chain", async () => {
    const run = runnerFor("lab_monitor");
    const info = await postgresAdapter.detect(run);
    expect(info.canReadAllStats).toBe(true);
    const snapshot = await postgresAdapter.sample(run, info, { includeLocks: true });
    if (!snapshot.overview.ok || !snapshot.sessions.ok || !snapshot.locks?.ok) throw new Error(JSON.stringify(snapshot));
    expect(snapshot.overview.data.restrictedSessions).toBe(0);
    expect(snapshot.overview.data.clientConnections).toBeGreaterThan(3);
    expect(snapshot.overview.data.lockWaiting).toBeGreaterThanOrEqual(2);
    expect(snapshot.overview.data.idleInTransaction).toBeGreaterThanOrEqual(1);
    expect(snapshot.overview.data.values.commits).not.toBeNull();
    expect(snapshot.locks.data.some((lock) => !lock.granted)).toBe(true);

    const byApp = new Map(snapshot.sessions.data.map((item) => [item.application, item]));
    expect(byApp.get("lab_long_query")?.queryAgeS).toBeGreaterThan(0);
    expect(byApp.get("lab_blocker")?.state).toBe("idle in transaction");
    const root = buildBlockingTree(snapshot.sessions.data).find((node) => node.session?.application === "lab_blocker");
    expect(root?.blocked[0]?.session?.application).toBe("lab_waiter");
    expect(root?.blocked[0]?.blocked[0]?.session?.application).toBe("lab_second_waiter");
  }, 30_000);

  it("reads statement shapes and a streaming standby from both ends", async () => {
    const run = runnerFor("lab_monitor");
    const info = await postgresAdapter.detect(run);
    expect(info.unavailable.analytics).toBeUndefined();
    const analytics = await postgresAdapter.extras.analytics!.collect(run, info);
    expect(analytics.data.length).toBeGreaterThan(0);
    const primary = await postgresAdapter.extras.replication!.collect(run, info);
    if (!process.env.LAB_REPLICA) return expect(primary.data).toMatchObject({ role: "none" });
    expect(primary.data).toMatchObject({ role: "source", replicas: 1 });
    expect((primary.data as Replication).channels[0]).toMatchObject({ receiverRunning: true });
    const standby = await postgresAdapter.extras.replication!.collect(runnerFor("lab_monitor", "replica"), info);
    expect(standby.data).toMatchObject({ role: "replica" });
    expect((standby.data as Replication).channels[0]).toMatchObject({ receiverRunning: true, applierRunning: true });
  }, 30_000);

  it("reads settings and status", async () => {
    const run = runnerFor("lab_monitor");
    const info = await postgresAdapter.detect(run);
    const variables = await postgresAdapter.extras.variables!.collect(run, info);
    expect(variables.truncated).toBe(false);
    expect(variables.data.length).toBeGreaterThan(200);
    expect(variables.data.find((item) => item.name === "max_connections")?.value).toMatch(/^\d+$/);
    const status = await postgresAdapter.extras.status!.collect(run, info);
    expect(status.data.uptimeS).toBeGreaterThan(0);
    expect(status.data.items.length).toBeGreaterThan(5);
    expect(status.data.items.some((item) => item.kind === "counter")).toBe(true);
  }, 30_000);

  it("reports hidden sessions instead of false zeros for an unprivileged user", async () => {
    const run = runnerFor("lab_limited");
    const info = await postgresAdapter.detect(run);
    expect(info.canReadAllStats).toBe(false);
    const snapshot = await postgresAdapter.sample(run, info, { includeLocks: true });
    if (!snapshot.overview.ok || !snapshot.sessions.ok) throw new Error(JSON.stringify(snapshot));
    expect(snapshot.overview.data.restrictedSessions).toBeGreaterThan(0);
    expect(snapshot.overview.data.active).toBeNull();
    expect(snapshot.overview.data.clientConnections).toBeGreaterThan(3);
    expect(snapshot.sessions.data.some((item) => item.restricted && item.query === null)).toBe(true);
  }, 30_000);
});
