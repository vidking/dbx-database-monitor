# Performance

## What a query timeout does in DBX 0.6.77

Observed with `lab/probe/`, a lab-only plugin, in an isolated DBX Desktop
(2026-12-04). Each query had `timeoutMs: 2000` and would have run for much
longer. The server side was watched through its process list and logs.

| Server | Plugin receives | Statement on the server |
| --- | --- | --- |
| PostgreSQL 17.12 | error at 2 s | **cancelled** at 2 s (`canceling statement due to user request`), sleep and CPU work alike |
| MySQL 8.4.13 | error at 2 s | CPU work **kept running**, about 67 s in total; `SLEEP` ended about 2 s later |
| MariaDB 11.4.14 | error at 2 s | CPU work **kept running**, about 33 s; `SLEEP` ended about 2 s later |
| Percona Server 8.0.46 | error at 2 s | CPU work **kept running**, about 61 s; `SLEEP` ended about 2 s later |

No `KILL` appears in the MySQL-family logs. `SLEEP` ends early only because it
notices that the client went away. After a timeout DBX also drops pooled
connections: the next plugin query runs in another server session.

Consequences for the monitor:

- A timeout on a MySQL-family server must not be followed by an immediate retry:
  the earlier statement may still be running, and retries would pile up.
- The monitor never issues `KILL`, so backing off is the only protection.

Reproduce: `npx dbx-plugin package lab/probe`, install it in an isolated DBX
with connections to the lab, run `lab/probe/watch.sh` and press *Run probe*.
