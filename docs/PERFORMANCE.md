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
| none (50 connections open) | 3 min | 1.3 % (1.8) | 795 MB | 0.04 |
| 50 | 30 min | 29.3 % (36.5) | 889 MB | about 0.64 (see below) |
| none (100 connections open) | 3 min | 1.4 % (1.8) | 1058 MB | 0.05 |
| 100 | 15 min | 45.7 % (53.3) | 1071 MB | 0.66 (min 0.65) |

Sampling cycle as reported by the plugin, no failures or timeouts:

| Servers | p50 | worst server p95 | worst server p99 |
| --- | --- | --- | --- |
| 10 | 17 ms | 47 ms | 174 ms |
| 20 | 15 ms | 45 ms | 146 ms |
| 50 | 15 ms | 38 ms | 67 ms |
| 100 | 15 ms | 43 ms | 92 ms |

Percentiles cover each server's last 200 cycles.

The 30-minute run with 50 servers, in 5-minute windows:

| Minutes | 0–5 | 5–10 | 10–15 | 15–20 | 20–25 | 25–30 |
| --- | --- | --- | --- | --- | --- | --- |
| CPU mean | 30.5 % | 29.3 % | 28.6 % | 29.1 % | 28.8 % | 29.2 % |
| PSS mean (MB) | 847 | 842 | 901 | 1001 | 900 | 845 |

- 18 590 cycles, 55 127 statements, no failures and no timeouts; intervals
  between 4.5 and 5.5 s.
- PSS moves between 740 and 1090 MB and ends where it began: no sustained growth
  in this run.
- The workstation was suspended for 10 minutes (lid closed) at the start of the
  run. CPU and memory sampling does not count suspended time. Monitoring resumed
  on its own, with no failed cycle. The server-side rate was computed against
  wall-clock time and is not used: the figure given comes from the plugin's
  statement count over awake time, plus the measurement noise.

- With 100 servers: 20 558 cycles, 904 sessions listed, no failures and no
  timeouts. CPU was 45.8, 45.6 and 45.8 % and mean PSS 1063, 1070 and 1079 MB in
  the three 5-minute windows.

### Frozen servers

With 100 servers monitored, 5 were frozen with `docker pause` for 290 s — more
than the 4 query slots DBX gives a workbench.

| | Before | 20–120 s frozen | 130–290 s frozen |
| --- | --- | --- | --- |
| Statements/s per healthy server, mean of 20 (min) | 0.68 (0.67) | 0.65 (0.61) | 0.67 (0.65) |

- Healthy servers: no failure and no timeout; interval at most 5.5 s.
- Each frozen server: one timeout, then `Connection is not open` on the following
  attempts (6–7 failed cycles). Their last figures stayed on screen, marked as
  old, with the reason.
- **They do not recover by themselves.** After the timeout DBX no longer treats
  the connection as open, and a plugin cannot open connections. Unpausing the
  servers changed nothing for 430 s. After reconnecting one in DBX, monitoring
  resumed 4 s after returning to the monitor tab.

### Many connections to one server

50 connections pointing at a single server, 15 minutes, nothing else open.

| | 50 connections, one server | 50 independent servers |
| --- | --- | --- |
| CPU mean (p95) | 44.6 % (54.4) | 29.3 % (36.5) |
| PSS mean | 1105 MB | 889 MB |
| Rows listed | 3072 (the same sessions 50 times) | about 450 |
| Response text received | about 394 kB/s | about 9 kB/s |
| Statements/s the server receives | 31.2 | about 0.64 each |
| Cycle p50 / worst p95 / worst p99 | 21 / 56 / 104 ms | 15 / 38 / 67 ms |

No failure or timeout in 9800 cycles. DBX held 104 sessions on that server.

The monitor does not know that two connections reach the same server and reads
it once per connection. Select one connection per server.

### Comparison with 0.3.0, and a regression it found

Same session and conditions: 50 connections open, 10 or 50 of them monitored at
5 s, no spinner on screen. CPU mean / PSS mean.

