<script lang="ts">
  import { untrack } from "svelte";
  import type { DbxPlugin } from "../host/dbx";
  import type { MessageKey, Translate } from "../i18n";
  import type { MonitorController, MonitorState } from "../monitor/controller";
  import { errorKeys } from "../monitor/errors";
  import type { ExtraData, ExtraId, MonitorAdapter } from "../monitor/types";
  import type { SessionView } from "../monitor/views";
  import Analytics from "./Analytics.svelte";
  import Locks from "./Locks.svelte";
  import Metrics from "./Metrics.svelte";
  import Overview from "./Overview.svelte";
  import Replication from "./Replication.svelte";
  import Scheduler from "./Scheduler.svelte";
  import SessionTable from "./SessionTable.svelte";
  import Timeline from "./Timeline.svelte";
  import Unavailable from "./Unavailable.svelte";
  import Waits from "./Waits.svelte";

  // Every view of one connection. The parent owns the controller and recreates
  // this component per server, so adapter and controller are fixed.
  let { t, plugin, adapter, monitor, controller, compact = false, revealSql = $bindable(false), longQueryS = $bindable(60) }: {
    t: Translate;
    plugin?: DbxPlugin | undefined;
    adapter: MonitorAdapter;
    monitor: MonitorState;
    controller: MonitorController;
    compact?: boolean;
    revealSql?: boolean;
    longQueryS?: number;
  } = $props();

  type Tab = "overview" | SessionView | "locks" | "waits" | "innodb" | "analytics" | "scheduler" | "replication" | "timeline";
  const innodbSpecs = untrack(() => adapter.metrics.filter((spec) => spec.section === "innodb"));
  const overviewSpecs = untrack(() => adapter.metrics.filter((spec) => spec.section !== "innodb"));
  const optional = <T extends Tab>(present: boolean, id: T, label: MessageKey): [Tab, MessageKey][] => (present ? [[id, label]] : []);
  const tabs: [Tab, MessageKey][] = untrack(() => [
    ["overview", "tabOverview"],
    ["sessions", "tabSessions"],
    ["processes", "tabProcesses"],
    ["queries", "tabQueries"],
    ["transactions", "tabTransactions"],
    ["locks", "tabLocks"],
    ["waits", "tabWaits"],
    ...optional(innodbSpecs.length > 0, "innodb", "tabInnodb"),
    ...optional("analytics" in adapter.extras, "analytics", "tabAnalytics"),
    ...optional("scheduler" in adapter.extras, "scheduler", "tabScheduler"),
    ...optional("replication" in adapter.extras, "replication", "tabReplication"),
    ["timeline", "tabTimeline"],
  ].filter(([id]) => !(adapter.omitTabs as readonly string[] | undefined)?.includes(id as string)) as [Tab, MessageKey][]);

  let tab = $state<Tab>("overview");

  let sessions = $derived(monitor.snapshot?.sessions);
  let overview = $derived(monitor.snapshot?.overview);
  let restricted = $derived(overview?.ok ? (overview.data.restrictedSessions ?? 0) : 0);
  let extraId = $derived<ExtraId | null>(tab === "analytics" || tab === "scheduler" || tab === "replication" ? tab : null);
  let extra = $derived(extraId ? monitor.extras[extraId] : undefined);
  let unavailable = $derived(monitor.info?.unavailable ?? {});

  // Locks and slow modules are sampled only while their view is open.
  $effect(() => {
    const include = tab === "locks";
    const current = controller;
    untrack(() => current.setIncludeLocks(include));
    return () => current.setIncludeLocks(false);
  });

  $effect(() => {
    const id = extraId;
    const current = controller;
    untrack(() => current.setActiveExtra(id));
    return () => current.setActiveExtra(null);
  });
</script>

