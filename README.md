# Database Monitor for DBX

[Español](README.es.md)

A read-only **Server Monitor** that runs inside
[DBX](https://github.com/t8y2/dbx) Desktop and watches several servers at once,
using the connections you already have. No agent, server, Docker or Node.js on
your side.

> **Status: 0.2.0, pre-release.** Certified by hand in DBX Desktop 0.6.77 on
> Linux against lab servers. Windows and macOS are untested, and it is not listed
> in DBX Store. See [results and limits](docs/TESTING.md).

![Process list across several servers](docs/evidence/server-monitor-processes.png)

## Features

- One workbench for many connections: PostgreSQL 12+, MySQL 5.7+, MariaDB 10.6+
  and Percona Server.
- Consolidated process list: filters, sorting, columns, pinning, details with
  blocking, CSV and JSON export.
- Variables and status compared side by side, with deltas and rates.
- Per-server views: overview, sessions, transactions, locks and blocking tree,
  wait events; on MySQL and MariaDB also InnoDB, query analytics, scheduled
  events and replication.
- Event timeline built from successive samples.
- A slow, closed or denied server never stops the others.
- Light and dark themes; English and Spanish.

[Compatibility matrix](docs/COMPATIBILITY.md) ·
[Navicat Server Monitor parity](docs/NAVICAT_PARITY.md)

## Use

1. [Install](docs/INSTALL.md) the `.dbxp`.
2. Open your connections in DBX, then open **Server Monitor**.
3. Tick connections, press **Start monitoring** and allow read access when DBX
   asks.

**Linux:** DBX needs `zenity` to show that permission dialog. Without it, access
is denied without asking.

## Safety

- Only `SELECT` and `SHOW`, enforced again by DBX. It cannot cancel queries, kill
  sessions or change settings.
- It uses DBX's connections: it never sees credentials, opens connections or
  makes network requests. No telemetry.
- Nothing is queried until you start monitoring.
- SQL literals and secret-looking variables are masked until you reveal them.
- Stored through DBX: preferences only (favorites, your groups, interval,
  columns, which connections you have authorised). No data or SQL.

It **samples** at an interval, so statements shorter than the interval can be
missed. It is not an audit log. The [event timeline](docs/EVENT_MONITOR.md) says
whether each event was observed or inferred.

## Build

Node.js 22.13+ is needed only to build.

```bash
npm ci
npm run check && npm test
npm run package      # dist/*.dbxp (unsigned development package)
```

## Documentation

[Install](docs/INSTALL.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) ·
[Architecture](docs/ARCHITECTURE.md) · [Testing](docs/TESTING.md) ·
[Event monitor](docs/EVENT_MONITOR.md) · [Discovery](docs/DISCOVERY.md) ·
[Roadmap](docs/ROADMAP.md) · [Contributing](CONTRIBUTING.md) ·
[Security](SECURITY.md) · [Changelog](CHANGELOG.md)

MIT licensed. Bundles the Geist font under the
[OFL-1.1](assets/geist-OFL.txt). Not affiliated with DBX, PremiumSoft or Navicat.
