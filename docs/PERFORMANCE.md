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

## Load campaigns: 0.3.1 candidate (partial)

**Not a certification.** One run per level, PostgreSQL only, candidate package
SHA-256 `d52151942eeac7df0acac1e88e91e3cfc8a6c7ce1fc1dc4b3626db44b86cbcd9`.

Setup: DBX Desktop 0.6.77 in an isolated profile, rendering to a virtual X
display, on a 12-thread, 31 GiB Linux workstation that was also in other use.
Each server is its own small PostgreSQL 17 container (`lab/perf/servers.sh`)
with three long-running sessions. Balanced profile, process list on screen.
CPU and memory are the whole DBX process tree (`lab/perf/sample.py`); CPU is a
share of one core. Statement rates come from each server's transaction counter
(`lab/perf/commits.sh`) and include about 0.04/s of measurement noise.

| Monitored servers | Duration | CPU mean (p95) | PSS mean | Statements/s per server |
| --- | --- | --- | --- | --- |
| none (10 connections open) | 3 min | 2.4 % (3.0) | 635 MB | 0.04 |
| 5 | 5 min | 7.5 % (10.1) | 643 MB | 0.67 |
| 10 | 5 min | 11.3 % (14.3) | 760 MB | 0.66 |
| 20 | 5 min | 18.5 % (22.0) | 806 MB | 0.66 |
| 50 | first 15 min of a 30 min run | about 34 % | about 840–870 MB | not valid |

Sampling cycle as reported by the plugin, no failures or timeouts:

| Servers | p50 | worst server p95 | worst server p99 |
| --- | --- | --- | --- |
| 10 | 17 ms | 47 ms | 174 ms |
| 20 | 15 ms | 45 ms | 146 ms |

- The 30-minute run with 50 servers is **incomplete**: DBX exited after about
  17 minutes. No core dump and no out-of-memory record were found; the timing
  suggests it was closed from outside, which could not be confirmed.
- Mean PSS over the three complete 5-minute windows was 844, 859 and 872 MB,
  with minima of 767, 784 and 760 MB. Too short to tell growth from garbage
  collection.

Pending: 50 servers sustained, 100 servers, several connections to one server,
a frozen server, recovery, SQL editor responsiveness, comparison with 0.3.0,
MySQL-family servers and repeated runs.
