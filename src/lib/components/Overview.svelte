<script lang="ts">
  import type { Translate } from "../i18n";
  import type { HistoryPoint } from "../monitor/controller";
  import { formatDuration, formatNumber, formatPercent, UNAVAILABLE } from "../monitor/format";
  import type { Metrics as MetricValues, MetricSpec, Overview, Section, ServerInfo } from "../monitor/types";
  import Metrics from "./Metrics.svelte";

  let { t, info, section, specs, metrics, history, compact = false, sessionless = false }: {
    t: Translate;
    info: ServerInfo | null;
    section: Section<Overview>;
    specs: MetricSpec[];
    metrics: MetricValues | null;
    history: HistoryPoint[];
    /** Short surfaces such as the bottom dock. */
    compact?: boolean;
    /** A file database has no connections to count. */
    sessionless?: boolean;
  } = $props();

  const roles = { primary: "primary", standby: "standby", writable: "writable", readOnly: "readOnlyServer" } as const;
  let data = $derived(section.ok ? section.data : null);
  let usage = $derived(
    data && data.clientConnections !== null && data.maxConnections ? Math.min(1, data.clientConnections / data.maxConnections) : null,
  );
</script>

{#if !section.ok}
  <p class="notice error">{t("sectionFailed", { error: section.error })}</p>
{:else if data}
  <div class="overview" class:compact>
    <dl class="card facts">
      <div><dt>{t("product")}</dt><dd>{info ? `${info.vendor} ${info.version}` : UNAVAILABLE}</dd></div>
      <div><dt>{t("database")}</dt><dd>{info?.database || UNAVAILABLE}</dd></div>
      <div><dt>{t("user")}</dt><dd>{info?.user || UNAVAILABLE}</dd></div>
      <div><dt>{t("uptime")}</dt><dd>{formatDuration(data.uptimeS)}</dd></div>
      <div><dt>{t("role")}</dt><dd>{data.role === null ? UNAVAILABLE : t(roles[data.role])}</dd></div>
    </dl>

    {#if !sessionless}
    <div class="card">
      <div class="usage-head"><span class="muted">{t("connectionUse")}</span><strong>{formatPercent(usage)}</strong></div>
      <div class="bar" role="meter" aria-label={t("connectionUse")} aria-valuemin="0" aria-valuemax="100" aria-valuenow={usage === null ? undefined : Math.round(usage * 100)}>
        <span class:high={usage !== null && usage >= 0.85} style:width="{(usage ?? 0) * 100}%"></span>
      </div>
      <div class="muted">
        {t(data.reservedConnections === null ? "connectionUseSimple" : "connectionUseDetail", {
          used: formatNumber(data.clientConnections),
          max: formatNumber(data.maxConnections),
          reserved: formatNumber(data.reservedConnections),
        })}
      </div>
    </div>
    {/if}

    <Metrics
      {t}
      {specs}
      {metrics}
      {history}
      sessionCharts={!sessionless}
      tiles={sessionless ? [] : [
        [t("active"), formatNumber(data.active)],
        [t("idle"), formatNumber(data.idle)],
        [t("idleInTx"), formatNumber(data.idleInTransaction)],
        [t("lockWaiting"), formatNumber(data.lockWaiting)],
      ]}
    />
  </div>
{/if}

<style>
  .overview { display: flex; flex-direction: column; gap: 8px; }
  .bar { height: 6px; margin: 6px 0; border-radius: 999px; background: var(--dm-muted); overflow: hidden; }
  .bar span { display: block; height: 100%; border-radius: inherit; background: var(--dm-primary); }
  .bar span.high { background: var(--dm-danger); }
  /* In the dock the live values come first and the static facts shrink to a line. */
  .compact { gap: 6px; }
  .compact .facts { gap: 2px 16px; padding: 4px 10px; font-size: 12px; }
  .compact .facts div { display: flex; gap: 5px; }
  .compact :global(.card) { padding: 5px 10px; }
  .compact .bar { margin: 3px 0; }
  .facts { display: flex; flex-wrap: wrap; gap: 8px 28px; margin: 0; }
  dt { color: var(--dm-muted-fg); }
  dd { margin: 0; font-weight: 600; }
  .usage-head { display: flex; justify-content: space-between; }
</style>
