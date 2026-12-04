export type ErrorKind = "denied" | "closed" | "timeout" | "permission" | "other";

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Maps host and server error text to the way the monitor should react. */
export function classifyError(error: unknown): ErrorKind {
  const message = errorMessage(error);
  // The user refused data access; the bridge remembers that for the session.
  if (/access to this connection was denied|PLUGIN_DATA_ACCESS_NOT_GRANTED/i.test(message)) return "denied";
  if (/connection is not open|connection config not found|connection (closed|reset|refused)|broken pipe/i.test(message)) return "closed";
  if (/timed? ?out|statement timeout|canceling statement/i.test(message)) return "timeout";
  if (/permission denied|insufficient privilege/i.test(message)) return "permission";
  return "other";
}

/** Errors that make the rest of a sampling cycle pointless. */
export function isCycleFatal(error: unknown): boolean {
  const kind = classifyError(error);
  return kind === "denied" || kind === "closed" || kind === "timeout";
}
