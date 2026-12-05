# Regression log

Results of running an exact package inside DBX Desktop. A fix after a run
produces a new candidate, which is run again.

## 0.3.0 baseline, re-run (2026-12-04)

| | |
| --- | --- |
| Package SHA-256 | `19e2b2e4ee9593797ce37ac2b307c59b604f953243a5933c61afa85204c48927` |
| Source | commit `27d9ed6` |
| Host | DBX Desktop 0.6.77, Arch Linux (Omarchy), X11 through Xwayland, isolated profile |
| Servers | PostgreSQL 17.12 + standby, limited PostgreSQL user, MySQL 8.4.13 + replica, MariaDB 11.4.14 + replica, Percona Server 8.0.46 + replica, SQLite |

| Check | Result |
| --- | --- |
| Install over the previous version, grants kept | PASS |
| Ten connections monitored at once, one consent per new connection | PASS |
| Process list, blocking rows, detail panel, masked SQL | PASS |
| Copy cell and copy row (verified through the clipboard) | PASS |
| Pinned process stays on top; text and server filters | PASS |
| Servers, Health, Status comparison | PASS |
| Variables comparison | PASS for data, FAIL for usability (R-1) |
| Event timeline; CSV and JSON export, 94 events, no literal values | PASS |
| Detail: locks (row and metadata), InnoDB, query analytics, Event Scheduler | PASS |
| Replication on MySQL, MariaDB, Percona and PostgreSQL, both ends | PASS |
| Reconnection after the servers were recreated and reopened in DBX | PASS |
| Dark theme applied live; English and Spanish | PASS |
| Revocation: no statement on the server afterwards (30 s), its rows and events removed | PASS |
| Stop: 20 statements in 15 s while running, none in the 30 s after | PASS |

### Found

| Id | Where | Finding |
| --- | --- | --- |
| R-1 | Plugin | Variables comparison: columns grow to about 320 px, the name column scrolls away and the overlay scrollbar is invisible, so most servers look missing |
| R-2 | Plugin | A pinned session that is gone is only faded; nothing says so |
| R-3 | Plugin | PostgreSQL primary: the "Source" column shows the standby's address |
| R-4 | Plugin | Comparison family selector labels every non-MySQL dialect "PostgreSQL" (found by reading the code) |
| H-1 | DBX | Changing the interface language reloads the plugin view: monitoring stops and the selection is lost. Nothing is queried afterwards |
| H-2 | DBX | An open Plugin Center does not reload data access grants, not even with its refresh button; reopening the tab shows them |
| H-3 | DBX | Every plugin query is preceded by DBX's own session statements (`SET SESSION …`, `USE`, `SET NAMES`) on MySQL |
