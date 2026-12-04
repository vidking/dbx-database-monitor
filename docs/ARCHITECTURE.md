# Architecture

Frontend-only DBX plugin: Svelte 5 + strict TypeScript in a sandboxed iframe.
No sidecar, network access, credentials, drivers or external services.

```
DBX host ── queryData (read-only, user-consented) ──┐
                                                     │
 components/  ←  MonitorController  ←  Poller        │
                        │                            │
                 MonitorAdapter (postgres)  →  QueryRunner
```

| Path | Responsibility |
| --- | --- |
| `src/lib/host/` | Bridge types, context parsing, visibility detection |
| `src/lib/monitor/` | Engine-neutral domain: polling, rates, blocking tree, event timeline, filters, redaction |
| `src/lib/adapters/<engine>/` | SQL and row parsing for one engine |
| `src/lib/components/` | UI |

## Adding an engine

Implement `MonitorAdapter` (`detect`, `sample`) and register it in
`adapters/registry.ts`. MySQL and MariaDB must be **separate adapters** that
detect capabilities from the server (`SELECT VERSION()`, available tables); DBX
`dbType` alone must not be assumed to distinguish them.

## Decisions

- **Sequential statements.** Monitoring shares the connection pool the user's
  SQL editor uses, so one statement runs at a time. A cycle sends two
  statements, three while the Locks view is open.
- **No overlap, backoff.** The next cycle is scheduled after the previous one
  ends; failures double the delay up to 60 s.
- **Pause when hidden** (IntersectionObserver + `visibilitychange`), stop on
  close, recreate everything on connection change.
- **Unavailable is not zero.** Unknown values are `null`, shown as `—` and drawn
  as gaps. Without `pg_read_all_stats`, state-based counts are withheld.
- **Per-section failure.** One unreadable view does not blank the others.
- **No persisted settings**, which avoids `host.storage`.
- **Events are derived, not captured.** See [EVENT_MONITOR.md](EVENT_MONITOR.md).
- **Bundled font.** The sandboxed frame does not receive DBX's web font, so the
  same family is inlined.
- **No nested scroll box for the lock list.** WebKitGTK left its rows unpainted.

## Security

- Only `SELECT`s; DBX enforces this independently. No terminate/cancel, DDL,
  DML, `SET`, or extension installation.
- The effective privileges are those of the connection's database user.
  Recommended: grant `pg_monitor`.
- SQL literals and comments are masked on screen by default. This is a display
  filter: the raw text still reaches the plugin's memory.
- Nothing is stored, logged, or sent anywhere.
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

## Limits

- **Polling is sampling, not event capture.** Statements that start and finish
  between samples are never seen. Navicat-style Event Monitor (a complete log of
  server events) is **not** provided; DBX's observation bus only covers activity
  inside DBX. The sampled timeline is not a substitute for it.
- Query text is bounded by the server's `track_activity_query_size` and cut at
  4000 characters.
- Sessions and locks are capped at 1000 rows; the UI renders 500.
- Relation names resolve only in the connected database.
- Whether the server cancels a statement after the host timeout is unverified.
