# Testing

## Automated

| Command | Checks |
| --- | --- |
| `npm run check` | Strict TypeScript and Svelte diagnostics |
| `npm test` | Unit tests |
| `npm run test:lab` | Adapter SQL against a real PostgreSQL (needs the lab) |
| `npm run test:lab:mysql` | Adapter SQL against MySQL, MariaDB or Percona |
| `lab/mysql/matrix.sh <images…>` | The above, and replication, for each image |
| `lab/gate/run.sh <dbx checkout>` | Every statement against DBX's SQL classifier |

```bash
docker compose -f lab/docker-compose.yml up -d --wait   # PG_VERSION=12 to change
lab/scenarios.sh                                         # long query, lock chain
npm run test:lab
docker compose -f lab/docker-compose.yml down -v
```

The lab test uses `psql`, not DBX drivers. A green run does **not** prove the
plugin works in DBX.

## Acceptance in DBX Desktop

Required before any feature is called done. Use the lab only, never production.

Setup: `npm ci && npm run package`; in DBX enable **Plugin Center → Allow
unsigned development packages**, install `dist/*.dbxp`, and create a PostgreSQL
connection to `127.0.0.1:55432` (PostgreSQL) or `53306` (`lab/mysql/up.sh`),
database `lab`, user `lab_monitor` or `lab_limited`, password
`lab_only_password`. On Linux, install `zenity` first.

Turning the unsigned-package switch off afterwards only blocks further manual
installs: the installed plugin kept working after a restart.

## 0.3.0 certification (2026-12-04)

| | |
| --- | --- |
| Package | `io.github.vidking.database-monitor-0.3.0-universal.dbxp` |
| SHA-256 | `19e2b2e4ee9593797ce37ac2b307c59b604f953243a5933c61afa85204c48927` |
| Host | DBX 0.6.77 on Arch Linux, WebKitGTK, private X server, synthetic input, isolated profile |

A short run. Verified inside DBX (on a build that differs from this package only
in Snowflake masking and the layout of the Health error table):

| Check | Observed |
| --- | --- |
| Upgrade 0.2.0 → 0.3.0 | Same plugin id; grants and a favorite kept |
| Eight connections at once | PostgreSQL 17.12 (two users), MySQL 8.4.13, MariaDB 11.4.14, Percona 8.0.46, SQL Server 16.0.4325, ClickHouse 25.8.33, SQLite 3.51.3 |
| Consent | New connections asked one at a time; authorised ones ran meanwhile |
| Sessionless and limited sources | SQLite and the unprivileged PostgreSQL user explained, `—` shown |
| Health view | Indicators and error counters per server |
| Stop monitoring | Sampling stopped |
| Cost, 8 servers at 5 s | 9.8 % of one core and 509 MiB PSS for the whole DBX process tree; 1.0 % CPU stopped (30 s samples, one run) |

Found there and fixed afterwards, not re-verified in DBX: the Health error table
overflowed its card.

Not verified in 0.3.0: Oracle, DuckDB, TiDB, CockroachDB, OceanBase and
Snowflake inside DBX; timeline export; 5/10/20/50 connection series, latency,
effective polling rate and query counts; copy row; English interface; SSH; TLS;
replication views against a real replica; multi-node Galera/XtraDB; native
Wayland; Flatpak; other DBX versions; Windows and macOS.

![Health view](evidence/server-monitor-health.png)

## 0.2.0 certification (2026-12-04)

| | |
| --- | --- |
| Package | `io.github.vidking.database-monitor-0.2.0-universal.dbxp` |
| SHA-256 | `abd01b0eb05c734754dccb8a6744aaf5d173ac847ca59af400826940ca64fad2` |
| Code | commit `246dcdc` (later commits change only tests and documentation) |
| Host | DBX 0.6.77 on Arch Linux, WebKitGTK, private X server, synthetic input |
| Servers | PostgreSQL 17.12, MySQL 8.4.13, MariaDB 11.4.14, Percona Server 8.0.46 (labs) |

