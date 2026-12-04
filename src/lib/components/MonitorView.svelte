<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { adapterFor, createRunner } from "../adapters/registry";
  import type { ConnectionTarget, WorkbenchContext } from "../host/context";
  import { DOCK_COMMAND_ID, type DbxPlugin, type HostConnection } from "../host/dbx";
  import { watchVisibility } from "../host/visibility";
  import type { MessageKey, Translate } from "../i18n";
  import { MonitorController, type MonitorState } from "../monitor/controller";
  import { errorMessage, type ErrorKind } from "../monitor/errors";
  import type { ExtraData, ExtraId } from "../monitor/types";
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

  let { plugin, target, t, surface, connections, onpick }: {
    plugin: DbxPlugin;
    target: ConnectionTarget;
    t: Translate;
    surface: WorkbenchContext["surface"];
    connections: HostConnection[];
    onpick: (id: string) => void;
  } = $props();

  type Tab = "overview" | SessionView | "locks" | "waits" | "innodb" | ExtraId | "timeline";
  // The parent recreates this component per connection, so the engine is fixed.
  const adapter = untrack(() => adapterFor(target.dbType)!);
  const innodbSpecs = adapter.metrics.filter((spec) => spec.section === "innodb");
  const overviewSpecs = adapter.metrics.filter((spec) => spec.section !== "innodb");
  const optional = <T extends Tab>(present: boolean, id: T, label: MessageKey): [Tab, MessageKey][] => (present ? [[id, label]] : []);
  const tabs: [Tab, MessageKey][] = [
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
  ];
  const errorKeys: Record<ErrorKind, MessageKey> = {
    denied: "errorDenied",
    closed: "errorClosed",
    timeout: "errorTimeout",
    permission: "errorPermission",
    unsupported: "errorUnsupported",
    other: "errorOther",
  };
  const intervals = [2, 5, 10, 30, 60];

  let root: HTMLElement;
  let controller: MonitorController | undefined;
  let monitor = $state.raw<MonitorState>({ info: null, snapshot: null, metrics: null, history: [], extras: {}, events: [], error: null, sampling: false });
  let tab = $state<Tab>("overview");
  let intervalS = $state(5);
  let userPaused = $state(false);
  let hidden = $state(false);
  let revealSql = $state(false);
  let longQueryS = $state(60);
  let dockError = $state("");

  let status = $derived<MessageKey>(
    monitor.error?.kind === "denied" || monitor.error?.kind === "unsupported" ? "stopped" : userPaused ? "paused" : hidden ? "hidden" : monitor.error ? "retrying" : monitor.snapshot ? "live" : "sampling",
  );
  let sessions = $derived(monitor.snapshot?.sessions);
  let overview = $derived(monitor.snapshot?.overview);
  let restricted = $derived(overview?.ok ? (overview.data.restrictedSessions ?? 0) : 0);
  let extraId = $derived<ExtraId | null>(tab === "analytics" || tab === "scheduler" || tab === "replication" ? tab : null);
  let extra = $derived(extraId ? monitor.extras[extraId] : undefined);
  let unavailable = $derived(monitor.info?.unavailable ?? {});

  function togglePause() {
    userPaused = !userPaused;
    if (userPaused) controller?.pause("user");
    else controller?.resume("user");
  }

  async function openDock() {
    try {
      const result = await plugin.executeCommand(DOCK_COMMAND_ID, { ...target });
      dockError = result.error ?? "";
    } catch (error) {
      dockError = errorMessage(error);
    }
  }

  $effect(() => {
    const include = tab === "locks";
    untrack(() => controller?.setIncludeLocks(include));
  });

  $effect(() => {
    const id = extraId;
    untrack(() => controller?.setActiveExtra(id));
  });

  $effect(() => {
    const seconds = longQueryS;
    untrack(() => controller?.setLongQueryThreshold(seconds));
  });

  onMount(() => {
    // The parent recreates this component per connection, so these are stable.
    const instance = new MonitorController(
      adapter,
      createRunner((request) => plugin.queryData(request), target.connectionId, target.database),
      intervalS * 1000,
      (next) => (monitor = next),
    );
    controller = instance;
    const stopWatching = watchVisibility(root, (visible) => {
      hidden = !visible;
      if (visible) instance.resume("hidden");
      else instance.pause("hidden");
    });
    const offClose = plugin.workbench?.onClose(() => instance.dispose());
    instance.start();
    return () => {
      offClose?.();
      stopWatching();
      instance.dispose();
    };
  });
</script>

