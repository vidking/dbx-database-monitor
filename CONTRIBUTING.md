# Contributing

Issues and pull requests are welcome.

1. Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
2. `npm ci`, then `npm run check && npm test` before pushing.
3. Changed SQL? Run the lab tests and the DBX gate check
   ([docs/TESTING.md](docs/TESTING.md)).
4. Keep commits small, using [Conventional Commits](https://www.conventionalcommits.org).

Ground rules:

- Read-only: `SELECT` and `SHOW`. No DDL, DML, `SET`, or session termination.
- New permissions or dependencies need a stated reason.
- Use only documented DBX Host API.
- Never turn an unavailable value into zero.
- Add UI text to both `en.ts` and `es.ts`; other languages are welcome.
- Never attach real server data, query text or credentials to issues or tests.
