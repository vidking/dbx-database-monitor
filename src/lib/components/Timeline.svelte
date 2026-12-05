<script lang="ts">
  import type { MessageKey, Translate } from "../i18n";
  import type { EventType, MonitorEvent } from "../monitor/events";
  import { formatDuration, UNAVAILABLE } from "../monitor/format";
  import type { DbxPlugin } from "../host/dbx";
  import { redactSql } from "../monitor/redact";
  import { severityOf } from "../monitor/events";
  import { EVENT_HEADER, eventRows, filterEvents } from "../monitor/timeline";
  import { toCsv, toJson } from "../server/export";
  import { saveText } from "./server/save";
  import type { Dialect } from "../monitor/types";

  let { t, events, dialect, multiServer = false, plugin, revealSql = $bindable(false), longQueryS = $bindable(60), onclear }: {
    t: Translate;
    events: MonitorEvent[];
    dialect: Dialect;
    /** Adds the server column to a merged timeline. */
    multiServer?: boolean;
    /** Needed to export through DBX's save dialog. */
    plugin?: DbxPlugin | undefined;
    revealSql?: boolean;
    longQueryS?: number;
    onclear: () => void;
  } = $props();

  const RENDER_LIMIT = 200;
  const categories: [string, MessageKey, EventType[]][] = [
    ["session", "catSessions", ["session_started", "session_gone"]],
    ["query", "catQueries", ["query_detected", "long_query", "query_gone"]],
    ["transaction", "tabTransactions", ["transaction_detected"]],
    ["blocking", "catBlocking", ["blocking_detected", "blocking_resolved"]],
    ["server", "catServer", ["saturation", "saturation_cleared", "slow_queries", "deadlocks"]],
    ["replication", "tabReplication", ["replication_degraded", "replication_recovered"]],
    ["connection", "connection", ["connection_lost", "connection_recovered"]],
  ];
  const labels: Record<EventType, MessageKey> = {
    session_started: "evSessionStarted",
    session_gone: "evSessionGone",
    query_detected: "evQueryDetected",
    long_query: "evLongQuery",
    query_gone: "evQueryGone",
    transaction_detected: "evTransaction",
    blocking_detected: "evBlocking",
    blocking_resolved: "evBlockingResolved",
    saturation: "evSaturation",
    saturation_cleared: "evSaturationCleared",
    slow_queries: "evSlowQueries",
    deadlocks: "evDeadlocks",
    replication_degraded: "evReplicationDegraded",
    replication_recovered: "evReplicationRecovered",
    connection_lost: "evConnectionLost",
    connection_recovered: "evConnectionRecovered",
  };
  let category = $state("");
  let server = $state("");
  let user = $state("");
  let severity = $state<"" | "critical" | "warning" | "info">("");
  // DBX's pooled connections come and go under the monitoring account.
  let hideOwn = $state(true);
  let search = $state("");
  let notice = $state("");
  const distinct = (values: (string | null | undefined)[]) => [...new Set(values.filter((value): value is string => !!value))].sort();
  let servers = $derived(distinct(events.map((event) => event.server)));
  let users = $derived(distinct(events.map((event) => event.user)));
  let filtered = $derived(
    filterEvents(events, {
      types: categories.find(([id]) => id === category)?.[2] ?? [],
      server,
      user,
      severity,
      search,
      hideOwnLogins: hideOwn,
    }).reverse(),
  );

  async function exportAs(format: "csv" | "json") {
    if (!plugin) return;
    const rows = eventRows([...filtered].reverse(), dialect, revealSql);
    const body = format === "csv" ? toCsv(EVENT_HEADER, rows) : toJson(EVENT_HEADER, rows);
    notice = await saveText(plugin, t, `database-monitor-events.${format}`, format === "csv" ? "text/csv" : "application/json", body);
  }

  const time = (at: number) => new Date(at).toLocaleTimeString();
  const sql = (event: MonitorEvent) => (event.query ? (revealSql ? event.query : redactSql(event.query, event.dialect ?? dialect)) : "");