DBX ran with its own profile; no existing connection or credential was involved.

### Verified inside DBX on this package

| Check | Observed |
| --- | --- |
| Install over a previous build | Existing grants kept; a revoked one is asked again |
| Four engines at once | One process list with PostgreSQL, MySQL, MariaDB and Percona |
| Consent | One dialog at a time; authorised servers keep running meanwhile |
| Revocation while monitoring | That server's rows discarded, error shown, others continue |
| Frozen server (`docker pause`) | "No answer" after 10 s, rows dimmed, others continue |
| Stop, deselect, auto-refresh off | Sampling stops; selection kept |
| Custom interval mode | Selectable (the value was left at 5 s) |
| Columns, resize, own group | Work |
| JSON export | Saved through DBX's dialog, SQL literals masked |
| Pinned session that ends | Kept and marked "no longer observed" |
| Variables and status comparison | Differences highlighted; rates per second |
| Server detail | PostgreSQL overview; MySQL overview, locks (record and metadata), InnoDB, analytics, scheduler, replication |
| Unprivileged PostgreSQL user | Warning and `—`, no invented values |
| Tab and bottom panel at once | Independent selections and sampling |
| Context menu, command palette | Open the monitor; the menu preselects without querying |
| Dark and light themes | Readable |
| Unsigned switch off, restart | Plugin keeps working |

### Verified inside DBX on earlier 0.2.0 builds, not repeated

Global opening from the toolbar with nothing selected and no queries; denial
isolated to one server; closed connection reported and recovered after reopening
it; pause; process details; copy cell; CSV export; search; server cards; merged
timeline; preferences surviving reinstall and restart.

### Verified outside DBX

| Check | Result |
| --- | --- |
| Adapter SQL, PostgreSQL 12, 14, 17, 18 | Pass |
| Adapter SQL and replication, MySQL 5.7, 8.0, 8.4, 9.7; MariaDB 10.6, 10.11, 11.4, 13.1; Percona Server 8.0, 8.4; XtraDB Cluster 8.0 (one node) | Pass |
| Read-only gate, DBX 0.6.77 classifier | Every statement accepted |
| 100 servers with a fake host (unit test) | At most 4 queries in flight, no overlap per server, nothing after closing |

On XtraDB Cluster, DDL runs in total order and aborts the transaction in its way,
so a metadata lock wait does not appear there.

### Not verified

- Windows, macOS, Flatpak, native Wayland, GPU rendering, other DBX versions.
- **Copy row** (the paste check was inconclusive) and the English interface on
  this version.
- More than five connections inside DBX; CPU and memory cost of 0.2.0.
- Servers over SSH tunnels or TLS; multi-node Galera; replication views inside
  DBX against a real replica.
- An unprivileged MySQL or MariaDB user inside DBX (covered by lab tests).
- Whether the server cancels a statement after the host timeout.

### Evidence

Lab screenshots: [process list](evidence/server-monitor-processes.png) ·
[variables](evidence/server-monitor-variables.png) ·
[status](evidence/server-monitor-status.png) ·
[ended pinned session](evidence/server-monitor-pinned-process.png) ·
[revoked access](evidence/server-monitor-revoked.png) ·
[MySQL locks](evidence/server-monitor-mysql-locks.png)

## Earlier run: 0.1.0, PostgreSQL, single connection (2026-12-04)

DBX 0.6.77 (`dbx-bin`, WebKitGTK) on Arch Linux, PostgreSQL 17 lab. DBX ran with
its own profile (`DBX_DATA_DIR`, `DBX_SECRET_KEY_FILE`) on a private X server,
driven by synthetic input, so no existing connection or credential was involved.
It was **not** run as a native Wayland window or on a GPU-rendered display.

The checks started on the build of commit `52acb66`. Defects found were fixed
and the plugin reinstalled; "Final" marks what was repeated on the final package.

