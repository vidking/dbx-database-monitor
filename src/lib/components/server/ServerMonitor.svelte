<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { adapterFor } from "../../adapters/registry";
  import type { WorkbenchContext } from "../../host/context";
  import { DOCK_COMMAND_ID, type DbxPlugin, type HostConnection } from "../../host/dbx";
  import { watchVisibility } from "../../host/visibility";
  import type { MessageKey, Translate } from "../../i18n";
  import { errorKeys, errorMessage } from "../../monitor/errors";
  import { EVENT_LIMIT } from "../../monitor/events";
  import { clampSeconds, COLLECTORS, isStale, LIMITS, MAX_INTERVAL_S, PROFILE_IDS, resolveIntervals, type CollectorId, type ProfileId } from "../../monitor/schedule";
  import { ServerMonitorManager, type ServerEntry } from "../../server/manager";
  import { DEFAULTS, hasRetiredKeys, parsePreferences, type Preferences } from "../../server/prefs";
  import { processRows, updatePins, type Pin } from "../../server/processes";
  import MonitorView from "../MonitorView.svelte";
  import Timeline from "../Timeline.svelte";
  import Comparison from "./Comparison.svelte";
  import ConnectionExplorer from "./ConnectionExplorer.svelte";
  import Health from "./Health.svelte";
  import ProcessList from "./ProcessList.svelte";
  import ServerCards from "./ServerCards.svelte";

  let { plugin, t, surface, preselect, connections, listError, onrefreshlist }: {
    plugin: DbxPlugin;
    t: Translate;
    surface: WorkbenchContext["surface"];
    /** Connection the workbench was opened from; selected, never started. */
    preselect: string | null;
    connections: HostConnection[];
    listError: string;
    onrefreshlist: () => void;
  } = $props();

  type View = "processes" | "servers" | "health" | "variables" | "status" | "timeline" | "detail";
  const views: [View, MessageKey][] = [
    ["processes", "viewProcesses"],
    ["servers", "viewServers"],
    ["health", "viewHealth"],
    ["variables", "tabVariables"],
    ["status", "tabStatus"],
    ["timeline", "tabTimeline"],
    ["detail", "viewDetail"],
  ];
  const profileNames: Record<ProfileId, MessageKey> = { lightweight: "profileLightweight", balanced: "profileBalanced", intensive: "profileIntensive", custom: "profileCustom" };
  const collectorNames: Record<CollectorId, MessageKey> = {
    processes: "viewProcesses",
    locks: "tabLocks",
    status: "tabStatus",
    replication: "tabReplication",
    analytics: "tabAnalytics",
    variables: "tabVariables",
    scheduler: "tabScheduler",
  };
  /** The merged timeline keeps only the newest events of all servers together. */
  const MERGED_EVENTS = EVENT_LIMIT * 4;
  const PREFS_KEY = "preferences";

  let root: HTMLElement;
  let manager: ServerMonitorManager | undefined;
  let entries = $state.raw<ServerEntry[]>([]);
  let prefs = $state.raw<Preferences>(DEFAULTS);
  let selected = $state.raw<string[]>([]);
  let pins = $state.raw<Pin[]>([]);
  let view = $state<View>("processes");
  let detailId = $state("");
  let paused = $state(false);
  let auto = $state(true);
  let hidden = $state(false);
  let frequencies = $state(false);
  let now = $state(Date.now());
  let revealSql = $state(false);
  let longQueryS = $state(60);
  let explorer = $state(true);
  let hostError = $state("");

  // Here and not in the process list: revoked data must go whatever view is open.
  $effect(() => {
    const next = updatePins(pins, processRows(entries), entries);
    if (next.length !== pins.length || next.some((pin, index) => pin.row !== pins[index]!.row || pin.gone !== pins[index]!.gone)) pins = next;
  });

  let storage = $derived(plugin.capabilities.storage !== false ? plugin.storage : undefined);
  let running = $derived(new Set(entries.map((entry) => entry.connection.id)));
  let startable = $derived(connections.filter((item) => selected.includes(item.id) && !running.has(item.id) && adapterFor((item.dbType ?? "").toLowerCase())));
  let intervals = $derived(resolveIntervals(prefs.profile, prefs.custom));
  let stale = $derived(entries.filter((entry) => !entry.state.error && isStale(entry.state.snapshot?.takenAt ?? null, intervals, now)));
  let detail = $derived(entries.find((entry) => entry.connection.id === detailId) ?? entries[0]);
  let events = $derived(
    entries
      .flatMap((entry) =>
        entry.state.events.map((event) => ({
          ...event,
          server: entry.connection.name,
          dialect: entry.adapter.dialect,
          key: `${entry.connection.id}:${event.id}`,
          // CURRENT_USER() carries a host part on MySQL.
          ownAccount: event.user !== null && event.user === entry.state.info?.user.split("@")[0],
        })),
      )
      .sort((a, b) => a.at - b.at)
      .slice(-MERGED_EVENTS),
  );

  function savePrefs(patch: Partial<Preferences>) {
    prefs = { ...prefs, ...patch };
    // Preferences are a convenience; a host that refuses to store them is not an error.
    void storage?.set(PREFS_KEY, $state.snapshot(prefs)).catch((error) => (hostError = errorMessage(error)));
  }

  function start() {
    paused = false;
    manager?.hold("user", false);
    void manager?.start(startable);
  }

  /** Deselected servers stop being queried at once. */
  $effect(() => {
    const keep = new Set(selected);
    untrack(() => {
      for (const entry of manager?.list() ?? []) if (!keep.has(entry.connection.id)) manager!.stop(entry.connection.id);
    });
  });

  $effect(() => {
    const id = preselect;
    untrack(() => {
      if (id && !selected.includes(id)) selected = [...selected, id];
      if (id) detailId = id;
    });
  });

  $effect(() => {
    const seconds = longQueryS;
    untrack(() => manager?.setLongQueryThreshold(seconds));
  });

  $effect(() => {
    const extra = view === "variables" || view === "status" ? view : null;
    // The detail view then chooses its own module for its server.
    untrack(() => manager?.setActiveExtra(extra));
  });

  $effect(() => {
    // Read first: `manager?.…` would skip the arguments, and with them the tracking.
    const holdUser = paused;
    const holdManual = !auto;
    manager?.hold("user", holdUser);
    manager?.hold("manual", holdManual);
  });

  function changeProfile(profile: ProfileId) {
    // A new custom profile starts from what was in use.
    const custom = profile === "custom" && Object.keys(prefs.custom).length === 0 ? { ...intervals } : prefs.custom;
    savePrefs({ profile, custom });
    manager?.setSchedule(resolveIntervals(profile, custom));
  }

  function changeInterval(id: CollectorId, seconds: number) {
    const custom = { ...intervals, [id]: clampSeconds(id, seconds) };
    savePrefs({ profile: "custom", custom });
    manager?.setSchedule(resolveIntervals("custom", custom));
  }

  function stop(id: string) {
    selected = selected.filter((item) => item !== id);
  }

  function open(id: string) {
    detailId = id;
    view = "detail";
  }

  async function openDock() {
    try {
      const result = await plugin.executeCommand(DOCK_COMMAND_ID, preselect ? { connectionId: preselect } : {});
      hostError = result.error ?? "";
    } catch (error) {
      hostError = errorMessage(error);
    }
  }

  onMount(() => {
    explorer = surface !== "dock";
    const instance = new ServerMonitorManager({
      queryData: (request) => plugin.queryData(request),
      adapterFor,
      onChange: (next) => (entries = next),
      intervals: resolveIntervals(prefs.profile, prefs.custom),
      jitter: 0.1,
      staggerMs: 150,
    });
    manager = instance;
    void storage
      ?.get(PREFS_KEY)
      .then((stored) => {
        prefs = parsePreferences(stored);
        if (hasRetiredKeys(stored)) savePrefs({});
        instance.setSchedule(resolveIntervals(prefs.profile, prefs.custom));
      })
      .catch((error) => (hostError = errorMessage(error)));
    const stopWatching = watchVisibility(root, (visible) => {
      hidden = !visible;
      instance.hold("hidden", !visible);
    });
    const clock = setInterval(() => (now = Date.now()), 5000);
    const offClose = plugin.workbench?.onClose(() => instance.dispose());
    return () => {
      clearInterval(clock);
      offClose?.();
      stopWatching();
      instance.dispose();
    };
  });
