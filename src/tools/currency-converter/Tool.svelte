<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    FALLBACK_CURRENCY_CODES,
    POPULAR_CURRENCIES,
    QUICK_PAIRS,
    clearRatesCache,
    formatCurrencyValue,
    formatRateRatio,
    getCurrencyName,
    getRatesForBase,
    normalizeBase,
    readRatesCache,
    type RateCacheEntry,
  } from "./currency";

  const QUICK_AMOUNTS = [1, 10, 100, 1000, 10000] as const;

  const params = createToolParams({
    from: "USD",
    to: "CNY",
    val: "100",
    prec: "auto",
    sep: true,
  });

  let locale = $derived(i18n.locale);
  let fromCode = $derived(normalizeBase(params.state.from));
  let toCode = $derived(normalizeBase(params.state.to));

  let rateEntry = $state<RateCacheEntry | null>(null);
  let dataSource = $state<"cache" | "network" | "stale-cache" | null>(null);
  let loading = $state(false);
  let errorMsg = $state<string | null>(null);
  let cachedBaseCount = $state(Object.keys(readRatesCache()).length);

  let editingTarget = $state(false);
  let targetDraft = $state("");
  let tableFilter = $state("");

  function refreshCachedCount() {
    cachedBaseCount = Object.keys(readRatesCache()).length;
  }

  async function loadRates(
    base: string,
    options?: { force?: boolean; signal?: AbortSignal },
  ) {
    const normalized = normalizeBase(base);
    loading = true;
    errorMsg = null;
    try {
      const res = await getRatesForBase(normalized, options);
      if (options?.signal?.aborted) return;
      rateEntry = res.entry;
      dataSource = res.source;
      errorMsg = res.error ?? null;
      refreshCachedCount();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      if (!options?.signal?.aborted) {
        loading = false;
      }
    }
  }

  // On-demand fetch whenever base currency changes (uses 24h cache if fresh)
  $effect(() => {
    const base = fromCode;
    const controller = new AbortController();
    void loadRates(base, { signal: controller.signal });
    return () => {
      controller.abort();
    };
  });

  function parseNumericInput(raw: string): number | null {
    const cleaned = raw.trim().replace(/,/g, "");
    if (!cleaned || cleaned === "-" || cleaned === "+" || cleaned === ".") return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }

  let parsedValue = $derived(parseNumericInput(params.state.val));
  let hasInputError = $derived(params.state.val.trim() !== "" && parsedValue === null);

  // Active rates map (only valid when rateEntry matches current fromCode)
  let activeEntry = $derived(rateEntry && rateEntry.base === fromCode ? rateEntry : null);

  let currentRate = $derived.by(() => {
    if (!activeEntry) return NaN;
    if (toCode === fromCode) return 1;
    const r = activeEntry.rates[toCode];
    return typeof r === "number" && Number.isFinite(r) ? r : NaN;
  });

  let reverseRate = $derived(
    Number.isFinite(currentRate) && currentRate > 0 ? 1 / currentRate : NaN,
  );

  let convertedNumber = $derived.by(() => {
    if (parsedValue === null || !Number.isFinite(currentRate)) return NaN;
    return parsedValue * currentRate;
  });

  let formattedTarget = $derived(
    Number.isFinite(convertedNumber)
      ? formatCurrencyValue(convertedNumber, params.state.prec, params.state.sep)
      : "",
  );

  let rawTargetForCopy = $derived(
    Number.isFinite(convertedNumber)
      ? formatCurrencyValue(convertedNumber, params.state.prec, false)
      : "",
  );

  let targetDisplayValue = $derived(editingTarget ? targetDraft : formattedTarget);

  let allCurrencyCodes = $derived.by(() => {
    const set = new Set<string>(FALLBACK_CURRENCY_CODES);
    if (activeEntry) {
      for (const code of Object.keys(activeEntry.rates)) {
        set.add(code);
      }
    }
    set.add(fromCode);
    set.add(toCode);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  });

  let popularOptions = $derived.by(() => {
    const available = new Set(allCurrencyCodes);
    return POPULAR_CURRENCIES.filter((code) => available.has(code)).map((code) => ({
      code,
      name: getCurrencyName(code, locale),
    }));
  });

  let otherOptions = $derived.by(() => {
    const popularSet = new Set<string>(POPULAR_CURRENCIES);
    return allCurrencyCodes
      .filter((code) => !popularSet.has(code))
      .map((code) => ({
        code,
        name: getCurrencyName(code, locale),
      }));
  });

  let tableRows = $derived.by(() => {
    if (!activeEntry) return [];
    const q = tableFilter.trim().toLowerCase();
    const popularRank = new Map<string, number>(
      POPULAR_CURRENCIES.map((code, idx) => [code, idx]),
    );

    return Object.entries(activeEntry.rates)
      .map(([code, rate]) => {
        const nameZh = getCurrencyName(code, "zh-CN");
        const nameEn = getCurrencyName(code, "en");
        return {
          code,
          name: locale === "zh-CN" ? nameZh : nameEn,
          nameZh,
          nameEn,
          rate,
        };
      })
      .filter((item) => {
        if (!q) return true;
        return (
          item.code.toLowerCase().includes(q) ||
          item.nameZh.toLowerCase().includes(q) ||
          item.nameEn.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const ra = popularRank.get(a.code);
        const rb = popularRank.get(b.code);
        if (ra !== undefined && rb !== undefined) return ra - rb;
        if (ra !== undefined) return -1;
        if (rb !== undefined) return 1;
        return a.code.localeCompare(b.code);
      })
      .map((item) => {
        const val = parsedValue === null ? NaN : parsedValue * item.rate;
        return {
          ...item,
          value: val,
          formatted: Number.isFinite(val)
            ? formatCurrencyValue(val, params.state.prec, params.state.sep)
            : "—",
          copyText: Number.isFinite(val)
            ? formatCurrencyValue(val, params.state.prec, false)
            : "",
        };
      });
  });

  $effect(() => {
    params.syncToUrl();
    if (parsedValue !== null && Number.isFinite(convertedNumber)) {
      const fromText = `${params.state.val.trim()} ${fromCode}`;
      const toText = `${rawTargetForCopy} ${toCode}`;
      historyStore.recordDebounced("currency-converter", {
        summary: `${fromText} → ${toText}`,
        inputPreview: fromText,
        outputPreview: toText,
        params: { ...params.state },
      });
    }
  });

  function formatDateTime(ms: number): string {
    try {
      return new Intl.DateTimeFormat(locale, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(ms));
    } catch {
      return new Date(ms).toLocaleString();
    }
  }

  function swapCurrencies() {
    editingTarget = false;
    const prevFrom = fromCode;
    params.state.from = toCode;
    params.state.to = prevFrom;
  }

  function selectPair(from: string, to: string) {
    editingTarget = false;
    params.state.from = from;
    params.state.to = to;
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
    if (num !== null && Number.isFinite(currentRate) && currentRate > 0) {
      const back = num / currentRate;
      if (Number.isFinite(back)) {
        params.state.val = formatCurrencyValue(back, "auto", false);
      }
    }
  }

  function handleTargetBlur() {
    editingTarget = false;
  }

  function handleManualUpdate() {
    void loadRates(fromCode, { force: true });
  }

  function handleClearCache() {
    clearRatesCache();
    refreshCachedCount();
    void loadRates(fromCode, { force: true });
  }
</script>

<!-- Quick currency pairs & status bar -->
<div class="panel top-panel">
  <div class="top-header">
    <div class="quick-pairs">
      <span class="opt-label">{t("currency.quickPairs")}:</span>
      {#each QUICK_PAIRS as [pFrom, pTo] (`${pFrom}-${pTo}`)}
        <button
          type="button"
          class="pair-pill"
          class:active={fromCode === pFrom && toCode === pTo}
          onclick={() => selectPair(pFrom, pTo)}
        >
          {pFrom} → {pTo}
        </button>
      {/each}
    </div>

    <div class="sync-actions">
      <button
        type="button"
        class="btn btn-sm btn-primary"
        disabled={loading}
        onclick={handleManualUpdate}
      >
        <Icon name="refresh" size={14} class={loading ? "spin-icon" : ""} />
        <span>{loading ? t("currency.updating") : t("currency.updateNow")}</span>
      </button>
      {#if cachedBaseCount > 0}
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          disabled={loading}
          onclick={handleClearCache}
          title={t("currency.clearCacheHint", { count: cachedBaseCount })}
        >
          <Icon name="trash" size={14} />
          <span>{t("currency.clearCache")} ({cachedBaseCount})</span>
        </button>
      {/if}
    </div>
  </div>

  <!-- Cache & API status banner -->
  <div class="status-row">
    <div class="status-left">
      {#if loading && !activeEntry}
        <span class="badge badge-primary">{t("currency.fetchingBase", { base: fromCode })}</span>
      {:else if dataSource === "cache" && activeEntry}
        <span class="badge badge-success">{t("currency.statusCached")}</span>
      {:else if dataSource === "network" && activeEntry}
        <span class="badge badge-primary">{t("currency.statusUpdated")}</span>
      {:else if dataSource === "stale-cache" && activeEntry}
        <span class="badge badge-warning">{t("currency.statusStale")}</span>
      {/if}

      {#if activeEntry}
        <span class="status-meta">
          {t("currency.fetchedAt")}: <span class="mono">{formatDateTime(activeEntry.fetchedAt)}</span>
        </span>
        <span class="status-dot">·</span>
        <span class="status-meta">
          {t("currency.serverTime")}: <span class="mono">{formatDateTime(activeEntry.timestamp * 1000)}</span>
        </span>
      {/if}
    </div>

    <div class="status-source">
      <span>{t("currency.sourceLabel")}:</span>
      <a
        href="https://github.com/haxqer/FreeExchangeRateApi"
        target="_blank"
        rel="noopener noreferrer"
        class="source-link"
      >
        FreeExchangeRateApi
      </a>
    </div>
  </div>

  {#if errorMsg}
    <div class="error-banner" role="alert">
      <Icon name="wifi-off" size={15} />
      <span>
        {activeEntry
          ? t("currency.errorWithCache", { error: errorMsg })
          : t("currency.errorNoCache", { error: errorMsg })}
      </span>
    </div>
  {/if}
</div>

<!-- Main converter card -->
<div class="panel converter-panel">
  <div class="converter-grid">
    <!-- Source currency -->
    <div class="converter-side">
      <div class="field-label-row">
        <label class="field-label" for="currency-from-val">
          {t("currency.from")} · {fromCode}
        </label>
        <div class="side-actions">
          <CopyButton text={params.state.val.trim()} />
        </div>
      </div>

      <input
        id="currency-from-val"
        type="text"
        inputmode="decimal"
        class="input mono value-input"
        class:input-error={hasInputError}
        placeholder={t("currency.amountPlaceholder")}
        bind:value={params.state.val}
        oninput={() => {
          editingTarget = false;
        }}
      />

      <select
        class="select currency-select"
        aria-label={t("currency.fromCurrency")}
        bind:value={params.state.from}
        onchange={() => {
          editingTarget = false;
        }}
      >
        <optgroup label={t("currency.groupPopular")}>
          {#each popularOptions as item (item.code)}
            <option value={item.code}>{item.code} — {item.name}</option>
          {/each}
        </optgroup>
        <optgroup label={t("currency.groupAll")}>
          {#each otherOptions as item (item.code)}
            <option value={item.code}>{item.code} — {item.name}</option>
          {/each}
        </optgroup>
      </select>
    </div>

    <!-- Swap button -->
    <div class="swap-col">
      <button
        type="button"
        class="btn swap-btn"
        onclick={swapCurrencies}
        title={t("common.swap")}
        aria-label={t("common.swap")}
      >
        <Icon name="arrow-left-right" size={16} />
      </button>
    </div>

    <!-- Target currency -->
    <div class="converter-side">
      <div class="field-label-row">
        <label class="field-label" for="currency-to-val">
          {t("currency.to")} · {toCode}
        </label>
        <div class="side-actions">
          <CopyButton text={rawTargetForCopy} />
        </div>
      </div>

      <input
        id="currency-to-val"
        type="text"
        inputmode="decimal"
        class="input mono value-input result-input"
        placeholder={loading ? t("currency.updating") : "—"}
        value={targetDisplayValue}
        onfocus={handleTargetFocus}
        oninput={handleTargetInput}
        onblur={handleTargetBlur}
      />

      <select
        class="select currency-select"
        aria-label={t("currency.toCurrency")}
        bind:value={params.state.to}
        onchange={() => {
          editingTarget = false;
        }}
      >
        <optgroup label={t("currency.groupPopular")}>
          {#each popularOptions as item (item.code)}
            <option value={item.code}>{item.code} — {item.name}</option>
          {/each}
        </optgroup>
        <optgroup label={t("currency.groupAll")}>
          {#each otherOptions as item (item.code)}
            <option value={item.code}>{item.code} — {item.name}</option>
          {/each}
        </optgroup>
      </select>
    </div>
  </div>

  {#if hasInputError}
    <div class="status-error">{t("currency.invalidNumber")}</div>
  {/if}

  <!-- Rate formula & formatting options -->
  <div class="meta-bar">
    <div class="formula-group">
      {#if Number.isFinite(currentRate)}
        <span class="badge mono">
          1 {fromCode} = {formatRateRatio(currentRate)} {toCode}
        </span>
        {#if fromCode !== toCode && Number.isFinite(reverseRate)}
          <span class="badge mono">
            1 {toCode} = {formatRateRatio(reverseRate)} {fromCode}
          </span>
        {/if}
      {:else if loading}
        <span class="opt-label">{t("currency.fetchingBase", { base: fromCode })}</span>
      {:else}
        <span class="opt-label">{t("currency.rateUnavailable")}</span>
      {/if}
    </div>

    <div class="options-group">
      <label class="inline-opt">
        <span class="opt-label">{t("currency.precision")}</span>
        <select class="select select-sm" bind:value={params.state.prec}>
          <option value="auto">{t("currency.precAuto")}</option>
          <option value="2">2</option>
          <option value="4">4</option>
          <option value="6">6</option>
        </select>
      </label>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.sep} />
        <span>{t("currency.thousandsSep")}</span>
      </label>
    </div>
  </div>

  <!-- Quick amount presets -->
  <div class="quick-bar">
    <span class="opt-label">{t("currency.quickAmounts")}:</span>
    {#each QUICK_AMOUNTS as qa (qa)}
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={params.state.val === String(qa)}
        onclick={() => {
          editingTarget = false;
          params.state.val = String(qa);
        }}
      >
        {qa} {fromCode}
      </button>
    {/each}
  </div>
</div>

<!-- All currencies reference table -->
<div class="panel all-currencies-panel">
  <div class="all-header">
    <div>
      <h3 class="card-title">
        {t("currency.allRatesTitle", { base: fromCode })}
      </h3>
      <p class="card-subtitle">
        {#if parsedValue !== null}
          <span class="mono">
            {formatCurrencyValue(parsedValue, "auto", params.state.sep)} {fromCode}
          </span>
          <span>=</span>
        {/if}
        <span>{t("currency.allRatesHint", { count: activeEntry ? Object.keys(activeEntry.rates).length : 0 })}</span>
      </p>
    </div>

    <input
      type="search"
      class="input filter-input"
      placeholder={t("currency.filterPlaceholder")}
      bind:value={tableFilter}
    />
  </div>

  {#if !activeEntry && loading}
    <div class="empty-table">{t("currency.fetchingBase", { base: fromCode })}</div>
  {:else if tableRows.length === 0}
    <div class="empty-table">{t("currency.noMatch")}</div>
  {:else}
    <div class="table-wrap">
      <table class="kv-table rate-table">
        <thead>
          <tr>
            <th>{t("currency.colCurrency")}</th>
            <th>{t("currency.colCode")}</th>
            <th class="col-rate">{t("currency.colRate", { base: fromCode })}</th>
            <th class="col-value">{t("currency.colAmount")}</th>
            <th class="col-actions">{t("currency.colActions")}</th>
          </tr>
        </thead>
        <tbody>
          {#each tableRows as row (row.code)}
            <tr class:is-from={row.code === fromCode} class:is-to={row.code === toCode}>
              <td>
                <div class="currency-name-cell">
                  <span>{row.name}</span>
                  {#if row.code === fromCode}
                    <span class="badge badge-primary">{t("currency.from")}</span>
                  {:else if row.code === toCode}
                    <span class="badge badge-success">{t("currency.to")}</span>
                  {/if}
                </div>
              </td>
              <td class="mono muted-cell">{row.code}</td>
              <td class="mono rate-cell">{formatRateRatio(row.rate)}</td>
              <td class="mono value-cell">{row.formatted}</td>
              <td class="actions-cell">
                <div class="row-actions">
                  {#if row.code !== fromCode}
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      onclick={() => {
                        editingTarget = false;
                        params.state.from = row.code;
                      }}
                    >
                      {t("currency.asFrom")}
                    </button>
                  {/if}
                  {#if row.code !== toCode}
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      onclick={() => {
                        editingTarget = false;
                        params.state.to = row.code;
                      }}
                    >
                      {t("currency.asTo")}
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
  .top-panel {
    margin-bottom: 14px;
  }

  .top-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .quick-pairs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .pair-pill {
    padding: 5px 10px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12.5px;
    font-weight: 500;
    transition:
      background 0.15s,
      border-color 0.15s,
      color 0.15s;
  }

  .pair-pill:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .pair-pill.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .sync-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  :global(.spin-icon) {
    animation: currency-spin 0.9s linear infinite;
  }

  @keyframes currency-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .status-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-muted);
  }

  .status-left {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .status-meta {
    color: var(--text-secondary);
  }

  .status-dot {
    color: var(--text-muted);
  }

  .status-source {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .source-link {
    color: var(--primary);
    text-decoration: none;
  }

  .source-link:hover {
    text-decoration: underline;
  }

  .error-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft, rgba(239, 68, 68, 0.1));
    color: var(--danger);
    font-size: 12.5px;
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

  .currency-select {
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

  .all-header {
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
    width: 240px;
    max-width: 100%;
    padding: 6px 10px;
    font-size: 13px;
  }

  .table-wrap {
    overflow-x: auto;
  }

  .rate-table th,
  .rate-table td {
    vertical-align: middle;
    word-break: normal;
  }

  .rate-table tr.is-from {
    background: var(--primary-soft);
  }

  .rate-table tr.is-to {
    background: var(--success-soft);
  }

  .currency-name-cell {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-weight: 500;
  }

  .muted-cell {
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .col-rate,
  .rate-cell,
  .col-value,
  .value-cell {
    text-align: right;
  }

  .rate-cell {
    color: var(--text-secondary);
    font-size: 13px;
    white-space: nowrap;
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
