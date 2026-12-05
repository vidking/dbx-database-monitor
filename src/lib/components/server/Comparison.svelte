<script lang="ts">
  import type { DbxPlugin } from "../../host/dbx";
  import type { MessageKey, Translate } from "../../i18n";
  import { errorMessage } from "../../monitor/errors";
  import { formatNumber, UNAVAILABLE } from "../../monitor/format";
  import type { StatusData, StatusItem, Variable } from "../../monitor/types";
  import { compare } from "../../server/compare";
  import { toCsv, toJson } from "../../server/export";
  import type { ServerEntry } from "../../server/manager";
  import { saveText } from "./save";

  let { t, plugin, entries, kind, revealSql = $bindable(false) }: {
    t: Translate;
    plugin: DbxPlugin;
    entries: ServerEntry[];
    kind: "variables" | "status";
    revealSql?: boolean;
  } = $props();

  type Item = Variable | StatusItem;

  // Key MySQL-family figures, listed first and alone when asked.
  const PRIORITY = new Set(
    ("Uptime Threads_connected Threads_running Max_used_connections Connections Aborted_connects Aborted_clients Questions Queries Slow_queries " +
      "Bytes_received Bytes_sent Created_tmp_tables Created_tmp_disk_tables Innodb_buffer_pool_reads Innodb_buffer_pool_read_requests " +
      "Innodb_row_lock_waits Innodb_deadlocks Com_select Com_insert Com_update Com_delete " +
      "uptime_s numbackends xact_commit xact_rollback blks_read blks_hit deadlocks temp_files temp_bytes tup_returned tup_fetched").split(" "),
  );
  const RENDER_LIMIT = 800;

  let search = $state("");
  let onlyDifferences = $state(false);
  // svelte-ignore state_referenced_locally
  let onlyPriority = $state(kind === "status");
  let family = $state("");
  let detail = $state<string | null>(null);
  let notice = $state("");

  const FAMILY_NAMES: Record<string, string> = {
    mysql: "MySQL / MariaDB / Percona",
    postgres: "PostgreSQL",
    clickhouse: "ClickHouse",
    sqlserver: "SQL Server",
    oracle: "Oracle",
    sqlite: "SQLite",
    duckdb: "DuckDB",
    snowflake: "Snowflake",
  };

  // Names of different engine families are unrelated, so they are never mixed.
  let families = $derived([...new Set(entries.map((entry) => entry.adapter.dialect))].sort());
  let active = $derived(families.includes(family as never) ? family : (families[0] ?? ""));
  let members = $derived(entries.filter((entry) => entry.adapter.dialect === active));
  let columns = $derived(
    members.flatMap((entry) => {
      const section = entry.state.extras[kind]?.section;
      if (!section?.ok) return [];
      const items: Item[] = kind === "variables" ? (section.data as Variable[]) : (section.data as StatusData).items;
      return [{ connectionId: entry.connection.id, server: entry.connection.name, items: new Map(items.map((item) => [item.name, item])) }];
    }),
  );
  let failures = $derived(
    members.flatMap((entry) => {
      const section = entry.state.extras[kind]?.section;
      const error = section && !section.ok ? section.error : entry.state.error?.message;
      return error ? [{ server: entry.connection.name, error }] : [];
    }),
  );
  let all = $derived(compare(columns, (item) => item.value));
  let rows = $derived.by(() => {
    const needle = search.trim().toLowerCase();
    return all.filter(
      (row) =>
        (!onlyDifferences || row.differs) &&
        (kind !== "status" || !onlyPriority || PRIORITY.has(row.name)) &&
        (!needle || row.name.toLowerCase().includes(needle) || row.cells.some((item) => item && shownValue(item).toLowerCase().includes(needle))),
    );
  });
  let selected = $derived(detail ? (all.find((row) => row.name === detail) ?? null) : null);

  const isVariable = (item: Item): item is Variable => "sensitive" in item;

  function shownValue(item: Item | null): string {
    if (!item || item.value === null) return UNAVAILABLE;
    if (isVariable(item) && item.sensitive && !revealSql) return `•••• (${t("masked")})`;
    return item.value;
  }

  function change(item: Item | null): string {
    if (!item || isVariable(item)) return "";
    return item.rate === null ? "" : `${formatNumber(item.rate, 2)}${t("perSecond")}`;
  }

  async function copy(value: string) {
    try {
      await plugin.copy?.(value);
      notice = t("copied");
    } catch (error) {
      notice = errorMessage(error);
    }
  }

  async function exportAs(format: "csv" | "json") {
    const header = ["name", ...columns.map((column) => column.server)];
    const data = rows.map((row) => [row.name, ...row.cells.map((item) => (item && item.value !== null ? shownValue(item) : null))]);
    const body = format === "csv" ? toCsv(header, data) : toJson(header, data);
    notice = await saveText(plugin, t, `database-monitor-${kind}.${format}`, format === "csv" ? "text/csv" : "application/json", body);
  }

  function facts(item: Variable): [MessageKey, string][] {
    return [
      ["scope", t("scopeGlobal")],
      ["type", item.type ?? UNAVAILABLE],
      ["defaultValue", item.sensitive && !revealSql ? UNAVAILABLE : (item.defaultValue ?? UNAVAILABLE)],
      ["modifiable", item.modifiable === null ? UNAVAILABLE : t(item.modifiable ? "yes" : "no")],
    ];
  }
