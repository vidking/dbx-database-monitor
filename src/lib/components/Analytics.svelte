<script lang="ts">
  import type { MessageKey, Translate } from "../i18n";
  import { formatDuration, formatNumber, UNAVAILABLE } from "../monitor/format";
  import type { Digest } from "../monitor/types";

  let { t, digests, note = "analyticsNote" }: { t: Translate; digests: Digest[]; note?: MessageKey } = $props();

  type Key = Exclude<keyof Digest, "schema" | "text" | "lastSeen">;
  const columns: [Key, MessageKey, "time" | "count"][] = [
    ["calls", "calls", "count"],
    ["totalS", "totalTime", "time"],
    ["avgS", "avgTime", "time"],
    ["rowsExamined", "rowsExamined", "count"],
    ["rowsSent", "rowsSent", "count"],
    ["tmpTables", "tmpTables", "count"],
    ["tmpDiskTables", "tmpDisk", "count"],
    ["fullScans", "fullScans", "count"],
    ["noIndexUsed", "noIndex", "count"],
  ];

  let sortKey = $state<Key>("totalS");
  let search = $state("");
  let selected = $state<Digest | null>(null);
  let rows = $derived.by(() => {
    const needle = search.trim().toLowerCase();
    return digests
      .filter((item) => !needle || `${item.schema ?? ""} ${item.text ?? ""}`.toLowerCase().includes(needle))
      .sort((a, b) => (b[sortKey] ?? -1) - (a[sortKey] ?? -1));
  });
</script>

<div class="toolbar">
  <input type="search" placeholder={t("search")} aria-label={t("search")} bind:value={search} />
  <span class="muted note">{t(note)}</span>
</div>
{#if rows.length === 0}
  <div class="empty">{t("noRows")}</div>
{:else}
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>{t("query")}</th>
          <th>{t("database")}</th>
          {#each columns as [key, label]}
            <th aria-sort={sortKey === key ? "descending" : "none"}>
              <button type="button" onclick={() => (sortKey = key)}>{t(label)}{sortKey === key ? " ↓" : ""}</button>
            </th>
          {/each}
          <th>{t("lastSeen")}</th>
        </tr>
      </thead>
      <tbody>
        {#each rows as item}
          <tr onclick={() => (selected = item)}>
            <td class="query mono"><button type="button" class="link" onclick={() => (selected = item)}>{item.text ?? UNAVAILABLE}</button></td>
            <td>{item.schema ?? UNAVAILABLE}</td>
            {#each columns as [key, , kind]}
              <td>{kind === "time" ? formatDuration(item[key]) : formatNumber(item[key])}</td>
            {/each}
            <td>{item.lastSeen ?? UNAVAILABLE}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
{#if selected}
  <section class="card" aria-label={t("details")}>
    <div class="toolbar"><strong>{t("details")}</strong><button type="button" class="end" onclick={() => (selected = null)}>{t("close")}</button></div>
    <pre class="mono">{selected.text ?? UNAVAILABLE}</pre>
  </section>
{/if}

<style>
  .note { font-size: 11px; }
  .link { height: auto; max-width: 100%; overflow: hidden; text-overflow: ellipsis; border: 0; padding: 0; background: none; text-align: left; }
  .end { margin-left: auto; }
  section { flex-shrink: 0; }
  pre { white-space: pre-wrap; word-break: break-word; height: 90px; resize: vertical; overflow: auto; margin: 8px 0 0; }
</style>
