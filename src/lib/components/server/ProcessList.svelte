<script lang="ts">
  import type { DbxPlugin } from "../../host/dbx";
  import type { MessageKey, Translate } from "../../i18n";
  import { errorMessage } from "../../monitor/errors";
  import { formatDuration, UNAVAILABLE } from "../../monitor/format";
  import { redactSql } from "../../monitor/redact";
  import { isLongRunning, isStaleIdleTransaction } from "../../monitor/views";
  import { toCsv, toJson } from "../../server/export";
  import type { ServerEntry } from "../../server/manager";
  import type { Preferences } from "../../server/prefs";
  import { cell, choices, NO_FILTER, processRows, sameProcess, selectProcesses, type ColumnId, type Pin, type ProcessRow } from "../../server/processes";
  import { formatSql } from "../../server/sqlFormat";
  import { saveText } from "./save";

  let { t, plugin, entries, prefs, onprefs, pins = $bindable(), revealSql = $bindable(false), longQueryS = $bindable(60) }: {
    t: Translate;
    plugin: DbxPlugin;
    entries: ServerEntry[];
    prefs: Preferences;
    onprefs: (patch: Partial<Preferences>) => void;
    pins: Pin[];
    revealSql?: boolean;
    longQueryS?: number;
  } = $props();

  const columns: [ColumnId, MessageKey, number][] = [
    ["server", "colServer", 130], ["engine", "colEngine", 110], ["pid", "colPid", 90], ["session", "colSession", 90],
    ["user", "user", 110], ["host", "colHost", 130], ["database", "database", 100], ["schema", "colSchema", 90],
    ["command", "command", 100], ["duration", "duration", 90], ["state", "state", 150], ["wait", "wait", 190],
    ["cpu", "colCpu", 80], ["blockedBy", "blockedBy", 100], ["transaction", "colTransaction", 100],
    ["application", "application", 110], ["query", "query", 360],
  ];
  const ROW_HEIGHT = 26;
  const OVERSCAN = 10;

  let filter = $state({ ...NO_FILTER });
  let sort = $state<{ column: ColumnId; descending: boolean }>({ column: "duration", descending: true });
  let selection = $state<{ key: string; column: ColumnId } | null>(null);
  let notice = $state("");
  let scrollTop = $state(0);
  let height = $state(400);
  // svelte-ignore state_referenced_locally
  let widths = $state<Record<string, number>>({ ...prefs.columnWidths });

  let rows = $derived(processRows(entries));
  let shown = $derived(columns.filter(([id]) => !prefs.hiddenColumns.includes(id)));
  // A gone or stale pinned row says so in its state column, which no longer holds
  // true; in the first column it would push the server name out of sight.
  let badgeAt = $derived(Math.max(0, shown.findIndex(([id]) => id === "state")));
  // Pinned sessions stay on top, whatever the filters say.
  let pinned = $derived(pins.map((pin, index) => ({ ...pin, pinned: true, id: `pin${index}` })));
  let ordered = $derived([
    ...pinned,
    ...selectProcesses(rows, filter, sort)
      .filter((row) => !pins.some((pin) => !pin.gone && sameProcess(pin.row, row)))
      .map((row) => ({ row, gone: false, pinned: false, id: row.key })),
  ]);
  let first = $derived(Math.max(0, Math.min(Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN, Math.max(0, ordered.length - 1))));
  let last = $derived(Math.min(ordered.length, first + Math.ceil(height / ROW_HEIGHT) + OVERSCAN * 2));
  let selected = $derived(selection ? (ordered.find((item) => item.row.key === selection!.key) ?? null) : null);
  let total = $derived(shown.reduce((sum, column) => sum + widthOf(column), 40));

  const widthOf = ([id, , width]: [ColumnId, MessageKey, number]) => widths[id] ?? width;

  const sqlOf = (row: ProcessRow) =>
    row.session.restricted ? t("restricted") : !row.session.query ? UNAVAILABLE : revealSql ? row.session.query : redactSql(row.session.query, row.dialect);

  function text(row: ProcessRow, column: ColumnId): string {
    if (column === "query") return sqlOf(row);
    const value = cell(row, column);
    if (column === "duration" || column === "cpu") return formatDuration(value as number | null);
    return value === null ? (column === "blockedBy" ? "" : UNAVAILABLE) : String(value);
  }

  function tone(row: ProcessRow): string {
    if (row.session.blockedBy.length > 0) return "danger";
    return isLongRunning(row.session, longQueryS) || isStaleIdleTransaction(row.session, longQueryS) ? "warn" : "";
  }

  function sortBy(column: ColumnId) {
    sort = { column, descending: sort.column === column ? !sort.descending : column === "duration" };
  }

  function togglePin(item: { row: ProcessRow; pinned: boolean }) {
    pins = item.pinned ? pins.filter((pin) => pin.row !== item.row) : [...pins, { row: item.row, gone: false }];
  }

  function toggleColumn(id: ColumnId) {
    const hidden = prefs.hiddenColumns;
    onprefs({ hiddenColumns: hidden.includes(id) ? hidden.filter((item) => item !== id) : [...hidden, id] });
  }

  function resize(event: PointerEvent, column: [ColumnId, MessageKey, number]) {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    const start = event.clientX;
    const width = widthOf(column);
    handle.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => (widths = { ...widths, [column[0]]: Math.max(50, width + next.clientX - start) });
    const done = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", done);
      handle.removeEventListener("pointercancel", done);
      onprefs({ columnWidths: { ...widths } });
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", done);
    handle.addEventListener("pointercancel", done);
  }

  async function copy(value: string) {
    if (!plugin.copy) return;
    try {
      await plugin.copy(value);
      notice = t("copied");
    } catch (error) {
      notice = errorMessage(error);
    }
  }

  async function exportAs(format: "csv" | "json") {
    const ids = shown.map(([id]) => id);
    const data = ordered.map(({ row }) => ids.map((id) => (id === "query" ? (row.session.query ? sqlOf(row) : null) : cell(row, id))));
    const header = ids.map((id) => (id === "duration" ? "duration_s" : id));
    const body = format === "csv" ? toCsv(header, data) : toJson(header, data);
    notice = await saveText(plugin, t, `database-monitor-processes.${format}`, format === "csv" ? "text/csv" : "application/json", body);
  }
