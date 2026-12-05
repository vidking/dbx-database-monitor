import type { QueryDataRequest, QueryDataResult } from "../host/dbx";
import type { MonitorAdapter, QueryRunner } from "../monitor/types";
import { clickhouseAdapter } from "./clickhouse/adapter";
import { duckdbAdapter } from "./duckdb/adapter";
import { mysqlAdapter } from "./mysql/adapter";
import { snowflakeAdapter } from "./snowflake/adapter";
import { sqliteAdapter } from "./sqlite/adapter";
import { sqlserverAdapter } from "./sqlserver/adapter";
import { oracleAdapter } from "./oracle/adapter";
import { postgresAdapter } from "./postgres/adapter";

export const QUERY_TIMEOUT_MS = 10_000;

/**
 * Adapters by DBX `dbType`. MariaDB and Percona connections are "mysql" to DBX;
 * the adapter identifies them from the server. Other MySQL-protocol products
 * have their own dbType in DBX and are not listed here.
 */
const ADAPTERS: Record<string, MonitorAdapter> = {
  postgres: postgresAdapter,
  mysql: mysqlAdapter,
  mariadb: mysqlAdapter,
  clickhouse: clickhouseAdapter,
  oracle: oracleAdapter,
  snowflake: snowflakeAdapter,
  sqlite: sqliteAdapter,
  duckdb: duckdbAdapter,
  sqlserver: sqlserverAdapter,
};

export function adapterFor(dbType: string): MonitorAdapter | null {
  return Object.hasOwn(ADAPTERS, dbType) ? ADAPTERS[dbType]! : null;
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
