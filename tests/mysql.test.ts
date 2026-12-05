import { describe, expect, it, vi } from "vitest";
import { mysqlAdapter, parseProduct } from "../src/lib/adapters/mysql/adapter";
import * as parse from "../src/lib/adapters/mysql/parse";
import * as queries from "../src/lib/adapters/mysql/queries";
import { adapterFor } from "../src/lib/adapters/registry";
import { MonitorController, type MonitorState } from "../src/lib/monitor/controller";
import { classifyError, UnsupportedServerError } from "../src/lib/monitor/errors";
import { redactSql } from "../src/lib/monitor/redact";
import type { QueryRunner } from "../src/lib/monitor/types";
import { every } from "./fixtures";

describe("product detection", () => {
  it.each([
    ["5.7.44-log", "MySQL Community Server (GPL)", "MySQL", 50744],
    ["8.4.3", "MySQL Community Server - GPL", "MySQL", 80403],
    ["8.0.39-30", "Percona Server (GPL), Release 30, Revision a1b2", "Percona Server", 80039],
    ["8.0.36-28.1", "Percona XtraDB Cluster (GPL), Release rel28", "Percona XtraDB Cluster", 80036],
    ["10.11.8-MariaDB-ubu2204", "mariadb.org binary distribution", "MariaDB", 101108],
    ["5.5.5-10.6.18-MariaDB", "", "MariaDB", 100618],
    ["11.4.2-MariaDB", "mariadb.org binary distribution", "MariaDB", 110402],
  ])("recognises %s", (version, comment, vendor, versionNum) => {
    expect(parseProduct(version, comment)).toMatchObject({ vendor, versionNum });
  });

  it("refuses old servers and other MySQL-protocol products", () => {
    for (const version of ["5.6.51", "5.5.68-MariaDB", "8.0.11-TiDB-v7.5.0", "unknown"]) {
      expect(() => parseProduct(version, "")).toThrow(UnsupportedServerError);
    }
  });

  it("is selected for the dbType DBX gives these connections", () => {
    expect(adapterFor("mysql")).toBe(mysqlAdapter);
    expect(adapterFor("mariadb")).toBe(mysqlAdapter);
    expect(adapterFor("constructor")).toBeNull();
    expect(adapterFor("doris")).toBeNull();
  });
});

describe("MySQL parsing", () => {
  it("maps processlist commands to states", () => {
    const row = { pid: "7", user_name: "app", command: "Query", time_s: "12", query: "select 1", query_truncated: "0" };
    expect(parse.session(row, "/* tag */")).toMatchObject({ state: "active", queryAgeS: 12, backendType: "client backend", queryTruncated: false });
    expect(parse.session({ ...row, command: "Sleep", query: null }, "x")).toMatchObject({ state: "idle", queryAgeS: null, stateAgeS: 12 });
    expect(parse.session({ ...row, command: "Daemon", user_name: "event_scheduler" }, "x")?.backendType).toBe("event scheduler");
    expect(parse.session({ ...row, command: "Binlog Dump GTID" }, "x")?.backendType).toBe("replication");
    expect(parse.session({ ...row, time_s: "-3" }, "x")?.queryAgeS).toBeNull();
  });

  it("turns a sleeping session with a transaction into idle in transaction", () => {
    const item = parse.session({ pid: 7, command: "Sleep", time_s: 5 }, "x")!;
    parse.attachTransaction(new Map([[7, item]]), { pid: "7", trx_state: "RUNNING", age_s: "30", rows_locked: "3" });
    expect(item).toMatchObject({ state: "idle in transaction", xactAgeS: 30, transaction: { rowsLocked: 3, rowsModified: null } });
  });

  it("reads both spellings of replica status and ignores account fields", () => {
    const legacy = parse.channel({ Master_Host: "a", Master_Port: 3306, Slave_IO_Running: "Yes", Slave_SQL_Running: "No", Seconds_Behind_Master: null, Master_User: "repl" });
    expect(legacy).toMatchObject({ source: "a:3306", receiverRunning: true, applierRunning: false, lagS: null });
    expect(JSON.stringify(legacy)).not.toContain("repl");
    expect(parse.channel({ Source_Host: "b", Replica_IO_Running: "Connecting", Seconds_Behind_Source: "5", Channel_Name: "c1" })).toMatchObject({
      name: "c1",
      source: "b",
      receiverRunning: false,
      lagS: 5,
    });
  });

  it("classifies MySQL privilege and timeout errors", () => {
    expect(classifyError("ERROR 42000 (1227): Access denied; you need (at least one of) the PROCESS privilege(s) for this operation")).toBe("permission");
    expect(classifyError("ERROR 42000 (1142): SELECT command denied to user 'm'@'%' for table 'threads'")).toBe("permission");
    expect(classifyError("Query execution was interrupted, maximum statement execution time exceeded")).toBe("timeout");
  });
});

describe("MySQL redaction", () => {
  it.each([
    [`SELECT * FROM t WHERE a = "secret" AND b = 'x\\'y' AND c = 42`, "SELECT * FROM t WHERE a = '?' AND b = '?' AND c = ?"],
    ["select `col 1`, t1.c2 from t1 # password=hunter2", "select `col 1`, t1.c2 from t1 #…"],
    ["select 0xDEADBEEF, 1.5e3 -- token\n/* key */", "select ?, ? --…\n/*…*/"],
    ["update t set a = 'cut off in the mid", "update t set a = '?'"],
    ["select \"unterminated", "select '?'"],
  ])("masks %s", (input, expected) => {
    expect(redactSql(input, "mysql")).toBe(expected);
  });
});

