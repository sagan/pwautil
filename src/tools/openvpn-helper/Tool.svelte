<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import ClientGenPanel from "./ClientGenPanel.svelte";
  import EditPanel from "./EditPanel.svelte";
  import type { OpenVpnVersion } from "./ovpn-config";
  import ServerGenPanel from "./ServerGenPanel.svelte";

  type OvpnTab = "server" | "client" | "edit";
  const VALID_TABS: readonly OvpnTab[] = ["server", "client", "edit"];

  function readTab(): OvpnTab {
    const raw = router.getQueryParams().get("tab");
    if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
      return raw as OvpnTab;
    }
    return "server";
  }

  let activeTab = $state<OvpnTab>(readTab());

  // Cross-tab handoff state
  let sharedEditText = $state("");
  let sharedEditFilename = $state("server.conf");

  let sharedClientServerConf = $state("");
  let sharedClientCaKey = $state("");
  let sharedClientVersion = $state<OpenVpnVersion>("2.6");
  let sharedClientCcdNames = $state<string[]>([]);

  $effect(() => {
    void router.navigationTick;
    activeTab = readTab();
  });

  function selectTab(next: OvpnTab) {
    if (activeTab === next) return;
    activeTab = next;
    router.replaceQuery({ tab: next === "server" ? undefined : next });
  }

  function handleOpenInEditor(content: string, filename: string) {
    sharedEditText = content;
    sharedEditFilename = filename;
    selectTab("edit");
  }

  function handleSendToClientGen(payload: {
    serverConf: string;
    caKeyPem: string;
    version: OpenVpnVersion;
    ccdClientNames: string[];
  }) {
    sharedClientServerConf = payload.serverConf;
    sharedClientCaKey = payload.caKeyPem;
    sharedClientVersion = payload.version;
    sharedClientCcdNames = payload.ccdClientNames;
    selectTab("client");
  }
</script>

<div class="panel">
  <div class="top-tabs">
    <div class="segmented main-seg">
      <button
        type="button"
        class:active={activeTab === "server"}
        onclick={() => selectTab("server")}
      >
        <Icon name="sparkles" size={15} />
        <span>{t("ovpn.tab.server")}</span>
      </button>
      <button
        type="button"
        class:active={activeTab === "client"}
        onclick={() => selectTab("client")}
      >
        <Icon name="file-plus" size={15} />
        <span>{t("ovpn.tab.client")}</span>
      </button>
      <button
        type="button"
        class:active={activeTab === "edit"}
        onclick={() => selectTab("edit")}
      >
        <Icon name="pencil" size={15} />
        <span>{t("ovpn.tab.edit")}</span>
      </button>
    </div>
  </div>

  {#if activeTab === "server"}
    <ServerGenPanel
      onOpenInEditor={handleOpenInEditor}
      onSendToClientGen={handleSendToClientGen}
    />
  {:else if activeTab === "client"}
    <ClientGenPanel
      bind:incomingServerConf={sharedClientServerConf}
      bind:incomingCaKeyPem={sharedClientCaKey}
      bind:incomingVersion={sharedClientVersion}
      bind:incomingCcdClients={sharedClientCcdNames}
      onOpenInEditor={handleOpenInEditor}
    />
  {:else}
    <EditPanel
      bind:initialText={sharedEditText}
      bind:initialFilename={sharedEditFilename}
      onSendToClientGen={handleSendToClientGen}
    />
  {/if}
</div>

<style>
  .top-tabs {
    display: flex;
    align-items: center;
    padding-bottom: 14px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--border);
  }

  .main-seg {
    flex-wrap: wrap;
  }

  .main-seg button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 14px;
  }
</style>
