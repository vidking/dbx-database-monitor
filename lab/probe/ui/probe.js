// Lab only. For each lab connection: note the server session id, run a query that
// outlives its timeout, then look at what happened to the connection.
const NAMES = ["lab-mysql", "lab-mariadb", "lab-percona", "lab-monitor"];
const WAIT_S = 30;
const out = document.getElementById("out");
const log = (line) => (out.textContent += `${new Date().toISOString().slice(11, 23)} ${line}\n`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(connectionId, sql, timeoutMs) {
  const started = performance.now();
  try {
    const result = await window.dbxPlugin.queryData({ connectionId, sql, maxRows: 5, timeoutMs });
    return { ms: Math.round(performance.now() - started), value: JSON.stringify(result.rows[0]) };
  } catch (error) {
    return { ms: Math.round(performance.now() - started), error: String(error?.message ?? error) };
  }
}

const show = ({ ms, value, error }) => `${ms} ms ${error ? `ERROR ${error}` : value}`;

document.getElementById("run").addEventListener("click", async () => {
  await window.dbxPlugin.ready;
  const connections = await window.dbxPlugin.getConnections();
  for (const name of NAMES) {
    const connection = connections.find((candidate) => candidate.name === name);
    if (!connection) {
      log(`${name}: not found`);
      continue;
    }
    const postgres = connection.dbType === "postgres";
    const identify = postgres ? "SELECT pg_backend_pid()" : "SELECT CONNECTION_ID()";
    // Two kinds: a sleep, which notices a closed socket, and CPU work, which only a real cancel stops.
    const slow = postgres
      ? { sleep: "SELECT pg_sleep(30) /* timeout-probe */", cpu: "SELECT count(*) /* timeout-probe */ FROM generate_series(1, 100000) a, generate_series(1, 20000) b" }
      : { sleep: "SELECT SLEEP(30) /* timeout-probe */", cpu: "SELECT BENCHMARK(150000000, SHA2('x', 512)) /* timeout-probe */" };
    for (const [kind, sql] of Object.entries(slow)) {
      // Control: without a timeout two calls should reuse one server session.
      log(`${name}: session before ${show(await call(connection.id, identify, 5000))}`);
      log(`${name}: session again  ${show(await call(connection.id, identify, 5000))}`);
      log(`${name}: ${kind} query, timeout 2000: ${show(await call(connection.id, sql, 2000)).split("\n")[0]}`);
      log(`${name}: session after  ${show(await call(connection.id, identify, 5000))}`);
      await wait(WAIT_S * 1000);
    }
  }
  log("done");
});
