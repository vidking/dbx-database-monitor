import { describe, expect, it } from "vitest";
import { severityOf, type MonitorEvent } from "../src/lib/monitor/events";
import { EVENT_HEADER, eventRows, filterEvents, type EventFilter } from "../src/lib/monitor/timeline";

const event = (patch: Partial<MonitorEvent>): MonitorEvent => ({
  id: 1, type: "query_detected", evidence: "observed", at: 1000, since: null, pid: 1, user: "app", database: "lab",
  application: null, query: "SELECT 'secret'", blockedBy: [], ageS: 1, detail: null, server: "a", ...patch,
});
const ANY: EventFilter = { types: [], server: "", user: "", severity: "", search: "", hideOwnLogins: false };

describe("timeline", () => {
  const events = [
    event({}),
    event({ id: 2, type: "blocking_detected", server: "b", user: "etl", blockedBy: [7, 8] }),
    event({ id: 3, type: "session_started", ownAccount: true, user: "monitor", query: null }),
    event({ id: 4, type: "long_query" }),
  ];
  const ids = (filter: Partial<EventFilter>) => filterEvents(events, { ...ANY, ...filter }).map((item) => item.id);

  it("filters by server, user, type and severity together", () => {
    expect(ids({ server: "b" })).toEqual([2]);
    expect(ids({ user: "app" })).toEqual([1, 4]);
    expect(ids({ types: ["long_query"] })).toEqual([4]);
    expect(ids({ severity: "critical" })).toEqual([2]);
    expect(ids({ severity: "info", server: "a" })).toEqual([1, 3]);
    expect(ids({ hideOwnLogins: true })).toEqual([1, 2, 4]);
  });

  it("grades every kind of event", () => {
    expect([severityOf("deadlocks"), severityOf("slow_queries"), severityOf("query_gone")]).toEqual(["critical", "warning", "info"]);
  });

  it("exports masked SQL unless literals were revealed", () => {
    const [masked] = eventRows([events[0]!], "postgres", false);
    expect(masked).toHaveLength(EVENT_HEADER.length);
    expect(masked).not.toContain("SELECT 'secret'");
    expect(eventRows([events[0]!], "postgres", true)[0]).toContain("SELECT 'secret'");
    expect(eventRows([events[1]!], "postgres", false)[0]).toContain("7 8");
  });
});
