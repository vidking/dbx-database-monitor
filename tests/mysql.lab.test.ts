/**
 * Runs the real adapter SQL against a lab MySQL, MariaDB or Percona Server. The
 * command-line client stands in for the DBX data API, so this checks SQL and
 * parsing, not DBX itself.
 *
 *   MYSQL_IMAGE=mysql:8.4 lab/mysql/up.sh && lab/mysql/scenarios.sh
 *   npm run test:lab:mysql
 */
/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { mysqlAdapter } from "../src/lib/adapters/mysql/adapter";
import { buildBlockingTree } from "../src/lib/monitor/blocking";
import { withRates } from "../src/lib/monitor/catalog";
import type { QueryRunner, Session } from "../src/lib/monitor/types";

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (match, name: string) =>
    name.startsWith("#") ? String.fromCodePoint(Number(name[1] === "x" ? `0${name.slice(1)}` : name.slice(1))) : (ENTITIES[name] ?? match),
  );

function parseXml(xml: string): Record<string, unknown>[] {
  return [...xml.matchAll(/<row>([\s\S]*?)<\/row>/g)].map(([, row]) =>
    Object.fromEntries(
      [...row!.matchAll(/<field name="([^"]*)"(?:\s+xsi:nil="true"\s*\/>|\s*\/>|>([\s\S]*?)<\/field>)/g)].map(([whole, name, value]) => [
        decode(name!),
        whole.includes('xsi:nil="true"') ? null : decode(value ?? ""),
      ]),
    ),
  );
}

function runnerFor(user: string, service = "db"): QueryRunner {
  return async (sql, maxRows) => {
    const output = execFileSync(
      "docker",
      [
        "compose", "-f", "lab/mysql/docker-compose.yml", "--profile", "replication", "exec", "-T", service, "sh", "-c",
        // --comments keeps the monitor's tag, as DBX's driver does.
        'client=$(command -v mariadb || command -v mysql); MYSQL_PWD=lab_only_password exec "$client" -u"$0" --xml --comments --default-character-set=utf8mb4 lab -e "$1"',
        user, sql,
      ],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
    );
    const rows = parseXml(output);
    return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
  };
}

const byUser = (sessions: Session[], user: string) => sessions.find((item) => item.user === user);
const must = <T extends { ok: boolean }>(value: T | null | undefined) => {
  if (!value?.ok) throw new Error(JSON.stringify(value));
  return value as Extract<T, { ok: true }>;
};

