# Event monitor

What "event monitoring" can honestly mean inside a DBX plugin, what is built,
and what the Host API does not allow. Checked against DBX 0.6.77.

## Seven things that get called "monitoring"

| Concept | Question it answers | Status in this plugin |
| --- | --- | --- |
| Server Activity Monitor | How loaded is the server? | Built: Overview (counters, rates, charts) |
| Live Session Monitor | Who is connected now? | Built: Sessions and Processes |
| Query Monitor | What is running now, and for how long? | Built: Active queries (point in time, not a query log) |
| Transaction Monitor | Which transactions are open or idle? | Built: Transactions |
| Lock Monitor | Who blocks whom? | Built: Locks and blocking tree, Wait events |
| Database Event Timeline | What changed while I was watching? | Built: Event timeline (sampled) |
| Scheduled Database Events | Which jobs run inside the database? | Built for MySQL and MariaDB (read only) |

PostgreSQL has no native scheduler. Jobs exist only through extensions such as
`pg_cron`; this plugin never installs extensions, and listing `pg_cron` jobs
where it is already present would be a separate feature. For MySQL and MariaDB
the Event Scheduler view lists `EVENT` objects the user may see.

The global monitor merges the timelines of all monitored servers and, by default,
hides logins of the monitoring account, which DBX's connection pool creates.

## The timeline

Each sample is compared with the previous good one.

| Event | Evidence | Rule |
| --- | --- | --- |
| Session first observed | observed | A client backend that was not in the previous sample |
| Session no longer observed | inferred | It is missing from a complete sample |
| Query detected | observed | An active statement that was not running before |
| Long-running query | observed | Its age passed the threshold; reported once |
| Query no longer observed | inferred | The statement is not running any more |
| Open transaction detected | observed | A transaction that is idle, or older than its current statement by more than 1 s |
| Blocking detected | observed | `pg_blocking_pids` named new blockers |
| Blocking resolved | inferred | The session has no blockers any more |
| Connection lost | observed | A sample failed after a successful one |
| Connection recovered | observed | The next successful sample |

"Observed" means a sample showed it. "Inferred" means something is absent. Each
row's tooltip gives the window between the two samples in which the change
happened.

### What it is not

- **Not an audit trail or query capture.** A statement that starts and ends
  between two samples never appears.
- **Not continuous.** Nothing is sampled while the monitor is paused, hidden or
  closed. After a long pause, the window in the tooltip is correspondingly long.
- **Not persistent.** Up to 500 events stay in memory, per open monitor. A tab
  and the bottom panel keep separate timelines. Closing a monitor discards its.
- **Not exact about identity.** Sessions are matched by PID and estimated start
  time, statements by estimated start time. A statement rerun within about 2 s
  can be merged with the previous one.
- **Limited by privileges.** Without `pg_read_all_stats`, other users' sessions
  have no query or blocking events.

The first sample, and the first after an outage, is a starting point: it reports
only long-running queries and blocking that already exist. A truncated or failed
session list never produces "no longer observed".

SQL text is masked unless "Show literal values" is on, and is cut at 500
characters.

## Can the Host API observe more?

DBX offers an observation bus (`host.observe:*` permissions) that pushes events
to a plugin UI. Reading the 0.6.77 source:

- It reports **what DBX itself does**: `query.started`, `query.finished` and
  `query.message` for statements DBX executes, and `connection.opened`,
  `open_failed`, `closed`, `liveness_lost` and `idle_closed` for DBX's own
  connections. The other categories cover AI activity, transfers and plugins.
- It does **not** see statements from applications, `psql` or other clients of
  the database server. It cannot replace sampling `pg_stat_activity`.
- The host forwards an event when the plugin's manifest holds the permission. I
  found no per-connection consent on that path, unlike `host.data:read`.

The plugin does **not** request these permissions. `host.observe:queries` would
hand it the SQL the user runs on every connection, far more than monitoring one
chosen server needs. `host.observe:connections` could sharpen "Connection lost"
and "recovered", which is not enough on its own to justify another permission.
This was not tested at run time.

Capturing every statement on the server needs server-side facilities
(`log_statement`, `auditing` extensions, `pg_stat_statements` for aggregates).
Changing server settings or installing extensions is outside a read-only
plugin, and there is no companion service to collect logs, by design.

## Possible upstream contributions

Drafts only. Nothing has been sent to the DBX project.

1. **Linux permission dialogs fail silently.** DBX builds `tauri-plugin-dialog`
   with `xdg-portal`, so message and confirm dialogs run `zenity`. Without it
   the dialog never appears and counts as "No": every plugin data-consent
   request is denied. The `deb` and `rpm` configuration names no such
   dependency. Proposal: depend on `zenity`, use a dialog that does not need it,
   or at least report that the dialog could not be shown.
2. **Per-connection scope for observations**, honouring the same grants as
   `host.data:read`, so a monitor could ask for the events of one connection.
3. **Connection state for plugins.** After a timeout DBX closes the connection
   and a plugin only learns "Connection is not open"; the sidebar can keep
   showing it as connected. A state query, or a way to ask DBX to reconnect with
   the user's consent, would help.
4. **Host fonts in plugin frames.** DBX passes `--font-sans` but not the font
   file it names, so each plugin has to bundle its own copy to match.
