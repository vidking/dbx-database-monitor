<script lang="ts">
  import type { MessageKey, Translate } from "../i18n";
  import { formatDuration, formatNumber, UNAVAILABLE } from "../monitor/format";
  import { redactSql } from "../monitor/redact";
  import type { Replication } from "../monitor/types";

  let { t, data, revealSql }: { t: Translate; data: Replication; revealSql: boolean } = $props();

  const roles: Record<NonNullable<Replication["role"]>, MessageKey> = {
    source: "roleSource",
    replica: "roleReplica",
    both: "roleBoth",
    none: "roleNone",
  };
  const running = (value: boolean | null) => (value === null ? UNAVAILABLE : t(value ? "running" : "stoppedState"));
</script>

<dl class="card">
  <div><dt>{t("replicationRole")}</dt><dd>{data.role ? t(roles[data.role]) : UNAVAILABLE}</dd></div>
  <div><dt>{t("connectedReplicas")}</dt><dd>{formatNumber(data.replicas)}</dd></div>
</dl>

{#if data.channels.length > 0}
  <div class="table-wrap flow">
    <table>
      <thead>
        <tr>
          {#each [t("channel"), t("source"), t("receiver"), t("applier"), t("lag"), t("lastError"), t("gtid")] as heading}<th>{heading}</th>{/each}
        </tr>
      </thead>
      <tbody>
        {#each data.channels as channel (channel.name)}
          <tr class={channel.receiverRunning === false || channel.applierRunning === false ? "danger" : ""}>
            <td>{channel.name || UNAVAILABLE}</td>
            <td>{channel.source ?? UNAVAILABLE}</td>
            <td title={channel.receiverState}>{running(channel.receiverRunning)}</td>
            <td>{running(channel.applierRunning)}</td>
            <td>{formatDuration(channel.lagS)}</td>
            <!-- Server error texts can quote row values. -->
            <td class="query" title={channel.lastError && revealSql ? channel.lastError : undefined}>{channel.lastError ? (revealSql ? channel.lastError : redactSql(channel.lastError, "mysql")) : UNAVAILABLE}</td>
            <td class="query mono" title={channel.gtid}>{channel.gtid ?? UNAVAILABLE}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

{#if data.cluster}
  <h2>{t("cluster")}</h2>
  <dl class="card">
    {#each Object.entries(data.cluster) as [name, value] (name)}
      <div><dt class="mono">{name}</dt><dd>{value}</dd></div>
    {/each}
  </dl>
{/if}

<style>
  dl { display: flex; flex-wrap: wrap; gap: 8px 28px; margin: 0; flex-shrink: 0; }
  dt { color: var(--dm-muted-fg); }
  dd { margin: 0; font-weight: 600; }
  h2 { font-size: 13px; margin: 4px 0; }
</style>
