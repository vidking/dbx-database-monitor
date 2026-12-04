import type { HostConnection } from "./dbx";

/** The connection a workbench instance monitors. */
export interface ConnectionTarget {
  connectionId: string;
  name: string;
  dbType: string;
  database: string;
}

export interface WorkbenchContext {
  target: ConnectionTarget | null;
  surface: "tab" | "dock" | "window";
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Reads the host context. The connection context menu sends
 * `{ id, dbType, name, database }`, the host may add `connectionId`, and the
 * dock command sends what the workbench passed to it. Opening from the Plugin
 * Center yields `{}`.
 */
export function parseContext(context: unknown): WorkbenchContext {
  const record = typeof context === "object" && context !== null ? (context as Record<string, unknown>) : {};
  const surface = record.surface === "dock" || record.surface === "window" ? record.surface : "tab";
  const connectionId = text(record.connectionId) || text(record.id);
  if (!connectionId) return { target: null, surface };
  return {
    surface,
    target: {
      connectionId,
      name: text(record.name),
      dbType: text(record.dbType).toLowerCase(),
      database: text(record.database),
    },
  };
}

export function targetFromConnection(connection: HostConnection): ConnectionTarget {
  return {
    connectionId: connection.id,
    name: connection.name,
    dbType: (connection.dbType ?? "").toLowerCase(),
    database: connection.database ?? "",
  };
}

/** Fills fields the context did not carry from the host connection list. */
export function enrichTarget(target: ConnectionTarget, connections: HostConnection[]): ConnectionTarget {
  const known = connections.find((connection) => connection.id === target.connectionId);
  if (!known) return target;
  const fallback = targetFromConnection(known);
  return {
    connectionId: target.connectionId,
    name: target.name || fallback.name,
    dbType: target.dbType || fallback.dbType,
    database: target.database || fallback.database,
  };
}
