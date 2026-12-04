import type { QueryDataRequest, QueryDataResult } from "../host/dbx";
import type { MonitorAdapter, QueryRunner } from "../monitor/types";
import { postgresAdapter } from "./postgres/adapter";

export const QUERY_TIMEOUT_MS = 10_000;

/** Adapters by DBX `dbType`. MySQL and MariaDB are planned, not implemented. */
export function adapterFor(dbType: string): MonitorAdapter | null {
  return dbType === "postgres" ? postgresAdapter : null;
}

/** Binds the host data API to one connection and keys rows by column name. */
export function createRunner(
  queryData: (request: QueryDataRequest) => Promise<QueryDataResult>,
  connectionId: string,
  database: string,
): QueryRunner {
  return async (sql, maxRows) => {
    const result = await queryData({
      connectionId,
      ...(database ? { database } : {}),
      sql,
      maxRows,
      timeoutMs: QUERY_TIMEOUT_MS,
    });
    return {
      truncated: result.truncated,
      rows: result.rows.map((row) => Object.fromEntries(result.columns.map((column, index) => [column.name, row[index]]))),
    };
  };
}
