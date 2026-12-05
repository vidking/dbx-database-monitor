/**
 * Runs the real adapter SQL against the lab CockroachDB.
 *
 *   lab/cockroach/up.sh && npm run test:lab:cockroach
 */
/// <reference types="node" />
import { execFileSync, spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { postgresAdapter } from "../src/lib/adapters/postgres/adapter";
import type { QueryRunner } from "../src/lib/monitor/types";

const compose = ["compose", "-f", "lab/cockroach/docker-compose.yml", "exec", "-T", "db", "./cockroach", "sql", "--insecure"];

function parseCsv(text: string): Record<string, unknown>[] {
  const records: string[][] = [[]];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') field += text[++i];
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === "," || char === "\n") {
      records.at(-1)!.push(field);
      field = "";
      if (char === "\n") records.push([]);
    } else field += char;
  }
  const [header, ...rows] = records.filter((record) => record.length > 0);
  return rows.map((row) => Object.fromEntries(header!.map((name, index) => [name, row[index] === "NULL" ? null : row[index]])));
}

const runnerFor =
  (user: string): QueryRunner =>
  async (sql, maxRows) => {
    const output = execFileSync("docker", [...compose, "-u", user, "--format=csv", "-e", sql], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const rows = parseCsv(output);
    return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
  };

const must = <T extends { ok: boolean }>(value: T | null | undefined) => {
  if (!value?.ok) throw new Error(JSON.stringify(value));
  return value as Extract<T, { ok: true }>;
};

describe.runIf(import.meta.env.MODE === "lab")("CockroachDB lab", () => {
  const run = runnerFor("lab_monitor");

  it("is recognised through the PostgreSQL connection type and lists other sessions", async () => {
    const adapter = await postgresAdapter.refine!(run);
    expect(adapter.engine).toBe("cockroach");
    const info = await adapter.detect(run);
    console.info(`${info.vendor} ${info.version}`);
    expect(info.canReadAllStats).toBe(true);
    const sleeper = spawn("docker", [...compose, "-e", "SELECT pg_sleep(20)"], { stdio: "ignore" });
    try {
      let sessions;
      for (let attempt = 0; attempt < 20; attempt++) {
        sessions = must((await adapter.sample(run, info, { includeLocks: false })).sessions).data;
        if (sessions.some((item) => item.query?.includes("pg_sleep"))) break;
      }
      const other = sessions!.find((item) => item.query?.includes("pg_sleep"));
      expect(other).toMatchObject({ user: "root", state: "active" });
      expect(other?.queryAgeS).toBeGreaterThanOrEqual(0);
      expect(other?.backendAgeS).toBeGreaterThanOrEqual(0);
      expect(sessions!.some((item) => item.isMonitor)).toBe(true);
    } finally {
      sleeper.kill();
    }
  }, 90_000);

  it("reads variables and says when only its own session is visible", async () => {
    const variables = await (await postgresAdapter.refine!(run)).extras.variables!.collect(run, {} as never);
    expect((variables.data as { name: string }[]).map((item) => item.name)).toContain("application_name");
    const limited = runnerFor("lab_limited");
    const adapter = await postgresAdapter.refine!(limited);
    const info = await adapter.detect(limited);
    expect(info.canReadAllStats).toBe(false);
    const snapshot = await adapter.sample(limited, info, { includeLocks: false });
    expect(must(snapshot.sessions).data.every((item) => item.user === "lab_limited")).toBe(true);
    expect(must(snapshot.overview).data.active).toBeNull();
  }, 90_000);
});
