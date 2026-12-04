# Database Monitor for DBX

A read-only server monitor that runs **inside [DBX](https://github.com/t8y2/dbx)
Desktop**, using the connections you already have. No agent, server, Docker or
Node.js on your side.

> **Status: 0.1.0, pre-release.** Not yet validated inside DBX Desktop and not
> listed in DBX Store. See [the acceptance checklist](docs/TESTING.md).

## Features (PostgreSQL 12+)

Server overview and connection utilization · live sessions, active queries,
transactions and processes · long-running and idle-in-transaction highlighting ·
locks, blocking tree and wait events · activity charts · configurable refresh,
pause, search and sorting · tab or bottom panel · English and Spanish.

MySQL and MariaDB are planned.

## Use

1. Install the `.dbxp` from DBX Plugin Center.
2. Right-click a PostgreSQL connection → **Database Monitor**.
3. Allow read access when DBX asks.

To see other users' sessions, the database user needs `pg_monitor`:

```sql
GRANT pg_monitor TO your_user;  -- run by an administrator, outside the plugin
```

## Safety

Only `SELECT` statements, enforced again by DBX. The plugin cannot terminate
sessions, change settings, open connections on its own, store credentials or
make network requests. SQL literals are masked on screen unless you reveal them.

It **samples** at an interval: statements shorter than the interval can be
missed. It is not an audit log or event capture tool.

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
[Testing](docs/TESTING.md) · [Contributing](CONTRIBUTING.md) ·
[Security](SECURITY.md) · [Changelog](CHANGELOG.md)

MIT licensed. Not affiliated with DBX or Navicat.
