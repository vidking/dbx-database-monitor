import { afterEach, describe, expect, it, vi } from "vitest";
import { collectStatus, collectVariables } from "../src/lib/adapters/mysql/adapter";
import { adapterFor } from "../src/lib/adapters/registry";
import type { QueryDataRequest, QueryDataResult } from "../src/lib/host/dbx";
import { isSensitive, statusItem, withRates } from "../src/lib/monitor/catalog";
import { MonitorController, SLOW_CYCLE_MS, type MonitorState } from "../src/lib/monitor/controller";
import { Cancelled, Limiter } from "../src/lib/monitor/limiter";
import type { QueryRunner, ServerInfo, Session, StatusData } from "../src/lib/monitor/types";
import { compare } from "../src/lib/server/compare";
import { toCsv, toJson } from "../src/lib/server/export";
import { ServerMonitorManager, type ServerEntry } from "../src/lib/server/manager";
import { DEFAULTS, parsePreferences } from "../src/lib/server/prefs";
import { NO_FILTER, processRows, selectProcesses, updatePins, type Pin } from "../src/lib/server/processes";
import { formatSql } from "../src/lib/server/sqlFormat";
import { every } from "./fixtures";

const session = (pid: number, patch: Partial<Session> = {}): Session => ({
  pid, leaderPid: null, database: "lab", user: "u", application: null, client: "h:1", backendType: "client backend",
  state: "active", waitEventType: null, waitEvent: null, xactAgeS: null, queryAgeS: 5, stateAgeS: 5, backendAgeS: null,
  query: "SELECT 1", queryTruncated: false, restricted: false, blockedBy: [], isMonitor: false, ...patch,
});

const entry = (id: string, sessions: Session[], patch: { error?: boolean; truncated?: boolean; takenAt?: number } = {}): ServerEntry =>
  ({
    connection: { id, name: id.toUpperCase(), dbType: "mysql" },
    adapter: adapterFor("mysql")!,
    admitting: false,
    state: {
      info: null,
      error: patch.error ? { kind: "closed", message: "Connection is not open" } : null,
      snapshot: { takenAt: patch.takenAt ?? 100_000, sessions: { ok: true, data: sessions, truncated: patch.truncated ?? false } },
    },
  }) as unknown as ServerEntry;