describe.runIf(import.meta.env.MODE === "lab")("MySQL family lab", () => {
  const run = runnerFor("lab_monitor");

  it("detects the product and its capabilities", async () => {
    const info = await mysqlAdapter.detect(run);
    console.info(`${info.vendor} ${info.version}`, JSON.stringify(info.unavailable), JSON.stringify(info.features));
    expect(info.canReadAllStats).toBe(true);
    // MariaDB before 10.5 has no metadata_locks table.
    expect(info.unavailable).toEqual({});
  }, 60_000);

  it("reads overview, sessions, transactions and both kinds of blocking", async () => {
    const info = await mysqlAdapter.detect(run);
    const snapshot = await mysqlAdapter.sample(run, info, { includeLocks: true });
    const overview = must(snapshot.overview).data;
    const sessions = must(snapshot.sessions).data;
    const locks = must(snapshot.locks).data;

    expect(overview.maxConnections).toBeGreaterThan(10);
    expect(overview.clientConnections).toBeGreaterThan(5);
    expect(overview.uptimeS).toBeGreaterThan(0);
    expect(overview.role).toBe("writable");
    expect(overview.values.Questions).toBeGreaterThan(0);
    expect(overview.values.Innodb_buffer_pool_pages_total).toBeGreaterThan(0);
    expect(overview.values.deadlocks).not.toBeNull();
    // Galera runs DDL in total order and aborts the transaction in its way, so
    // the metadata lock wait of the scenario never exists there.
    const metadataWait = !info.features.wsrep;
    expect(overview.lockWaiting).toBeGreaterThanOrEqual(metadataWait ? 3 : 2);
    expect(overview.idleInTransaction).toBeGreaterThanOrEqual(1);

    expect(byUser(sessions, "lab_long")?.queryAgeS).toBeGreaterThan(0);
    expect(byUser(sessions, "lab_long")?.query).toContain("SLEEP");
    expect(byUser(sessions, "lab_blocker")?.state).toBe("idle in transaction");
    expect(byUser(sessions, "lab_blocker")?.transaction?.rowsModified).toBeGreaterThanOrEqual(1);
    expect(byUser(sessions, "lab_waiter")?.transaction?.state).toBe("LOCK WAIT");
    expect(sessions.every((item) => !item.isMonitor)).toBe(true);
    expect(byUser(sessions, "event_scheduler")?.backendType).toBe("event scheduler");

    const tree = buildBlockingTree(sessions);
    const root = tree.find((node) => node.session?.user === "lab_blocker");
    expect(root?.blocked[0]?.session?.user).toBe("lab_waiter");
    expect(root?.blocked[0]?.blocked[0]?.session?.user).toBe("lab_second");
    if (metadataWait) {
      const metadata = tree.find((node) => node.session?.user === "lab_reader");
      expect(metadata?.blocked[0]?.session?.user).toBe("lab_ddl");
      expect(locks.some((lock) => !lock.granted && lock.lockType === "METADATA" && lock.relation === "catalog")).toBe(true);
    }
    expect(locks.some((lock) => !lock.granted && lock.lockType === "RECORD")).toBe(true);
  }, 60_000);

  it("reads analytics, scheduled events and replication status", async () => {
    const info = await mysqlAdapter.detect(run);
    const analytics = await mysqlAdapter.extras.analytics!.collect(run, info);
    expect(analytics.data.length).toBeGreaterThan(0);
    expect(analytics.data[0]?.calls).toBeGreaterThan(0);

    const scheduler = await mysqlAdapter.extras.scheduler!.collect(run, info);
    expect(scheduler.data.status).toBe("ON");
    const events = new Map(scheduler.data.events.map((event) => [event.name, event]));
    expect(events.get("lab_every_minute")).toMatchObject({ status: "ENABLED", intervalValue: "1", intervalField: "MINUTE" });
    expect(events.get("lab_every_minute")?.nextInS).toBeGreaterThanOrEqual(0);
    expect(events.get("lab_every_minute")?.nextInS).toBeLessThanOrEqual(60);
    expect(events.get("lab_once")?.nextInS).toBeGreaterThan(80_000);
    expect(events.get("lab_disabled")?.nextInS).toBeNull();
    expect(await mysqlAdapter.eventDefinition!(run, "lab", "lab_once")).toContain("DELETE FROM audit");

    const replication = await mysqlAdapter.extras.replication!.collect(run, info);
    expect(replication.data.channels).toEqual([]);
  }, 60_000);

  it("reads variables and status", async () => {
    const info = await mysqlAdapter.detect(run);
    const variables = await mysqlAdapter.extras.variables!.collect(run, info);
    expect(variables.truncated).toBe(false);
    expect(variables.data.length).toBeGreaterThan(300);
    expect(variables.data.find((item) => item.name === "max_connections")?.value).toMatch(/^\d+$/);

    const first = await mysqlAdapter.extras.status!.collect(run, info);
    expect(first.truncated).toBe(false);
    expect(first.data.uptimeS).toBeGreaterThan(0);
    const items = new Map(first.data.items.map((item) => [item.name, item]));
    for (const name of ["Threads_connected", "Max_used_connections", "Questions", "Slow_queries", "Bytes_received", "Com_select", "Innodb_row_lock_waits"]) {
      expect(items.get(name)?.value, name).toBeDefined();
    }
    expect(items.get("Questions")?.kind).toBe("counter");
    expect(items.get("Threads_connected")?.kind).toBe("gauge");
    const second = await mysqlAdapter.extras.status!.collect(run, info);
    const takenAt = Date.now();
    const rated = withRates({ takenAt: takenAt - 1000, data: first.data }, second.data, takenAt);
    expect(rated.items.find((item) => item.name === "Questions")?.delta).toBeGreaterThan(0);

    const limited = runnerFor("lab_limited");
    const limitedInfo = await mysqlAdapter.detect(limited);
    expect((await mysqlAdapter.extras.variables!.collect(limited, limitedInfo)).data.length).toBeGreaterThan(300);
  }, 60_000);

  it("explains what an unprivileged user cannot see", async () => {
    const limited = runnerFor("lab_limited");
    const info = await mysqlAdapter.detect(limited);
    expect(info.canReadAllStats).toBe(false);
    expect(info.unavailable.transactions).toBe("privileges");
    expect(info.unavailable.lockWaits).toBeDefined();
    const snapshot = await mysqlAdapter.sample(limited, info, { includeLocks: true });
    expect(must(snapshot.overview).data).toMatchObject({ active: null, idle: null });
    expect(must(snapshot.overview).data.clientConnections).toBeGreaterThan(5);
    expect(must(snapshot.sessions).data.every((item) => item.user === "lab_limited")).toBe(true);
  }, 60_000);
});

