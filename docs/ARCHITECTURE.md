# Architecture

Frontend-only DBX plugin: Svelte 5 + strict TypeScript in a sandboxed iframe.
No sidecar, network access, credentials, drivers or external services.

```
components/server  ←  ServerMonitorManager  ──  Limiter (4 statements)
                         │ one per connection            │
components/        ←  MonitorController ← Poller         │
                         │                               ▼
                      MonitorAdapter  →  QueryRunner → DBX queryData
                      (postgres, mysql)          (read-only, user-consented)
```

| Path | Responsibility |
| --- | --- |
| `src/lib/host/` | Bridge types, context parsing, visibility detection |
| `src/lib/monitor/` | Engine-neutral domain: polling, rates, blocking tree, event timeline, filters, redaction |
| `src/lib/adapters/<engine>/` | SQL and row parsing for one engine |
| `src/lib/server/` | Several servers: manager, process identity, comparison, export, preferences |
| `src/lib/components/` | UI; `server/` is the global monitor |

## Adding an engine

Implement `MonitorAdapter` (`detect`, `sample`) and register it in
`adapters/registry.ts`. DBX `dbType` does not identify the server: MariaDB and
Percona arrive as `mysql`, so that adapter detects product and capabilities from
the server (version, available tables).

## Several servers

- **One controller per connection**, so errors, backoff and counters are
  independent.
- **One limiter** keeps within DBX's four concurrent queries per workbench.
- **Admission.** Each connection first runs `SELECT 1`. Connections not
  not yet let through in this session are admitted one at a time so consent dialogs do not pile up.
- **Identity.** A process is connection + id + user + client, with a start-time
  tolerance. Ids are reused and repeat across servers.
- **Overdue and refused.** After 10 s without an answer a server's rows are
  marked as old. Refused or revoked access discards its data.

## Decisions

- **Sequential statements.** Monitoring shares the connection pool the user's
  SQL editor uses, so each connection runs one statement at a time.
- **No overlap, backoff.** The next cycle is scheduled after the previous one
  ends; failures double the delay up to 60 s.
- **Pause when hidden** (IntersectionObserver + `visibilitychange`), stop on
  close, recreate everything on connection change.
- **Unavailable is not zero.** Unknown values are `null`, shown as `—` and drawn
  as gaps. Without `pg_read_all_stats`, state-based counts are withheld.
- **Per-section failure.** One unreadable view does not blank the others.
- **Only preferences persist**, through `host.storage`. No samples or SQL.
- **Events are derived, not captured.** See [EVENT_MONITOR.md](EVENT_MONITOR.md).
- **Bundled font.** The sandboxed frame does not receive DBX's web font, so the
  same family is inlined.
- **No nested scroll box for the lock list.** WebKitGTK left its rows unpainted.

## Security

- Only `SELECT` and `SHOW`; DBX enforces this independently. No terminate/cancel, DDL,
  DML, `SET`, or extension installation.
- The effective privileges are those of the connection's database user.
  Recommended: grant `pg_monitor`.
- SQL literals and comments are masked on screen by default. This is a display
  filter: the raw text still reaches the plugin's memory.
- Nothing is logged or sent anywhere. Stored: preferences only.
- Variables whose names suggest a secret are masked.
- CSV export neutralises spreadsheet formulas.
- `pg_blocking_pids()` briefly locks the lock manager, so it is evaluated only
  for sessions waiting on a lock.

## PostgreSQL coverage (12+)

| Feature | Source |
| --- | --- |
| Overview, uptime, utilization | `pg_stat_activity`, settings, functions |
| TPS, rollbacks, cache hit, rows, deadlocks | `pg_stat_database` deltas |
| Sessions, queries, transactions, processes | `pg_stat_activity` |
| Locks | `pg_locks` (`waitstart` on 14+) |
| Blocking tree | `pg_blocking_pids()` |
| Wait events | `pg_stat_activity`, active sessions only |

MySQL family sources: `information_schema` (processlist, InnoDB, events),
`performance_schema` (digests, metadata and data locks) and `SHOW GLOBAL
STATUS/VARIABLES`. Versions and capability differences:
[COMPATIBILITY.md](COMPATIBILITY.md).

## Limits

- **Polling is sampling, not event capture.** Statements that start and finish
  between samples are never seen. Navicat-style Event Monitor (a complete log of
  server events) is **not** provided; DBX's observation bus only covers activity
  inside DBX. The sampled timeline is not a substitute for it.
- Query text is bounded by the server's `track_activity_query_size` and cut at
  4000 characters.
- Sessions and locks are capped at 1000 rows per server; variables and status at
  2000. Per-server views render 500; the process list is virtualised.
- Relation names resolve only in the connected database.
- Whether the server cancels a statement after the host timeout is unverified.