describe("consolidated process list", () => {
  it("keeps equal process ids of different servers apart", () => {
    const rows = processRows([entry("a", [session(7)]), entry("b", [session(7)])]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(2);
    expect(rows.map((row) => row.server)).toEqual(["A", "B"]);
  });

  it("filters by server, duration and monitor sessions", () => {
    const rows = processRows([entry("a", [session(1), session(2, { queryAgeS: 90 }), session(3, { isMonitor: true })]), entry("b", [session(4)])]);
    const pids = (filter: object) => selectProcesses(rows, { ...NO_FILTER, ...filter }, { column: "pid", descending: false }).map((row) => row.session.pid);
    expect(pids({})).toEqual([1, 2, 4]);
    expect(pids({ server: "b" })).toEqual([4]);
    expect(pids({ minDurationS: 60 })).toEqual([2]);
    expect(pids({ showMonitor: true })).toEqual([1, 2, 3, 4]);
    expect(pids({ search: "b" })).toEqual([1, 2, 4]);
  });

  it("marks a pinned session gone only on evidence", () => {
    const first = entry("a", [session(1)]);
    const pins: Pin[] = [{ row: processRows([first])[0]!, gone: false }];
    for (const unknown of [entry("a", [], { truncated: true }), entry("a", [], { error: true })]) {
      const [pin] = updatePins(pins, processRows([unknown]), [unknown]);
      expect(pin).toMatchObject({ gone: false, row: { fresh: false } });
      // Stable once stale, so the view does not update in a loop.
      expect(updatePins([pin!], processRows([unknown]), [unknown])[0]).toBe(pin);
    }
    expect(updatePins(pins, [], [])[0]!.gone).toBe(false);
    const empty = entry("a", []);
    expect(updatePins(pins, [], [empty])[0]!.gone).toBe(true);
  });

  it("discards the pins of a server whose access is denied, gone ones too", () => {
    const a = entry("a", [session(1)]);
    const b = entry("b", [session(2)]);
    const [first, second] = processRows([a, b]);
    const pins: Pin[] = [{ row: first!, gone: false }, { row: first!, gone: true }, { row: second!, gone: false }];
    const revoked = { ...a, state: { ...a.state, snapshot: null, error: { kind: "denied" as const, message: "revoked" } } };
    expect(updatePins(pins, processRows([revoked, b]), [revoked, b]).map((pin) => pin.row.connectionId)).toEqual(["b"]);
  });

  it("does not take a reused process id for the pinned session", () => {
    const original = entry("a", [session(1, { backendAgeS: 50 })]);
    const pins: Pin[] = [{ row: processRows([original])[0]!, gone: false }];
    const reused = entry("a", [session(1, { backendAgeS: 2 })], { takenAt: 160_000 });
    expect(updatePins(pins, processRows([reused]), [reused])[0]!.gone).toBe(true);
    const otherUser = entry("a", [session(1, { user: "someone" })]);
    expect(updatePins(pins, processRows([otherUser]), [otherUser])[0]!.gone).toBe(true);
  });
});

describe("variables and status", () => {
  it("masks values that can hold secrets, not plain switches", () => {
    expect(isSensitive("primary_conninfo", "host=x password=y")).toBe(true);
    expect(isSensitive("init_connect", "SET @a = 'b'")).toBe(true);
    expect(isSensitive("validate_password.length", "8")).toBe(false);
    expect(isSensitive("max_connections", "151")).toBe(false);
  });

  it("derives rates for counters and nothing across a restart", () => {
    const data = (uptimeS: number, questions: string): StatusData => ({
      uptimeS,
      items: [statusItem("Questions", questions, "counter"), statusItem("Threads_running", "3", "gauge")],
    });
    const next = withRates({ takenAt: 0, data: data(10, "100") }, data(20, "200"), 10_000);
    expect(next.items[0]).toMatchObject({ delta: 100, rate: 10 });
    expect(next.items[1]!.rate).toBeNull();
    expect(withRates({ takenAt: 0, data: data(500, "100") }, data(2, "900"), 10_000).items[0]!.rate).toBeNull();
    expect(withRates({ takenAt: 0, data: data(10, "100") }, data(20, "5"), 10_000).items[0]!.rate).toBeNull();
  });

  it("reads MariaDB variable metadata and classifies MySQL status", async () => {
    const run: QueryRunner = async (sql) => ({
      truncated: false,
      rows: sql.includes("SYSTEM_VARIABLES")
        ? [{ name: "max_connections", value: "151", default_value: "151", description: "d", type: "BIGINT", read_only: "NO" }]
        : [{ Variable_name: "Com_select", Value: "4" }, { Variable_name: "Threads_running", Value: "2" }, { Variable_name: "Uptime", Value: "9" }],
    });
    const info = { features: { mariadb: true }, versionNum: 110400 } as unknown as ServerInfo;
    expect((await collectVariables(run, info)).data[0]).toMatchObject({ defaultValue: "151", modifiable: true });
    const status = (await collectStatus(run)).data;
    expect(status.uptimeS).toBe(9);
    expect(status.items.map((item) => item.kind)).toEqual(["counter", "gauge", "gauge"]);
  });

  it("compares servers and flags differences, including missing names", () => {
    const column = (id: string, values: Record<string, string>) => ({ connectionId: id, server: id, items: new Map(Object.entries(values)) });
    const rows = compare([column("a", { x: "1", y: "2" }), column("b", { x: "1", y: "3", z: "4" })], (value) => value);
    expect(rows.map((row) => [row.name, row.differs])).toEqual([["x", false], ["y", true], ["z", true]]);
    expect(rows[2]!.cells).toEqual([null, "4"]);
  });
});

describe("export and preferences", () => {
  it("quotes CSV and defuses formulas", () => {
    expect(toCsv(["a", "b"], [['=cmd|"x"', null], [-5, "l1\nl2"]])).toBe('a,b\r\n"\'=cmd|""x""",\r\n-5,"l1\nl2"\r\n');
    expect(JSON.parse(toJson(["a"], [[null]]))).toEqual([{ a: null }]);
  });

  it("ignores malformed stored preferences", () => {
    expect(parsePreferences(null)).toEqual(DEFAULTS);
    expect(parsePreferences({ favorites: [1, "a"], profile: "turbo", custom: { processes: 0, status: "1" }, groups: [] })).toMatchObject({
      favorites: ["a"],
      profile: "balanced",
      custom: { processes: 1 },
      groups: {},
    });
  });

  it("breaks statements without touching quoted text", () => {
    expect(formatSql("SELECT a FROM t WHERE b = 'x from y'")).toBe("SELECT a\nFROM t\nWHERE b = 'x from y'");
  });
});

describe("limiter", () => {
  it("caps concurrency and drops work cancelled while queued", async () => {
    const limiter = new Limiter(2);
    let running = 0;
    let peak = 0;
    const task = async () => {
      peak = Math.max(peak, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
    };
    await Promise.all(Array.from({ length: 7 }, () => limiter.run(task)));
    expect(peak).toBe(2);
    const blocked = new Limiter(1);
    let stopped = false;
    const first = blocked.run(task);
    const second = blocked.run(task, () => stopped);
    stopped = true;
    await expect(second).rejects.toBeInstanceOf(Cancelled);
    await first;
    await blocked.run(task);
  });
});

describe("server monitor manager", () => {
  afterEach(() => vi.useRealTimers());

  const reply = (rows: Record<string, unknown>[]): QueryDataResult => ({
    dbType: "mysql", columns: Object.keys(rows[0] ?? {}).map((name) => ({ name })), rows: rows.map(Object.values), truncated: false, elapsedMs: 1,
  });

  function setup(handle: (request: QueryDataRequest) => Promise<QueryDataResult>) {
    const sent: QueryDataRequest[] = [];
    let latest: ServerEntry[] = [];
    const manager = new ServerMonitorManager({
      queryData: (request) => (sent.push(request), handle(request)),
      adapterFor,
      onChange: (entries) => (latest = entries),
      intervals: every(1),
    });
    return { manager, sent, entries: () => latest };
  }

  const connection = (id: string, dbType = "mysql") => ({ id, name: id, dbType });

  it("sends nothing for unsupported engines or before start", async () => {
    const { manager, sent } = setup(async () => reply([]));
    await manager.start([connection("r", "redis")]);
    expect(sent).toEqual([]);
    manager.dispose();
  });

  it("asks one unknown connection at a time and isolates a refusal", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const consent = new Promise<void>((resolve) => (release = resolve));
    const { manager, sent, entries } = setup(async (request) => {
      if (request.connectionId === "a") {
        await consent;
        throw new Error("Data access to this connection was denied");
      }
      throw new Error("Connection is not open");
    });
    const started = manager.start([connection("a"), connection("b")]);
    await vi.advanceTimersByTimeAsync(100);
    expect(sent.map((request) => request.connectionId)).toEqual(["a"]);
    release();
    await started;
    await vi.advanceTimersByTimeAsync(200);
    expect(entries().map((item) => item.state.error?.kind)).toEqual(["denied", "closed"]);
    const forA = sent.filter((request) => request.connectionId === "a").length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent.filter((request) => request.connectionId === "a").length).toBe(forA);
    manager.dispose();
  });

  it("stops querying a deselected server", async () => {
    vi.useFakeTimers();
    const { manager, sent } = setup(async () => Promise.reject(new Error("Connection is not open")));
    await manager.start([connection("a")]);
    await vi.advanceTimersByTimeAsync(200);
    manager.stop("a");
    const count = sent.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sent.length).toBe(count);
    manager.dispose();
  });
});

