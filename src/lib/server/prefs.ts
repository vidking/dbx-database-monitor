/** Local preferences, kept with DBX's plugin storage. Never holds server data. */
export interface Preferences {
  favorites: string[];
  /** Monitoring groups of this plugin; DBX does not share its own. */
  groups: Record<string, string[]>;
  intervalS: number;
  hiddenColumns: string[];
  columnWidths: Record<string, number>;
  /** Connections DBX has already let through, to skip the one-at-a-time admission. */
  authorized: string[];
}

export const DEFAULTS: Preferences = {
  favorites: [],
  groups: {},
  intervalS: 5,
  hiddenColumns: ["session", "schema", "cpu"],
  columnWidths: {},
  authorized: [],
};

export const MIN_INTERVAL_S = 1;
export const MAX_INTERVAL_S = 3600;
export const clampInterval = (seconds: number) =>
  Number.isFinite(seconds) ? Math.min(MAX_INTERVAL_S, Math.max(MIN_INTERVAL_S, Math.round(seconds))) : DEFAULTS.intervalS;

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Stored data may come from another version, so every field is checked. */
export function parsePreferences(stored: unknown): Preferences {
  const value = record(stored);
  return {
    favorites: strings(value.favorites),
    groups: Object.fromEntries(Object.entries(record(value.groups)).map(([name, ids]) => [name, strings(ids)])),
    intervalS: typeof value.intervalS === "number" ? clampInterval(value.intervalS) : DEFAULTS.intervalS,
    hiddenColumns: Array.isArray(value.hiddenColumns) ? strings(value.hiddenColumns) : [...DEFAULTS.hiddenColumns],
    columnWidths: Object.fromEntries(Object.entries(record(value.columnWidths)).filter((entry): entry is [string, number] => typeof entry[1] === "number")),
    authorized: strings(value.authorized),
  };
}
