<script lang="ts">
  import { onMount } from "svelte";
  import { parseContext, type WorkbenchContext } from "./lib/host/context";
  import type { DbxPlugin, HostConnection } from "./lib/host/dbx";
  import { translator } from "./lib/i18n";
  import { errorMessage } from "./lib/monitor/errors";
  import ServerMonitor from "./lib/components/server/ServerMonitor.svelte";

  let locale = $state(navigator.language);
  let t = $derived(translator(locale));
  let phase = $state<"starting" | "no-host" | "no-data-api" | "ready">("starting");
  let plugin = $state.raw<DbxPlugin | null>(null);
  let workbench = $state.raw<WorkbenchContext>({ target: null, surface: "tab" });
  let connections = $state.raw<HostConnection[]>([]);
  let listError = $state("");

  async function loadConnections(host: DbxPlugin) {
    try {
      connections = await host.getConnections();
      listError = "";
    } catch (error) {
      listError = errorMessage(error);
    }
  }

  $effect(() => {
    // Cosmetic; a host that rejects it keeps its default title.
    void plugin?.workbench?.setTitle(t("serverMonitor")).catch(() => undefined);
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
{:else}
  <ServerMonitor
    {plugin}
    {t}
    surface={workbench.surface}
    preselect={workbench.target?.connectionId ?? null}
    {connections}
    {listError}
    onrefreshlist={() => loadConnections(plugin!)}
  />
{/if}