Status: ☑ passed · ☐ not run · ✗ failed.

| # | Check | Status | Final | Observed |
| --- | --- | --- | --- | --- |
| 1 | `.dbxp` installs | ☑ | yes | Installed files match the package byte for byte |
| 2 | Connection context menu shows **Database Monitor** | ☑ | yes | |
| 3 | Consent dialog appears once; data loads after Allow | ☑ | | Needs `zenity` on Linux |
| 4 | Deny shows the stopped state and sends no more queries | ☑ | | Reopening the monitor asks again |
| 5 | Numbers, dates and booleans from the DBX driver render correctly | ☑ | yes | |
| 6 | Long query, idle transaction and blocking tree match `lab/scenarios.sh` | ☑ | yes | Two-level chain and 13 locks |
| 7 | `lab_limited` shows the visibility warning and `—`, not zeros | ☑ | yes | |
| 8 | Disconnect, then reconnect: monitoring recovers | ☑ | | After a timeout DBX stays closed until the user reopens it |
| 9 | Timeout (`docker compose pause postgres`) shows an error and backs off | ☑ | | |
| 10 | Switching connection never mixes data | ☑ | yes | |
| 11 | Two monitors at once work independently | ☑ | yes | |
| 12 | "Open in bottom panel" keeps monitoring while editing SQL | ☑ | yes | |
| 13 | Hidden tab pauses polling | ☑ | yes | 0 statements in 30 s |
| 14 | Closing the monitor stops polling | ☑ | yes | 0 statements in 40 s |
| 15 | Light and dark themes; English and Spanish | ☑ | | Changes apply live |
| 16 | Monitoring statements do not disturb the SQL editor | ☑ | yes | Editor query took 4 ms while polling |
| 17 | Windows, macOS and Flatpak installs | ☐ | | No such environment was available |

Pause sent 0 statements in 30 s on the final package. A cycle is two statements,
three on the Locks view.

### Event timeline

All ten event types appeared from real lab activity (short `psql` sessions, a
blocked update, an open read-only transaction and a paused container). This was
run before the last two display fixes, which did not touch event detection.

### Read-only and network

- 855 statements tagged by the monitor were logged (`log_statement=all`), all
  starting with `SELECT`; the monitoring roles ran no write or DDL.
- Schema, table contents, settings, roles and extensions matched the snapshot
  taken before testing.
- `lab/gate/run.sh` accepts every statement with DBX 0.6.77's classifier.
- The manifest asks for `host.data:read`, `host.connections:read` and
  `host.workbench`, nothing else. Without `host.network`, DBX's content policy
  blocks connections from the plugin frame; the bundle calls no network API.

### Cost

Measured on the isolated DBX processes, software rendering, so treat as
indicative. Percentages are of one core.

| State | CPU | WebKit web process (PSS) |
| --- | --- | --- |
| Freshly started, no monitor | 3.4 % | 427 MiB |
| One monitor tab sampling every 5 s | 1.9 % | 437 MiB |

The CPU difference is noise: sampling is not measurable above DBX idle here.
The SQL editor on screen alone used about 25 %.

### Found and fixed during the run

Host font not applied; native meter and selects; flat charts; wasted space in
the bottom panel; version and user vanishing after a lost connection; "Live"
shown before the first sample; unhelpful denial and closed-connection messages;
a duplicated error message; lock rows left unpainted by WebKitGTK.

### Evidence

Screenshots of the lab, taken during the run (intermediate builds except the
lock list): [consent](evidence/consent-dialog.png) ·
[denied](evidence/access-denied.png) · [overview](evidence/overview-dark.png) ·
[locks](evidence/locks.png) · [timeline](evidence/event-timeline.png) ·
[closed connection](evidence/connection-closed.png) ·
[limited user](evidence/limited-user-light.png) ·
[bottom panel, Spanish](evidence/dock-timeline-es.png)
