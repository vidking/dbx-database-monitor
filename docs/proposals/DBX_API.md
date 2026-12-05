# Proposed DBX plugin APIs (draft)

**Not sent to the DBX project.** Opening an issue or pull request there needs the
maintainer's explicit decision. Checked against DBX 0.6.77.
Each section is independent and could be its own issue. No proof-of-concept
branch has been built.

## 1. Granular administrative actions

A monitor cannot cancel a query or end a session, because `queryData` is
read-only. That should stay true. A separate API could be:

```ts
dbxPlugin.admin.cancelQuery({ connectionId, session })
dbxPlugin.admin.terminateSession({ connectionId, session })
dbxPlugin.admin.setVariable({ connectionId, name, value })
```

Requirements:

- Its own permission per action (`host.admin:cancel`, `:terminate`,
  `:variables`), none implied by `host.data:read`.
- Consent per plugin and connection, separate from read consent, revocable.
- DBX, not the plugin, builds the statement and shows the confirmation, naming
  the server, session, user and statement.
- `session` carries the process id **and** the connection start time; DBX refuses
  if they no longer match, so a reused id is never hit.
- Connections marked production or read-only refuse, or ask again.
- The monitor's own sessions cannot be targeted.
- A local audit log of who did what, without SQL literals.
- The database user's real privileges remain the limit.

## 2. Monitoring for non-SQL connections

`queryData` refuses Redis, MongoDB, Elasticsearch and other non-SQL types. A
read-only `serverStats` / `listOperations` call, implemented by DBX per driver
and gated by the same consent, would cover them.
Upstream: [#15150](https://github.com/t8y2/dbx/issues/15150) (open) asks a
related question about plugin access to existing connections.

## 3. Connection groups

`getConnections` returns no sidebar group, so the monitor keeps its own.
Proposal: optional `groupId` / `groupName` on every connection a plugin may list.
Upstream: [#15002](https://github.com/t8y2/dbx/issues/15002) and PR
[#15003](https://github.com/t8y2/dbx/pull/15003) (both open, last activity in
2026-11; checked 2026-12-05) add this **only to
the provider-scoped branch**. Better to comment there than to open a new issue.

## 4. Effective permission state

A plugin cannot ask whether it may already read a connection, so it cannot label
connections or avoid raising several consent dialogs. Proposal:
`dataAccess: "granted" | "denied" | "ask"` per listed connection, with no prompt.
DBX remains the only authority. Related: a denial is cached for the whole
workbench session; an explicit "ask again" after a user gesture would help.

## 5. Closed connections

A connection listed as `connected` can answer `queryData` with "Connection is not
open". Proposal: make `connected` mean "queryData can use it", add a stable error
code, and optionally a change event. Observed also after a query timeout: a server that
stopped answering for a few minutes stays `Connection is not open` after it
returns, until the user reconnects it ([measurements](../PERFORMANCE.md)).

## 6. Data query concurrency

A workbench may have 4 data queries in flight
(`MAX_CONCURRENT_PLUGIN_DATA_QUERIES`); a fifth is rejected. Many servers share
four slots. Proposal: queue instead of rejecting, or limit per connection with a
higher total, and expose the limit in capabilities.

## 7. Sidebar placement

`appSidebar` menu placements are accepted by the manifest but not drawn.
Proposal: draw them, or reject them at install.
Upstream: [#10137](https://github.com/t8y2/dbx/issues/10137) (open) discusses
grouping contributions on other surfaces; PR #10097 added menu contributions.

## 8. Silent consent failure on Linux

Without `zenity` the consent dialog does not appear and access is denied with no
message. Proposal: detect the failure and tell the user, or fall back to an
in-app dialog as `host.ai.generateText` does. PR
[#6981](https://github.com/t8y2/dbx/pull/6981) moved file dialogs to the XDG
portal; it does not cover this. No existing issue was found by searching.

## 9. Cancel the statement when a data query times out (MySQL family)

On PostgreSQL a `queryData` timeout cancels the statement. On MySQL, MariaDB and
Percona Server it does not: a CPU-bound statement kept running 33–67 s after a
2 s timeout ([measurements](../PERFORMANCE.md)). A plugin cannot cancel it and
should not be able to. Proposal: cancel it in the host (`KILL QUERY` on a second
connection, or `max_execution_time` / `max_statement_time` for the statement),
and report in the error whether the statement is known to have stopped.

## 10. Session statements around every plugin query

On MySQL-family servers DBX sends `SET SESSION`, `SET autocommit`, `SET NAMES`
and `USE` around each plugin query. With a monitor polling many servers this
multiplies the statements each server logs and executes. Proposal: apply session
settings once per pooled connection.

## 11. Plugin Center grant list goes stale

An open Plugin Center does not show grants added after it was opened, also after
its refresh button; reopening it does. Someone revoking access may not see every
grant. Proposal: reload grants on refresh and when they change.

## 12. Language change reloads plugin views

Changing the DBX language reloads the plugin iframe, losing its live state.
Proposal: deliver the new locale as an event, as the theme change is delivered.

Searches of upstream issues and pull requests were run on 2026-12-04 and were not
exhaustive.
