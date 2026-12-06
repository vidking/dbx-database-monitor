# Changelog

## 0.3.1 — unreleased

- Adaptive scheduler: each collector has its own frequency, with Lightweight,
  Balanced, Intensive and Custom profiles, limited concurrency, fair scheduling,
  jitter and backoff after timeouts.
- Stale data is marked, with the time of the last update.
- Diagnostics export: cycles, failures, timeouts and latency percentiles.
- Comparison view and replication peer column fixes; gone or stale pinned
  processes are labelled.
- Fix: replication and server threads (PostgreSQL walsender, idle MySQL-family
  appliers) no longer count as running or long-running queries.
- Samples are gathered before redrawing when several servers are monitored.
- Preferences kept by older versions, including the old list of authorised
  connections, are removed from storage.
- Truncated process list cells show their full text on hover.
- Fix: revoking or denying access to a server also discards its pinned
  processes, which kept a copy of the session and its SQL on screen.
- Health says why a server is not read: access denied, access revoked,
  connection closed, timed out, insufficient privileges, not supported, server
  unavailable or data not current, instead of "Not answering".
- A gone or stale pinned process is labelled in the State column; the label no
  longer hides the server name.

## 0.3.0 — unreleased

- New adapters: SQL Server, Oracle, ClickHouse, SQLite, DuckDB, TiDB,
  CockroachDB, OceanBase (MySQL mode) and an experimental, never-run Snowflake.
- Health view and per-connection diagnostics.
- Event timeline filters (server, user, type, severity) and CSV/JSON export.
- PostgreSQL statement statistics and replication; CPU time where exposed.
- `host.storage` no longer records which connections were authorised.
- Connection explorer polish.

## 0.2.0 — unreleased

- Global **Server Monitor**: several connections at once, opened from the
  toolbar, command palette or context menu.
- MySQL, MariaDB and Percona Server: sessions, transactions, locks, metadata
  locks, InnoDB, query analytics, scheduled events and replication.
- Consolidated process list with filters, columns, pinning, details and CSV/JSON
  export.
- Variables and status compared across servers, also for PostgreSQL.
- Merged event timeline.
- Connection explorer with favorites and own groups.
- Per-server isolation: slow, closed and denied servers are reported without
  stopping the rest; data is discarded when access is revoked.
- New permission `host.storage`, for preferences only.

## 0.1.0 — unreleased

- PostgreSQL 12+ monitoring: overview, sessions, active queries, transactions,
  processes, locks, blocking tree, wait events and activity charts.
- Connection context menu, workbench tab and bottom dock.
- English and Spanish interface.
- Event timeline derived from successive samples, marked observed or inferred.
