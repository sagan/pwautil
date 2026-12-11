<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    PREVIEW_CHAR_LIMIT,
    buildTransformGroups,
    computeStats,
    type TransformCard,
    type TransformGroup,
  } from "./transforms";

  const params = createToolParams({
    input: "",
  });

  let activeGroup = $state<"all" | TransformGroup["id"]>("all");
  let fullOverrides = $state<{ input: string; values: Record<string, string> }>({
    input: "",
    values: {},
  });

  let stats = $derived.by(() => computeStats(params.state.input));
  let isTruncated = $derived(params.state.input.length > PREVIEW_CHAR_LIMIT);
  let groups = $derived.by(() => buildTransformGroups(params.state.input));
  let visibleGroups = $derived.by(() =>
    activeGroup === "all" ? groups : groups.filter((g) => g.id === activeGroup)
  );

  $effect(() => {
    params.syncToUrl();
    if (params.state.input.trim()) {
      historyStore.recordDebounced("text-case", {
        summary: `${stats.chars} chars / ${stats.words} words`,
        inputPreview: params.state.input,
        outputPreview: groups[0]?.items[0]?.value ?? "",
        params: { ...params.state },
      });
    }
  });

  function transformLines(fn: (lines: string[]) => string[]) {
    params.state.input = fn(params.state.input.split(/\r?\n/)).join("\n");
  }

  function getDisplayValue(item: TransformCard): string {
    if (fullOverrides.input === params.state.input && item.id in fullOverrides.values) {
      return fullOverrides.values[item.id];
    }
    return item.value;
  }

  function computeAndCopy(item: TransformCard): string {
    const input = params.state.input;
    if (!input) return "";
    if (!isTruncated) return item.value;

    const result = item.transform(input);
    if (fullOverrides.input !== input) {
      fullOverrides = { input, values: { [item.id]: result } };
    } else {
      fullOverrides.values[item.id] = result;
    }
    return result;
  }
</script>

<div class="panel">
  <div class="stat-grid" style="margin-bottom: 14px">
    <div class="stat-card">
      <div class="stat-value">{stats.chars}</div>
      <div class="stat-label">{t("text.chars")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.words}</div>
      <div class="stat-label">{t("text.words")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.cjk}</div>
      <div class="stat-label">{t("text.cjk")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.lines}</div>
      <div class="stat-label">{t("text.lines")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.bytes}</div>
      <div class="stat-label">{t("text.bytes")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">~{stats.tokens}</div>
      <div class="stat-label">{t("text.tokens")}</div>
    </div>
  </div>

  <div class="toolbar">
    <span class="field-label">{t("text.lineTools")}:</span>
    <button type="button" class="btn btn-sm" onclick={() => transformLines((ls) => Array.from(new Set(ls)))}>
      {t("text.dedupe")}
    </button>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => transformLines((ls) => [...ls].sort((a, b) => a.localeCompare(b)))}
    >
      {t("text.sortAsc")}
    </button>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => transformLines((ls) => [...ls].sort((a, b) => b.localeCompare(a)))}
    >
      {t("text.sortDesc")}
    </button>
    <button type="button" class="btn btn-sm" onclick={() => transformLines((ls) => [...ls].reverse())}>
      {t("text.reverseLines")}
    </button>
    <button type="button" class="btn btn-sm" onclick={() => transformLines((ls) => ls.map((l) => l.trim()))}>
      {t("text.trimLines")}
    </button>
    <button type="button" class="btn btn-sm" onclick={() => transformLines((ls) => ls.filter((l) => l.trim() !== ""))}>
      {t("text.removeEmpty")}
    </button>
    <div class="toolbar-spacer"></div>
    <CopyButton text={params.state.input} />
    <button type="button" class="btn btn-sm" onclick={() => params.reset()}>{t("common.clear")}</button>
  </div>

  <textarea
    class="textarea mono"
    rows="7"
    placeholder={t("text.placeholder")}
    bind:value={params.state.input}></textarea>

  <div class="filter-bar">
    <button
      type="button"
      class="btn btn-sm"
      class:btn-primary={activeGroup === "all"}
      onclick={() => (activeGroup = "all")}
    >
      {t("text.filterAll")}
    </button>
    {#each groups as g (g.id)}
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={activeGroup === g.id}
        onclick={() => (activeGroup = g.id)}
      >
        {t(g.titleKey)}
      </button>
    {/each}
    {#if isTruncated}
      <span class="preview-hint">{t("text.previewHint").replace("{n}", String(PREVIEW_CHAR_LIMIT))}</span>
    {/if}
  </div>

  {#each visibleGroups as group (group.id)}
    <div class="cases-section">
      <div class="field-label" style="margin-bottom: 8px">{t(group.titleKey)}</div>
      <div class="case-grid">
        {#each group.items as item (item.id)}
          {@const displayValue = getDisplayValue(item)}
          <div class="case-card">
            <div class="case-head">
              <span class="badge">{item.label}</span>
              <CopyButton
                getText={() => computeAndCopy(item)}
                disabled={!params.state.input || (!isTruncated && !displayValue)}
              />
            </div>
            <div class="case-val mono">{displayValue}</div>
          </div>
        {/each}
      </div>
    </div>
  {/each}
</div>

<style>
  .filter-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 14px;
  }

  .preview-hint {
    margin-left: auto;
    font-size: 12px;
    color: var(--text-muted);
  }

  .cases-section {
    margin-top: 14px;
    padding-top: 14px;
    border-top: 1px solid var(--border);
  }

  .case-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 10px;
  }

  .case-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 10px 12px;
  }

  .case-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
  }

  .case-val {
    word-break: break-all;
    white-space: pre-wrap;
    color: var(--text-secondary);
    font-size: 12.5px;
    min-height: 20px;
    max-height: 88px;
    overflow-y: auto;
  }
</style>
