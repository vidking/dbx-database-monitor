<script lang="ts">
  import type { Translate } from "../i18n";
  import { buildBlockingTree } from "../monitor/blocking";
  import { formatDuration, UNAVAILABLE } from "../monitor/format";
  import type { Lock, Section, Session } from "../monitor/types";
  import BlockingBranch from "./BlockingBranch.svelte";

  let { t, section, sessions, revealSql }: {
    t: Translate;
    section: Section<Lock[]> | null;
    sessions: Session[];
    revealSql: boolean;
  } = $props();

  const RENDER_LIMIT = 500;
  let waitingOnly = $state(false);
  let tree = $derived(buildBlockingTree(sessions));
  let locks = $derived(section?.ok ? section.data.filter((lock) => !waitingOnly || !lock.granted) : []);
</script>

<h2>{t("blockingTree")}</h2>
{#if tree.length === 0}
  <div class="muted">{t("noBlocking")}</div>
{:else}
  <div class="card"><BlockingBranch {t} nodes={tree} {revealSql} /></div>
{/if}

<div class="toolbar">
  <h2>{t("lockList")}</h2>
  <label><input type="checkbox" bind:checked={waitingOnly} />{t("waitingOnly")}</label>
</div>
{#if section === null}
  <div class="muted">{t("sampling")}</div>
{:else if !section.ok}
  <p class="notice error">{t("sectionFailed", { error: section.error })}</p>
{:else}
  {#if section.truncated}<p class="notice">{t("truncated")}</p>{/if}
  {#if locks.length === 0}
    <div class="muted">{t("noRows")}</div>
  {:else}
    <div class="table-wrap flow">
      <table>
        <thead>
          <tr>
            {#each [t("pid"), t("type"), t("mode"), t("database"), t("relation"), t("state"), t("waitingFor")] as heading}<th>{heading}</th>{/each}
          </tr>
        </thead>
        <tbody>
          {#each locks.slice(0, RENDER_LIMIT) as lock}
            <tr class={lock.granted ? "" : "danger"}>
              <td>{lock.pid ?? t("preparedTx")}</td>
              <td>{lock.lockType}</td>
              <td>{lock.mode}</td>
              <td>{lock.database ?? UNAVAILABLE}</td>
              <td>{lock.relation ?? (lock.transactionId ? `xid ${lock.transactionId}` : UNAVAILABLE)}</td>
              <td>{t(lock.granted ? "granted" : "waiting")}</td>
              <td>{lock.granted ? UNAVAILABLE : formatDuration(lock.waitAgeS)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if locks.length > RENDER_LIMIT}<div class="muted">{t("rendered", { shown: RENDER_LIMIT, total: locks.length })}</div>{/if}
  {/if}
{/if}

<style>
  h2 { font-size: 13px; margin: 4px 0; }
</style>
