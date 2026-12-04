import type { Counters, Session } from "../src/lib/monitor/types";

export function session(overrides: Partial<Session> & { pid: number }): Session {
  return {
    leaderPid: null,
    database: "app",
    user: "app",
    application: null,
    client: null,
    backendType: "client backend",
    state: "active",
    waitEventType: null,
    waitEvent: null,
    xactAgeS: null,
    queryAgeS: null,
    stateAgeS: null,
    backendAgeS: null,
    query: "select 1",
    queryTruncated: false,
    restricted: false,
    blockedBy: [],
    isMonitor: false,
    ...overrides,
  };
}

export function counters(overrides: Partial<Counters> = {}): Counters {
  return { commits: 0, rollbacks: 0, blocksRead: 0, blocksHit: 0, rowsReturned: 0, rowsWritten: 0, deadlocks: 0, tempBytes: 0, ...overrides };
}
