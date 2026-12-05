/** DuckDB statements: built-in table functions that only read. */
import { MONITOR_TAG } from "../postgres/queries.ts";

export const identityQuery = () => `${MONITOR_TAG}
SELECT version() AS version, current_database() AS database_name`;

export const sizeQuery = () => `${MONITOR_TAG}
SELECT database_name, block_size, total_blocks, used_blocks, free_blocks FROM pragma_database_size()`;

export const memoryQuery = () => `${MONITOR_TAG}
SELECT tag, memory_usage_bytes, temporary_storage_bytes FROM duckdb_memory() ORDER BY tag`;

export const settingsQuery = () => `${MONITOR_TAG}
SELECT name, value, description, input_type FROM duckdb_settings() ORDER BY name`;
