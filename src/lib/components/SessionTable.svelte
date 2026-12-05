<script lang="ts">
  import type { Translate, MessageKey } from "../i18n";
  import { formatDuration, formatNumber, UNAVAILABLE } from "../monitor/format";
  import { redactSql } from "../monitor/redact";
  import type { Dialect, Session } from "../monitor/types";
  import { durationOf, isLongRunning, isStaleIdleTransaction, selectSessions, type SessionView, type SortKey } from "../monitor/views";

  let { t, view, sessions, dialect, revealSql = $bindable(false), longRunningS = $bindable(60) }: {
    t: Translate;
    view: SessionView;
    sessions: Session[];
    dialect: Dialect;
    revealSql?: boolean;
    longRunningS?: number;
  } = $props();

  const RENDER_LIMIT = 500;
  const columns: [SortKey, MessageKey][] = [
    ["pid", "pid"],
    ["database", "database"],
    ["user", "user"],
    ["application", "application"],
    ["state", "state"],
    ["wait", "wait"],
    ["duration", "duration"],
    ["xact", "xactAge"],
  ];

  let search = $state("");
  let showMonitor = $state(false);
  // svelte-ignore state_referenced_locally
  let sortKey = $state<SortKey>(view === "transactions" ? "xact" : view === "processes" ? "pid" : "duration");
  // svelte-ignore state_referenced_locally
  let descending = $state(view !== "processes");
  let idleTxS = $state(60);
  let selectedPid = $state<Session["pid"] | null>(null);

  let rows = $derived(selectSessions(sessions, { view, search, showMonitor, sortKey, descending }));
  let selected = $derived(sessions.find((session) => session.pid === selectedPid) ?? null);
  // Columns appear only for engines that report the field.
  let hasCommand = $derived(sessions.some((session) => session.command));
  let hasTransactions = $derived(view === "transactions" && sessions.some((session) => session.transaction));

  function transactionFacts(session: Session): [MessageKey, string][] {
    const trx = session.transaction;
    if (!trx) return [];
    return [
      ["trxState", trx.state ?? UNAVAILABLE],
      ["isolation", trx.isolation ?? UNAVAILABLE],
      ["rowsLocked", formatNumber(trx.rowsLocked)],
      ["rowsModified", formatNumber(trx.rowsModified)],
      ["tablesLocked", formatNumber(trx.tablesLocked)],
    ];
  }

  function sortBy(key: SortKey) {
    descending = sortKey === key ? !descending : true;
    sortKey = key;
  }

  function sqlOf(session: Session): string {
    if (session.restricted) return t("restricted");
    if (!session.query) return UNAVAILABLE;
    return revealSql ? session.query : redactSql(session.query, dialect);
  }

  function tone(session: Session): string {
    if (session.blockedBy.length > 0) return "danger";
    if (isLongRunning(session, longRunningS) || isStaleIdleTransaction(session, idleTxS)) return "warn";
    return "";
  }
</script>

<div class="toolbar">
  <input type="search" placeholder={t("search")} aria-label={t("search")} bind:value={search} />
  {#if view === "queries" || view === "sessions"}
    <label>{t("longRunning")}
      <select bind:value={longRunningS}>{#each [5, 30, 60, 300, 900] as s}<option value={s}>{formatDuration(s)}</option>{/each}</select>
    </label>
  {/if}
  {#if view === "transactions" || view === "sessions"}
    <label>{t("idleTxAfter")}
      <select bind:value={idleTxS}>{#each [5, 30, 60, 300, 900] as s}<option value={s}>{formatDuration(s)}</option>{/each}</select>
    </label>
  {/if}
  <label><input type="checkbox" bind:checked={showMonitor} />{t("showMonitor")}</label>
  <label title={t("showSqlWarning")}><input type="checkbox" bind:checked={revealSql} />{t("showSql")}</label>
  <span class="muted">{t("sessionsCount")}: {rows.length}</span>
</div>

{#if rows.length === 0}
  <div class="empty">{t("noRows")}</div>
{:else}
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          {#each columns as [key, label]}
            <th aria-sort={sortKey === key ? (descending ? "descending" : "ascending") : "none"}>
              <button type="button" onclick={() => sortBy(key)}>{t(label)}{sortKey === key ? (descending ? " ↓" : " ↑") : ""}</button>
            </th>
          {/each}
          {#if view === "processes"}<th>{t("type")}</th>{/if}
          {#if hasCommand}<th>{t("command")}</th>{/if}
          {#if hasTransactions}
            {#each ["trxState", "isolation", "rowsLocked", "rowsModified"] as const as label}<th>{t(label)}</th>{/each}
          {/if}
          <th>{t("blockedBy")}</th>
          <th>{t("query")}</th>
        </tr>
      </thead>
      <tbody>
        {#each rows.slice(0, RENDER_LIMIT) as session (session.pid)}
          <tr class={tone(session)} class:selected={session.pid === selectedPid}>
            <td><button type="button" class="pid" aria-label="{t('details')} {session.pid}" onclick={() => (selectedPid = session.pid)}>{session.pid}</button></td>
            <td>{session.database ?? UNAVAILABLE}</td>
            <td>{session.user ?? UNAVAILABLE}</td>
            <td>{session.application ?? UNAVAILABLE}</td>
            <td>{session.state ?? UNAVAILABLE}</td>
            <td>{session.waitEvent ? `${session.waitEventType}: ${session.waitEvent}` : UNAVAILABLE}</td>
            <td>{formatDuration(durationOf(session))}</td>
            <td>{formatDuration(session.xactAgeS)}</td>
            {#if view === "processes"}<td>{session.backendType ?? UNAVAILABLE}</td>{/if}
            {#if hasCommand}<td>{session.command ?? UNAVAILABLE}</td>{/if}
            {#if hasTransactions}
              {#each transactionFacts(session).slice(0, 4) as [, value]}<td>{value}</td>{:else}<td colspan="4">{UNAVAILABLE}</td>{/each}
            {/if}
            <td>{session.blockedBy.join(", ")}</td>
            <td class="query mono">{sqlOf(session)}</td>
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
      <strong>PID {selected.pid}</strong>
      <span class="muted">{selected.client ?? UNAVAILABLE} · {selected.backendType ?? UNAVAILABLE}</span>
      <button type="button" class="close" onclick={() => (selectedPid = null)}>{t("close")}</button>
    </div>
    {#if selected.transaction}
      <dl>
        {#each transactionFacts(selected) as [label, value]}<div><dt>{t(label)}</dt><dd>{value}</dd></div>{/each}
      </dl>
    {/if}
    <pre class="mono">{sqlOf(selected)}</pre>
    {#if selected.queryTruncated}<div class="muted">{t("queryCut")}</div>{/if}
  </section>
{/if}

<style>
  input[type="search"] { min-width: 240px; }
  .pid { height: auto; padding: 0 4px; border: 0; background: none; color: var(--dm-primary); text-decoration: underline; }
  .detail { flex-shrink: 0; }
  .close { margin-left: auto; }
  pre { white-space: pre-wrap; word-break: break-word; height: 90px; resize: vertical; overflow: auto; margin: 8px 0 0; }
  dl { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 8px 0 0; }
  dt { color: var(--dm-muted-fg); }
  dd { margin: 0; font-weight: 600; }
</style>
