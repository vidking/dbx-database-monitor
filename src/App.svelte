<script lang="ts">
  import { onMount } from "svelte";
  import { adapterFor } from "./lib/adapters/registry";
  import { enrichTarget, parseContext, targetFromConnection, type ConnectionTarget, type WorkbenchContext } from "./lib/host/context";
  import type { DbxPlugin, HostConnection } from "./lib/host/dbx";
  import { translator } from "./lib/i18n";
  import { errorMessage } from "./lib/monitor/errors";
  import MonitorView from "./lib/components/MonitorView.svelte";

  let locale = $state(navigator.language);
  let t = $derived(translator(locale));
  let phase = $state<"starting" | "no-host" | "no-data-api" | "ready">("starting");
  let plugin = $state.raw<DbxPlugin | null>(null);
  let workbench = $state.raw<WorkbenchContext>({ target: null, surface: "tab" });
  let connections = $state.raw<HostConnection[]>([]);
  let listError = $state("");

  let target = $derived(workbench.target ? enrichTarget(workbench.target, connections) : null);
  let supported = $derived(connections.filter((connection) => adapterFor((connection.dbType ?? "").toLowerCase()) !== null));

  async function loadConnections(host: DbxPlugin) {
    try {
      connections = await host.getConnections();
      listError = "";
    } catch (error) {
      listError = errorMessage(error);
    }
  }

  function select(next: ConnectionTarget) {
    workbench = { surface: workbench.surface, target: next };
  }

  function pick(id: string) {
    const connection = connections.find((item) => item.id === id);
    if (connection) select(targetFromConnection(connection));
  }

  $effect(() => {
    if (!plugin?.workbench || !target?.name) return;
    // Cosmetic; a host that rejects it keeps its default title.
    void plugin.workbench.setTitle(`${t("title")} · ${target.name}`).catch(() => undefined);
  });

  onMount(() => {
    const host = window.dbxPlugin;
    if (!host) {
      phase = "no-host";
      return;
    }
    let off: (() => void) | undefined;
    const onEnv = () => (locale = host.locale);
    document.addEventListener("dbx-plugin-env", onEnv);
    void host.ready.then(async () => {
      locale = host.locale;
      plugin = host;
      if (!host.capabilities.dataApi) {
        phase = "no-data-api";
        return;
      }
      workbench = parseContext(host.context);
      off = host.onContext((context) => {
        workbench = parseContext(context);
        void loadConnections(host);
      });
      await loadConnections(host);
      phase = "ready";
    });
    return () => {
      off?.();
      document.removeEventListener("dbx-plugin-env", onEnv);
    };
  });
</script>

{#if phase !== "ready" || !plugin}
  <div class="empty">{t(phase === "no-host" ? "noHost" : phase === "no-data-api" ? "noDataApi" : "starting")}</div>
{:else if !target}
  <div class="empty">
    {#if listError}<p class="notice error">{listError}</p>{/if}
    {#if supported.length === 0}
      <p>{t("noConnections")}</p>
    {:else}
      <p>{t("pickConnection")}</p>
      <select aria-label={t("pickConnection")} onchange={(event) => pick(event.currentTarget.value)}>
        <option value="" selected disabled>{t("connection")}</option>
        {#each supported as connection (connection.id)}
          <option value={connection.id}>{connection.name}{connection.connected === false ? ` (${t("notConnected")})` : ""}</option>
        {/each}
      </select>
    {/if}
  </div>
{:else if !adapterFor(target.dbType)}
  <div class="empty">{t("unsupportedEngine", { engine: target.dbType || "?" })}</div>
{:else}
  <!-- A new connection gets a new view, so no state survives the switch. -->
  {#key `${target.connectionId}/${target.database}`}
    <MonitorView {plugin} {target} {t} surface={workbench.surface} connections={supported} onpick={pick} />
  {/key}
{/if}
