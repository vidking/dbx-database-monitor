/** SQLite is exercised for real: Node carries the library. */
/// <reference types="node" />
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { sqliteAdapter } from "../src/lib/adapters/sqlite/adapter";
import type { QueryRunner } from "../src/lib/monitor/types";

describe("SQLite adapter", () => {
  const database = new DatabaseSync(":memory:");
  database.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO t (v) VALUES ('a')");
  const run: QueryRunner = async (sql, maxRows) => {
    const rows = database.prepare(sql).all() as Record<string, unknown>[];
    return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
  };

  it("reports the file layout and no sessions", async () => {
    const info = await sqliteAdapter.detect(run);
    const snapshot = await sqliteAdapter.sample(run, info, { includeLocks: false });
    expect(info.vendor).toBe("SQLite");
    expect(snapshot.sessions).toMatchObject({ ok: true, data: [] });
    if (!snapshot.overview.ok) throw new Error(snapshot.overview.error);
    expect(snapshot.overview.data.values.databaseBytes).toBeGreaterThan(0);
    expect(snapshot.overview.data.clientConnections).toBeNull();
  });

  it("lists pragmas and compile options", async () => {
    const info = await sqliteAdapter.detect(run);
    const variables = await sqliteAdapter.extras.variables!.collect(run, info);
    expect((variables.data as { name: string; value: string }[]).find((item) => item.name === "journal_mode")?.value).toBe("memory");
    expect((variables.data as unknown[]).length).toBeGreaterThan(20);
  });
});
