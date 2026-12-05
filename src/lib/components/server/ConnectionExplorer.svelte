<script lang="ts">
  import { adapterFor } from "../../adapters/registry";
  import type { HostConnection } from "../../host/dbx";
  import type { Translate } from "../../i18n";
  import type { ServerEntry } from "../../server/manager";
  import type { Preferences } from "../../server/prefs";

  let { t, connections, entries, selected = $bindable(), prefs, onprefs, onrefresh }: {
    t: Translate;
    connections: HostConnection[];
    entries: ServerEntry[];
    selected: string[];
    prefs: Preferences;
    onprefs: (patch: Partial<Preferences>) => void;
    onrefresh: () => void;
  } = $props();

  let search = $state("");
  let engine = $state("");
  let stateFilter = $state("");
  let groupBy = $state<"none" | "engine" | "mine">("none");
  let groupName = $state("");

  const typeOf = (connection: HostConnection) => (connection.dbType ?? "").toLowerCase();
  const supported = (connection: HostConnection) => adapterFor(typeOf(connection)) !== null;
  let byId = $derived(new Map(entries.map((entry) => [entry.connection.id, entry])));
  let engines = $derived([...new Set(connections.map(typeOf))].sort());
  let favorites = $derived(new Set(prefs.favorites));
  let chosen = $derived(new Set(selected));

  function inState(connection: HostConnection): boolean {
    const entry = byId.get(connection.id);
    switch (stateFilter) {
      case "open":
        return connection.connected !== false;
      case "closed":
        return connection.connected === false;
      case "monitoring":
        return entry !== undefined;
      case "favorites":
        return favorites.has(connection.id);
      case "error":
        return Boolean(entry?.state.error);
      default:
        return true;
    }
  }

  let visible = $derived(
    connections
      .filter(
        (connection) =>
          (!search.trim() || connection.name.toLowerCase().includes(search.trim().toLowerCase())) &&
          (!engine || typeOf(connection) === engine) &&
          inState(connection),
      )
      .sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)) || a.name.localeCompare(b.name)),
  );

  let groups = $derived.by((): { name: string; mine: boolean; items: HostConnection[] }[] => {
    if (groupBy === "engine") {
      return engines.map((name) => ({ name, mine: false, items: visible.filter((item) => typeOf(item) === name) })).filter((group) => group.items.length);
    }
    if (groupBy === "mine") {
      const grouped = new Set(Object.values(prefs.groups).flat());
      return [
        ...Object.entries(prefs.groups).map(([name, ids]) => ({ name, mine: true, items: visible.filter((item) => ids.includes(item.id)) })),
        { name: t("ungrouped"), mine: false, items: visible.filter((item) => !grouped.has(item.id)) },
      ];
    }
    return [{ name: "", mine: false, items: visible }];
  });

  function toggle(id: string) {
    selected = chosen.has(id) ? selected.filter((item) => item !== id) : [...selected, id];
  }

  const eligible = (connection: HostConnection) => supported(connection) && connection.connected !== false;

  function toggleFavorite(id: string) {
    onprefs({ favorites: favorites.has(id) ? prefs.favorites.filter((item) => item !== id) : [...prefs.favorites, id] });
  }

  function saveGroup() {
    const name = groupName.trim();
    if (!name || selected.length === 0) return;
    onprefs({ groups: { ...prefs.groups, [name]: [...selected] } });
    groupName = "";
    groupBy = "mine";
  }

  function deleteGroup(name: string) {
    const rest = { ...prefs.groups };
    delete rest[name];
    onprefs({ groups: rest });
  }
</script>

