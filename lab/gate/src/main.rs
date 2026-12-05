//! Feeds SQL files to the same checks DBX applies to `host.queryData`
//! (`crates/dbx-core/src/query/read_only_gate.rs`). The EXPLAIN ANALYZE check
//! is omitted because the plugin never sends EXPLAIN.

use dbx_sql_core::sql::split_sql_statements_for_database;
use dbx_sql_core::sql_risk::{classify_sql_risk_for_database, mcp_sql_has_forbidden_database_switch, SqlRisk};
use dbx_types::models::connection::DatabaseType;

fn allowed(sql: &str, db: DatabaseType) -> bool {
    split_sql_statements_for_database(sql, db).len() == 1
        && !mcp_sql_has_forbidden_database_switch(sql, db)
        && matches!(classify_sql_risk_for_database(sql, db), Ok(SqlRisk::ReadOnly))
}

/// The file name prefix selects the DBX connection type; MariaDB and Percona
/// connections are "mysql" to DBX. Unprefixed files are PostgreSQL.
fn dialect(path: &str) -> DatabaseType {
    let name = std::path::Path::new(path).file_name().and_then(|name| name.to_str()).unwrap_or_default();
    match name.split('-').next().unwrap_or_default() {
        "mysql" => DatabaseType::Mysql,
        "clickhouse" => DatabaseType::ClickHouse,
        "snowflake" => DatabaseType::Snowflake,
        "sqlite" => DatabaseType::Sqlite,
        "duckdb" => DatabaseType::DuckDb,
        "oracle" => DatabaseType::Oracle,
        "sqlserver" => DatabaseType::SqlServer,
        _ => DatabaseType::Postgres,
    }
}

fn main() {
    let mut failed = false;
    for (db, control) in [
        (DatabaseType::Postgres, "DELETE FROM t"),
        (DatabaseType::Postgres, "SELECT pg_terminate_backend(1)"),
        (DatabaseType::Postgres, "SELECT 1; SELECT 2"),
        (DatabaseType::Mysql, "KILL 1"),
        (DatabaseType::Mysql, "SET GLOBAL event_scheduler = ON"),
        (DatabaseType::Mysql, "SELECT 1; SELECT 2"),
        (DatabaseType::ClickHouse, "KILL QUERY WHERE 1"),
        (DatabaseType::Snowflake, "SELECT SYSTEM$ABORT_TRANSACTION(1); SELECT 1"),
        (DatabaseType::Snowflake, "ALTER SESSION SET QUERY_TAG = 'x'"),
        (DatabaseType::Sqlite, "PRAGMA journal_mode = WAL"),
        (DatabaseType::DuckDb, "CHECKPOINT"),
        (DatabaseType::Oracle, "ALTER SYSTEM KILL SESSION '1,2'"),
        (DatabaseType::Oracle, "BEGIN DBMS_STATS.GATHER_DATABASE_STATS; END;"),
        (DatabaseType::SqlServer, "KILL 51"),
        (DatabaseType::SqlServer, "EXEC sp_configure 'max degree of parallelism', 1"),
        (DatabaseType::ClickHouse, "SYSTEM FLUSH LOGS"),
    ] {
        if allowed(control, db) {
            println!("FAIL control was accepted: {control}");
            failed = true;
        }
    }
    for path in std::env::args().skip(1) {
        let sql = std::fs::read_to_string(&path).expect("readable SQL file");
        let ok = allowed(sql.trim(), dialect(&path));
        println!("{} {path}", if ok { "ok  " } else { "FAIL" });
        failed |= !ok;
    }
    std::process::exit(i32::from(failed));
}
