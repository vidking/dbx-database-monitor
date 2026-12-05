# Guide for coding agents

Read-only database server monitor, a frontend-only DBX plugin (Svelte 5, strict
TypeScript). Layout and decisions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```bash
npm ci
npm run check && npm test
npm run package
lab/gate/run.sh <dbx checkout at v0.6.77>   # after changing any SQL
```

## Rules

- Only `SELECT` and `SHOW`. No DML, DDL, `SET`, `KILL`, or functions with side
  effects. Never work around DBX's read-only gate.
- Only the DBX Host API. No sidecar, driver, network call, telemetry or
  credential handling.
- No query before the user starts monitoring a connection.
- Unavailable is `null`, shown as `—`. Never zero.
- A server whose access is denied or revoked has its data discarded.
- Test only against `lab/`. Never use real or production connections, and never
  commit their names, hosts, data or screenshots.
- A feature is done after it works inside DBX Desktop, not in a unit test.
- UI text goes in both `src/lib/i18n/en.ts` and `es.ts`.
- New permissions and dependencies need a stated reason.
- Do not publish releases or send anything to the DBX project without the
  maintainer's authorization.
