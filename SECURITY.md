# Security

Report vulnerabilities privately through GitHub's **Security → Report a
vulnerability** on this repository, not in public issues. Do not include real
credentials or production data.

## Permissions

| Permission | Use |
| --- | --- |
| `host.data:read` | Read monitoring views, per connection, with your consent |
| `host.connections:read` | List connections, without secrets |
| `host.workbench` | Open tabs and the bottom panel, set titles |
| `host.storage` | Preferences only: favorites, groups, interval, columns. No permission state; DBX alone decides access |

No network, clipboard-read, AI or observation permission is requested. Guarantees
and their limits: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#security).

Exports and copied text are written only when you ask. SQL literals stay masked
unless you reveal them, but check a file before sharing it: object names, users
and hosts are in it.