<div class="explorer">
  <input type="search" placeholder={t("searchConnections")} aria-label={t("searchConnections")} bind:value={search} />
  <div class="filters">
    <select aria-label={t("groupEngine")} bind:value={engine}>
      <option value="">{t("allEngines")}</option>
      {#each engines as name}<option value={name}>{name}</option>{/each}
    </select>
    <select aria-label={t("state")} bind:value={stateFilter}>
      <option value="">{t("allStates")}</option>
      <option value="open">{t("stateOpen")}</option>
      <option value="closed">{t("stateClosed")}</option>
      <option value="monitoring">{t("stateMonitoring")}</option>
      <option value="error">{t("stateError")}</option>
      <option value="favorites">{t("favorites")}</option>
    </select>
    <select aria-label={t("groupBy")} bind:value={groupBy}>
      <option value="none">{t("groupNone")}</option>
      <option value="engine">{t("groupEngine")}</option>
      <option value="mine">{t("groupMine")}</option>
    </select>
  </div>
  <div class="actions">
    <button type="button" onclick={() => (selected = [...new Set([...selected, ...visible.filter(eligible).map((item) => item.id)])])}>{t("selectEligible")}</button>
    <button type="button" disabled={selected.length === 0} onclick={() => (selected = [])}>{t("clearSelection")}</button>
    <button type="button" onclick={onrefresh}>{t("refreshList")}</button>
  </div>
  <div class="muted">
    {t("selectedCount", { count: selected.length })}{#if visible.length !== connections.length}. {t("hiddenSelection", { shown: visible.length, total: connections.length })}{/if}
  </div>

  <div class="list">
    {#if visible.length === 0}<div class="muted">{t("noMatches")}</div>{/if}
    {#each groups as group (group.name)}
      {#if group.name}
        <div class="group">
          <strong>{group.name}</strong>
          <button type="button" class="link" onclick={() => (selected = [...new Set([...selected, ...group.items.filter(supported).map((item) => item.id)])])}>{t("selectGroup")}</button>
          {#if group.mine}<button type="button" class="link" onclick={() => deleteGroup(group.name)}>{t("deleteGroup")}</button>{/if}
        </div>
      {/if}
      {#each group.items as connection (connection.id)}
        {@const entry = byId.get(connection.id)}
        <div class="item" class:off={!supported(connection)}>
          <label>
            <input type="checkbox" checked={chosen.has(connection.id)} disabled={!supported(connection)} onchange={() => toggle(connection.id)} />
            <span class="dot" class:open={connection.connected !== false} class:error={Boolean(entry?.state.error)}></span>
            <span class="name" title={connection.name}>{connection.name}</span>
          </label>
          <button type="button" class="star" aria-label={t("favorite")} aria-pressed={favorites.has(connection.id)} onclick={() => toggleFavorite(connection.id)}>
            {favorites.has(connection.id) ? "★" : "☆"}
          </button>
          <div class="meta muted">
            {#if !supported(connection)}
              {t("noAdapter", { engine: typeOf(connection) || "?" })}
            {:else}
              {entry?.state.info ? `${entry.state.info.vendor} ${entry.state.info.version}` : typeOf(connection)}
              {#if entry?.admitting} · {t("admitting")}{:else if entry?.state.error} · {t("stateError")}{:else if entry} · {t("stateMonitoring")}{/if}
              {#if connection.connected === false} · {t("openInDbx")}{/if}
            {/if}
          </div>
        </div>
      {/each}
    {/each}
  </div>

  <div class="actions">
    <input type="search" placeholder={t("newGroup")} aria-label={t("newGroup")} bind:value={groupName} />
    <button type="button" disabled={!groupName.trim() || selected.length === 0} onclick={saveGroup}>{t("saveGroup")}</button>
  </div>
</div>

<style>
  .explorer { display: flex; flex-direction: column; gap: 6px; height: 100%; min-height: 0; padding: 8px; }
  .filters, .actions { display: flex; flex-wrap: wrap; gap: 4px; }
  .filters select { flex: 1 1 110px; min-width: 0; }
  .list { flex: 1; min-height: 80px; overflow-y: auto; display: flex; flex-direction: column; }
  .group { display: flex; align-items: center; gap: 8px; padding: 6px 0 2px; }
  .item { display: grid; grid-template-columns: minmax(0, 1fr) auto; padding: 3px 0; border-bottom: 1px solid var(--dm-border); }
  .item label { min-width: 0; }
  .name { overflow: hidden; text-overflow: ellipsis; }
  .meta { grid-column: 1 / -1; font-size: 11px; padding-left: 28px; }
  .off .name { color: var(--dm-muted-fg); }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dm-border); flex-shrink: 0; }
  .dot.open { background: #16a34a; }
  .dot.error { background: var(--dm-danger); }
  .star, .link { height: auto; border: 0; background: none; padding: 0 4px; }
  .link { color: var(--dm-primary); font-size: 11px; }
</style>
