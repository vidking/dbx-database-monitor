<script lang="ts">
  import type { DbxPlugin } from "../../host/dbx";
  import type { MessageKey, Translate } from "../../i18n";
  import { formatDuration, formatNumber, formatPercent, UNAVAILABLE } from "../../monitor/format";
  import { errorCounters, indicators, percentile, type Indicator, type Reachability } from "../../monitor/health";
  import { toJson } from "../../server/export";
  import { saveText } from "./save";
  import type { ServerEntry } from "../../server/manager";

  let { t, plugin, entries, longQueryS, onopen }: {
    t: Translate;
    plugin: DbxPlugin;
    entries: ServerEntry[];
    longQueryS: number;
    onopen: (id: string) => void;
  } = $props();

  const names: Record<Indicator["id"], MessageKey> = {
    reachability: "hReachability",
    connectionUse: "connectionUse",
    blocked: "hBlocked",
    longQueries: "hLongQueries",
    longest: "hLongest",
    idleInTx: "idleInTx",
    replication: "hReplication",
  };

  const reasons: Record<Reachability, MessageKey> = {
    healthy: "hAnswering", stale: "hStale", denied: "hDenied", revoked: "hRevoked", closed: "hClosed",
    timeout: "hTimeout", privileges: "hPrivileges", unsupported: "hUnsupported", unavailable: "hServerDown",
  };

  function shown(item: Indicator): string {
    if (item.value === null) return UNAVAILABLE;
    if (item.id === "reachability") return item.status ? t(reasons[item.status]) : UNAVAILABLE;
    if (item.id === "connectionUse") return formatPercent(item.value);
    if (item.id === "longest") return formatDuration(item.value);
    return formatNumber(item.value);
  }

  const seconds = (ms: number | null) => (ms === null ? UNAVAILABLE : formatDuration(ms / 1000));
  const hidden = (entry: ServerEntry) => Object.keys(entry.state.info?.unavailable ?? {});

  let notice = $state("");

  /** Timing and volume only: no statement text, rows or server addresses. */
  async function exportDiagnostics() {
    const header = ["server", "engine", "cycles", "failures", "timeouts", "statements", "rows", "bytes", "p50_ms", "p95_ms", "p99_ms", "interval_ms", "seconds"];
    const data = entries.map(({ connection, adapter, state }) => {
      const d = state.diagnostics;
      return [connection.name, adapter.engine, d.cycles, d.failures, d.timeouts, d.statements, d.rows, d.bytes,
        percentile(d.latencies, 50), percentile(d.latencies, 95), percentile(d.latencies, 99), d.lastIntervalMs,
        d.startedAt === null ? null : Math.round((Date.now() - d.startedAt) / 1000)];
    });
    notice = await saveText(plugin, t, "database-monitor-diagnostics.json", "application/json", toJson(header, data));
  }
</script>

<p class="muted note">{t("healthNote")}</p>
<div class="toolbar">
  <button type="button" onclick={exportDiagnostics}>{t("exportDiagnostics")}</button>
  {#if notice}<span class="muted" role="status">{notice}</span>{/if}
</div>
<div class="cards">
  {#each entries as entry (entry.connection.id)}
    {@const errors = errorCounters(entry.adapter, entry.state)}
    {@const diagnostics = entry.state.diagnostics}
    <section class="card" aria-label={entry.connection.name}>
      <div class="head">
        <button type="button" class="link" onclick={() => onopen(entry.connection.id)}>{entry.connection.name}</button>
        <span class="muted">{entry.state.info ? `${entry.state.info.vendor} ${entry.state.info.version}` : entry.adapter.engine}</span>
      </div>
      <dl>
        {#each indicators(entry.adapter, entry.state, longQueryS) as item (item.id)}
          <div class={item.level ?? ""}><dt>{t(names[item.id])}</dt><dd>{shown(item)}</dd></div>
        {/each}
      </dl>
      {#if errors.length}
        <table>
          <thead><tr><th>{t("hErrorCounter")}</th><th>{t("hTotal")}</th><th>{t("hSinceSample")}</th></tr></thead>
          <tbody>
            {#each errors as counter (counter.name)}
              <tr class={counter.delta ? "warn" : ""}><td class="mono">{counter.name}</td><td>{formatNumber(counter.total)}</td><td>{formatNumber(counter.delta)}</td></tr>
            {/each}
          </tbody>
        </table>
      {/if}
      <details>
        <summary>{t("hDiagnostics")}</summary>
        <dl>
          <div><dt>{t("hLatency")}</dt><dd>{seconds(diagnostics.lastCycleMs)}</dd></div>
          <div><dt>{t("hPercentiles")}</dt><dd>{[50, 95, 99].map((p) => seconds(percentile(diagnostics.latencies, p))).join(" / ")}</dd></div>
          <div><dt>{t("hTimeouts")}</dt><dd>{formatNumber(diagnostics.timeouts)}</dd></div>
          <div><dt>{t("hRows")}</dt><dd>{formatNumber(diagnostics.rows)}</dd></div>
          <div><dt>{t("hInterval")}</dt><dd>{seconds(diagnostics.lastIntervalMs)}</dd></div>
          <div><dt>{t("hCycles")}</dt><dd>{formatNumber(diagnostics.cycles)} / {formatNumber(diagnostics.failures)}</dd></div>
          <div><dt>{t("hStatements")}</dt><dd>{formatNumber(diagnostics.statements)}</dd></div>
          <div><dt>{t("hVisibility")}</dt><dd>{entry.state.info ? t(entry.state.info.canReadAllStats ? "hFull" : "hPartial") : UNAVAILABLE}</dd></div>
          <div><dt>{t("hUnavailable")}</dt><dd>{hidden(entry).length ? hidden(entry).join(", ") : UNAVAILABLE}</dd></div>
        </dl>
        {#if entry.state.error}<div class="problem">{entry.state.error.message}</div>{/if}
      </details>
    </section>
  {/each}
</div>

<style>
  .note { margin: 0; font-size: 11px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 8px; align-items: start; }
  .card { display: flex; flex-direction: column; gap: 6px; }
  .head { display: flex; justify-content: space-between; gap: 8px; }
  .link { height: auto; padding: 0; border: 0; background: none; font-weight: 600; text-decoration: underline; }
  dl { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; margin: 0; }
  dl div { border-left: 3px solid transparent; padding-left: 6px; }
  dl .ok { border-left-color: #16a34a; }
  dl .warning { border-left-color: var(--dm-warn); }
  dl .critical { border-left-color: var(--dm-danger); }
  dt { color: var(--dm-muted-fg); font-size: 11px; }
  dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
  .problem { color: var(--dm-danger); }
  summary { cursor: pointer; }
  .card { min-width: 0; }
  .card th, .card td { white-space: normal; padding: 4px 6px; overflow-wrap: anywhere; }
</style>