<div class="view" class:dock={compact}>
  <div class="toolbar">
    {#if monitor.info}<strong>{monitor.info.vendor} {monitor.info.version}</strong><span class="muted">{monitor.info.database}</span>{/if}
    {#if monitor.snapshot}
      <span class="muted">{t("updatedAt", { time: new Date(monitor.snapshot.takenAt).toLocaleTimeString() })}</span>
    {/if}
  </div>

  {#if monitor.error}
    <div class="notice error" role="alert">
      <strong>{t(errorKeys[monitor.error.kind])}</strong>
      <div class="muted">{monitor.error.message}</div>
      {#if monitor.error.kind === "denied"}<div>{t("deniedHint")}</div>{/if}
      {#if monitor.snapshot}<div>{t("staleData")}</div>{/if}
    </div>
  {/if}
  {#if adapter.warning}<p class="notice">{t(adapter.warning)}</p>{/if}
  {#if restricted > 0}<p class="notice">{t("limitedVisibility", { count: restricted })}</p>{/if}
  {#if monitor.info && !monitor.info.canReadAllStats && restricted === 0}<p class="notice">{t(adapter.visibilityHint ?? "partialVisibility")}</p>{/if}

  <nav class="tabs">
    {#each tabs as [id, label]}
      <button type="button" aria-current={tab === id ? "page" : undefined} onclick={() => (tab = id)}>{t(label)}</button>
    {/each}
  </nav>

  <main>
    {#if tab === "timeline"}
      <Timeline {t} {plugin} dialect={adapter.dialect} events={monitor.events} bind:revealSql bind:longQueryS onclear={() => controller.clearEvents()} />
    {:else if !monitor.snapshot}
      <!-- A failure is already explained by the notice above. -->
      {#if !monitor.error}<div class="empty">{t("sampling")}</div>{/if}
    {:else if tab === "overview"}
      <Overview {t} {compact} sessionless={adapter.sessionless === true} info={monitor.info} section={monitor.snapshot.overview} specs={overviewSpecs} metrics={monitor.metrics} history={monitor.history} />
    {:else if tab === "innodb"}
      {#if overview && !overview.ok}
        <p class="notice error">{t("sectionFailed", { error: overview.error })}</p>
      {:else}
        <div class:{compact}><Metrics {t} specs={innodbSpecs} metrics={monitor.metrics} history={monitor.history} /></div>
      {/if}
    {:else if extraId}
      {#if unavailable[extraId]}
        <Unavailable {t} module={extraId} reason={unavailable[extraId]} />
      {:else if !extra}
        <div class="empty">{t("sampling")}</div>
      {:else if !extra.section.ok}
        <Unavailable {t} module={extraId} reason={extra.section.reason} error={extra.section.error} hints={adapter.grantHints ?? {}} />
      {:else}
        {#if extra.section.truncated}<p class="notice">{t("truncated")}</p>{/if}
        <div class="muted stamp">{t("updatedAt", { time: new Date(extra.takenAt).toLocaleTimeString() })}</div>
        {#if extraId === "analytics"}
          <Analytics {t} digests={extra.section.data as ExtraData["analytics"]} note={adapter.notes?.analytics ?? "analyticsNote"} />
        {:else if extraId === "scheduler"}
          <Scheduler {t} data={extra.section.data as ExtraData["scheduler"]} bind:revealSql definition={(schema, name) => controller.eventDefinition(schema, name)} />
        {:else}
          <Replication {t} data={extra.section.data as ExtraData["replication"]} {revealSql} />
        {/if}
      {/if}
    {:else if !sessions?.ok}
      <p class="notice error">{t("sectionFailed", { error: sessions?.error ?? "" })}</p>
    {:else}
      {#if sessions.truncated}<p class="notice">{t("truncated")}</p>{/if}
      {#if tab === "transactions" && unavailable.transactions}
        <Unavailable {t} module="transactions" reason={unavailable.transactions} />
      {:else if tab === "locks"}
        {#if unavailable.lockWaits}<Unavailable {t} module="lockWaits" reason={unavailable.lockWaits} />{/if}
        {#if unavailable.metadataLocks}<Unavailable {t} module="metadataLocks" reason={unavailable.metadataLocks} />{/if}
        <Locks {t} dialect={adapter.dialect} section={monitor.snapshot.locks} sessions={sessions.data} {revealSql} />
      {:else if tab === "waits"}
        <Waits {t} sessions={sessions.data} />
      {:else if tab === "sessions" || tab === "queries" || tab === "transactions" || tab === "processes"}
        {#key tab}<SessionTable {t} dialect={adapter.dialect} view={tab} sessions={sessions.data} bind:revealSql bind:longRunningS={longQueryS} />{/key}
      {/if}
    {/if}
  </main>
</div>

<style>
  .view { display: flex; flex-direction: column; gap: 8px; flex: 1; min-height: 0; }
  .notice { margin: 0; }
  .stamp { font-size: 11px; }
  /* Wrap rather than scroll: WebKitGTK's overlay scrollbar covers the tabs and takes their clicks. */
  .tabs { display: flex; flex-wrap: wrap; gap: 2px; border-bottom: 1px solid var(--dm-border); flex-shrink: 0; }
  .tabs button { border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: none; white-space: nowrap; }
  .tabs button[aria-current="page"] { border-bottom-color: var(--dm-primary); font-weight: 600; }
  main { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 8px; }
  .dock { gap: 4px; }
</style>