describe("statements", () => {
  it("never writes, kills or changes settings", () => {
    const all = [
      ...Object.values(queries.probes).map((build) => build()),
      queries.identityQuery(),
      queries.statusQuery(),
      queries.variablesQuery(),
      queries.sessionsQuery({ timeMs: true, programName: true }),
      queries.transactionsQuery(),
      queries.lockWaitsQuery(true),
      queries.lockListQuery(false),
      queries.metadataWaitsQuery(),
      queries.analyticsQuery(),
      queries.eventsQuery(),
      queries.replicaStatusQuery("replica"),
    ];
    for (const sql of all) expect(sql.replace(queries.probes.connectAttributes().split("\n")[0]!, "").trimStart()).toMatch(/^(SELECT|SHOW)\b/);
  });

  it("cannot be altered by an event name", () => {
    const sql = queries.eventDefinitionQuery("a'; DROP TABLE t; --", "b\\");
    expect(sql).not.toContain("DROP");
    expect(sql).toContain("HEX(EVENT_NAME) = '625C'");
  });
});

/** Minimal scripted server. */
function fakeServer(options: { version?: string; performanceSchema?: number; deny?: RegExp } = {}) {
  const seen: string[] = [];
  const run: QueryRunner = async (sql) => {
    seen.push(sql);
    if (options.deny?.test(sql)) throw new Error("Access denied; you need (at least one of) the PROCESS privilege(s)");
    const rows = (list: Record<string, unknown>[]) => ({ rows: list, truncated: false });
    if (sql.includes("@@version_comment")) {
      return rows([{ version: options.version ?? "8.0.39", version_comment: "MySQL", performance_schema: options.performanceSchema ?? 1, user_name: "m@%" }]);
    }
    if (sql.includes("SHOW GLOBAL STATUS")) return rows([{ Variable_name: "Threads_connected", Value: "5" }, { Variable_name: "Uptime", Value: "60" }]);
    if (sql.includes("SHOW GLOBAL VARIABLES")) return rows([{ Variable_name: "max_connections", Value: "100" }]);
    if (sql.includes("information_schema.PROCESSLIST p")) return rows([{ pid: 1, user_name: "app", command: "Sleep", time_s: 1 }]);
    if (sql.includes("setup_instruments")) return rows([{ enabled: "NO" }]);
    return rows([]);
  };
  return { run, seen };
}

describe("MySQL adapter", () => {
  it("explains why each module is unavailable", async () => {
    const off = await mysqlAdapter.detect(fakeServer({ performanceSchema: 0 }).run);
    expect(off.unavailable).toMatchObject({ lockWaits: "performanceSchemaOff", analytics: "performanceSchemaOff", metadataLocks: "performanceSchemaOff" });
    const on = await mysqlAdapter.detect(fakeServer().run);
    expect(on.unavailable).toEqual({ metadataLocks: "instrumentOff" });
    const limited = await mysqlAdapter.detect(fakeServer({ deny: /INNODB_TRX/ }).run);
    expect(limited.canReadAllStats).toBe(false);
    expect(limited.unavailable).toMatchObject({ transactions: "privileges", lockWaits: "privileges" });
  });

  it("chooses the lock source by product", async () => {
    const mariadb = fakeServer({ version: "10.11.8-MariaDB" });
    const info = await mysqlAdapter.detect(mariadb.run);
    expect(info.features.dataLocks).toBe(false);
    expect(mariadb.seen.some((sql) => sql.includes("INNODB_LOCK_WAITS"))).toBe(true);
    expect(mariadb.seen.some((sql) => sql.includes("data_lock_waits"))).toBe(false);
  });

  it("publishes no session counts when only its own sessions are visible", async () => {
    const server = fakeServer({ deny: /INNODB_TRX/ });
    const info = await mysqlAdapter.detect(server.run);
    const snapshot = await mysqlAdapter.sample(server.run, info, { includeLocks: true });
    expect(snapshot.overview).toMatchObject({ ok: true, data: { active: null, idle: null, idleInTransaction: null, clientConnections: 5 } });
    expect(snapshot.locks).toMatchObject({ ok: false, reason: "privileges" });
  });

  it("runs foreground collectors only for the module on screen, at their own pace", async () => {
    vi.useFakeTimers();
    const server = fakeServer();
    let state: MonitorState | undefined;
    const controller = new MonitorController(mysqlAdapter, server.run, every(1), (next) => (state = next));
    const count = (needle: string) => server.seen.filter((sql) => sql.includes(needle)).length;
    controller.start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(count("events_statements_summary_by_digest\nORDER")).toBe(0);
    expect(count("information_schema.EVENTS")).toBe(0);
    expect(count("SHOW REPLICA STATUS")).toBe(1);
    controller.setActiveExtra("scheduler");
    await vi.advanceTimersByTimeAsync(5000);
    expect(count("information_schema.EVENTS")).toBe(1);
    expect(state?.extras.scheduler?.section.ok).toBe(true);
    // Balanced: replication every 15 s, scheduled events every 60 s.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(count("information_schema.EVENTS")).toBe(1);
    expect(count("SHOW REPLICA STATUS")).toBe(2);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(count("information_schema.EVENTS")).toBe(2);
    controller.dispose();
    vi.useRealTimers();
  });

  it("stops polling a server it does not support", async () => {
    vi.useFakeTimers();
    const server = fakeServer({ version: "5.6.51" });
    let state: MonitorState | undefined;
    const controller = new MonitorController(mysqlAdapter, server.run, every(1), (next) => (state = next));
    controller.start();
    await vi.advanceTimersByTimeAsync(60_000);
    // The identification statement and the version check.
    expect(server.seen).toHaveLength(2);
    expect(state?.error?.kind).toBe("unsupported");
    controller.dispose();
    vi.useRealTimers();
  });
});
