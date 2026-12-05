import { COLLECTORS, clampSeconds, PROFILE_IDS, type Intervals, type ProfileId } from "../monitor/schedule";

/**
 * Local preferences, kept with DBX's plugin storage. Never holds server data,
 * and nothing about permissions: whether a connection may be read is DBX's to say.
 */
export interface Preferences {
  favorites: string[];
  /** Monitoring groups of this plugin; DBX does not share its own. */
  groups: Record<string, string[]>;
  profile: ProfileId;
  /** Seconds per collector, used by the custom profile. */
  custom: Partial<Intervals>;
  hiddenColumns: string[];
  columnWidths: Record<string, number>;
}

export const DEFAULTS: Preferences = {
  favorites: [],
  groups: {},
  profile: "balanced",
  custom: {},
  hiddenColumns: ["session", "schema", "cpu"],
  columnWidths: {},
};

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/**
 * Keys older versions stored and nothing reads any more, among them the list of
 * authorised connections. They are removed on load, not left on disk.
 */
export const hasRetiredKeys = (stored: unknown) => ["authorized", "intervalS"].some((key) => key in record(stored));

/** Stored data may come from another version, so every field is checked. */
export function parsePreferences(stored: unknown): Preferences {
  const value = record(stored);
  const given = record(value.custom);
  const custom: Partial<Intervals> = {};
  for (const id of COLLECTORS) if (typeof given[id] === "number") custom[id] = clampSeconds(id, given[id]);
  let profile: ProfileId = PROFILE_IDS.includes(value.profile as ProfileId) ? (value.profile as ProfileId) : "balanced";
  // Up to 0.3.0 there was a single refresh interval; keep what the user chose.
  if (value.profile === undefined && typeof value.intervalS === "number" && value.intervalS !== 5) {
    profile = "custom";
    custom.processes = clampSeconds("processes", value.intervalS);
  }
  return {
    favorites: strings(value.favorites),
    groups: Object.fromEntries(Object.entries(record(value.groups)).map(([name, ids]) => [name, strings(ids)])),
    profile,
    custom,
    hiddenColumns: Array.isArray(value.hiddenColumns) ? strings(value.hiddenColumns) : [...DEFAULTS.hiddenColumns],
    columnWidths: Object.fromEntries(Object.entries(record(value.columnWidths)).filter((entry): entry is [string, number] => typeof entry[1] === "number")),
  };
}
