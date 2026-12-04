# Testing

## Automated

| Command | Checks |
| --- | --- |
| `npm run check` | Strict TypeScript and Svelte diagnostics |
| `npm test` | Unit tests |
| `npm run test:lab` | Adapter SQL against a real PostgreSQL (needs the lab) |
| `lab/gate/run.sh <dbx checkout>` | Every statement against DBX's SQL classifier |

```bash
docker compose -f lab/docker-compose.yml up -d --wait   # PG_VERSION=12 to change
lab/scenarios.sh                                         # long query, lock chain
npm run test:lab
docker compose -f lab/docker-compose.yml down -v
```

The lab test uses `psql`, not DBX drivers. A green run does **not** prove the
plugin works in DBX.

## Acceptance in DBX Desktop

Required before any feature is called done. Use the lab only, never production.

Setup: `npm ci && npm run package`; in DBX enable **Plugin Center → Allow
unsigned development packages**, install `dist/*.dbxp`, and create a PostgreSQL
connection to `127.0.0.1:55432`, database `lab`, user `lab_monitor` or
`lab_limited`, password `lab_only_password`.

Status values: ☐ not run · ☑ passed · ✗ failed.

| # | Check | Status |
| --- | --- | --- |
| 1 | `.dbxp` installs | ☐ |
| 2 | Connection context menu shows **Database Monitor** | ☐ |
| 3 | Consent dialog appears once; data loads after Allow | ☐ |
| 4 | Deny shows the stopped state and sends no more queries | ☐ |
| 5 | Numbers, dates and booleans from the DBX driver render correctly | ☐ |
| 6 | Long query, idle transaction and blocking tree match `lab/scenarios.sh` | ☐ |
| 7 | `lab_limited` shows the visibility warning and `—`, not zeros | ☐ |
| 8 | Disconnect, then reconnect: monitoring recovers | ☐ |
| 9 | Timeout (`docker compose pause postgres`) shows an error and backs off | ☐ |
| 10 | Switching connection never mixes data | ☐ |
| 11 | Two monitors at once work independently | ☐ |
| 12 | "Open in bottom panel" keeps monitoring while editing SQL | ☐ |
| 13 | Hidden tab pauses polling (check with `log_statement=all`) | ☐ |
| 14 | Closing the monitor stops polling | ☐ |
| 15 | Light and dark themes; English and Spanish | ☐ |
| 16 | Monitoring statements do not disturb the SQL editor | ☐ |
| 17 | Windows, macOS and Flatpak installs | ☐ |

Item 13 depends on how the platform webview reports hidden iframes; if it
reports nothing, polling continues.
