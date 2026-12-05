/**
 * Snowflake: experimental and unverified. Running queries, locks and session
 * parameters, as documented; nothing here has run against a real account.
 */
import { variable } from "../../monitor/catalog";
import { list, section, UnsupportedServerError } from "../../monitor/errors";
import type { Lock, MonitorAdapter, Overview, QueryRunner, ServerInfo, Session, Snapshot } from "../../monitor/types";
import { toNumber, toText } from "../../monitor/value";
import { MONITOR_TAG } from "../postgres/queries";
import { emptyOverview } from "../sqlite/adapter";
import * as q from "./queries";

type Row = Record<string, unknown>;

/** Querying may keep a warehouse running, so it is never polled quickly. */
export const SNOWFLAKE_MIN_INTERVAL_MS = 60_000;

const lower = (row: Row): Row => Object.fromEntries(Object.entries(row).map(([name, value]) => [name.toLowerCase(), value]));
const runLower = (run: QueryRunner): QueryRunner => async (sql, maxRows) => {
  const result = await run(sql, maxRows);
  return { ...result, rows: result.rows.map(lower) };
};

export function parseServerInfo(row: Row | undefined): ServerInfo {
  const version = toText(row?.version);
  const match = /^(\d+)\.(\d+)/.exec(version ?? "");
  if (!row || !version || !match) throw new UnsupportedServerError("The account did not report a Snowflake version");
  return {
    versionNum: Number(match[1]) * 10000 + Number(match[2]) * 100,
    version,
    database: toText(row.database_name) ?? "",
    user: toText(row.user_name) ?? "",
    // Other users' queries need MONITOR on warehouses; the server does not say which are hidden.
    canReadAllStats: true,
    vendor: "Snowflake (experimental)",
    unavailable: {},
    features: {},
  };
}

export function parseQuery(row: Row): Session | null {
  const id = toText(row.query_id);
  if (!id) return null;
  const status = toText(row.execution_status)?.toLowerCase() ?? null;
  const elapsed = toNumber(row.total_elapsed_time);
  const age = elapsed === null ? null : elapsed / 1000;
  const text = toText(row.query_text) || null;
  return {
    pid: id,
    leaderPid: null,
    database: toText(row.database_name),
    user: toText(row.user_name),
    application: toText(row.warehouse_name),
    client: null,
    backendType: "client backend",
    state: status === "running" ? "active" : status,
    waitEventType: status === "blocked" ? "Lock" : null,
    waitEvent: status === "blocked" ? "transaction lock" : null,
    xactAgeS: null,
    queryAgeS: age,
    stateAgeS: age,
    backendAgeS: null,
    query: text,
    queryTruncated: false,
    restricted: false,
    blockedBy: [],
    statementOnly: true,
    isMonitor: text?.includes(MONITOR_TAG) === true,
    command: toText(row.query_type),
  };
}

export function parseLock(row: Row): Lock {
  return {
    pid: toText(row.query_id),
    lockType: toText(row.type) ?? "",
    mode: "",
    granted: toText(row.status)?.toUpperCase() === "HOLDING",
    database: null,
    relation: toText(row.resource),
    transactionId: toText(row.transaction),
    waitAgeS: null,
  };
}

export function overviewOf(sessions: Session[] | null): Overview {
  const others = sessions?.filter((session) => !session.isMonitor) ?? null;
  return {
    ...emptyOverview({}),
    active: others ? others.filter((session) => session.state === "active").length : null,
    lockWaiting: others ? others.filter((session) => session.state === "blocked").length : null,
  };
}

export const snowflakeAdapter: MonitorAdapter = {
  engine: "snowflake",
  dialect: "snowflake",
  metrics: [],
  minIntervalMs: SNOWFLAKE_MIN_INTERVAL_MS,
  warning: "snowflakeWarning",
  omitTabs: ["sessions", "transactions"],
  notes: { variables: "variablesNoteSession" },
  extras: {
    variables: {
      intervalMs: 600_000,
      background: false,
      collect: async (run) =>
        list(await runLower(run)(q.parametersQuery(), q.VARIABLE_ROWS), (row) => {
          const name = toText(row.key);
          return name === null
            ? null
            : variable(name, toText(row.value), { defaultValue: toText(row.default), description: toText(row.description), type: toText(row.type) });
        }),
    },
  },

  async detect(run: QueryRunner) {
    return parseServerInfo((await runLower(run)(q.identityQuery(), 1)).rows[0]);
  },

  async sample(run: QueryRunner, _info: ServerInfo, options: { includeLocks: boolean }): Promise<Snapshot> {
    const read = runLower(run);
    const sessions = await section(async () => list(await read(q.runningQuery(), q.MAX_ROWS), parseQuery));
    const locks = options.includeLocks ? await section(async () => list(await read(q.locksQuery(), q.MAX_ROWS), parseLock)) : null;
    if (!sessions.ok) throw new Error(sessions.error);
    return {
      takenAt: Date.now(),
      overview: { ok: true, data: overviewOf(sessions.truncated ? null : sessions.data), truncated: false },
      sessions,
      locks,
    };
  },
};
