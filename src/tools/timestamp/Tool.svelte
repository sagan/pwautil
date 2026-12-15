<script lang="ts">
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import CalendarPanel from "./CalendarPanel.svelte";
  import ClockPanel from "./ClockPanel.svelte";
  import TimerPanel from "./TimerPanel.svelte";
  import ConverterPanel from "./ConverterPanel.svelte";
  import CalculatorPanel from "./CalculatorPanel.svelte";
  import { getLocalTimeZone } from "./world-clock";
  import type { ParseMode } from "./datetime-parser";

  type TabId = "calendar" | "clock" | "timer" | "converter" | "calculator";

  const params = createToolParams({
    tab: "calendar",
    input: "",
    mode: "auto",
    tz: getLocalTimeZone(),
    // Legacy query params from old timestamp tool
    ts: "",
    dateStr: "",
  });

  // Backward compatibility with legacy ?ts=... or ?dateStr=... links
  if (params.state.ts && !params.state.input) {
    params.state.input = params.state.ts;
    params.state.tab = "converter";
  } else if (params.state.dateStr && !params.state.input) {
    params.state.input = params.state.dateStr;
    params.state.tab = "converter";
  }

  const VALID_TABS: TabId[] = ["calendar", "clock", "timer", "converter", "calculator"];
  if (!VALID_TABS.includes(params.state.tab as TabId)) {
    params.state.tab = "calendar";
  }

  let activeTab = $derived(params.state.tab as TabId);

  $effect(() => {
    params.state.tab;
    params.state.input;
    params.state.mode;
    params.state.tz;
    params.syncToUrl();
  });

  function handleRecordHistory(summary: string, outputPreview: string) {
    historyStore.recordDebounced("timestamp", {
      summary,
      inputPreview: params.state.input,
      outputPreview,
      params: { ...params.state },
    });
  }

  const TABS: Array<{ id: TabId; icon: string; labelKey: string }> = [
    { id: "calendar", icon: "📅", labelKey: "dt.tab.calendar" },
    { id: "clock", icon: "🌍", labelKey: "dt.tab.clock" },
    { id: "timer", icon: "⏱️", labelKey: "dt.tab.timer" },
    { id: "converter", icon: "🔄", labelKey: "dt.tab.converter" },
    { id: "calculator", icon: "🧮", labelKey: "dt.tab.calculator" },
  ];
</script>

<div class="dt-tool">
  <div class="tab-bar" role="tablist">
    {#each TABS as tab (tab.id)}
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === tab.id}
        class="tab-btn"
        class:active={activeTab === tab.id}
        onclick={() => (params.state.tab = tab.id)}
      >
        <span class="tab-icon">{tab.icon}</span>
        <span>{t(tab.labelKey)}</span>
      </button>
    {/each}
  </div>

  {#if activeTab === "calendar"}
    <CalendarPanel />
  {:else if activeTab === "clock"}
    <ClockPanel />
  {:else if activeTab === "timer"}
    <TimerPanel />
  {:else if activeTab === "converter"}
    <ConverterPanel
      bind:input={params.state.input}
      bind:mode={params.state.mode as ParseMode}
      bind:targetTz={params.state.tz}
      onValidParse={handleRecordHistory}
    />
  {:else}
    <CalculatorPanel />
  {/if}
</div>

<style>
  .dt-tool {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .tab-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .tab-btn {
    flex: 1;
    min-width: 118px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    font-size: 13.5px;
    font-weight: 500;
    transition: background 0.15s, color 0.15s, box-shadow 0.15s;
  }

  .tab-btn:hover {
    color: var(--text);
    background: var(--bg-hover);
  }

  .tab-btn.active {
    background: var(--bg-elevated);
    color: var(--primary);
    font-weight: 600;
    box-shadow: var(--shadow-sm);
  }

  .tab-icon {
    font-size: 14px;
    line-height: 1;
  }
</style>
