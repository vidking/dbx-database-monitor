<script lang="ts">
  import type { MessageKey, Translate } from "../i18n";
  import type { EventType, MonitorEvent } from "../monitor/events";
  import { formatDuration, UNAVAILABLE } from "../monitor/format";
  import { redactSql } from "../monitor/redact";
  import type { Dialect } from "../monitor/types";

  let { t, events, dialect, multiServer = false, revealSql = $bindable(false), longQueryS = $bindable(60), onclear }: {
    t: Translate;
    events: MonitorEvent[];
    dialect: Dialect;
    /** Adds the server column to a merged timeline. */
    multiServer?: boolean;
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
  const danger: EventType[] = ["blocking_detected", "connection_lost", "saturation", "deadlocks", "replication_degraded"];
  const warn: EventType[] = ["long_query", "slow_queries"];

  let category = $state("");
  // DBX's pooled connections come and go under the monitoring account.
  let hideOwn = $state(true);
  let search = $state("");
  let filtered = $derived.by(() => {
    const types = categories.find(([id]) => id === category)?.[2];
    const needle = search.trim().toLowerCase();
    return events
      .filter(
        (event) =>
          (!types || types.includes(event.type)) &&
          !(hideOwn && event.ownAccount && (event.type === "session_started" || event.type === "session_gone")) &&
          (!needle ||
            [event.server ?? null, event.pid, event.user, event.database, event.application, event.query, event.detail].some(
              (value) => value !== null && String(value).toLowerCase().includes(needle),
            )),
      )
      .reverse();
  });

  const time = (at: number) => new Date(at).toLocaleTimeString();
  const sql = (event: MonitorEvent) => (event.query ? (revealSql ? event.query : redactSql(event.query, event.dialect ?? dialect)) : "");
</script>

<div class="toolbar">
  <select aria-label={t("type")} bind:value={category}>
    <option value="">{t("allEvents")}</option>
    {#each categories as [id, label]}<option value={id}>{t(label)}</option>{/each}
  </select>
  <input type="search" placeholder={t("search")} aria-label={t("search")} bind:value={search} />
  <label>{t("longRunning")}
    <select bind:value={longQueryS}>{#each [5, 30, 60, 300, 900] as s}<option value={s}>{formatDuration(s)}</option>{/each}</select>
  </label>
  <label title={t("showSqlWarning")}><input type="checkbox" bind:checked={revealSql} />{t("showSql")}</label>
  {#if multiServer}<label><input type="checkbox" bind:checked={hideOwn} />{t("hideOwnLogins")}</label>{/if}
  <button type="button" onclick={onclear} disabled={events.length === 0}>{t("clearEvents")}</button>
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
          <tr class={danger.includes(event.type) ? "danger" : warn.includes(event.type) ? "warn" : ""}>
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
