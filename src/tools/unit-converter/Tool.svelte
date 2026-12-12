<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    UNIT_CATEGORIES,
    convertUnit,
    formatValue,
    getFormulaText,
    getUnit,
    getUnitCategory,
    searchAllUnits,
    type UnitCategory,
    type UnitDef,
  } from "./units";

  const params = createToolParams({
    cat: "length",
    from: "m",
    to: "ft",
    val: "1",
    prec: "auto",
    sep: false,
  });

  let globalQuery = $state("");
  let searchOpen = $state(false);
  let activeHitIndex = $state(0);
  let dropdownEl = $state<HTMLDivElement | null>(null);
  let tableFilter = $state("");
  let editingTarget = $state(false);
  let targetDraft = $state("");

  let locale = $derived(i18n.locale);
  let category = $derived<UnitCategory>(getUnitCategory(params.state.cat));
  let fromUnit = $derived<UnitDef>(getUnit(category, params.state.from));
  let toUnit = $derived<UnitDef>(getUnit(category, params.state.to));

  // Ensure from/to always belong to current category (e.g. if URL had mismatched params)
  $effect(() => {
    if (!category.units.some((u) => u.id === params.state.from)) {
      params.state.from = category.defaultFrom;
    }
    if (!category.units.some((u) => u.id === params.state.to)) {
      params.state.to = category.defaultTo;
    }
  });

  function parseNumericInput(raw: string): number | null {
    const cleaned = raw.trim().replace(/,/g, "");
    if (!cleaned || cleaned === "-" || cleaned === "+" || cleaned === ".") return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }

  let parsedValue = $derived(parseNumericInput(params.state.val));
  let hasInputError = $derived(params.state.val.trim() !== "" && parsedValue === null);

  let convertedNumber = $derived.by(() => {
    if (parsedValue === null) return NaN;
    return convertUnit(parsedValue, fromUnit, toUnit);
  });

  let formattedTarget = $derived(
    Number.isFinite(convertedNumber) ? formatValue(convertedNumber, params.state.prec, params.state.sep) : "",
  );

  let rawTargetForCopy = $derived(
    Number.isFinite(convertedNumber) ? formatValue(convertedNumber, params.state.prec, false) : "",
  );

  let targetDisplayValue = $derived(editingTarget ? targetDraft : formattedTarget);

  let formula = $derived(getFormulaText(category, fromUnit, toUnit));
  let reverseFormula = $derived(
    !category.nonLinear && fromUnit.id !== toUnit.id ? getFormulaText(category, toUnit, fromUnit) : "",
  );

  let groupedUnits = $derived.by(() => {
    const hasGroups = category.units.some((u) => u.group);
    if (!hasGroups) {
      return [{ label: "", units: category.units }];
    }
    const groups: { label: string; units: UnitDef[] }[] = [];
    const map = new Map<string, UnitDef[]>();
    for (const u of category.units) {
      const label = u.group ? u.group[locale] : "";
      let list = map.get(label);
      if (!list) {
        list = [];
        map.set(label, list);
        groups.push({ label, units: list });
      }
      list.push(u);
    }
    return groups;
  });

  let allConversions = $derived.by(() => {
    const q = tableFilter.trim().toLowerCase();
    return category.units
      .filter((u) => {
        if (!q) return true;
        return (
          u.symbol.toLowerCase().includes(q) ||
          u.id.toLowerCase().includes(q) ||
          u.name["zh-CN"].toLowerCase().includes(q) ||
          u.name.en.toLowerCase().includes(q)
        );
      })
      .map((u) => {
        const val = parsedValue === null ? NaN : convertUnit(parsedValue, fromUnit, u);
        return {
          unit: u,
          value: val,
          formatted: Number.isFinite(val) ? formatValue(val, params.state.prec, params.state.sep) : "—",
          copyText: Number.isFinite(val) ? formatValue(val, params.state.prec, false) : "",
        };
      });
  });

  let globalHits = $derived(searchAllUnits(globalQuery).slice(0, 12));

  $effect(() => {
    params.syncToUrl();
    if (parsedValue !== null && Number.isFinite(convertedNumber)) {
      const fromText = `${params.state.val.trim()} ${fromUnit.symbol}`;
      const toText = `${rawTargetForCopy} ${toUnit.symbol}`;
      historyStore.recordDebounced("unit-converter", {
        summary: `${category.name[locale]}: ${fromText} → ${toText}`,
        inputPreview: fromText,
        outputPreview: toText,
        params: { ...params.state },
      });
    }
  });

  function selectCategory(nextCat: UnitCategory) {
    editingTarget = false;
    params.state.cat = nextCat.id;
    params.state.from = nextCat.defaultFrom;
    params.state.to = nextCat.defaultTo;
    tableFilter = "";
    if (params.state.val.trim() === "") {
      params.state.val = "1";
    }
  }

  function swapUnits() {
    editingTarget = false;
    const prevFrom = params.state.from;
    params.state.from = params.state.to;
    params.state.to = prevFrom;
  }

  function handleTargetFocus() {
    editingTarget = true;
    targetDraft = rawTargetForCopy;
  }

  function handleTargetInput(e: Event) {
    const raw = (e.currentTarget as HTMLInputElement).value;
    targetDraft = raw;
    if (raw.trim() === "") {
      params.state.val = "";
      return;
    }
    const num = parseNumericInput(raw);
    if (num !== null) {
      const back = convertUnit(num, toUnit, fromUnit);
      if (Number.isFinite(back)) {
        params.state.val = formatValue(back, "auto", false);
      }
    }
  }

  function handleTargetBlur() {
    editingTarget = false;
  }

  function pickGlobalHit(cat: UnitCategory, unit: UnitDef) {
    editingTarget = false;
    params.state.cat = cat.id;
    params.state.from = unit.id;
    if (cat.defaultTo !== unit.id) {
      params.state.to = cat.defaultTo;
    } else {
      const alt = cat.units.find((u) => u.id !== unit.id);
      params.state.to = alt ? alt.id : unit.id;
    }
    globalQuery = "";
    searchOpen = false;
    activeHitIndex = 0;
    tableFilter = "";
    if (params.state.val.trim() === "") {
      params.state.val = "1";
    }
  }

  function scrollActiveHitIntoView(index: number) {
    if (!dropdownEl) return;
    const item = dropdownEl.querySelector<HTMLElement>(`[data-hit-index="${index}"]`);
    item?.scrollIntoView({ block: "nearest" });
  }

  function handleSearchInput() {
    activeHitIndex = 0;
    searchOpen = Boolean(globalQuery.trim());
  }

  function handleSearchKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    const hasDropdown = searchOpen && globalQuery.trim().length > 0;
    if (e.key === "ArrowDown") {
      if (!globalQuery.trim()) return;
      e.preventDefault();
      if (!searchOpen) {
        searchOpen = true;
        activeHitIndex = 0;
      } else if (globalHits.length > 0) {
        activeHitIndex = (activeHitIndex + 1) % globalHits.length;
      }
      queueMicrotask(() => scrollActiveHitIntoView(activeHitIndex));
    } else if (e.key === "ArrowUp") {
      if (!globalQuery.trim()) return;
      e.preventDefault();
      if (!searchOpen) {
        searchOpen = true;
        activeHitIndex = Math.max(0, globalHits.length - 1);
      } else if (globalHits.length > 0) {
        activeHitIndex = (activeHitIndex - 1 + globalHits.length) % globalHits.length;
      }
      queueMicrotask(() => scrollActiveHitIntoView(activeHitIndex));
    } else if (e.key === "Enter") {
      if (hasDropdown && globalHits.length > 0) {
        e.preventDefault();
        const target = globalHits[activeHitIndex] ?? globalHits[0];
        if (target) pickGlobalHit(target.category, target.unit);
      }
    } else if (e.key === "Escape") {
      if (hasDropdown) {
        e.preventDefault();
        searchOpen = false;
      } else if (globalQuery) {
        e.preventDefault();
        globalQuery = "";
      }
    }
  }

  function setAsTarget(unitId: string) {
    editingTarget = false;
    params.state.to = unitId;
  }

  function setAsSource(unitId: string) {
    editingTarget = false;
    params.state.from = unitId;
  }
