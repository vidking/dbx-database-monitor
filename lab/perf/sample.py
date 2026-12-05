#!/usr/bin/env python3
"""Samples CPU, PSS and RSS of one DBX instance's whole process tree (Linux).

    sample.py <DBX_DATA_DIR> <seconds> <out.csv> [interval]

Only processes started with that DBX_DATA_DIR, and their descendants, are read,
so another DBX running on the same machine is never counted. CPU is the share
of one core. PSS divides shared memory between its users; RSS counts it in full
for every process, so the RSS total overstates the real footprint.
"""
import csv
import os
import sys
import time

data, seconds, out = os.path.realpath(sys.argv[1]), float(sys.argv[2]), sys.argv[3]
interval = float(sys.argv[4]) if len(sys.argv) > 4 else 5.0
MARK = f"DBX_DATA_DIR={data}".encode()
TICKS = os.sysconf("SC_CLK_TCK")


def read(path):
    try:
        with open(path, "rb") as handle:
            return handle.read()
    except OSError:
        return b""


def processes():
    table = {}
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        stat = read(f"/proc/{entry}/stat")
        if not stat:
            continue
        fields = stat[stat.rindex(b")") + 2 :].split()
        # ppid, utime + stime, start time
        table[int(entry)] = (int(fields[1]), int(fields[11]) + int(fields[12]), int(fields[19]))
    return table


def tree(table):
    members = {pid for pid in table if MARK in read(f"/proc/{pid}/environ").split(b"\0")}
    while True:
        more = {pid for pid, (ppid, _, _) in table.items() if ppid in members} - members
        if not more:
            return members
        members |= more


def memory(pid):
    values = {}
    for line in read(f"/proc/{pid}/smaps_rollup").split(b"\n"):
        parts = line.split()
        if parts and parts[0] in (b"Pss:", b"Rss:"):
            values[parts[0]] = int(parts[1])
    return values.get(b"Pss:", 0), values.get(b"Rss:", 0)


def snapshot():
    table = processes()
    return time.monotonic(), {(pid, table[pid][2]): table[pid][1] for pid in tree(table)}


before_at, before = snapshot()
if not before:
    sys.exit("No process found for that data directory")
end = before_at + seconds
rows = []
died = False
while time.monotonic() < end:
    time.sleep(interval)
    now, current = snapshot()
    # A run with a vanished instance is not a measurement: never average zeros in.
    if not any(MARK in read(f"/proc/{pid}/environ").split(b"\0") for pid, _ in current):
        died = True
        break
    # A process that appeared in between contributes the time it has used so far.
    used = sum(ticks - before.get(key, 0) for key, ticks in current.items())
    sizes = [memory(pid) for pid, _ in current]
    rows.append((round(now, 1), len(current), round(100 * used / TICKS / (now - before_at), 2),
                 round(sum(p for p, _ in sizes) / 1024, 1), round(sum(r for _, r in sizes) / 1024, 1)))
    before_at, before = now, current

with open(out, "w", newline="") as handle:
    writer = csv.writer(handle)
    writer.writerow(["t_s", "processes", "cpu_pct", "pss_mb", "rss_mb"])
    writer.writerows(rows)


def rank(values, p):
    ordered = sorted(values)
    return ordered[max(0, min(len(ordered) - 1, -(-p * len(ordered) // 100) - 1))]


if died:
    sys.exit(f"DBX exited after {len(rows)} samples: run is invalid (partial data in {out})")
cpu, pss, rss = ([row[i] for row in rows] for i in (2, 3, 4))
print(f"samples={len(rows)} cpu_mean={sum(cpu) / len(cpu):.2f} cpu_p95={rank(cpu, 95):.2f} "
      f"pss_mean={sum(pss) / len(pss):.1f} pss_first={pss[0]:.1f} pss_last={pss[-1]:.1f} rss_mean={sum(rss) / len(rss):.1f}")
