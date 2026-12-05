/**
 * How often each kind of information is read. Everything runs inside the
 * process-list cycle of its server, so nothing can be read more often than the
 * process list itself. Transactions come with the process list; Database Health
 * is derived from what is already read and sends nothing of its own.
 */
export const COLLECTORS = ["processes", "locks", "status", "replication", "analytics", "variables", "scheduler"] as const;
export type CollectorId = (typeof COLLECTORS)[number];

/** Seconds per collector. Zero means once when first shown, then on request. */
export type Intervals = Record<CollectorId, number>;

export const PROFILES = {
  lightweight: { processes: 15, locks: 15, status: 30, replication: 60, analytics: 300, variables: 0, scheduler: 300 },
  balanced: { processes: 5, locks: 5, status: 10, replication: 15, analytics: 60, variables: 60, scheduler: 60 },
  intensive: { processes: 2, locks: 2, status: 5, replication: 10, analytics: 30, variables: 60, scheduler: 30 },
} as const satisfies Record<string, Intervals>;

export type ProfileId = keyof typeof PROFILES | "custom";
export const PROFILE_IDS: ProfileId[] = ["lightweight", "balanced", "intensive", "custom"];

export const LIMITS: Record<CollectorId, { min: number; manual: boolean }> = {
  processes: { min: 1, manual: false },
  locks: { min: 1, manual: false },
  status: { min: 2, manual: false },
  replication: { min: 5, manual: false },
  analytics: { min: 15, manual: true },
  variables: { min: 30, manual: true },
  scheduler: { min: 15, manual: true },
};
export const MAX_INTERVAL_S = 3600;

export function clampSeconds(id: CollectorId, seconds: number): number {
  if (!Number.isFinite(seconds)) return PROFILES.balanced[id];
  if (seconds <= 0 && LIMITS[id].manual) return 0;
  return Math.min(MAX_INTERVAL_S, Math.max(LIMITS[id].min, Math.round(seconds)));
}

export function resolveIntervals(profile: ProfileId, custom: Partial<Intervals> = {}): Intervals {
  if (profile !== "custom") return { ...PROFILES[profile] };
  return Object.fromEntries(COLLECTORS.map((id) => [id, clampSeconds(id, custom[id] ?? PROFILES.balanced[id])])) as Intervals;
}

/** A timer that fires a little early must not push a collector to the next cycle. */
const SLACK_MS = 500;

export function isDue(lastAt: number | null, seconds: number, now: number): boolean {
  if (lastAt === null) return true;
  return seconds > 0 && now - lastAt >= seconds * 1000 - SLACK_MS;
}

/** Data this old is no longer shown as current. */
export function isStale(takenAt: number | null, intervals: Intervals, now: number): boolean {
  return takenAt !== null && now - takenAt > Math.max(15, intervals.processes * 3) * 1000;
}

/**
 * Pause after a timed-out statement. DBX does not cancel it on MySQL-family
 * servers, so asking again soon would pile statements up.
 */
export const TIMEOUT_COOLDOWN_MS = 30_000;
export const MAX_COOLDOWN_MS = 300_000;
export const cooldownMs = (timeouts: number) => Math.min(MAX_COOLDOWN_MS, TIMEOUT_COOLDOWN_MS * 2 ** Math.max(0, timeouts - 1));