</script>

<div class="app" class:dock={surface === "dock"} bind:this={root}>
  <header class="toolbar">
    <button type="button" aria-pressed={explorer} onclick={() => (explorer = !explorer)}>{t("connectionsPanel")}</button>
    <button type="button" class="primary" disabled={startable.length === 0} onclick={start}>{t("startMonitoring")}</button>
    <button type="button" disabled={entries.length === 0} onclick={() => manager?.stopAll()}>{t("stopMonitoring")}</button>
    <button type="button" disabled={entries.length === 0} onclick={() => (paused = !paused)}>{t(paused ? "resume" : "pause")}</button>
    <button type="button" disabled={entries.length === 0} onclick={() => manager?.refresh()}>{t("refresh")}</button>
    <label><input type="checkbox" bind:checked={auto} />{t("autoRefresh")}</label>
    <label title={t("profileNote")}>{t("profile")}
      <select value={prefs.profile} onchange={(event) => changeProfile(event.currentTarget.value as ProfileId)}>
        {#each PROFILE_IDS as id}<option value={id}>{t(profileNames[id])}</option>{/each}
      </select>
    </label>
    <button type="button" aria-pressed={frequencies} onclick={() => (frequencies = !frequencies)}>{t("frequencies")}</button>
    <span class="status" class:live={entries.length > 0 && !paused && auto && !hidden} role="status" title={t("sampleNote")}>
      ● {entries.length === 0 ? t("stopped") : t(paused ? "paused" : hidden ? "hidden" : !auto ? "paused" : "live")}
    </span>
    <span class="muted">{t("monitoringCount", { count: entries.length })}</span>
    <span class="spacer"></span>
    {#if surface === "tab"}<button type="button" onclick={openDock}>{t("openDock")}</button>{/if}
  </header>

  {#if frequencies}
    <div class="frequencies card">
      {#each COLLECTORS as id}
        <label>{t(collectorNames[id])}
          <input
            class="short"
            type="number"
            min={LIMITS[id].manual ? 0 : LIMITS[id].min}
            max={MAX_INTERVAL_S}
            value={intervals[id]}
            onchange={(event) => changeInterval(id, Number(event.currentTarget.value))}
          />
        </label>
      {/each}
      <span class="muted">{t("frequenciesNote")}</span>
    </div>
  {/if}
  {#if hostError}<p class="notice error">{hostError}</p>{/if}
  {#if listError}<p class="notice error">{listError}</p>{/if}
  {#if !storage}<p class="muted">{t("storageMissing")}</p>{/if}

  <div class="body">
    <aside hidden={!explorer}>
      <ConnectionExplorer {t} {connections} {entries} bind:selected {prefs} onprefs={savePrefs} onrefresh={onrefreshlist} />
    </aside>
    <section class="content">
      <nav class="tabs">
        {#each views as [id, label]}
          <button type="button" aria-current={view === id ? "page" : undefined} onclick={() => (view = id)}>{t(label)}</button>
        {/each}
      </nav>
      <main>
        {#if entries.length === 0}
          <div class="empty">{t("pickAndStart")}</div>
        {:else if view === "processes"}
          {#each stale.filter((entry) => !entry.state.slow) as entry (entry.connection.id)}
            <p class="notice">{t("serverError", { server: entry.connection.name, error: t("staleSince", { time: new Date(entry.state.snapshot!.takenAt).toLocaleTimeString() }) })}</p>
          {/each}
          {#each entries.filter((entry) => entry.state.slow && !entry.state.error) as entry (entry.connection.id)}
            <p class="notice">{t("serverError", { server: entry.connection.name, error: t("slowServer") })}</p>
          {/each}
          {#each entries.filter((entry) => entry.state.error) as entry (entry.connection.id)}
            <p class="notice error">{t("serverError", { server: entry.connection.name, error: `${t(errorKeys[entry.state.error!.kind])} (${entry.state.error!.message})` })}</p>
          {/each}
          {#each entries.filter((entry) => entry.state.info && !entry.state.info.canReadAllStats) as entry (entry.connection.id)}
            <p class="notice">{t("serverError", { server: entry.connection.name, error: t(entry.adapter.visibilityHint ?? "partialVisibility") })}</p>
          {/each}
          {#each entries.filter((entry) => entry.adapter.sessionless) as entry (entry.connection.id)}
            <p class="notice">{t("serverError", { server: entry.connection.name, error: t("noServerSessions") })}</p>
          {/each}
          {#each entries.filter((entry) => entry.adapter.warning) as entry (entry.connection.id)}
            <p class="notice">{t("serverError", { server: entry.connection.name, error: t(entry.adapter.warning!) })}</p>
          {/each}
          <ProcessList {t} {plugin} {entries} {prefs} onprefs={savePrefs} bind:pins bind:revealSql bind:longQueryS />
        {:else if view === "servers"}
          <ServerCards {t} {entries} {intervals} {now} onopen={open} onstop={stop} />
        {:else if view === "health"}
          <Health {t} {plugin} {entries} {longQueryS} onopen={open} />
        {:else if view === "variables" || view === "status"}
          {#key view}<Comparison {t} {plugin} {entries} kind={view} bind:revealSql />{/key}
        {:else if view === "timeline"}
          <Timeline {t} {plugin} multiServer dialect="mysql" {events} bind:revealSql bind:longQueryS onclear={() => manager?.list().forEach((entry) => entry.controller.clearEvents())} />
        {:else if detail}
          <label>{t("colServer")}
            <select value={detail.connection.id} onchange={(event) => (detailId = event.currentTarget.value)}>
              {#each entries as entry (entry.connection.id)}<option value={entry.connection.id}>{entry.connection.name}</option>{/each}
            </select>
          </label>
          {#key `${detail.connection.id}:${detail.adapter.engine}`}
            <MonitorView {t} {plugin} adapter={detail.adapter} monitor={detail.state} controller={detail.controller} compact={surface === "dock"} bind:revealSql bind:longQueryS />
          {/key}
        {/if}
      </main>
    </section>
  </div>
  <footer class="muted">{t("sampleNote")}</footer>
</div>

<style>
  .app { display: flex; flex-direction: column; gap: 6px; height: 100%; padding: 8px 10px; overflow: hidden; }
  .spacer { flex: 1; }
  .primary { border-color: var(--dm-primary); font-weight: 600; }
  button:disabled { opacity: 0.5; cursor: default; }
  .short { width: 80px; height: 28px; border: 1px solid var(--dm-border); border-radius: var(--dm-radius); background: var(--dm-bg); padding: 0 6px; }
  .frequencies { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; flex-shrink: 0; }
  .status { color: var(--dm-warn); }
  .status.live { color: #16a34a; }
  .notice { margin: 0; }
  .body { flex: 1; min-height: 0; display: flex; gap: 8px; }
  aside { width: 270px; min-width: 200px; max-width: 480px; resize: horizontal; overflow: hidden; flex-shrink: 0; border: 1px solid var(--dm-border); border-radius: var(--dm-radius); }
  aside[hidden] { display: none; }
  .content { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .tabs { display: flex; flex-wrap: wrap; gap: 2px; border-bottom: 1px solid var(--dm-border); flex-shrink: 0; }
  .tabs button { border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: none; }
  .tabs button[aria-current="page"] { border-bottom-color: var(--dm-primary); font-weight: 600; }
  main { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 6px; }
  footer { font-size: 11px; flex-shrink: 0; }
  .dock footer { display: none; }
</style>