</script>

<div class="toolbar">
  <input type="search" placeholder={t("search")} aria-label={t("search")} bind:value={filter.search} />
  <select aria-label={t("colServer")} bind:value={filter.server}>
    <option value="">{t("allServers")}</option>
    {#each entries as entry (entry.connection.id)}<option value={entry.connection.id}>{entry.connection.name}</option>{/each}
  </select>
  {#each [["database", "allDatabases"], ["user", "allUsers"], ["state", "allSessionStates"], ["command", "allCommands"]] as const as [key, label]}
    <select aria-label={t(label)} bind:value={filter[key]}>
      <option value="">{t(label)}</option>
      {#each choices(rows, key) as value}<option {value}>{value}</option>{/each}
    </select>
  {/each}
  <label>{t("minDuration")} <input class="short" type="number" min="0" bind:value={filter.minDurationS} /></label>
</div>
<div class="toolbar">
  <label>{t("longRunning")}
    <select bind:value={longQueryS}>{#each [5, 30, 60, 300, 900] as s}<option value={s}>{formatDuration(s)}</option>{/each}</select>
  </label>
  <label><input type="checkbox" bind:checked={filter.showMonitor} />{t("showMonitor")}</label>
  <label title={t("showSqlWarning")}><input type="checkbox" bind:checked={revealSql} />{t("showSql")}</label>
  <details class="chooser">
    <summary>{t("columns")}</summary>
    <div class="card menu">
      {#each columns as [id, label]}
        <label><input type="checkbox" checked={!prefs.hiddenColumns.includes(id)} onchange={() => toggleColumn(id)} />{t(label)}</label>
      {/each}
    </div>
  </details>
  <button type="button" disabled={ordered.length === 0} onclick={() => exportAs("csv")}>{t("exportCsv")}</button>
  <button type="button" disabled={ordered.length === 0} onclick={() => exportAs("json")}>{t("exportJson")}</button>
  <span class="muted">{t("sessionsCount")}: {ordered.length}</span>
  {#if notice}<span class="muted" role="status">{notice}</span>{/if}
</div>

<div class="grid" bind:clientHeight={height} onscroll={(event) => (scrollTop = event.currentTarget.scrollTop)}>
  <table style:width="{total}px">
    <colgroup><col style:width="40px" />{#each shown as column (column[0])}<col style:width="{widthOf(column)}px" />{/each}</colgroup>
    <thead>
      <tr>
        <th aria-label={t("pin")}></th>
        {#each shown as column (column[0])}
          <th aria-sort={sort.column === column[0] ? (sort.descending ? "descending" : "ascending") : "none"}>
            <button type="button" onclick={() => sortBy(column[0])}>{t(column[1])}{sort.column === column[0] ? (sort.descending ? " ↓" : " ↑") : ""}</button>
            <span class="resizer" role="separator" aria-label={t("resizeColumn")} onpointerdown={(event) => resize(event, column)}></span>
          </th>
        {/each}
      </tr>
    </thead>
    <tbody>
      {#if first > 0}<tr style:height="{first * ROW_HEIGHT}px"><td></td></tr>{/if}
      {#each ordered.slice(first, last) as item (item.id)}
        <tr class={tone(item.row)} class:pinned={item.pinned} class:gone={item.gone || !item.row.fresh} class:selected={selection?.key === item.row.key}>
          <td><button type="button" class="pin" aria-pressed={item.pinned} title={t(item.pinned ? "unpin" : "pin")} onclick={() => togglePin(item)}>{item.pinned ? "★" : "☆"}</button></td>
          {#each shown as [id], index (id)}
            <td class:mono={id === "query"} title={text(item.row, id)} onclick={() => (selection = { key: item.row.key, column: id })}>
              <!-- Faded text alone does not say that a pinned row is no longer live. -->
              {#if index === badgeAt && item.pinned && (item.gone || !item.row.fresh)}<span class="badge">{t(item.gone ? "gone" : "stale")}</span> {/if}{text(item.row, id)}
            </td>
          {/each}
        </tr>
      {/each}
      {#if last < ordered.length}<tr style:height="{(ordered.length - last) * ROW_HEIGHT}px"><td></td></tr>{/if}
    </tbody>
  </table>
  {#if ordered.length === 0}<div class="empty">{t("noRows")}</div>{/if}
</div>

{#if selected && selection}
  <section class="card detail" aria-label={t("details")}>
    <div class="toolbar">
      <strong>{selected.row.server} · PID {selected.row.session.pid}</strong>
      {#if selected.gone}<span class="badge">{t("gone")}</span>{:else if !selected.row.fresh}<span class="badge">{t("stale")}</span>{/if}
      <button type="button" onclick={() => togglePin(selected)}>{t(selected.pinned ? "unpin" : "pin")}</button>
      <button type="button" onclick={() => copy(text(selected.row, selection!.column))}>{t("copyCell")}</button>
      <button type="button" onclick={() => copy(shown.map(([id]) => text(selected.row, id)).join("\t"))}>{t("copyRow")}</button>
      <button type="button" class="close" onclick={() => (selection = null)}>{t("close")}</button>
    </div>
    <dl>
      {#each columns.filter(([id]) => id !== "query") as [id, label]}<div><dt>{t(label)}</dt><dd>{text(selected.row, id) || UNAVAILABLE}</dd></div>{/each}
    </dl>
    <pre class="mono">{formatSql(sqlOf(selected.row))}</pre>
    {#if selected.row.session.queryTruncated}<div class="muted">{t("queryCut")}</div>{/if}
    <div class="muted note">{t("adminNote")}</div>
  </section>
{/if}

<style>
  input[type="search"] { min-width: 200px; }
  .short { width: 70px; height: 28px; border: 1px solid var(--dm-border); border-radius: var(--dm-radius); background: var(--dm-bg); padding: 0 6px; }
  .chooser { position: relative; }
  .chooser summary { cursor: pointer; }
  .menu { position: absolute; z-index: 3; display: flex; flex-direction: column; gap: 4px; max-height: 300px; overflow-y: auto; }
  .grid { flex: 1; min-height: 120px; overflow: auto; border: 1px solid var(--dm-border); border-radius: var(--dm-radius); }
  table { table-layout: fixed; }
  th { z-index: 1; overflow: hidden; }
  th, td { overflow: hidden; text-overflow: ellipsis; }
  td { height: 26px; padding-top: 0; padding-bottom: 0; cursor: default; }
  .resizer { position: absolute; top: 0; right: 0; width: 6px; height: 100%; cursor: col-resize; touch-action: none; }
  .resizer:hover { background: var(--dm-border); }
  .pin { height: auto; border: 0; background: none; padding: 0 2px; }
  tr.pinned td { background: var(--dm-muted); font-weight: 600; }
  tr.gone td { opacity: 0.55; }
  .detail { flex-shrink: 0; max-height: 45%; overflow: auto; }
  .close { margin-left: auto; }
  .badge { border: 1px dashed var(--dm-border); border-radius: 999px; padding: 0 7px; font-size: 11px; font-weight: 400; }
  dl { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 8px 0 0; }
  dt { color: var(--dm-muted-fg); font-size: 11px; }
  dd { margin: 0; font-weight: 600; }
  pre { white-space: pre-wrap; word-break: break-word; margin: 8px 0 0; }
  .note { font-size: 11px; }
</style>
