# Proposed DBX plugin APIs (draft)

**Not sent to the DBX project.** Opening an issue or pull request there needs the
maintainer's explicit decision. Checked against DBX 0.6.77.

## 1. Administrative actions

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
and gated by the same consent, would let a monitor cover them.

## 3. Smaller gaps found while building

| Gap | Effect today |
| --- | --- |
| `getConnections` returns no folder or group | The monitor keeps its own groups |
| It does not say which connections the plugin may already read | The monitor remembers them itself |
| `connected` can disagree with what `queryData` finds | "Connection is not open" for a server shown as connected |
| A denial lasts for the workbench session | The user must reopen the monitor to be asked again |
| At most 4 data queries in flight per workbench | Many servers share four slots |
| `appSidebar` menu placements are accepted but not drawn | Use the toolbar, command palette or context menu |
| Linux consent dialogs need `zenity` and fail silently without it | Every request is denied |
