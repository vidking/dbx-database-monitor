/**
 * SQLite is a file, not a server: it has no sessions, locks or counters to
 * list. What can be shown is the database file's layout and settings.
 */
import { statusItem, variable } from "../../monitor/catalog";
import { section, UnsupportedServerError } from "../../monitor/errors";
import type { MetricSpec, MonitorAdapter, Overview, QueryRunner, ServerInfo, Snapshot } from "../../monitor/types";
import { toNumber, toText } from "../../monitor/value";
import * as q from "./queries";

type Row = Record<string, unknown>;

export function parseServerInfo(row: Row | undefined): ServerInfo {
  const version = toText(row?.version);
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  if (!version || !match) throw new UnsupportedServerError("The database did not report a SQLite version");
  return {
    versionNum: Number(match[1]) * 10000 + Number(match[2]) * 100 + Number(match[3]),
    version,
    database: "main",
    user: "",
    canReadAllStats: true,
    vendor: "SQLite",
    unavailable: {},
    features: {},
  };
}

export const emptyOverview = (values: Overview["values"]): Overview => ({
  uptimeS: null,
  maxConnections: null,
  reservedConnections: null,
  role: null,
  clientConnections: null,
  active: null,
  idle: null,
  idleInTransaction: null,
  lockWaiting: null,
  restrictedSessions: null,
  values,
});

export function parseOverview(row: Row | undefined): Overview {
  if (!row) throw new Error("The database returned no pragma values");
  const size = toNumber(row.page_size);
  const pages = toNumber(row.page_count);
  const free = toNumber(row.freelist_count);
  return emptyOverview({
    databaseBytes: size === null || pages === null ? null : size * pages,
    freeBytes: size === null || free === null ? null : size * free,
    pages,
    freePages: free,
  });
}

const METRICS: MetricSpec[] = [
  { label: "databaseBytes", kind: "value", key: "databaseBytes", unit: "bytes" },
  { label: "freeBytes", kind: "value", key: "freeBytes", unit: "bytes" },
  { label: "pages", kind: "value", key: "pages" },
  { label: "freePages", kind: "value", key: "freePages" },
];

async function pragmas(run: QueryRunner): Promise<Row | undefined> {
  return (await run(q.pragmasQuery(), 1)).rows[0];
}

export const sqliteAdapter: MonitorAdapter = {
  engine: "sqlite",
  dialect: "sqlite",
  sessionless: true,
  metrics: METRICS,
  omitTabs: ["sessions", "processes", "queries", "transactions", "locks", "waits"],
  notes: { variables: "variablesNoteSession" },
  extras: {
    variables: {
      intervalMs: 300_000,
      background: false,
      collect: async (run) => {
        const row = (await pragmas(run)) ?? {};
        const options = await run(q.compileOptionsQuery(), 500);
        return {
          data: [
            ...q.PRAGMAS.map((name) => variable(name, toText(row[name]))),
            ...options.rows.map((option) => variable(`compile_option: ${toText(option.name)}`, "1")),
          ],
          truncated: options.truncated,
        };
      },
    },
    status: {
      intervalMs: 15_000,
      background: false,
      collect: async (run) => {
        const row = (await pragmas(run)) ?? {};
        const items = (["page_count", "freelist_count", "page_size"] as const).map((name) => statusItem(name, toText(row[name]), "gauge"));
        return { data: { uptimeS: null, items }, truncated: false };
      },
    },
  },

  async detect(run: QueryRunner) {
    return parseServerInfo((await run(q.identityQuery(), 1)).rows[0]);
  },

  async sample(run: QueryRunner): Promise<Snapshot> {
    const overview = await section(async () => ({ data: parseOverview(await pragmas(run)), truncated: false }));
    if (!overview.ok) throw new Error(overview.error);
    return { takenAt: Date.now(), overview, sessions: { ok: true, data: [], truncated: false }, locks: null };
  },
};