</script>

<div class="toolbar">
  <select aria-label={t("type")} bind:value={category}>
    <option value="">{t("allEvents")}</option>
    {#each categories as [id, label]}<option value={id}>{t(label)}</option>{/each}
  </select>
  {#if multiServer}
    <select aria-label={t("colServer")} bind:value={server}>
      <option value="">{t("allServers")}</option>
      {#each servers as name}<option value={name}>{name}</option>{/each}
    </select>
  {/if}
  <select aria-label={t("user")} bind:value={user}>
    <option value="">{t("allUsers")}</option>
    {#each users as name}<option value={name}>{name}</option>{/each}
  </select>
  <select aria-label={t("severity")} bind:value={severity}>
    <option value="">{t("allSeverities")}</option>
    <option value="critical">{t("severityCritical")}</option>
    <option value="warning">{t("severityWarning")}</option>
    <option value="info">{t("severityInfo")}</option>
  </select>
  <input type="search" placeholder={t("search")} aria-label={t("search")} bind:value={search} />
  <label>{t("longRunning")}
    <select bind:value={longQueryS}>{#each [5, 30, 60, 300, 900] as s}<option value={s}>{formatDuration(s)}</option>{/each}</select>
  </label>
  <label title={t("showSqlWarning")}><input type="checkbox" bind:checked={revealSql} />{t("showSql")}</label>
  {#if multiServer}<label><input type="checkbox" bind:checked={hideOwn} />{t("hideOwnLogins")}</label>{/if}
  <button type="button" onclick={onclear} disabled={events.length === 0}>{t("clearEvents")}</button>
  {#if plugin}
    <button type="button" disabled={filtered.length === 0} onclick={() => exportAs("csv")}>{t("exportCsv")}</button>
    <button type="button" disabled={filtered.length === 0} onclick={() => exportAs("json")}>{t("exportJson")}</button>
  {/if}
  {#if notice}<span class="muted">{notice}</span>{/if}
</div>
<div class="muted note">{t("timelineNote")}</div>

{#if filtered.length === 0}
  <div class="empty">{t("noEvents")}</div>
{:else}
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          {#each [t("time"), ...(multiServer ? [t("colServer")] : []), t("event"), t("evidence"), t("pid"), t("user"), t("application"), t("duration"), t("detail"), t("query")] as heading}
            <th>{heading}</th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each filtered.slice(0, RENDER_LIMIT) as event (event.key ?? event.id)}
          <tr class={severityOf(event.type) === "critical" ? "danger" : severityOf(event.type) === "warning" ? "warn" : ""}>
            <td title={event.since ? t("between", { from: time(event.since), to: time(event.at) }) : undefined}>{time(event.at)}</td>
            {#if multiServer}<td>{event.server}</td>{/if}
            <td>{t(labels[event.type])}{event.blockedBy.length ? ` ← ${event.blockedBy.join(", ")}` : ""}</td>
            <td><span class="badge {event.evidence}">{t(event.evidence)}</span></td>
            <td>{event.pid ?? UNAVAILABLE}</td>
            <td>{event.user ?? UNAVAILABLE}</td>
            <td>{event.application ?? UNAVAILABLE}</td>
            <td>{formatDuration(event.ageS)}</td>
            <td>{event.detail ?? UNAVAILABLE}</td>
            <td class="query mono">{sql(event)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if filtered.length > RENDER_LIMIT}<div class="muted">{t("rendered", { shown: RENDER_LIMIT, total: filtered.length })}</div>{/if}
{/if}

<style>
  .note { font-size: 11px; }
  .badge { border: 1px solid var(--dm-border); border-radius: 999px; padding: 0 7px; font-size: 11px; }
  .badge.inferred { border-style: dashed; color: var(--dm-muted-fg); }
</style>
