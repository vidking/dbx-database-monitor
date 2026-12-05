import type { SessionId } from "./types";

/** Numeric ids in numeric order, text ids alphabetically. */
export const compareIds = (a: SessionId, b: SessionId): number =>
  typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