</script>

<div class="toolbar">
  {#if families.length > 1}
    <label>{t("engineFamily")}
      <select value={active} onchange={(event) => (family = event.currentTarget.value)}>
        {#each families as name}<option value={name}>{FAMILY_NAMES[name] ?? name}</option>{/each}
      </select>
    </label>
  {/if}
  <input type="search" placeholder={t("searchNames")} aria-label={t("searchNames")} bind:value={search} />
  {#if columns.length > 1}<label><input type="checkbox" bind:checked={onlyDifferences} />{t("onlyDifferences")}</label>{/if}
  {#if kind === "status"}<label><input type="checkbox" bind:checked={onlyPriority} />{t("onlyPriority")}</label>
  {:else}<label title={t("showSqlWarning")}><input type="checkbox" bind:checked={revealSql} />{t("showSql")}</label>{/if}
  <button type="button" disabled={rows.length === 0} onclick={() => exportAs("csv")}>{t("exportCsv")}</button>
  <button type="button" disabled={rows.length === 0} onclick={() => exportAs("json")}>{t("exportJson")}</button>
  {#if notice}<span class="muted" role="status">{notice}</span>{/if}
</div>
{#if columns.length > 1}<div class="muted note">{t("comparingServers", { count: columns.length })}</div>{/if}
<div class="muted note">{t(kind === "variables" ? (members[0]?.adapter.notes?.variables ?? "variablesNote") : "cumulativeNote")}</div>
{#each failures as failure}<p class="notice error">{t("serverError", failure)}</p>{/each}

{#if columns.length === 0}
  <div class="empty">{t("noComparable")}</div>
{:else}
  <div class="table-wrap">
    <!-- Fixed widths: with automatic layout long values push whole servers off screen. -->
    <table style:min-width="{220 + columns.length * (kind === "status" ? 210 : 140)}px">
      <thead>
        <tr>
          <th>{t("name")}</th>
          {#each columns as column (column.connectionId)}
            <th title={column.server}>{column.server}</th>
            {#if kind === "status"}<th>{t("sinceLast")}</th>{/if}
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each rows.slice(0, RENDER_LIMIT) as row (row.name)}
          <tr class:differs={kind === "variables" && columns.length > 1 && row.differs} class:selected={detail === row.name}>
            <td><button type="button" class="link" onclick={() => (detail = row.name)}>{row.name}</button></td>
            {#each row.cells as item, index (columns[index]!.connectionId)}
              <td class="value mono" title={shownValue(item)}>{shownValue(item)}</td>
              {#if kind === "status"}<td class="muted">{change(item)}</td>{/if}
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if rows.length > RENDER_LIMIT}<div class="muted">{t("rendered", { shown: RENDER_LIMIT, total: rows.length })}</div>{/if}
{/if}

{#if selected}
  <section class="card detail" aria-label={t("details")}>
    <div class="toolbar">
      <strong>{selected.name}</strong>
      <button type="button" class="close" onclick={() => (detail = null)}>{t("close")}</button>
    </div>
    {#each selected.cells as item, index (columns[index]!.connectionId)}
      {#if item}
        <div class="server">
          <strong>{columns[index]!.server}</strong>
          <span class="mono">{shownValue(item)}{isVariable(item) && item.unit ? ` ${item.unit}` : ""}</span>
          <button type="button" onclick={() => copy(shownValue(item))}>{t("copyValue")}</button>
          {#if isVariable(item)}
            {#each facts(item) as [label, value]}<span class="muted">{t(label)}: {value}</span>{/each}
            {#if item.description}<div class="muted">{item.description}</div>{/if}
          {/if}
        </div>
      {/if}
    {/each}
    {#if kind === "variables"}<div class="muted note">{t("adminNote")}</div>{/if}
  </section>
{/if}

<style>
  .note { font-size: 11px; }
  .notice { margin: 0; }
  .table-wrap { flex: 1; }
  table { table-layout: fixed; width: 100%; }
  th, td { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  th:first-child { width: 220px; }
  th:first-child, td:first-child { position: sticky; left: 0; background: var(--dm-bg); }
  th:first-child { z-index: 2; }
  tr.differs td { color: var(--dm-warn); }
  .link { height: auto; border: 0; background: none; padding: 0; color: inherit; }
  .detail { flex-shrink: 0; max-height: 40%; overflow: auto; }
  .close { margin-left: auto; }
  .server { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; margin-top: 6px; }
</style>
