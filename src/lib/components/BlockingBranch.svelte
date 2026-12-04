<script lang="ts">
  import type { Translate } from "../i18n";
  import type { BlockingNode } from "../monitor/blocking";
  import { formatDuration } from "../monitor/format";
  import { redactSql } from "../monitor/redact";
  import { durationOf } from "../monitor/views";
  import type { Dialect } from "../monitor/types";
  import Self from "./BlockingBranch.svelte";

  let { t, nodes, revealSql, dialect }: { t: Translate; nodes: BlockingNode[]; revealSql: boolean; dialect: Dialect } = $props();
</script>

<ul>
  {#each nodes as node (node.pid)}
    <li>
      <strong>{node.pid === 0 ? t("preparedTx") : `PID ${node.pid}`}</strong>
      {#if node.cycle}<span class="warn">{t("cycle")}</span>{/if}
      {#if node.session}
        <span class="muted">
          {node.session.user ?? ""} · {node.session.state ?? ""} · {formatDuration(durationOf(node.session))}
        </span>
        {#if node.session.query}
          <div class="mono query">{revealSql ? node.session.query : redactSql(node.session.query, dialect)}</div>
        {/if}
      {:else if node.pid !== 0}
        <span class="muted">{t("notSampled")}</span>
      {/if}
      {#if node.blocked.length > 0}<Self {t} nodes={node.blocked} {revealSql} {dialect} />{/if}
    </li>
  {/each}
</ul>

<style>
  ul { margin: 4px 0; padding-left: 18px; }
  li { margin: 4px 0; }
  .warn { color: var(--dm-warn); }
  .query { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 720px; }
</style>
