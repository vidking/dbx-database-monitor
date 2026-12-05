# Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Access is denied without any dialog (Linux) | `zenity` is missing. Install it, then reopen the monitor |
| "Data access was not granted" | You answered No or revoked it. Close the monitor tab and open it again to be asked |
| "Connection is not open" although the sidebar looks connected | DBX closed it, often after a timeout. Expand the connection or run a query in it |
| A connection is greyed out as closed | Open it in DBX, then **Refresh list** |
| A connection cannot be ticked | Its engine has no adapter ([COMPATIBILITY](COMPATIBILITY.md)) |
| "No answer for more than 10 seconds" | The server is slow or unreachable. Its rows are the last good sample |
| Other users' sessions are hidden or have no detail | Missing `PROCESS` or `pg_monitor` ([INSTALL](INSTALL.md#database-privileges)) |
| `—` instead of a number | The value is unavailable to this user or server; it is not zero |
| The monitor's own idle sessions appear | DBX's pooled connections are real sessions. Its statements are hidden unless you ask for them |
| Old interface after installing a new build | Restart DBX |
| `.dbxp` rejected as unsigned | Turn on **Allow unsigned development packages** |
| `Ctrl+P` does nothing | Focus is inside a plugin frame. Click the DBX sidebar first |

## Reporting a problem

Include DBX version, operating system, engine and version, and the message shown.
**Never** attach connection details, real query text, hostnames or screenshots of
production data.
