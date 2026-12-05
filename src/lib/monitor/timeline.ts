/** Filtering and tabular form of the timeline. */
import { redactSql } from "./redact";
import { severityOf, type EventType, type MonitorEvent, type Severity } from "./events";
import type { Dialect } from "./types";

export interface EventFilter {
  /** Empty means any. */
  types: EventType[];
  server: string;
  user: string;
  severity: Severity | "";
  search: string;
  /** Drops logins and logouts of the monitoring account (DBX's connection pool). */
  hideOwnLogins: boolean;
}

export const filterEvents = (events: MonitorEvent[], filter: EventFilter): MonitorEvent[] => {
  const needle = filter.search.trim().toLowerCase();
  return events.filter(
    (event) =>
      (filter.types.length === 0 || filter.types.includes(event.type)) &&
      (!filter.server || event.server === filter.server) &&
      (!filter.user || event.user === filter.user) &&
      (!filter.severity || severityOf(event.type) === filter.severity) &&
      !(filter.hideOwnLogins && event.ownAccount && (event.type === "session_started" || event.type === "session_gone")) &&
      (!needle ||
        [event.server ?? null, event.pid, event.user, event.database, event.application, event.query, event.detail].some(
          (value) => value !== null && String(value).toLowerCase().includes(needle),
        )),
  );
};

export const EVENT_HEADER = ["time", "after", "server", "event", "severity", "evidence", "pid", "user", "database", "application", "age_s", "detail", "blocked_by", "query"];

/** SQL is masked unless the user chose to see literals. */
export const eventRows = (events: MonitorEvent[], dialect: Dialect, revealSql: boolean) =>
  events.map((event) => [
    new Date(event.at).toISOString(),
    event.since === null ? null : new Date(event.since).toISOString(),
    event.server ?? null,
    event.type,
    severityOf(event.type),
    event.evidence,
    event.pid,
    event.user,
    event.database,
    event.application,
    event.ageS,
    event.detail,
    event.blockedBy.join(" ") || null,
    event.query === null ? null : revealSql ? event.query : redactSql(event.query, event.dialect ?? dialect),
  ]);