</script>

<!-- Category bar & global quick unit search -->
<div class="panel cat-panel">
  <div class="cat-header">
    <span class="field-label">{t("unit.categories")} ({UNIT_CATEGORIES.length})</span>
    <div class="global-search-wrap">
      <Icon name="search" size={14} class="search-icon" />
      <input
        type="search"
        class="input global-search-input"
        role="combobox"
        aria-expanded={searchOpen && Boolean(globalQuery.trim())}
        aria-controls="unit-search-listbox"
        aria-activedescendant={searchOpen && globalHits[activeHitIndex] ? `unit-hit-${activeHitIndex}` : undefined}
        aria-autocomplete="list"
        placeholder={t("unit.searchAllPlaceholder")}
        bind:value={globalQuery}
        oninput={handleSearchInput}
        onkeydown={handleSearchKeydown}
        onfocus={() => {
          if (globalQuery.trim()) searchOpen = true;
        }}
        onblur={() => {
          searchOpen = false;
        }}
      />
      {#if searchOpen && globalQuery.trim()}
        <div id="unit-search-listbox" role="listbox" class="search-dropdown" bind:this={dropdownEl}>
          {#if globalHits.length === 0}
            <div class="search-empty">{t("unit.noMatch")}</div>
          {:else}
            {#each globalHits as hit, idx (`${hit.category.id}:${hit.unit.id}`)}
              <button
                id={`unit-hit-${idx}`}
                type="button"
                role="option"
                aria-selected={idx === activeHitIndex}
                data-hit-index={idx}
                class="search-hit"
                class:active={idx === activeHitIndex}
                onmousedown={(e) => e.preventDefault()}
                onmouseenter={() => (activeHitIndex = idx)}
                onclick={() => pickGlobalHit(hit.category, hit.unit)}
              >
                <span class="hit-main">
                  <strong>{hit.unit.name[locale]}</strong>
                  <span class="badge mono">{hit.unit.symbol}</span>
                </span>
                <span class="hit-cat">{hit.category.name[locale]}</span>
              </button>
            {/each}
          {/if}
        </div>
      {/if}
    </div>
  </div>

  <div class="cat-tabs" role="tablist" aria-label={t("unit.categories")}>
    {#each UNIT_CATEGORIES as cat (cat.id)}
      <button
        type="button"
        role="tab"
        aria-selected={cat.id === category.id}
        class="cat-pill"
        class:active={cat.id === category.id}
        onclick={() => selectCategory(cat)}
      >
        {cat.name[locale]}
      </button>
    {/each}
  </div>
</div>

<!-- Main bidirectional converter -->
<div class="panel converter-panel">
  <div class="converter-grid">
    <!-- From -->
    <div class="converter-side">
      <div class="field-header">
        <span class="field-label">{t("unit.from")}</span>
        <div class="side-actions">
          {#if params.state.val}
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              onclick={() => {
                editingTarget = false;
                params.state.val = "";
              }}
            >
              {t("common.clear")}
            </button>
          {/if}
          <CopyButton text={params.state.val.trim()} />
        </div>
      </div>

      <input
        type="search"
        inputmode="decimal"
        class="input mono value-input"
        class:input-error={hasInputError}
        placeholder={t("unit.valuePlaceholder")}
        bind:value={params.state.val}
        onfocus={() => (editingTarget = false)}
        aria-label={t("unit.from")}
      />

      <select class="select unit-select" bind:value={params.state.from} aria-label={t("unit.fromUnit")}>
        {#each groupedUnits as group (group.label)}
          {#if group.label}
            <optgroup label={group.label}>
              {#each group.units as u (u.id)}
                <option value={u.id}>{u.name[locale]} ({u.symbol})</option>
              {/each}
            </optgroup>
          {:else}
            {#each group.units as u (u.id)}
              <option value={u.id}>{u.name[locale]} ({u.symbol})</option>
            {/each}
          {/if}
        {/each}
      </select>
    </div>

    <!-- Swap button -->
    <div class="swap-col">
      <button
        type="button"
        class="btn swap-btn"
        onclick={swapUnits}
        title={t("common.swap")}
        aria-label={t("common.swap")}
      >
        <Icon name="arrow-left-right" size={18} />
      </button>
    </div>

    <!-- To -->
    <div class="converter-side">
      <div class="field-header">
        <span class="field-label">{t("unit.to")}</span>
        <div class="side-actions">
          <CopyButton text={rawTargetForCopy} />
        </div>
      </div>

      <input
        type="search"
        inputmode="decimal"
        class="input mono value-input result-input"
        placeholder="—"
        value={targetDisplayValue}
        onfocus={handleTargetFocus}
        oninput={handleTargetInput}
        onblur={handleTargetBlur}
        aria-label={t("unit.to")}
      />

      <select class="select unit-select" bind:value={params.state.to} aria-label={t("unit.toUnit")}>
        {#each groupedUnits as group (group.label)}
          {#if group.label}
            <optgroup label={group.label}>
              {#each group.units as u (u.id)}
                <option value={u.id}>{u.name[locale]} ({u.symbol})</option>
              {/each}
            </optgroup>
          {:else}
            {#each group.units as u (u.id)}
              <option value={u.id}>{u.name[locale]} ({u.symbol})</option>
            {/each}
          {/if}
        {/each}
      </select>
    </div>
  </div>

  {#if hasInputError}
    <div class="alert alert-error">{t("unit.invalidNumber")}</div>
  {/if}

  <!-- Formula & options bar -->
  <div class="meta-bar">
    <div class="formula-group">
      <span class="badge badge-primary mono">{formula}</span>
      {#if reverseFormula}
        <span class="badge mono">{reverseFormula}</span>
      {/if}
    </div>

    <div class="options-group">
      <label class="inline-opt">
        <span class="opt-label">{t("unit.precision")}</span>
        <select class="select select-sm" bind:value={params.state.prec}>
          <option value="auto">{t("unit.precAuto")}</option>
          <option value="2">2</option>
          <option value="4">4</option>
          <option value="6">6</option>
          <option value="8">8</option>
        </select>
      </label>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.sep} />
        <span>{t("unit.thousandsSep")}</span>
      </label>
    </div>
  </div>

  <!-- Quick value presets -->
  <div class="quick-bar">
    <span class="opt-label">{t("unit.quickValues")}:</span>
    {#each category.quickValues as qv (qv)}
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={params.state.val === String(qv)}
        onclick={() => {
          editingTarget = false;
          params.state.val = String(qv);
        }}
      >
        {qv}
        {fromUnit.symbol}
      </button>
    {/each}
  </div>
</div>

<!-- All units reference table -->
<div class="panel all-units-panel">
  <div class="all-units-header">
    <div>
      <h3 class="card-title">
        {t("unit.allUnitsTitle", { category: category.name[locale] })}
      </h3>
      <p class="card-subtitle">
        {#if parsedValue !== null}
          <span class="mono">{formatValue(parsedValue, "auto", params.state.sep)} {fromUnit.symbol}</span>
          <span>=</span>
        {/if}
        <span>{t("unit.allUnitsHint")}</span>
      </p>
    </div>

    {#if category.units.length > 6}
      <input
        type="search"
        class="input filter-input"
        placeholder={t("unit.filterPlaceholder")}
        bind:value={tableFilter}
      />
    {/if}
  </div>

  {#if allConversions.length === 0}
    <div class="empty-table">{t("unit.noMatch")}</div>
  {:else}
    <div class="table-wrap">
      <table class="kv-table unit-table">
        <thead>
          <tr>
            <th>{t("unit.colUnit")}</th>
            <th>{t("unit.colSymbol")}</th>
            <th class="col-value">{t("unit.colValue")}</th>
            <th class="col-actions">{t("unit.colActions")}</th>
          </tr>
        </thead>
        <tbody>
          {#each allConversions as row (row.unit.id)}
            <tr class:is-from={row.unit.id === fromUnit.id} class:is-to={row.unit.id === toUnit.id}>
              <td>
                <div class="unit-name-cell">
                  <span>{row.unit.name[locale]}</span>
                  {#if row.unit.id === fromUnit.id}
                    <span class="badge badge-primary">{t("unit.from")}</span>
                  {:else if row.unit.id === toUnit.id}
                    <span class="badge badge-success">{t("unit.to")}</span>
                  {/if}
                  {#if row.unit.group}
                    <span class="group-tag">{row.unit.group[locale]}</span>
                  {/if}
                </div>
              </td>
              <td class="mono muted-cell">{row.unit.symbol}</td>
              <td class="mono value-cell">{row.formatted}</td>
              <td class="actions-cell">
                <div class="row-actions">
                  {#if row.unit.id !== fromUnit.id}
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      onclick={() => setAsSource(row.unit.id)}
                      title={t("unit.setAsFrom")}
                    >
                      {t("unit.asFrom")}
                    </button>
                  {/if}
                  {#if row.unit.id !== toUnit.id}
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      onclick={() => setAsTarget(row.unit.id)}
                      title={t("unit.setAsTo")}
                    >
                      {t("unit.asTo")}
                    </button>
                  {/if}
                  <CopyButton text={row.copyText} />
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .cat-panel {
    margin-bottom: 14px;
  }

  .cat-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 10px;
  }

  .global-search-wrap {
    position: relative;
    width: 260px;
    max-width: 100%;
  }

  .global-search-wrap :global(.search-icon) {
    position: absolute;
    left: 10px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--text-muted);
    pointer-events: none;
  }

  .global-search-input {
    padding: 6px 10px 6px 30px;
    font-size: 13px;
  }

  .search-dropdown {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    z-index: 30;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    max-height: 280px;
    overflow-y: auto;
    padding: 4px;
  }

  .search-hit {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 9px;
    border: none;
    background: transparent;
    border-radius: var(--radius-sm);
    text-align: left;
    font-size: 13px;
    transition: background 0.12s;
  }

  .search-hit:hover,
  .search-hit.active {
    background: var(--primary-soft);
  }

  .search-hit.active {
    color: var(--text);
    box-shadow: inset 2px 0 0 var(--primary);
  }

  .hit-main {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .hit-cat {
    font-size: 12px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .search-empty {
    padding: 12px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
  }

  .cat-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .cat-pill {
    padding: 6px 12px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 13px;
    font-weight: 500;
    transition:
      background 0.15s,
      border-color 0.15s,
      color 0.15s;
  }

  .cat-pill:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .cat-pill.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .converter-panel {
    margin-bottom: 14px;
  }

  .converter-grid {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: 14px;
    align-items: end;
  }

  @media (max-width: 720px) {
    .converter-grid {
      grid-template-columns: 1fr;
    }
    .swap-col {
      display: flex;
      justify-content: center;
    }
    .swap-btn {
      transform: rotate(90deg);
    }
  }

  .converter-side {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  .side-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .value-input {
    font-size: 20px;
    font-weight: 600;
    padding: 11px 13px;
  }

  .result-input {
    background: var(--bg-subtle);
  }

  .result-input:focus {
    background: var(--bg);
  }

  .input-error {
    border-color: var(--danger);
  }

  .unit-select {
    font-size: 13.5px;
    padding: 9px 11px;
  }

  .swap-col {
    padding-bottom: 24px;
  }

  .swap-btn {
    width: 40px;
    height: 40px;
    padding: 0;
    border-radius: 50%;
  }

  .meta-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .formula-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .options-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }

  .inline-opt {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .opt-label {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .select-sm {
    width: auto;
    padding: 4px 8px;
    font-size: 12.5px;
  }

  .quick-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 10px;
  }

  .all-units-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
  }

  .card-title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .card-subtitle {
    margin: 2px 0 0;
    font-size: 12.5px;
    color: var(--text-muted);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .filter-input {
    width: 210px;
    max-width: 100%;
    padding: 6px 10px;
    font-size: 13px;
  }

  .table-wrap {
    overflow-x: auto;
  }

  .unit-table th,
  .unit-table td {
    vertical-align: middle;
    word-break: normal;
  }

  .unit-table tr.is-from {
    background: var(--primary-soft);
  }

  .unit-table tr.is-to {
    background: var(--success-soft);
  }

  .unit-name-cell {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-weight: 500;
  }

  .group-tag {
    font-size: 11px;
    color: var(--text-muted);
    font-weight: 400;
  }

  .muted-cell {
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .col-value,
  .value-cell {
    text-align: right;
  }

  .value-cell {
    font-weight: 600;
    font-size: 13.5px;
    white-space: nowrap;
  }

  .col-actions,
  .actions-cell {
    text-align: right;
    white-space: nowrap;
  }

  .row-actions {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
  }

  .empty-table {
    padding: 24px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
  }
</style>
