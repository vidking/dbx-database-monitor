/**
 * Runs the real adapter SQL with the DuckDB command line from its image.
 *
 *   npm run test:lab:duckdb
 */
/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { duckdbAdapter } from "../src/lib/adapters/duckdb/adapter";
import type { QueryRunner } from "../src/lib/monitor/types";

const image = process.env.DUCKDB_IMAGE ?? "duckdb/duckdb:latest";

const run: QueryRunner = async (sql, maxRows) => {
  const output = execFileSync(
    "docker",
    ["run", "--rm", image, "duckdb", "-json", "/tmp/lab.duckdb", "-c", "CREATE TABLE t AS SELECT * FROM range(100000); CHECKPOINT;", "-c", sql],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  // One array per statement; the adapter's is the last.
  const rows = JSON.parse(output.slice(output.lastIndexOf("\n[") + 1)) as Record<string, unknown>[];
  return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
};

describe.runIf(import.meta.env.MODE === "lab")("DuckDB lab", () => {
  it("reports storage, memory and settings", async () => {
    const info = await duckdbAdapter.detect(run);
    console.info(`${info.vendor} ${info.version}`);
    const snapshot = await duckdbAdapter.sample(run, info, { includeLocks: false });
    if (!snapshot.overview.ok) throw new Error(snapshot.overview.error);
    expect(snapshot.overview.data.values.databaseBytes).toBeGreaterThan(0);
    expect(snapshot.overview.data.values.memoryUsed).toBeGreaterThanOrEqual(0);
    const variables = await duckdbAdapter.extras.variables!.collect(run, info);
    expect((variables.data as { name: string }[]).map((item) => item.name)).toContain("memory_limit");
    const status = await duckdbAdapter.extras.status!.collect(run, info);
    expect((status.data as { items: unknown[] }).items.length).toBeGreaterThan(5);
  }, 120_000);
});
