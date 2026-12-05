/** DuckDB runs inside DBX: storage, memory and settings, but no sessions. */
import { statusItem, variable } from "../../monitor/catalog";
import { list, section, UnsupportedServerError } from "../../monitor/errors";
import type { MetricSpec, MonitorAdapter, Overview, QueryRunner, ServerInfo, Snapshot } from "../../monitor/types";
import { toNumber, toText } from "../../monitor/value";
import { emptyOverview } from "../sqlite/adapter";
import * as q from "./queries";

type Row = Record<string, unknown>;

export function parseServerInfo(row: Row | undefined): ServerInfo {
  const version = toText(row?.version)?.replace(/^v/, "");
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  if (!row || !version || !match) throw new UnsupportedServerError("The database did not report a DuckDB version");
  return {
    versionNum: Number(match[1]) * 10000 + Number(match[2]) * 100 + Number(match[3]),
    version,
    database: toText(row.database_name) ?? "",
    user: "",
    canReadAllStats: true,
    vendor: "DuckDB",
    unavailable: {},
    features: {},
  };
}

const total = (rows: Row[], key: string) => {
  const values = rows.map((row) => toNumber(row[key]));
  return values.length && values.every((value) => value !== null) ? values.reduce<number>((a, b) => a + b!, 0) : null;
};

/** Sizes of every attached database, in bytes. */
export function parseOverview(sizes: Row[], memory: Row[]): Overview {
  const bytes = (key: string) =>
    total(
      sizes.map((row) => ({ bytes: toNumber(row[key]) === null || toNumber(row.block_size) === null ? null : toNumber(row[key])! * toNumber(row.block_size)! })),
      "bytes",
    );
  return emptyOverview({
    databaseBytes: bytes("total_blocks"),
    freeBytes: bytes("free_blocks"),
    memoryUsed: total(memory, "memory_usage_bytes"),
    temporaryBytes: total(memory, "temporary_storage_bytes"),
  });
}

const METRICS: MetricSpec[] = [
  { label: "databaseBytes", kind: "value", key: "databaseBytes", unit: "bytes" },
  { label: "freeBytes", kind: "value", key: "freeBytes", unit: "bytes" },
  { label: "memoryUsed", kind: "value", key: "memoryUsed", unit: "bytes", chart: true },
  { label: "temporaryBytes", kind: "value", key: "temporaryBytes", unit: "bytes" },
];

export const duckdbAdapter: MonitorAdapter = {
  engine: "duckdb",
  dialect: "duckdb",
  sessionless: true,
  metrics: METRICS,
  omitTabs: ["sessions", "processes", "queries", "transactions", "locks", "waits"],
  notes: { variables: "variablesNoteSession" },
  extras: {
    variables: {
      intervalMs: 300_000,
      background: false,
      collect: async (run) =>
        list(await run(q.settingsQuery(), 2000), (row) => {
          const name = toText(row.name);
          return name === null ? null : variable(name, toText(row.value), { description: toText(row.description), type: toText(row.input_type) });
        }),
    },
    status: {
      intervalMs: 5_000,
      background: false,
      collect: async (run) => {
        const result = await run(q.memoryQuery(), 200);
        const items = result.rows.flatMap((row) => [
          statusItem(`memory_usage_bytes: ${toText(row.tag)}`, toText(row.memory_usage_bytes), "gauge"),
          statusItem(`temporary_storage_bytes: ${toText(row.tag)}`, toText(row.temporary_storage_bytes), "gauge"),
        ]);
        return { data: { uptimeS: null, items }, truncated: result.truncated };
      },
    },
  },

  async detect(run: QueryRunner) {
    return parseServerInfo((await run(q.identityQuery(), 1)).rows[0]);
  },

  async sample(run: QueryRunner): Promise<Snapshot> {
    const overview = await section(async () => {
      const sizes = await run(q.sizeQuery(), 100);
      const memory = await run(q.memoryQuery(), 200);
      return { data: parseOverview(sizes.rows, memory.rows), truncated: false };
    });
    if (!overview.ok) throw new Error(overview.error);
    return { takenAt: Date.now(), overview, sessions: { ok: true, data: [], truncated: false }, locks: null };
  },
};