describe("a server that stops answering", () => {
  it.each(["mysql", "postgres"])("is a failed cycle for %s, not an empty server", async (engine) => {
    const run: QueryRunner = async () => Promise.reject(new Error("Server has gone away"));
    const info = { versionNum: 170000, unavailable: {}, features: {}, canReadAllStats: true } as unknown as ServerInfo;
    await expect(adapterFor(engine)!.sample(run, info, { includeLocks: false })).rejects.toThrow("gone away");
  });
});

describe("revoked access", () => {
  afterEach(() => vi.useRealTimers());

  it("discards what was read and stops asking", async () => {
    vi.useFakeTimers();
    let granted = true;
    let state!: MonitorState;
    let calls = 0;
    const run: QueryRunner = async (sql) => {
      calls += 1;
      if (!granted) throw new Error("PLUGIN_DATA_ACCESS_NOT_GRANTED: the user has not granted this plugin access");
      const rows = /pg_settings/.test(sql) ? [] : [{ version_num: 170000, version: "17.0", uptime_s: 1, pid: 1 }];
      return { rows, truncated: false };
    };
    const controller = new MonitorController(adapterFor("postgres")!, run, every(1), (next) => (state = next));
    controller.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(state.snapshot).not.toBeNull();
    granted = false;
    await vi.advanceTimersByTimeAsync(1_100);
    expect(state).toMatchObject({ snapshot: null, info: null, events: [], error: { kind: "denied" } });
    const before = calls;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(before);
    controller.dispose();
  });
});

