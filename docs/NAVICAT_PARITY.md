# Navicat Server Monitor parity

The reference is the **Server Monitor tool inside Navicat Premium**, not the
separate Navicat Monitor product. Parity is functional: no Navicat code,
artwork or design is copied. Not affiliated with PremiumSoft.

## Reference

Navicat 17 manuals, "Server Monitor" section (read 2026-12-05):

- [Windows manual](https://www.navicat.com/manual/pdf_manual/en/navicat_17/win_manual/navicat_en.pdf#page=360), pages 359–360
- [macOS manual](https://www.navicat.com/manual/pdf_manual/en/navicat_17/mac_manual/navicat_mac_en.pdf#page=362)

The maintainer also pointed to a
[help article on stopping a process](https://help.navicat.com/hc/en-us/articles/217807908-How-to-stop-a-running-process)
and a [video](https://www.youtube.com/watch?v=7Nb9BZM_DKc); neither could be read
automatically, so nothing here rests on them. Navicat itself was not run.

What the manual states:

- Server types: MySQL, Oracle, PostgreSQL, SQL Server, MariaDB, MongoDB, Redis,
  Snowflake. The type is chosen first, then its servers.
- **Process List** of all selected servers; auto refresh with a set time;
  **On Top** keeps a chosen process *at the top of the grid* (not a window that
  stays above others); **End Process**.
- **Variables** (not SQL Server). Editable for MySQL, MariaDB, Oracle and Redis.
- **Status** (not SQL Server, not Snowflake).

Navicat Monitor, the separate agentless product with alerts and history, is a
different thing and is **not** the reference.

## Status values

**Done**: verified inside DBX ([TESTING](TESTING.md)). **Blocked**: DBX offers no
API for it; it is absent, not simulated. **Not built**: possible, not done.

## Reference features

| Navicat feature | Here | Engines | Status | Limits |
| --- | --- | --- | --- | --- |
| One monitor for several servers | Global Server Monitor workbench | All supported | Done | Connections must already be open in DBX |
| Choose servers from a checklist | Connection explorer with multi-selection, search, filters; engines can be mixed | All connections listed | Done | DBX's own folders are not exposed to plugins; groups are the monitor's own |
| Consolidated process list | Process list with a server column | Server engines with sessions | Done | Sampled, not streamed; per engine in [COMPATIBILITY](COMPATIBILITY.md) |
| End process | None | — | **Blocked** | The plugin API is read-only by design |
| Variables tab | Variables compared side by side, per family | All but CockroachDB status | Done | Reading only |
| Edit a variable | None | — | **Blocked** | Same reason |
| Status tab | Status with deltas and per-second rates | PostgreSQL, MySQL family | Done | PostgreSQL has no `SHOW STATUS`; totals of `pg_stat_database` are shown |
| On Top a process | Pin: the row stays at the top of the table | All supported | Done | |
| Auto refresh on/off | Toolbar switch | All supported | Done | |
| Set auto-refresh time | 1, 3, 5, 10, 15, 30, 60 s or custom | All supported | Done | A slow server stretches its own cycle |
| Oracle | Adapter | Oracle | Not verified inside DBX | Lab only |
| MongoDB | None | — | **Blocked** | See [COMPATIBILITY](COMPATIBILITY.md) |

## Beyond the reference

| Feature | Status |
| --- | --- |
| Mark pinned processes that are no longer observed | Done |
| Sort, search, filters, column choice and width | Done |
| CSV and JSON export through DBX's save dialog | Done |
| Copy cell | Done |
| Copy row | Built, not verified in DBX |
| Process details with formatted SQL, literals masked | Done |
| Blocking tree, lock list, metadata locks | Done |
| Event timeline merged across servers, built from samples | Done |
| InnoDB, query analytics, scheduled events, replication | Done on MySQL 8.4 inside DBX |
| Database Health summary and connection diagnostics | Done |
| CPU time per process | Built for SQL Server, Oracle and ClickHouse where exposed |
| Timeline filters and export | Built, not verified in DBX |

## Administrative actions

Cancel query, kill session and set variable are deliberately absent. DBX accepts
only read-only statements from plugins, and the monitor does not look for a way
around that. What an acceptable API would need is drafted in
[proposals](proposals/DBX_API.md).