| Build | idle | 10 servers (5 min) | 50 servers (15 min) |
| --- | --- | --- | --- |
| 0.3.0 | 1.35 % / 914 MB | 5.9 % / 895 MB | 18.7 % / 1039 MB |
| first 0.3.1 candidate `d5215194…` | 1.3 % / 795 MB | 11.3 % / 760 MB | 29.3 % / 889 MB |
| candidate `7a56b019…` | 2.9 % / 862 MB | 9.5 % / 1015 MB | **19.5 %** / 1022 MB |
| candidate `eeb69c1a…` | 3.0 % / 865 MB | **7.2 %** / 889 MB | **19.7 %** / 1223 MB (60 min) |

- The first candidate used about 60 % more CPU than 0.3.0 for the same
  statements. Staggered polling made each server's answer redraw the screen on
  its own. Samples are now gathered for up to 1 s before redrawing.
- At 10 servers the increase over idle is 4.2 points against 4.6 for 0.3.0; at 50
  it is 16.6 against 17.3 (build `7a56b019…`, whose gathering time at 50 servers
  is the same as in the next one).
- The other tables on this page were measured with the first candidate: their CPU
  figures are higher than current builds use. PSS is not comparable across runs
  with different numbers of open DBX tabs.
- A 0.3.0 run with a loading spinner left on screen read 29 % at idle and was
  discarded. Check the idle figure before trusting a campaign.

### SQL editor while monitoring

Candidate `eeb69c1a…`. Time from `Ctrl+Enter` in DBX's SQL editor until a lab
PostgreSQL server logs the statement, 40 runs per series, 1.7 s apart. It does
not include drawing the result.

| Series | seen | median | p95 | max |
| --- | --- | --- | --- | --- |
| no monitoring | 40/40 | 73 ms | 129 ms | 133 ms |
| 51 servers monitored in the bottom panel, run 1 | 40/40 | 76 ms | 145 ms | 151 ms |
| the same, run 2 | 40/40 | 75 ms | 131 ms | 150 ms |

No difference beyond the spread between runs.

### 60-minute session

Candidate `eeb69c1a…`, 50 PostgreSQL servers, Balanced, process list on screen,
no suspend or lid event.

- 36 667 cycles, 108 417 statements, 0 failures, 0 timeouts.
- Query latency p50 15 ms, p95 28 ms, worst p99 54 ms. Cycle interval 4.5–5.5 s.
- Server side: 0.656 transactions/s per server (min 0.653, max 0.660).
- CPU mean 19.7 %, p95 22.4 %. By 10-minute block: 19.7, 19.8, 19.8, 19.9, 19.4,
  19.5 %.
- PSS mean 1223 MB. By 10-minute block the mean was 1196, 1216, 1257, 1233, 1217,
  1221 MB, in a sawtooth between about 1065 and 1545 MB. First sample 1221 MB,
  last 1103 MB. No sustained growth. An SQL editor tab was also open.

### Repeated runs with the current candidate

Package `eeb69c1a4196ad94e1e82499c0477d22218936c0880fc6bd76783ff88be152f7`,
rebuilt byte for byte from commit `3ab466f`. Independent PostgreSQL servers,
Balanced, process list on screen, 300 s each, one run per row.

| servers | CPU mean | CPU p95 | PSS mean | transactions/s per server |
| --- | --- | --- | --- | --- |
| 5 | 5.3 % | 6.6 % | 1105 MB | 0.666 |
| 10 | 6.9 % | 8.0 % | 1074 MB | 0.660 |
| 20 | 10.6 % | 13.1 % | 1048 MB | 0.666 |

The two 10-server measurements of this package are 7.2 % and 6.9 %. 50 servers is
the 60-minute session above. 100 servers was only measured with the first
candidate. PSS here includes an open SQL editor tab and 50 open connections, so
it is higher than in the earlier tables at the same server count.

### Other runs

- A first 30-minute run with 50 servers was **discarded**: DBX exited after about
  17 minutes. No core dump and no out-of-memory record were found; the timing
  suggests it was closed from outside, which could not be confirmed.

Pending: MySQL-family servers and repeated runs.
