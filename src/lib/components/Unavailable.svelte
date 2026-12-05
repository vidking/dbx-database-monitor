<script lang="ts">
  import type { MessageKey, Translate } from "../i18n";
  import type { ModuleId, UnavailableReason } from "../monitor/types";

  let { t, module, reason, error = "", hints = {} }: {
    t: Translate;
    module: ModuleId;
    reason?: UnavailableReason | undefined;
    error?: string | undefined;
    hints?: Partial<Record<ModuleId, MessageKey>>;
  } = $props();

  const names: Record<ModuleId, MessageKey> = {
    analytics: "tabAnalytics",
    scheduler: "tabScheduler",
    replication: "tabReplication",
    transactions: "tabTransactions",
    lockWaits: "moduleLockWaits",
    metadataLocks: "moduleMetadataLocks",
    lockList: "lockList",
    variables: "tabVariables",
    status: "tabStatus",
  };
  const reasons: Record<UnavailableReason, MessageKey> = {
    unsupportedVersion: "reasonVersion",
    privileges: "reasonPrivileges",
    performanceSchemaOff: "reasonPerfSchema",
    instrumentOff: "reasonInstrument",
    featureUnavailable: "reasonFeature",
  };
  const defaults: Partial<Record<ModuleId, MessageKey>> = {
    transactions: "needsGrantProcess",
    lockWaits: "needsGrantProcess",
    lockList: "needsGrantProcess",
    analytics: "needsGrantPerfSchema",
    metadataLocks: "needsGrantPerfSchema",
    replication: "needsGrantReplication",
  };
  let grants = $derived({ ...defaults, ...hints });
</script>

<p class="notice">
  <strong>{t(names[module])}: {t("unavailable")}.</strong>
  {#if reason}{t(reasons[reason])}{/if}
  {#if reason === "privileges" && grants[module]}{t(grants[module]!)}{/if}
  {#if error}<span class="muted">{error}</span>{/if}
</p>

<style>
  p { margin: 0; flex-shrink: 0; }
</style>
