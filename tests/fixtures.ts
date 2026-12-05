import { PROFILES, type Intervals } from "../src/lib/monitor/schedule";
import type { Overview, Session } from "../src/lib/monitor/types";

/** The balanced profile with the process list every `seconds`. */
export const every = (seconds: number): Intervals => ({ ...PROFILES.balanced, processes: seconds });

export function session(overrides: Partial<Session> & { pid: Session["pid"] }): Session {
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

export function overview(overrides: Partial<Overview> = {}): Overview {
  return {
    uptimeS: 100,
    maxConnections: 100,
    reservedConnections: null,
    role: "writable",
    clientConnections: 1,
    active: 0,
    idle: 1,
    idleInTransaction: 0,
    lockWaiting: 0,
    restrictedSessions: null,
    values: {},
    ...overrides,
  };
}
