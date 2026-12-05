/**
 * CockroachDB. It offers sessions and settings through SQL; server metrics,
 * locks and replication are not exposed by a supported SQL interface.
 */
import { variable } from "../../monitor/catalog";
import { classifyError, list, section, UnsupportedServerError } from "../../monitor/errors";
import type { MonitorAdapter, Overview, QueryRunner, ServerInfo, Session, Snapshot, Variable } from "../../monitor/types";
import { toBool, toText } from "../../monitor/value";
import * as q from "./queries";

type Row = Record<string, unknown>;

export function parseServerInfo(row: Row | undefined): ServerInfo {
  const match = /CockroachDB.*?v(\d+)\.(\d+)\.(\d+)/.exec(toText(row?.version) ?? "");
  if (!row || !match) throw new UnsupportedServerError("The server did not report a CockroachDB version");
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return {
    versionNum: major * 10000 + minor * 100 + patch,
    version: `${major}.${minor}.${patch}`,
    database: toText(row.database_name) ?? "",
    user: toText(row.user_name) ?? "",
    // Without either privilege only the user's own sessions are listed.
    canReadAllStats: toBool(row.view_activity) === true || toBool(row.view_redacted) === true,
    vendor: "CockroachDB",
    unavailable: {},
    features: {},
  };
}

/** "2026-12-05 01:21:07.224599+00" and ISO forms, as milliseconds. */
export function parseTime(value: unknown): number | null {
  const text = toText(value);
  if (!text) return null;
  const at = Date.parse(text.replace(" ", "T").replace(/(\.\d{3})\d+/, "$1").replace(/([+-]\d{2})$/, "$1:00"));
  return Number.isNaN(at) ? null : at;
}

export function parseSession(row: Row, now: number | null): Session | null {
  const id = toText(row.session_id);
  if (!id) return null;
  const running = toText(row.active_queries) || null;
  const query = running ?? (toText(row.last_active_query) || null);
  const age = (since: unknown) => {
    const at = parseTime(since);
    return at === null || now === null ? null : Math.max(0, (now - at) / 1000);
  };
  const queryAgeS = running ? age(row.active_query_start) : null;
  return {
    pid: id,
    leaderPid: null,
    database: null,
    user: toText(row.user_name) || null,
    application: toText(row.application_name) || null,
    client: toText(row.client_address) || null,
    backendType: "client backend",
    state: running ? "active" : "idle",
    waitEventType: null,
    waitEvent: null,
    xactAgeS: null,
    queryAgeS,
    // The server does not say since when an idle session has been idle.
    stateAgeS: queryAgeS,
    backendAgeS: age(row.session_start),
    query,
    queryTruncated: false,
    restricted: false,
    blockedBy: [],
    isMonitor: running?.trim() === q.SESSIONS_STATEMENT,
  };
}

export function overviewOf(sessions: Session[], complete: boolean): Overview {
  const others = sessions.filter((session) => !session.isMonitor);
  const count = (state: string) => (complete ? others.filter((session) => session.state === state).length : null);
  return {
    uptimeS: null,
    maxConnections: null,
    reservedConnections: null,
    role: null,
    clientConnections: complete ? sessions.length : null,
    active: count("active"),
    idle: count("idle"),
    idleInTransaction: null,
    lockWaiting: null,
    restrictedSessions: null,
    values: {},
  };
}

export const cockroachAdapter: MonitorAdapter = {
  engine: "cockroach",
  visibilityHint: "needsViewActivity",
  dialect: "postgres",
  metrics: [],
  omitTabs: ["transactions", "locks", "waits"],
  notes: { variables: "variablesNoteSession" },
  extras: {
    variables: {
      intervalMs: 300_000,
      background: false,
      collect: async (run) => {
        const session = list(await run(q.sessionVariablesQuery(), q.VARIABLE_ROWS), (row): Variable | null => {
          const name = toText(row.variable);
          return name === null ? null : variable(name, toText(row.value), { description: toText(row.description) || null });
        });
        // Cluster settings need their own privilege; without it the list is just shorter.
        let cluster: { data: Variable[]; truncated: boolean } = { data: [], truncated: false };
        try {
          cluster = list(await run(q.clusterSettingsQuery(), q.VARIABLE_ROWS), (row) => {
            const name = toText(row.variable);
            return name === null
              ? null
              : variable(name, toText(row.value), { description: toText(row.description) || null, defaultValue: toText(row.default_value) });
          });
        } catch (error) {
          if (classifyError(error) !== "permission") throw error;
        }
        return { data: [...session.data, ...cluster.data], truncated: session.truncated || cluster.truncated };
      },
    },
  },

  async detect(run: QueryRunner) {
    return parseServerInfo((await run(q.identityQuery(), 1)).rows[0]);
  },

  async sample(run: QueryRunner, info: ServerInfo): Promise<Snapshot> {
    const sessions = await section(async () => {
      // The server's clock, so that ages do not depend on this machine's.
      const now = parseTime((await run(q.nowQuery(), 1)).rows[0]?.now);
      return list(await run(q.sessionsQuery(), q.MAX_SESSION_ROWS), (row) => parseSession(row, now));
    });
    if (!sessions.ok) throw new Error(sessions.error);
    const complete = info.canReadAllStats && !sessions.truncated;
    return {
      takenAt: Date.now(),
      overview: { ok: true, data: overviewOf(sessions.data, complete), truncated: false },
      sessions,
      locks: null,
    };
  },
};
