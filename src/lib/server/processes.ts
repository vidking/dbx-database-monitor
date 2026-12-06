import { compareIds } from "../monitor/ids";
/** The consolidated process list of every monitored server. */
import type { Session } from "../monitor/types";
import { durationOf } from "../monitor/views";
import type { ServerEntry } from "./manager";

export interface ProcessRow {
  /** Identifies a session: connection, id and the attributes that survive its life. */
  key: string;
  connectionId: string;
  server: string;
  engine: string;
  dialect: ServerEntry["adapter"]["dialect"];
  /** Estimated connection start, when the server reports the backend's age. */
  startedAt: number | null;
  session: Session;
  /** False when the server's last cycle failed or is overdue, so the row may be old. */
  fresh: boolean;
}

/** A process id alone is neither unique across servers nor over time. */
export const processKey = (connectionId: string, session: Session) =>
  [connectionId, session.pid, session.user ?? "", session.client ?? ""].join("\u0000");

const START_TOLERANCE_MS = 5_000;

export const sameProcess = (a: ProcessRow, b: ProcessRow) =>
  a.key === b.key && (a.startedAt === null || b.startedAt === null || Math.abs(a.startedAt - b.startedAt) <= START_TOLERANCE_MS);

export function processRows(entries: ServerEntry[]): ProcessRow[] {
  return entries.flatMap((entry) => {
    const { snapshot, info, error, slow } = entry.state;
    if (!snapshot?.sessions.ok) return [];
    return snapshot.sessions.data.map((session) => ({
      key: processKey(entry.connection.id, session),
      connectionId: entry.connection.id,
      server: entry.connection.name,
      engine: info?.vendor ?? entry.adapter.engine,
      dialect: entry.adapter.dialect,
      startedAt: session.backendAgeS === null ? null : snapshot.takenAt - session.backendAgeS * 1000,
      session,
      fresh: error === null && !slow,
    }));
  });
}

export interface Pin {
  row: ProcessRow;
  /** The session is missing from a complete, current list. It never comes back. */
  gone: boolean;
}

export function updatePins(pins: Pin[], rows: ProcessRow[], entries: ServerEntry[]): Pin[] {
  // A pin is a copy of a server's data: it goes when access is denied or revoked.
  const denied = new Set(entries.filter((entry) => entry.state.error?.kind === "denied").map((entry) => entry.connection.id));
  return pins.filter((pin) => !denied.has(pin.row.connectionId)).map((pin) => {
    if (pin.gone) return pin;
    const match = rows.find((row) => sameProcess(pin.row, row));
    if (match) return { row: match, gone: false };
    const state = entries.find((entry) => entry.connection.id === pin.row.connectionId)?.state;
    // A failed, truncated or stopped server says nothing about the session.
    const complete = state && !state.error && !state.slow && state.snapshot?.sessions.ok && !state.snapshot.sessions.truncated;
    if (complete) return { row: pin.row, gone: true };
    return pin.row.fresh ? { row: { ...pin.row, fresh: false }, gone: false } : pin;
  });
}

export type ColumnId =
  | "server" | "engine" | "pid" | "session" | "user" | "host" | "database" | "schema" | "command"
  | "duration" | "state" | "wait" | "cpu" | "blockedBy" | "transaction" | "application" | "query";

/** Null means the engine does not report the value. */
export function cell(row: ProcessRow, column: ColumnId): string | number | null {
  const s = row.session;
  switch (column) {
    case "server":
      return row.server;
    case "engine":
      return row.engine;
    // No supported engine adds a session id distinct from this one.
    case "pid":
    case "session":
      return s.pid;
    case "user":
      return s.user;
    case "host":
      return s.client;
    case "database":
      return s.database;
    // MySQL calls a database a schema; PostgreSQL does not expose another session's search path.
    case "schema":
      return row.dialect === "mysql" ? s.database : null;
    case "command":
      return s.command ?? s.backendType;
    case "duration":
      return durationOf(s);
    case "state":
      return s.state;
    case "wait":
      return s.waitEvent ? `${s.waitEventType}: ${s.waitEvent}` : null;
    case "cpu":
      return s.cpuS ?? null;
    case "blockedBy":
      return s.blockedBy.length ? s.blockedBy.join(", ") : null;
    case "transaction":
      return s.transaction?.state ?? (s.xactAgeS === null ? null : "open");
    case "application":
      return s.application;
    case "query":
      return s.query;
  }
}

export interface ProcessFilter {
  search: string;
  server: string;
  database: string;
  user: string;
  state: string;
  command: string;
  minDurationS: number;
  showMonitor: boolean;
}

export const NO_FILTER: ProcessFilter = { search: "", server: "", database: "", user: "", state: "", command: "", minDurationS: 0, showMonitor: false };

const SEARCHED: ColumnId[] = ["server", "engine", "pid", "user", "host", "database", "command", "state", "wait", "application", "query"];

export function selectProcesses(rows: ProcessRow[], filter: ProcessFilter, sort: { column: ColumnId; descending: boolean }): ProcessRow[] {
  const needle = filter.search.trim().toLowerCase();
  const equals = (row: ProcessRow, column: ColumnId, wanted: string) => wanted === "" || String(cell(row, column) ?? "") === wanted;
  const direction = sort.descending ? -1 : 1;
  const tie = (a: ProcessRow, b: ProcessRow) => a.server.localeCompare(b.server) || compareIds(a.session.pid, b.session.pid);
  return rows
    .filter(
      (row) =>
        (filter.showMonitor || !row.session.isMonitor) &&
        (filter.server === "" || row.connectionId === filter.server) &&
        equals(row, "database", filter.database) &&
        equals(row, "user", filter.user) &&
        equals(row, "state", filter.state) &&
        equals(row, "command", filter.command) &&
        (filter.minDurationS <= 0 || (durationOf(row.session) ?? -1) >= filter.minDurationS) &&
        (needle === "" || SEARCHED.some((column) => String(cell(row, column) ?? "").toLowerCase().includes(needle))),
    )
    .sort((a, b) => {
      const left = cell(a, sort.column);
      const right = cell(b, sort.column);
      if (left === null || right === null) return left === right ? tie(a, b) : left === null ? 1 : -1;
      const order = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right));
      return order === 0 ? tie(a, b) : order * direction;
    });
}

/** Distinct values of a column, for the filter lists. */
export const choices = (rows: ProcessRow[], column: ColumnId) =>
  [...new Set(rows.map((row) => cell(row, column)).filter((value) => value !== null).map(String))].sort((a, b) => a.localeCompare(b));
