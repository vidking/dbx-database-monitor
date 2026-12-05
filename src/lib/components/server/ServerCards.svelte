<script lang="ts">
  import type { Translate } from "../../i18n";
  import { errorKeys } from "../../monitor/errors";
  import { formatDuration, formatMetric, formatNumber, UNAVAILABLE } from "../../monitor/format";
  import { isStale, type Intervals } from "../../monitor/schedule";
  import type { ServerEntry } from "../../server/manager";

  let { t, entries, intervals, now, onopen, onstop }: {
    t: Translate;
    entries: ServerEntry[];
    intervals: Intervals;
    now: number;
    onopen: (id: string) => void;
    onstop: (id: string) => void;
  } = $props();

  const overviewOf = (entry: ServerEntry) => (entry.state.snapshot?.overview.ok ? entry.state.snapshot.overview.data : null);
  // The first charted figure of each engine: its throughput.
  const throughput = (entry: ServerEntry) => entry.adapter.metrics.find((spec) => spec.chart && spec.section !== "innodb");
</script>

<div class="cards">
  {#each entries as entry (entry.connection.id)}
    {@const overview = overviewOf(entry)}
    {@const spec = throughput(entry)}
    <section class="card" class:error={Boolean(entry.state.error)}>
      <div class="head">
        <strong>{entry.connection.name}</strong>
        <span class="muted">{entry.state.info ? `${entry.state.info.vendor} ${entry.state.info.version}` : entry.adapter.engine}</span>
      </div>
      {#if entry.admitting}
        <div class="muted">{t("admitting")}</div>
      {:else if entry.state.error}
        <div class="problem">{t(errorKeys[entry.state.error.kind])}</div>
        <div class="muted">{entry.state.error.message}</div>
      {/if}
      <dl>
        <div><dt>{t("uptime")}</dt><dd>{formatDuration(overview?.uptimeS ?? null)}</dd></div>
        <div><dt>{t("connections")}</dt><dd>{formatNumber(overview?.clientConnections ?? null)} / {formatNumber(overview?.maxConnections ?? null)}</dd></div>
        <div><dt>{t("active")}</dt><dd>{formatNumber(overview?.active ?? null)}</dd></div>
        <div><dt>{t("lockWaiting")}</dt><dd>{formatNumber(overview?.lockWaiting ?? null)}</dd></div>
        {#if spec}<div><dt>{t(spec.label)}</dt><dd>{formatMetric(entry.state.metrics?.[spec.label] ?? null, spec)}</dd></div>{/if}
      </dl>
      {#if true}
        {@const takenAt = entry.state.snapshot?.takenAt ?? null}
        <div class="muted" class:problem={isStale(takenAt, intervals, now)}>
          {takenAt === null ? UNAVAILABLE : t(isStale(takenAt, intervals, now) ? "staleSince" : "updatedAt", { time: new Date(takenAt).toLocaleTimeString() })}
        </div>
      {/if}
      <div class="toolbar">
        <button type="button" onclick={() => onopen(entry.connection.id)}>{t("details")}</button>
        <button type="button" onclick={() => onstop(entry.connection.id)}>{t("stopMonitoring")}</button>
      </div>
    </section>
  {/each}
</div>

<style>
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 8px; align-content: start; }
  .card { display: flex; flex-direction: column; gap: 6px; }
  .card.error { border-color: var(--dm-danger); }
  .head { display: flex; justify-content: space-between; gap: 8px; }
  .problem { color: var(--dm-danger); }
  dl { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; margin: 0; }
  dt { color: var(--dm-muted-fg); font-size: 11px; }
  dd { margin: 0; font-weight: 600; }
</style>
