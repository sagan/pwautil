<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import EditPanel from "./EditPanel.svelte";
  import GeneratePanel from "./GeneratePanel.svelte";
  import KeyPanel from "./KeyPanel.svelte";

  type WgTab = "generate" | "edit" | "keys";
  const VALID_TABS: readonly WgTab[] = ["generate", "edit", "keys"];

  function readTab(): WgTab {
    const raw = router.getQueryParams().get("tab");
    if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
      return raw as WgTab;
    }
    return "generate";
  }

  let activeTab = $state<WgTab>(readTab());
  let sharedEditText = $state("");
  let sharedEditFilename = $state("wg0.conf");

  $effect(() => {
    void router.navigationTick;
    activeTab = readTab();
  });

  function selectTab(next: WgTab) {
    if (activeTab === next) return;
    activeTab = next;
    router.replaceQuery({ tab: next === "generate" ? undefined : next });
  }

  function handleOpenInEditor(content: string, filename: string) {
    sharedEditText = content;
    sharedEditFilename = filename;
    selectTab("edit");
  }
</script>

<div class="panel">
  <div class="top-tabs">
    <div class="segmented main-seg">
      <button type="button" class:active={activeTab === "generate"} onclick={() => selectTab("generate")}>
        <Icon name="sparkles" size={15} />
        <span>{t("wg.tab.generate")}</span>
      </button>
      <button type="button" class:active={activeTab === "edit"} onclick={() => selectTab("edit")}>
        <Icon name="pencil" size={15} />
        <span>{t("wg.tab.edit")}</span>
      </button>
      <button type="button" class:active={activeTab === "keys"} onclick={() => selectTab("keys")}>
        <Icon name="key" size={15} />
        <span>{t("wg.tab.keys")}</span>
      </button>
    </div>
  </div>

  {#if activeTab === "generate"}
    <GeneratePanel onOpenInEditor={handleOpenInEditor} />
  {:else if activeTab === "edit"}
    <EditPanel bind:initialText={sharedEditText} bind:initialFilename={sharedEditFilename} />
  {:else}
    <KeyPanel />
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