describe("a server that does not answer", () => {
  afterEach(() => vi.useRealTimers());

  it("is reported as overdue while the cycle is still waiting", async () => {
    vi.useFakeTimers();
    let state!: MonitorState;
    const controller = new MonitorController(adapterFor("postgres")!, () => new Promise(() => {}), every(1), (next) => (state = next));
    controller.start();
    await vi.advanceTimersByTimeAsync(SLOW_CYCLE_MS - 100);
    expect(state.slow).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(state).toMatchObject({ slow: true, sampling: true, error: null });
    controller.dispose();
  });
});

describe("many servers", () => {
  afterEach(() => vi.useRealTimers());

  it("keeps DBX's concurrency cap, never overlaps a server and leaves nothing running", async () => {
    vi.useFakeTimers();
    let inFlight = 0;
    let peak = 0;
    let sent = 0;
    const perServer = new Map<string, number>();
    let overlapped = false;
    const manager = new ServerMonitorManager({
      queryData: async ({ connectionId }) => {
        sent += 1;
        peak = Math.max(peak, ++inFlight);
        const own = (perServer.get(connectionId) ?? 0) + 1;
        perServer.set(connectionId, own);
        overlapped ||= own > 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        perServer.set(connectionId, own - 1);
        return { columns: [], rows: [], truncated: false, dbType: "mysql", elapsedMs: 0 };
      },
      adapterFor,
      onChange: () => {},
      intervals: every(1),
    });
    const connections = Array.from({ length: 100 }, (_, index) => ({ id: `c${index}`, name: `c${index}`, dbType: index % 2 ? "mysql" : "postgres" }));
    // First admitted one at a time; restarted ones are admitted together.
    void manager.start(connections);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(perServer.size).toBe(100);
    manager.stopAll();
    await vi.advanceTimersByTimeAsync(100);
    void manager.start(connections);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(peak).toBe(4);
    expect(overlapped).toBe(false);
    manager.dispose();
    await vi.advanceTimersByTimeAsync(1_000);
    const after = sent;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toBe(after);
  });
});
