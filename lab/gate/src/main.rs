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

/// Files named `mysql-*.sql` are checked with the MySQL dialect, which DBX also
/// applies to MariaDB and Percona connections.
fn dialect(path: &str) -> DatabaseType {
    let name = std::path::Path::new(path).file_name().and_then(|name| name.to_str()).unwrap_or_default();
    if name.starts_with("mysql-") {
        DatabaseType::Mysql
    } else {
        DatabaseType::Postgres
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
