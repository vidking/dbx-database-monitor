# Database Monitor for DBX

A read-only server monitor that runs **inside [DBX](https://github.com/t8y2/dbx)
Desktop**, using the connections you already have. No agent, server, Docker or
Node.js on your side.

> **Status: 0.1.0, pre-release.** Certified by hand in DBX Desktop 0.6.77 on
> Linux with a PostgreSQL 17 lab. Windows and macOS are untested, and it is not
> listed in DBX Store. See [results and limits](docs/TESTING.md).

## Features (PostgreSQL 12+)

Server overview and connection utilization · live sessions, active queries,
transactions and processes · long-running and idle-in-transaction highlighting ·
locks, blocking tree and wait events · activity charts · configurable refresh,
pause, search and sorting · event timeline built from successive samples · tab
or bottom panel · English and Spanish.

MySQL and MariaDB are planned.

## Use

1. Install the `.dbxp` from DBX Plugin Center.
2. Right-click a PostgreSQL connection → **Database Monitor**.
3. Allow read access when DBX asks.

**Linux:** DBX needs the `zenity` package to show that permission dialog. Without
it, access is denied without asking (seen with DBX 0.6.77).

To see other users' sessions, the database user needs `pg_monitor`:

```sql
GRANT pg_monitor TO your_user;  -- run by an administrator, outside the plugin
```

## Safety

Only `SELECT` statements, enforced again by DBX. The plugin cannot terminate
sessions, change settings, open connections on its own, store credentials or
make network requests. SQL literals are masked on screen unless you reveal them.

It **samples** at an interval: statements shorter than the interval can be
missed. It is not an audit log or event capture tool, and the
[event timeline](docs/EVENT_MONITOR.md) says whether each event was observed or
inferred.

## Build

Node.js 22.13+ is needed only to build.

```bash
npm ci
npm run check && npm test
npm run package      # dist/*.dbxp (unsigned development package)
```

Unsigned packages require **Allow unsigned development packages** in Plugin
Center. Turn it off again after testing.

## Documentation

[Discovery](docs/DISCOVERY.md) · [Architecture](docs/ARCHITECTURE.md) ·
[Event monitor](docs/EVENT_MONITOR.md) · [Testing](docs/TESTING.md) · [Contributing](CONTRIBUTING.md) ·
[Security](SECURITY.md) · [Changelog](CHANGELOG.md)

MIT licensed. Bundles the Geist font under the
[OFL-1.1](assets/geist-OFL.txt). Not affiliated with DBX or Navicat.
