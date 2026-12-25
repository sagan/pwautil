<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { parseNumberInput } from "./parse";
  import { buildConversionGroups, type ConversionGroupId } from "./index";
  import type { EnglishStyle, FrenchVariant } from "./western";

  const PRESETS = [
    "12",
    "500",
    "124.45",
    "1200",
    "1250",
    "123456.78",
    "100000000.05",
    "2026",
    "-3.14",
  ];

  const params = createToolParams({
    val: "123456.78",
    group: "all",
    en: "us",
    fr: "fr",
    cap: false,
  });

  let parsedResult = $derived(parseNumberInput(params.state.val));
  let parsed = $derived(parsedResult.ok ? parsedResult.value : null);

  let enStyle = $derived<EnglishStyle>(params.state.en === "uk" ? "uk" : "us");
  let frVariant = $derived<FrenchVariant>(
    params.state.fr === "be" ? "be" : params.state.fr === "ch" ? "ch" : "fr",
  );

  let groups = $derived.by(() =>
    buildConversionGroups(parsed, {
      enStyle,
      frVariant,
      capitalizeWestern: Boolean(params.state.cap),
    }),
  );

  let activeGroup = $derived<"all" | ConversionGroupId>(
    params.state.group === "roman" ||
      params.state.group === "chinese" ||
      params.state.group === "japanese" ||
      params.state.group === "western" ||
      params.state.group === "numeric"
      ? params.state.group
      : "all",
  );

  let visibleGroups = $derived.by(() =>
    activeGroup === "all" ? groups : groups.filter((g) => g.id === activeGroup),
  );

  $effect(() => {
    params.syncToUrl();
    if (parsed) {
      const zhRmb = groups.find((g) => g.id === "chinese")?.items[0]?.value ?? "";
      const enVal = groups.find((g) => g.id === "western")?.items[0]?.value ?? "";
      historyStore.recordDebounced("number-converter", {
        summary: `${parsed.raw} → ${zhRmb || enVal}`,
        inputPreview: parsed.raw,
        outputPreview: zhRmb || enVal,
        params: { ...params.state },
      });
    }
  });

  function setPreset(val: string) {
    params.state.val = val;
  }

  function clearInput() {
    params.state.val = "";
  }
</script>

