# Install, upgrade, remove

Requires DBX Desktop with Host API 1.4 or later (certified on 0.6.77, Linux).
The plugin is not listed in DBX Store yet, so packages are unsigned.

## Install

1. Build the package ([README](../README.md#build)), or use one you built.
2. In DBX: **Plugin Center → Settings → Third-party and development options →
   Allow unsigned development packages**.
3. **Install .dbxp** and pick `dist/*.dbxp`.
4. Turn the unsigned switch off again. The installed plugin keeps working.

**Linux:** install `zenity` first. DBX uses it for the permission dialog.

## Upgrade

Install the new `.dbxp` over the old one with the same switch on. The plugin ID
is unchanged, so data-access grants and preferences are kept. Restart DBX if the
old interface is still shown.

From 0.1.0: version 0.2.0 adds the `host.storage` permission, used for monitor
preferences.

## Use

1. Open the connections you want to watch in DBX.
2. Open **Server Monitor** from the toolbar rail, the command palette
   (`Ctrl+P`), or a connection's context menu (preselects it).
3. Tick connections and press **Start monitoring**. DBX asks once per connection.

## Database privileges

The monitor sees what the connection's user sees. An administrator can grant:

```sql
-- PostgreSQL
GRANT pg_monitor TO your_user;
-- MySQL / Percona
GRANT PROCESS, REPLICATION CLIENT ON *.* TO 'your_user'@'%';
GRANT SELECT ON performance_schema.* TO 'your_user'@'%';
-- MariaDB also needs, for replica status:
GRANT SLAVE MONITOR ON *.* TO 'your_user'@'%';
```

Scheduled events are listed only for schemas where the user has `EVENT`.
Other engines: see [privileges](COMPATIBILITY.md#privileges).

## Remove

**Plugin Center → Installed → Uninstall**. To keep it but cut access, use
**Revoke** next to a connection there.
