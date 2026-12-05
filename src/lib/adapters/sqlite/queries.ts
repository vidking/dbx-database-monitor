/** SQLite statements: pragma table functions, which only read. */
import { MONITOR_TAG } from "../postgres/queries.ts";

export const PRAGMAS = [
  "page_size", "page_count", "freelist_count", "journal_mode", "synchronous", "cache_size", "auto_vacuum",
  "locking_mode", "encoding", "foreign_keys", "user_version",
] as const;

export const identityQuery = () => `${MONITOR_TAG}
SELECT sqlite_version() AS version`;

export const pragmasQuery = () => `${MONITOR_TAG}
SELECT ${PRAGMAS.map((name) => `(SELECT * FROM pragma_${name}) AS ${name}`).join(",\n       ")}`;

export const compileOptionsQuery = () => `${MONITOR_TAG}
SELECT compile_options AS name FROM pragma_compile_options`;