<div class="panel">
  <div class="input-section">
    <div class="input-header">
      <label class="field-label" for="numconv-input">{t("numconv.inputLabel")}</label>
      <div class="input-actions">
        <CopyButton text={params.state.val} disabled={!params.state.val.trim()} />
        <button type="button" class="btn btn-sm" onclick={clearInput} disabled={!params.state.val}>
          {t("common.clear")}
        </button>
      </div>
    </div>

    <input
      id="numconv-input"
      type="text"
      inputmode="decimal"
      class="input mono num-input"
      class:input-error={!parsedResult.ok && parsedResult.error === "invalid"}
      placeholder={t("numconv.placeholder")}
      bind:value={params.state.val}
      autocomplete="off"
      spellcheck="false"
    />

    {#if !parsedResult.ok && parsedResult.error === "invalid"}
      <div class="error-hint">{t("numconv.invalidInput")}</div>
    {/if}

    <div class="presets-bar">
      <span class="presets-label">{t("numconv.presets")}:</span>
      {#each PRESETS as preset (preset)}
        <button
          type="button"
          class="btn btn-sm preset-btn mono"
          class:btn-primary={params.state.val.trim() === preset}
          onclick={() => setPreset(preset)}
        >
          {preset}
        </button>
      {/each}
    </div>
  </div>

  <div class="controls-bar">
    <div class="filter-bar">
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={activeGroup === "all"}
        onclick={() => (params.state.group = "all")}
      >
        {t("numconv.filterAll")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={activeGroup === "roman"}
        onclick={() => (params.state.group = "roman")}
      >
        {t("numconv.group.roman")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={activeGroup === "chinese"}
        onclick={() => (params.state.group = "chinese")}
      >
        {t("numconv.group.chinese")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={activeGroup === "japanese"}
        onclick={() => (params.state.group = "japanese")}
      >
        {t("numconv.group.japanese")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={activeGroup === "western"}
        onclick={() => (params.state.group = "western")}
      >
        {t("numconv.group.western")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={activeGroup === "numeric"}
        onclick={() => (params.state.group = "numeric")}
      >
        {t("numconv.group.numeric")}
      </button>
    </div>

    {#if activeGroup === "all" || activeGroup === "western"}
      <div class="options-bar">
        <label class="opt-item">
          <span class="opt-label">{t("numconv.opt.enStyle")}</span>
          <select class="select opt-select" bind:value={params.state.en}>
            <option value="us">{t("numconv.opt.enUs")}</option>
            <option value="uk">{t("numconv.opt.enUk")}</option>
          </select>
        </label>

        <label class="opt-item">
          <span class="opt-label">{t("numconv.opt.frVariant")}</span>
          <select class="select opt-select" bind:value={params.state.fr}>
            <option value="fr">{t("numconv.opt.frFr")}</option>
            <option value="be">{t("numconv.opt.frBe")}</option>
            <option value="ch">{t("numconv.opt.frCh")}</option>
          </select>
        </label>

        <label class="opt-check">
          <input type="checkbox" bind:checked={params.state.cap} />
          <span>{t("numconv.opt.capitalize")}</span>
        </label>
      </div>
    {/if}
  </div>

  {#if !parsed}
    <div class="empty-state">
      {parsedResult.ok === false && parsedResult.error === "invalid"
        ? t("numconv.invalidInput")
        : t("numconv.emptyHint")}
    </div>
  {:else}
    {#each visibleGroups as group (group.id)}
      <div class="result-section">
        <div class="section-title field-label">{t(group.titleKey)}</div>
        <div class="result-grid">
          {#each group.items as item (item.id)}
            <div class="result-card" class:result-card-wide={item.large}>
              <div class="card-head">
                <div class="card-titles">
                  <span class="badge">{t(item.labelKey)}</span>
                  {#if item.sublabel}
                    <span class="card-sub">{item.sublabel}</span>
                  {/if}
                </div>
                <CopyButton text={item.value} disabled={!item.value} />
              </div>

              {#if item.unavailableKey}
                <div class="card-unavailable">{t(item.unavailableKey)}</div>
              {:else}
                <div class="card-val" class:mono={item.mono} class:card-val-large={item.large}>
                  {item.value}
                </div>
                {#if item.noteKey}
                  <div class="card-note">{t(item.noteKey)}</div>
                {/if}
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/each}
  {/if}
</div>

<style>
  .input-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .input-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .input-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .num-input {
    font-size: 20px;
    font-weight: 600;
    padding: 12px 14px;
    letter-spacing: 0.02em;
  }

  .input-error {
    border-color: var(--danger);
  }

  .error-hint {
    font-size: 12.5px;
    color: var(--danger);
  }

  .presets-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .presets-label {
    font-size: 12px;
    color: var(--text-muted);
    margin-right: 2px;
  }

  .preset-btn {
    font-size: 12px;
    padding: 3px 8px;
  }

  .controls-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 14px;
    padding-top: 14px;
    border-top: 1px solid var(--border);
  }

  .filter-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .options-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .opt-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .opt-label {
    white-space: nowrap;
  }

  .opt-select {
    padding: 4px 8px;
    font-size: 12px;
    min-width: 0;
  }

  .opt-check {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--text-secondary);
    cursor: pointer;
    user-select: none;
  }

  .empty-state {
    margin-top: 20px;
    padding: 32px 16px;
    text-align: center;
    color: var(--text-muted);
    background: var(--bg);
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
  }

  .result-section {
    margin-top: 16px;
    padding-top: 16px;
    border-top: 1px solid var(--border);
  }

  .section-title {
    margin-bottom: 10px;
  }

  .result-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: 10px;
  }

  .result-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .card-titles {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .card-sub {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .card-val {
    font-size: 15px;
    line-height: 1.55;
    color: var(--text);
    word-break: break-word;
    user-select: all;
  }

  .card-val-large {
    font-size: 17px;
    font-weight: 500;
  }

  .card-note {
    font-size: 11.5px;
    color: var(--warning);
  }

  .card-unavailable {
    font-size: 13px;
    color: var(--text-muted);
    font-style: italic;
  }
</style>
