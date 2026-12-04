<script lang="ts">
  import type { Translate } from "../i18n";
  import { errorMessage } from "../monitor/errors";
  import { formatDuration, UNAVAILABLE } from "../monitor/format";
  import { redactSql } from "../monitor/redact";
  import type { ScheduledEvent, SchedulerData } from "../monitor/types";

  let { t, data, revealSql = $bindable(false), definition }: {
    t: Translate;
    data: SchedulerData;
    revealSql?: boolean;
    definition: (schema: string, name: string) => Promise<string | null>;
  } = $props();

  let search = $state("");
  let shown = $state<{ title: string; sql: string | null; error: string } | null>(null);
  let rows = $derived.by(() => {
    const needle = search.trim().toLowerCase();
    return data.events.filter((event) => !needle || `${event.schema} ${event.name} ${event.definer ?? ""}`.toLowerCase().includes(needle));
  });

  const schedule = (event: ScheduledEvent) =>
    event.type === "ONE TIME"
      ? t("oneTime", { at: event.executeAt ?? UNAVAILABLE })
      : t("every", { value: event.intervalValue ?? "?", unit: event.intervalField ?? "" });

  async function show(event: ScheduledEvent) {
    const title = `${event.schema}.${event.name}`;
    try {
      shown = { title, sql: await definition(event.schema, event.name), error: "" };
    } catch (error) {
      shown = { title, sql: null, error: errorMessage(error) };
    }
  }
</script>

<div class="toolbar">
  <span>{t("schedulerStatus")}: <strong>{data.status ?? UNAVAILABLE}</strong></span>
  <input type="search" placeholder={t("search")} aria-label={t("search")} bind:value={search} />
</div>
<div class="muted note">{t("schedulerNote")}</div>
{#if rows.length === 0}
  <div class="empty">{t("noRows")}</div>
{:else}
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          {#each [t("database"), t("name"), t("status"), t("schedule"), t("lastExecuted"), t("nextRun"), t("starts"), t("ends"), t("definer"), ""] as heading}
            <th>{heading}</th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each rows as event (`${event.schema}.${event.name}`)}
          <tr class={event.status === "ENABLED" ? "" : "warn"}>
            <td>{event.schema}</td>
            <td title={event.comment}>{event.name}</td>
            <td>{event.status ?? UNAVAILABLE}</td>
            <td>{schedule(event)}{event.timeZone ? ` (${event.timeZone})` : ""}</td>
            <td>{event.lastExecuted ?? UNAVAILABLE}</td>
            <td>{formatDuration(event.nextInS)}</td>
            <td>{event.starts ?? UNAVAILABLE}</td>
            <td>{event.ends ?? UNAVAILABLE}</td>
            <td>{event.definer ?? UNAVAILABLE}</td>
            <td><button type="button" onclick={() => show(event)}>{t("showDefinition")}</button></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
{#if shown}
  <section class="card" aria-label={t("details")}>
    <div class="toolbar">
      <strong>{shown.title}</strong>
      <label title={t("showSqlWarning")}><input type="checkbox" bind:checked={revealSql} />{t("showSql")}</label>
      <button type="button" class="end" onclick={() => (shown = null)}>{t("close")}</button>
    </div>
    <div class="muted note">{t("definitionNote")}</div>
    {#if shown.error}<p class="notice error">{shown.error}</p>{/if}
    <pre class="mono">{shown.sql === null ? UNAVAILABLE : revealSql ? shown.sql : redactSql(shown.sql, "mysql")}</pre>
  </section>
{/if}

<style>
  .note { font-size: 11px; }
  .end { margin-left: auto; }
  td button { height: 22px; }
  section { flex-shrink: 0; }
  pre { white-space: pre-wrap; word-break: break-word; height: 90px; resize: vertical; overflow: auto; margin: 8px 0 0; }
</style>
