<script lang="ts">
  import type { Translate } from "../i18n";
  import { SESSION_SERIES, type HistoryPoint } from "../monitor/controller";
  import { formatMetric, formatNumber } from "../monitor/format";
  import type { Metrics, MetricSpec } from "../monitor/types";
  import Chart from "./Chart.svelte";

  let { t, specs, metrics, history, tiles = [], sessionCharts = false }: {
    t: Translate;
    specs: MetricSpec[];
    metrics: Metrics | null;
    history: HistoryPoint[];
    /** Figures that precede the derived metrics. */
    tiles?: [string, string][];
    sessionCharts?: boolean;
  } = $props();

  const sessionLabels = { active: "active", connections: "connections", lockWaiting: "lockWaiting" } as const;
  let charted = $derived(specs.filter((spec) => spec.chart));
</script>

<div class="grid">
  {#each tiles as [label, value]}
    <div class="card"><div class="muted">{label}</div><strong class="big">{value}</strong></div>
  {/each}
  {#each specs as spec (spec.label)}
    <div class="card" title={spec.label === "explicitTps" ? t("explicitTpsHint") : undefined}>
      <div class="muted">{t(spec.label)}</div>
      <strong class="big">{formatMetric(metrics?.[spec.label] ?? null, spec)}</strong>
    </div>
  {/each}
</div>

<div class="charts">
  {#each charted as spec (spec.label)}
    <Chart label={t(spec.label)} values={history.map((point) => point.values[spec.label] ?? null)} empty={t("noChart")} unavailable={t("chartUnavailable")} format={(value) => formatMetric(value, spec)} />
  {/each}
  {#if sessionCharts}
    {#each SESSION_SERIES as key}
      <Chart label={t(sessionLabels[key])} values={history.map((point) => point.values[key] ?? null)} empty={t("noChart")} unavailable={t("chartUnavailable")} format={(value) => formatNumber(value)} />
    {/each}
  {/if}
</div>
<div class="muted hint">{t("chartHint")}</div>

<style>
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; flex-shrink: 0; }
  .charts { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 8px; flex-shrink: 0; }
  .big { font-size: 20px; }
  :global(.compact) .grid { grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 6px; }
  :global(.compact) .big { font-size: 15px; }
  :global(.compact) .hint { display: none; }
</style>