describe.runIf(import.meta.env.MODE === "lab" && process.env.LAB_REPLICA === "1")("MySQL family replica", () => {
  it("reads the replica's channel", async () => {
    const run = runnerFor("lab_monitor", "replica");
    const info = await mysqlAdapter.detect(run);
    const { data } = await mysqlAdapter.extras.replication!.collect(run, info);
    expect(data.role).toBe("replica");
    expect(data.channels[0]).toMatchObject({ receiverRunning: true, applierRunning: true });
    expect(data.channels[0]?.source).toContain("db");
    expect(data.channels[0]?.lagS).not.toBeNull();
  }, 60_000);
});

// Started with PERFORMANCE_SCHEMA=OFF or MDL_INSTRUMENT=OFF.
describe.runIf(import.meta.env.MODE === "lab" && Boolean(process.env.LAB_VARIANT))("MySQL family with features off", () => {
  it("names the reason, keeps the rest working and fails no section", async () => {
    const run = runnerFor("lab_monitor");
    const info = await mysqlAdapter.detect(run);
    console.info(`${info.vendor} ${info.version}`, JSON.stringify(info.unavailable));
    if (process.env.LAB_VARIANT === "performance-schema-off") {
      expect(info.unavailable).toMatchObject({ analytics: "performanceSchemaOff", metadataLocks: "performanceSchemaOff" });
      // INNODB_LOCK_WAITS does not depend on performance_schema; data_lock_waits does.
      expect(info.unavailable.lockWaits).toBe(info.features.dataLocks ? "performanceSchemaOff" : undefined);
      expect(info.features.programName).toBe(false);
    } else {
      expect(info.unavailable).toEqual({ metadataLocks: "instrumentOff" });
    }
    const snapshot = await mysqlAdapter.sample(run, info, { includeLocks: true });
    expect(must(snapshot.overview).data.clientConnections).toBeGreaterThan(5);
    const sessions = must(snapshot.sessions).data;
    expect(byUser(sessions, "lab_long")?.query).toContain("SLEEP");
    expect(byUser(sessions, "lab_blocker")?.state).toBe("idle in transaction");
    if (!info.unavailable.lockWaits) expect(byUser(sessions, "lab_second")?.blockedBy.length).toBeGreaterThan(0);
    if (!info.unavailable.lockList) must(snapshot.locks);
    else expect(snapshot.locks).toMatchObject({ ok: false });
  }, 60_000);
});
