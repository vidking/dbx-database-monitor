# Phase 0 — Technical discovery

Date: 2026-12-04. Sources: `t8y2/dbx` at tag `v0.6.77`, `t8y2/dbx-store` (main),
`@dbx-app/plugin-cli` 0.1.11. Findings come from reading source code unless a
line says it was executed.

## Installed environment

| Item | Finding |
| --- | --- |
| OS | Omarchy (Linux) |
| DBX | 0.6.77, **native pacman package `dbx-bin`**, not Flatpak |
| Flatpak | Not installed on the development machine |
| Host API | 1.5.0 (`SUPPORTED_PLUGIN_HOST_API_VERSION`), above the 1.4 required |

## Host API contract used

| API | Contract confirmed in source |
| --- | --- |
| `queryData` | `{ connectionId, database?, schema?, sql, maxRows?, timeoutMs? }` → `{ dbType, columns, rows, truncated, elapsedMs }`. One statement; rows default 500, cap 5000; 8 MiB; timeout clamped to the connection timeout and 60 s. |
| Consent | The bridge asks the user on the first query per (plugin, connection). Allow is persisted and revocable in Plugin Center. A denial is remembered for the workbench session. |
| Open connections only | DBX never connects for `queryData`: `Connection is not open`. |
| Concurrency | At most 4 data queries in flight per bridge. |
| Read-only gate | `crates/dbx-core/src/query/read_only_gate.rs`: single statement, AST risk classifier, deny-list of side-effect functions, no database switch. |
| `context` | Connection menu sends `{ id, dbType, name, database }`; the host may add `connectionId`, and adds `workbenchId`, `restored`, `surface`. |
| `onContext` | Delivers the new context when a workbench is reopened. |
| `getConnections` | Needs `host.connections:read`; returns secret-free summaries including `connected`. |
| Workbench lifecycle | Plugin tabs stay mounted and are hidden with `v-show`; dock entries likewise. `workbench.onClose` fires before teardown. |

## Surfaces

A `context-menu` contribution with `open-workbench` always opens a **tab**. The
bottom **dock** is reached through a `command` with `presentation: "panel"`,
which the workbench runs with `executeCommand` (needs `host.workbench`),
passing the connection as context.

## Permissions

| Permission | Why it is declared |
| --- | --- |
| `host.data:read` | Read monitoring views. |
| `host.connections:read` | Connection picker when no context is given, and filling missing fields. |
| `host.workbench` | Open in dock, set the tab title. |
| `host.storage` | Monitor preferences (added in 0.2.0). |

The official Svelte template declares `host.ai`; it was removed.

## Packaging

`dbx-plugin package .` produces a `universal` `.dbxp` plus `artifact.json` for a
frontend-only plugin (executed). Packages built locally are unsigned and need
**Plugin Center → Allow unsigned development packages**.

## Flatpak

DBX documents a Flatpak (`com.dbxio.dbx`, from FlatPark). It was **not tested**.
The plugin has no native code, file or network access, so no extra Flatpak
permission is expected; installing a local `.dbxp` depends on the file portal.

## Development host limits

`dbx-plugin dev` implements `getConnections` but **not** `queryData`, so it
cannot validate the monitor.

## DBX Store publication

1. Publish a GitHub Release; `.github/workflows/plugin-release.yml` attaches the
   unsigned candidate and `release-candidates.json`.
2. First listing: one pull request to `t8y2/dbx-store` with
   `publishers/vidking.json` and `candidates/<plugin-id>.json`.
3. DBX Store maintainers review, sign and merge. Authors hold no signing key.
4. Optional: register the repository in `automation/plugin-sources.json` for
   automatic candidate pull requests.

None of these steps has been performed. They require explicit authorization.

## References reviewed

- **Observation Studio** (`io.dbx.observation-studio`): its store listing shows
  it consumes `host.observe:*` events, which describe activity *inside DBX*, not
  on the database server. Its source was not audited.
- **`examples/activity-monitor`**: same observation bus, same limitation.
- **Navicat**: used only as a functional reference. No code or assets were
  copied. Sources and their limits: [NAVICAT_PARITY.md](NAVICAT_PARITY.md).

## Found when running in DBX Desktop 0.6.77

- On Linux, permission dialogs run `zenity`; without it consent is silently
  refused.
- DBX closes a connection after a query timeout, and the sidebar may still show
  it as connected. Plugin queries then fail with "Connection is not open".
- DBX passes its font names to the plugin frame, not the font files.
- DBX caches a plugin's UI until it is restarted or the plugin is reinstalled.


## Global monitor (0.2.0)

- A `menus` contribution supports `appToolbar` (needs `default_visible`),
  `commandPalette` and `appSidebar`. The menu `group` must be `navigation`,
  `primary`, `secondary` or `destructive`, which the published schema does not
  say.
- DBX 0.6.77 desktop draws toolbar and palette entries; no code reads
  `appSidebar` placements.
- `saveFile` and `copy` need no extra permission; `storage` needs
  `host.storage`.
