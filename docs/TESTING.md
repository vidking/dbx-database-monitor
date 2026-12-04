# Testing

## Automated

| Command | Checks |
| --- | --- |
| `npm run check` | Strict TypeScript and Svelte diagnostics |
| `npm test` | Unit tests |
| `npm run test:lab` | Adapter SQL against a real PostgreSQL (needs the lab) |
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
connection to `127.0.0.1:55432`, database `lab`, user `lab_monitor` or
`lab_limited`, password `lab_only_password`. On Linux, install `zenity` first.

Turning the unsigned-package switch off afterwards only blocks further manual
installs: the installed plugin kept working after a restart.

## Certification run, 2026-12-04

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

### Still unverified

- Windows, macOS, Flatpak and other DBX versions.
- Native Wayland and GPU rendering.
- Whether the server cancels a statement after the host timeout.
- PostgreSQL 12–16 inside DBX (covered only by `psql` and the SQL gate).
