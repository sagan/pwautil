<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import DisplayTestPanel from "./DisplayTestPanel.svelte";
  import ScreenCalcPanel from "./ScreenCalcPanel.svelte";
  import VideoInterfacePanel from "./VideoInterfacePanel.svelte";

  type TabId = "test" | "calc" | "interface";

  const params = createToolParams({
    tab: "test",
  });

  if (params.state.tab !== "test" && params.state.tab !== "calc" && params.state.tab !== "interface") {
    params.state.tab = "test";
  }

  let activeTab = $derived(params.state.tab as TabId);

  $effect(() => {
    void params.state.tab;
    params.syncToUrl();
  });
</script>

<div class="screen-tool">
  <div class="tab-bar" role="tablist">
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "test"}
      class="tab-btn"
      class:active={activeTab === "test"}
      onclick={() => (params.state.tab = "test")}
    >
      <Icon name="monitor" size={15} />
      <span>{t("screen.tab.test")}</span>
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "calc"}
      class="tab-btn"
      class:active={activeTab === "calc"}
      onclick={() => (params.state.tab = "calc")}
    >
      <Icon name="calculator" size={15} />
      <span>{t("screen.tab.calc")}</span>
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "interface"}
      class="tab-btn"
      class:active={activeTab === "interface"}
      onclick={() => (params.state.tab = "interface")}
    >
      <Icon name="zap" size={15} />
      <span>{t("screen.tab.interface")}</span>
    </button>
  </div>

  {#if activeTab === "test"}
    <DisplayTestPanel />
  {:else if activeTab === "calc"}
    <ScreenCalcPanel />
  {:else}
    <VideoInterfacePanel />
  {/if}
</div>

<style>
  .screen-tool {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .tab-bar {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 4px;
    align-self: flex-start;
    box-shadow: var(--shadow-sm);
  }

  .tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    padding: 7px 14px;
    border-radius: var(--radius-sm);
    font-size: 13px;
    font-weight: 500;
    transition:
      background 0.15s,
      color 0.15s;
  }

  .tab-btn:hover {
    color: var(--text);
    background: var(--bg-subtle);
  }

  .tab-btn.active {
    background: var(--primary);
    color: var(--primary-text);
  }
</style>
