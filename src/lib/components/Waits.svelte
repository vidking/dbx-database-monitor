<script lang="ts">
  import type { Translate } from "../i18n";
  import type { Session } from "../monitor/types";
  import { waitSummary } from "../monitor/views";

  let { t, sessions }: { t: Translate; sessions: Session[] } = $props();
  let waits = $derived(waitSummary(sessions));
  let max = $derived(Math.max(1, ...waits.map((wait) => wait.count)));
</script>

{#if waits.length === 0}
  <div class="empty">{t("noWaits")}</div>
{:else}
  <div class="table-wrap">
    <table>
      <thead><tr><th>{t("type")}</th><th>{t("wait")}</th><th>{t("sessionsCount")}</th><th></th></tr></thead>
      <tbody>
        {#each waits as wait (`${wait.type}/${wait.event}`)}
          <tr>
            <td>{wait.type}</td>
            <td>{wait.event}</td>
            <td>{wait.count}</td>
            <td class="bar"><span style:width="{(wait.count / max) * 100}%"></span></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

<style>
  .bar { width: 40%; }
  .bar span { display: block; height: 8px; border-radius: 4px; background: var(--dm-primary); }
</style>
