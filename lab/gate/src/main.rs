//! Feeds SQL files to the same checks DBX applies to `host.queryData`
//! (`crates/dbx-core/src/query/read_only_gate.rs`). The EXPLAIN ANALYZE check
//! is omitted because the plugin never sends EXPLAIN.

use dbx_sql_core::sql::split_sql_statements_for_database;
use dbx_sql_core::sql_risk::{classify_sql_risk_for_database, mcp_sql_has_forbidden_database_switch, SqlRisk};
use dbx_types::models::connection::DatabaseType;

fn allowed(sql: &str) -> bool {
    let db = DatabaseType::Postgres;
    split_sql_statements_for_database(sql, db).len() == 1
        && !mcp_sql_has_forbidden_database_switch(sql, db)
        && matches!(classify_sql_risk_for_database(sql, db), Ok(SqlRisk::ReadOnly))
}

fn main() {
    let mut failed = false;
    for control in ["DELETE FROM t", "SELECT pg_terminate_backend(1)", "SELECT 1; SELECT 2"] {
        if allowed(control) {
            println!("FAIL control was accepted: {control}");
            failed = true;
        }
    }
    for path in std::env::args().skip(1) {
        let sql = std::fs::read_to_string(&path).expect("readable SQL file");
        let ok = allowed(sql.trim());
        println!("{} {path}", if ok { "ok  " } else { "FAIL" });
        failed |= !ok;
    }
    std::process::exit(i32::from(failed));
}
