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

## 0.3.1 candidate (2026-12-05)

| | |
| --- | --- |
| Package SHA-256 | `f1bf6f922ce0a6fc4514a9f8b7bc8b8feeec0e538988f9e46b229aa1e4891911` |
| Host | DBX Desktop 0.6.77, Arch Linux (Omarchy), private Xwayland on a virtual output, new isolated profile |
| Servers | PostgreSQL 17.12 + standby, limited PostgreSQL user, MySQL 8.4.13 + replica, MariaDB 11.4.14 + replica |

The run started on `7df6a6be…` (commit `d913baa`) and its findings produced
three newer packages. Each row names the package it was observed on; only the
rows marked "final" ran on the SHA above.

| Check | Package | Result |
| --- | --- | --- |
| Install over 0.3.0: seven grants and a favorite kept | `7df6a6be…` | PASS |
| Retired keys (`authorized`, `intervalS`, written by hand into storage) removed; 10 s kept as a custom profile | `7df6a6be…` | PASS |
| Replication and server threads not counted as running or long-running (0.3.0 flagged the walsender in the same setup) | `7df6a6be…`, final | PASS |
| Full text of a cut cell on hover | `7df6a6be…` | PASS |
| R-1 comparison columns fit and the name column stays | `7df6a6be…`, final | PASS |
| R-3 primary shows "Other end", not "Source" | `7df6a6be…` | PASS |
| R-4 selector names the MySQL family (PostgreSQL option not reopened) | `7df6a6be…`, final | PASS |
| R-2 gone pinned session says "no longer observed" | final | PASS, also when it ended while another view was open |
| Servers, Health, event timeline | final | PASS |
| Revocation: pinned rows of that server discarded, others kept, no statement afterwards (20 s) | final | PASS |
| Monitor open and not started: no monitor statement (20 s) | `c8c593be…` | PASS |
| Running: 14 tagged statements in 20 s; stopped: none in 30 s | final | PASS |
| Tagged statements in the PostgreSQL log are all `SELECT` | final | PASS |
| Installed files identical to the package | all four | PASS |

### Found

| Id | Where | Finding | State |
| --- | --- | --- | --- |
| R-5 | Plugin | The R-2 label was cut and hid the server name | Fixed, re-run |
| R-6 | Plugin | Revoking access left that server's pinned processes, with their SQL, on screen | Fixed, re-run |
| R-7 | Plugin | Health says "Not answering" for a server whose access was revoked | Open |

Not repeated for 0.3.1 in this run: Percona, SQLite, exports, copy row, detail
tabs other than overview and replication, themes, English/Spanish switch, bottom
panel, load campaigns. MySQL-family load campaigns have never been run.