<div class="view" class:dock={surface === "dock"} bind:this={root}>
  <header class="toolbar">
    <select aria-label={t("connection")} value={target.connectionId} onchange={(event) => onpick(event.currentTarget.value)}>
      {#if !connections.some((connection) => connection.id === target.connectionId)}
        <option value={target.connectionId}>{target.name || target.connectionId}</option>
      {/if}
      {#each connections as connection (connection.id)}
        <option value={connection.id}>{connection.name}</option>
      {/each}
    </select>
    {#if monitor.info}<span class="muted">{monitor.info.vendor} {monitor.info.version}{monitor.info.database ? ` · ${monitor.info.database}` : ""}</span>{/if}
    <span class="status {status}" role="status" title={t("sampleNote")}>● {t(status)}</span>
    {#if monitor.snapshot}
      <span class="muted">{t("updatedAt", { time: new Date(monitor.snapshot.takenAt).toLocaleTimeString() })}</span>
    {/if}
    <span class="spacer"></span>
    <label>
      {t("refreshEvery")}
      <select bind:value={intervalS} onchange={() => controller?.setInterval(intervalS * 1000)}>
        {#each intervals as seconds}<option value={seconds}>{seconds} s</option>{/each}
      </select>
    </label>
    <button type="button" onclick={togglePause}>{t(userPaused ? "resume" : "pause")}</button>
    <button type="button" disabled={monitor.sampling} onclick={() => controller?.refresh()}>{t("refresh")}</button>
    {#if surface === "tab"}<button type="button" onclick={openDock}>{t("openDock")}</button>{/if}
  </header>

  {#if dockError}<p class="notice error">{dockError}</p>{/if}
  {#if monitor.error}
    <div class="notice error" role="alert">
      <strong>{t(errorKeys[monitor.error.kind])}</strong>
      <div class="muted">{monitor.error.message}</div>
      {#if monitor.error.kind === "denied"}<div>{t("deniedHint")}</div>{/if}
      {#if monitor.snapshot}<div>{t("staleData")}</div>{/if}
    </div>
  {/if}
  {#if restricted > 0}<p class="notice">{t("limitedVisibility", { count: restricted })}</p>{/if}
  {#if adapter.engine === "mysql" && monitor.info && !monitor.info.canReadAllStats}<p class="notice">{t("needsProcess")}</p>{/if}

  <nav class="tabs">
    {#each tabs as [id, label]}
      <button type="button" aria-current={tab === id ? "page" : undefined} onclick={() => (tab = id)}>{t(label)}</button>
    {/each}
  </nav>

  <main>
    {#if tab === "timeline"}
      <Timeline {t} dialect={adapter.dialect} events={monitor.events} bind:revealSql bind:longQueryS onclear={() => controller?.clearEvents()} />
    {:else if !monitor.snapshot}
      <!-- A failure is already explained by the notice above. -->
      {#if !monitor.error}<div class="empty">{t("sampling")}</div>{/if}
    {:else if tab === "overview"}
      <Overview {t} compact={surface === "dock"} info={monitor.info} section={monitor.snapshot.overview} specs={overviewSpecs} metrics={monitor.metrics} history={monitor.history} />
    {:else if tab === "innodb"}
      {#if overview && !overview.ok}
        <p class="notice error">{t("sectionFailed", { error: overview.error })}</p>
      {:else}
        <div class:compact={surface === "dock"}><Metrics {t} specs={innodbSpecs} metrics={monitor.metrics} history={monitor.history} /></div>
      {/if}
    {:else if extraId}
      {#if unavailable[extraId]}
        <Unavailable {t} module={extraId} reason={unavailable[extraId]} />
      {:else if !extra}
        <div class="empty">{t("sampling")}</div>
      {:else if !extra.section.ok}
        <Unavailable {t} module={extraId} reason={extra.section.reason} error={extra.section.error} />
      {:else}
        {#if extra.section.truncated}<p class="notice">{t("truncated")}</p>{/if}
        <div class="muted stamp">{t("updatedAt", { time: new Date(extra.takenAt).toLocaleTimeString() })}</div>
        {#if extraId === "analytics"}
          <Analytics {t} digests={extra.section.data as ExtraData["analytics"]} />
        {:else if extraId === "scheduler"}
          <Scheduler {t} data={extra.section.data as ExtraData["scheduler"]} bind:revealSql definition={(schema, name) => controller!.eventDefinition(schema, name)} />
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
  <footer class="muted">{t("sampleNote")}</footer>
</div>

<style>
  .view { display: flex; flex-direction: column; gap: 8px; height: 100%; padding: 10px 12px; overflow: hidden; }
  .spacer { flex: 1; }
  .notice { margin: 0; }
  .stamp { font-size: 11px; }
  .status.live { color: #16a34a; }
  .status.sampling { color: var(--dm-muted-fg); }
  .status.paused, .status.hidden, .status.retrying { color: var(--dm-warn); }
  .status.stopped { color: var(--dm-danger); }
  /* Wrap rather than scroll: WebKitGTK's overlay scrollbar covers the tabs and takes their clicks. */
  .tabs { display: flex; flex-wrap: wrap; gap: 2px; border-bottom: 1px solid var(--dm-border); flex-shrink: 0; }
  .tabs button { border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: none; white-space: nowrap; }
  .tabs button[aria-current="page"] { border-bottom-color: var(--dm-primary); font-weight: 600; }
  main { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 8px; }
  footer { font-size: 11px; flex-shrink: 0; }
  .dock { gap: 4px; padding: 6px 8px; }
  .dock footer { display: none; }
</style>
