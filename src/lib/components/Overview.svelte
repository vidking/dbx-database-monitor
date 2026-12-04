<script lang="ts">
  import type { Translate } from "../i18n";
  import type { HistoryPoint } from "../monitor/controller";
  import { formatDuration, formatNumber, formatPercent, UNAVAILABLE } from "../monitor/format";
  import type { Overview, Rates, Section, ServerInfo } from "../monitor/types";
  import Chart from "./Chart.svelte";

  let { t, info, section, rates, history }: {
    t: Translate;
    info: ServerInfo | null;
    section: Section<Overview>;
    rates: Rates | null;
    history: HistoryPoint[];
  } = $props();

  let data = $derived(section.ok ? section.data : null);
  let usage = $derived(
    data && data.clientConnections !== null && data.maxConnections ? Math.min(1, data.clientConnections / data.maxConnections) : null,
  );
</script>

{#if !section.ok}
  <p class="notice error">{t("sectionFailed", { error: section.error })}</p>
{:else if data}
  <dl class="card facts">
    <div><dt>{t("version")}</dt><dd>{info?.version ?? UNAVAILABLE}</dd></div>
    <div><dt>{t("database")}</dt><dd>{info?.database ?? UNAVAILABLE}</dd></div>
    <div><dt>{t("user")}</dt><dd>{info?.user ?? UNAVAILABLE}</dd></div>
    <div><dt>{t("uptime")}</dt><dd>{formatDuration(data.uptimeS)}</dd></div>
    <div><dt>{t("role")}</dt><dd>{data.inRecovery === null ? UNAVAILABLE : t(data.inRecovery ? "standby" : "primary")}</dd></div>
  </dl>

  <div class="card">
    <div class="usage-head"><span class="muted">{t("connectionUse")}</span><strong>{formatPercent(usage)}</strong></div>
    <meter min="0" max="1" high="0.8" optimum="0" value={usage ?? 0} aria-label={t("connectionUse")}></meter>
    <div class="muted">
      {t("connectionUseDetail", {
        used: formatNumber(data.clientConnections),
        max: formatNumber(data.maxConnections),
        reserved: formatNumber(data.reservedConnections),
      })}
    </div>
  </div>

  <div class="grid">
    {#each [
      [t("active"), formatNumber(data.active)],
      [t("idle"), formatNumber(data.idle)],
      [t("idleInTx"), formatNumber(data.idleInTransaction)],
      [t("lockWaiting"), formatNumber(data.lockWaiting)],
      [t("rollbacks"), formatNumber(rates?.rollbacksPerS ?? null, 1)],
      [t("cacheHit"), formatPercent(rates?.cacheHitRatio ?? null)],
      [t("rowsReturned"), formatNumber(rates?.rowsReturnedPerS ?? null)],
      [t("rowsWritten"), formatNumber(rates?.rowsWrittenPerS ?? null)],
      [t("deadlocks"), formatNumber(rates?.newDeadlocks ?? null)],
    ] as [label, value]}
      <div class="card"><div class="muted">{label}</div><strong class="big">{value}</strong></div>
    {/each}
  </div>

  <div class="charts">
    <Chart label={t("tps")} values={history.map((point) => point.transactionsPerS)} empty={t("noChart")} digits={1} />
    <Chart label={t("active")} values={history.map((point) => point.active)} empty={t("noChart")} />
    <Chart label={t("connections")} values={history.map((point) => point.clientConnections)} empty={t("noChart")} />
    <Chart label={t("lockWaiting")} values={history.map((point) => point.lockWaiting)} empty={t("noChart")} />
  </div>
  <div class="muted">{t("chartHint")}</div>
{/if}

<style>
  .facts { display: flex; flex-wrap: wrap; gap: 8px 28px; margin: 0; }
  dt { color: var(--dm-muted-fg); }
  dd { margin: 0; font-weight: 600; }
  .usage-head { display: flex; justify-content: space-between; }
  meter { width: 100%; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
  .charts { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 8px; }
  .big { font-size: 20px; }
</style>
