import type { QueryRows, Section } from "./types";

export type ErrorKind = "denied" | "closed" | "timeout" | "permission" | "unsupported" | "other";

export const errorKeys = {
  denied: "errorDenied",
  closed: "errorClosed",
  timeout: "errorTimeout",
  permission: "errorPermission",
  unsupported: "errorUnsupported",
  other: "errorOther",
} as const satisfies Record<ErrorKind, string>;

/** The server was reached but is not one this plugin can monitor. */
export class UnsupportedServerError extends Error {
  override readonly name = "UnsupportedServerError";
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Maps host and server error text to the way the monitor should react. */
export function classifyError(error: unknown): ErrorKind {
  if (error instanceof UnsupportedServerError) return "unsupported";
  const message = errorMessage(error);
  // The user refused data access; the bridge remembers that for the session.
  if (/access to this connection was denied|PLUGIN_DATA_ACCESS_NOT_GRANTED/i.test(message)) return "denied";
  if (/connection is not open|connection config not found|connection (closed|reset|refused)|broken pipe/i.test(message)) return "closed";
  if (/timed? ?out|statement timeout|canceling statement|maximum statement execution time/i.test(message)) return "timeout";
  if (/permission denied|insufficient privilege|command denied to user|command denied to|access denied; you need|not enough privileges|ACCESS_DENIED\)|ORA-00942|ORA-01031|permission was denied|does not have permission|only users with [\w ,]+ privileges? are allowed/i.test(message)) return "permission";
  return "other";
}

/** Errors that make the rest of a sampling cycle pointless. */
export function isCycleFatal(error: unknown): boolean {
  const kind = classifyError(error);
  return kind === "denied" || kind === "closed" || kind === "timeout";
}

type Row = Record<string, unknown>;

/**
 * Loads one panel. Failures that doom the whole cycle propagate; anything else
 * is reported for this panel alone.
 */
export async function section<T>(load: () => Promise<{ data: T; truncated: boolean }>): Promise<Section<T>> {
  try {
    return { ok: true, ...(await load()) };
  } catch (error) {
    if (isCycleFatal(error)) throw error;
    return { ok: false, error: errorMessage(error), ...(classifyError(error) === "permission" ? { reason: "privileges" as const } : {}) };
  }
}

export const list = <T>(result: QueryRows, parse: (row: Row) => T | null) => ({
  data: result.rows.map(parse).filter((item): item is T => item !== null),
  truncated: result.truncated,
});
