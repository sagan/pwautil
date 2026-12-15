<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    calculateNpv,
    calculatePvFv,
    formatCurrency,
    formatPercent,
    parseCashFlowText,
    type CompoundingFreq,
    type PeriodUnit,
  } from "./finance";

  interface Props {
    subMode: "pvfv" | "npv";
    pvfvDirection: "pv" | "fv";
    amount: number;
    rate: number;
    years: number;
    compounding: CompoundingFreq;
    pmt: number;
    pmtAtBeginning: boolean;
    npvRate: number;
    npvPeriodUnit: PeriodUnit;
    npvFlowsStr: string;
    onChange?: (summary: string, outputPreview: string) => void;
  }

  let {
    subMode = $bindable(),
    pvfvDirection = $bindable(),
    amount = $bindable(),
    rate = $bindable(),
    years = $bindable(),
    compounding = $bindable(),
    pmt = $bindable(),
    pmtAtBeginning = $bindable(),
    npvRate = $bindable(),
    npvPeriodUnit = $bindable(),
    npvFlowsStr = $bindable(),
    onChange,
  }: Props = $props();

  let showBatchInput = $state(false);
  let batchDraft = $state("");

  // Parse cash flows from npvFlowsStr
  let npvFlows = $derived.by(() => {
    const parsed = parseCashFlowText(npvFlowsStr);
    return parsed.length > 0 ? parsed : [-100000, 30000, 35000, 40000, 45000];
  });

  function updateFlowAt(idx: number, val: number) {
    const next = [...npvFlows];
    next[idx] = Number.isFinite(val) ? val : 0;
    npvFlowsStr = next.join(",");
  }

  function addFlowRow() {
    const last = npvFlows[npvFlows.length - 1] ?? 10000;
    const next = [...npvFlows, last > 0 ? last : 10000];
    npvFlowsStr = next.join(",");
  }

  function removeFlowRow(idx: number) {
    if (npvFlows.length <= 2) return;
    const next = npvFlows.filter((_, i) => i !== idx);
    npvFlowsStr = next.join(",");
  }

  function openBatch() {
    batchDraft = npvFlows.join(", ");
    showBatchInput = !showBatchInput;
  }

  function applyBatch() {
    const parsed = parseCashFlowText(batchDraft);
    if (parsed.length >= 2) {
      npvFlowsStr = parsed.join(",");
      showBatchInput = false;
    }
  }

  function loadNpvPreset(preset: "project" | "rental" | "bond") {
    if (preset === "project") {
      npvRate = 8;
      npvPeriodUnit = "year";
      npvFlowsStr = "-100000,28000,32000,36000,40000";
    } else if (preset === "rental") {
      npvRate = 4;
      npvPeriodUnit = "year";
      npvFlowsStr = "-2000000,60000,60000,60000,60000,2100000";
    } else {
      npvRate = 3.5;
      npvPeriodUnit = "year";
      npvFlowsStr = "-10000,300,300,300,300,10300";
    }
  }

  let pvfvResult = $derived(
    calculatePvFv({
      mode: pvfvDirection,
      amount,
      annualRatePercent: rate,
      years,
      compounding,
      pmt,
      pmtAtBeginning,
    }),
  );

  let npvResult = $derived(calculateNpv(npvRate, npvFlows));

  let summaryText = $derived.by(() => {
    if (subMode === "pvfv" && pvfvResult) {
      return [
        pvfvDirection === "pv"
          ? `${t("fin.pv.resultPv")}: ${formatCurrency(pvfvResult.totalResult)}`
          : `${t("fin.pv.resultFv")}: ${formatCurrency(pvfvResult.totalResult)}`,
        `${t("fin.pv.discountFactor")}: ${pvfvResult.discountFactor.toFixed(6)}`,
        `${t("fin.pv.ear")}: ${formatPercent(pvfvResult.effectiveAnnualRatePercent, 4)}`,
      ].join("\n");
    }
    if (subMode === "npv" && npvResult) {
      const lines = [
        `NPV: ${formatCurrency(npvResult.npv)}`,
        `${t("fin.npv.discountRate")}: ${formatPercent(npvRate)}`,
        `${t("fin.npv.pvFuture")}: ${formatCurrency(npvResult.pvOfFutureFlows)}`,
      ];
      if (npvResult.profitabilityIndex !== null) {
        lines.push(`${t("fin.npv.pi")}: ${npvResult.profitabilityIndex.toFixed(4)}`);
      }
      if (npvResult.irrPeriodPercent !== null) {
        lines.push(`IRR: ${formatPercent(npvResult.irrPeriodPercent, 4)}`);
      }
      return lines.join("\n");
    }
    return "";
  });

  $effect(() => {
    if (!onChange) return;
    if (subMode === "pvfv" && pvfvResult) {
      const tag = pvfvDirection === "pv" ? "PV" : "FV";
      onChange(
        `${tag} · ${formatCurrency(amount, 0)} @ ${rate}% × ${years}y`,
        `${tag} = ${formatCurrency(pvfvResult.totalResult)}`,
      );
    } else if (subMode === "npv" && npvResult) {
      onChange(
        `NPV @ ${npvRate}% (${npvFlows.length} ${t("fin.npv.periods")})`,
        `NPV = ${formatCurrency(npvResult.npv)}`,
      );
    }
  });
</script>

<div class="fin-section">
  <div class="panel">
    <div class="toolbar">
      <div class="segmented">
        <button type="button" class:active={subMode === "pvfv"} onclick={() => (subMode = "pvfv")}>
          {t("fin.pv.tabPvFv")}
        </button>
        <button type="button" class:active={subMode === "npv"} onclick={() => (subMode = "npv")}>
          {t("fin.pv.tabNpv")}
        </button>
      </div>

      {#if subMode === "pvfv"}
        <div class="segmented">
          <button
            type="button"
            class:active={pvfvDirection === "pv"}
            onclick={() => (pvfvDirection = "pv")}
          >
            {t("fin.pv.solvePv")}
          </button>
          <button
            type="button"
            class:active={pvfvDirection === "fv"}
            onclick={() => (pvfvDirection = "fv")}
          >
            {t("fin.pv.solveFv")}
          </button>
        </div>
      {:else}
        <div class="toolbar-spacer"></div>
        <div class="quick-chips">
          <button type="button" class="chip" onclick={() => loadNpvPreset("project")}>
            {t("fin.npv.presetProject")}
          </button>
          <button type="button" class="chip" onclick={() => loadNpvPreset("rental")}>
            {t("fin.npv.presetRental")}
          </button>
          <button type="button" class="chip" onclick={() => loadNpvPreset("bond")}>
            {t("fin.npv.presetBond")}
          </button>
        </div>
      {/if}
    </div>

    {#if subMode === "pvfv"}
      <div class="input-grid">
        <div class="field-group">
          <label class="field-label" for="pv-amount">
            {pvfvDirection === "pv" ? t("fin.pv.futureValue") : t("fin.pv.presentValue")}
          </label>
          <input id="pv-amount" type="number" class="input mono" step="1000" bind:value={amount} />
        </div>

        <div class="field-group">
          <label class="field-label" for="pv-rate">{t("fin.pv.discountRate")} (%)</label>
          <input id="pv-rate" type="number" class="input mono" step="0.1" min="-99" bind:value={rate} />
        </div>

        <div class="field-group">
          <label class="field-label" for="pv-years">{t("fin.pv.years")}</label>
          <input id="pv-years" type="number" class="input mono" step="1" min="0" max="200" bind:value={years} />
        </div>

        <div class="field-group">
          <label class="field-label" for="pv-comp">{t("fin.common.compounding")}</label>
          <select id="pv-comp" class="select" bind:value={compounding}>
            <option value="annual">{t("fin.freq.annual")}</option>
            <option value="semiannual">{t("fin.freq.semiannual")}</option>
            <option value="quarterly">{t("fin.freq.quarterly")}</option>
            <option value="monthly">{t("fin.freq.monthly")}</option>
            <option value="daily">{t("fin.freq.daily")}</option>
            <option value="continuous">{t("fin.freq.continuous")}</option>
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="pv-pmt">{t("fin.pv.annualPmt")}</label>
          <input id="pv-pmt" type="number" class="input mono" step="1000" bind:value={pmt} />
        </div>

        <div class="field-group" style="justify-content: flex-end;">
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={pmtAtBeginning} />
            {t("fin.pv.pmtAtBeginning")}
          </label>
        </div>
      </div>
    {:else}
      <div class="input-grid" style="margin-bottom: 14px;">
        <div class="field-group">
          <label class="field-label" for="npv-rate">{t("fin.npv.discountRate")} (% / {t(`fin.period.${npvPeriodUnit}`)})</label>
          <input id="npv-rate" type="number" class="input mono" step="0.25" min="-99" bind:value={npvRate} />
        </div>
        <div class="field-group">
          <label class="field-label" for="npv-unit">{t("fin.common.periodUnit")}</label>
          <select id="npv-unit" class="select" bind:value={npvPeriodUnit}>
            <option value="year">{t("fin.period.year")}</option>
            <option value="half-year">{t("fin.period.half-year")}</option>
            <option value="quarter">{t("fin.period.quarter")}</option>
            <option value="month">{t("fin.period.month")}</option>
          </select>
        </div>
      </div>

      <div class="field-header" style="margin-bottom: 8px;">
        <span class="field-label">{t("fin.npv.cashFlows")}</span>
        <div style="display: flex; gap: 6px;">
          <button type="button" class="btn btn-sm" onclick={openBatch}>
            {t("fin.common.batchPaste")}
          </button>
          <button type="button" class="btn btn-sm btn-primary" onclick={addFlowRow}>
            <Icon name="plus" size={13} />
            {t("fin.common.addPeriod")}
          </button>
        </div>
      </div>

      {#if showBatchInput}
        <div class="batch-box">
          <textarea
            class="textarea mono"
            style="min-height: 76px;"
            bind:value={batchDraft}
            placeholder="-100000, 30000, 35000, 40000, 45000"
          ></textarea>
          <div style="display: flex; gap: 8px; margin-top: 6px;">
            <button type="button" class="btn btn-sm btn-primary" onclick={applyBatch}>
              {t("fin.common.apply")}
            </button>
            <button type="button" class="btn btn-sm" onclick={() => (showBatchInput = false)}>
              {t("fin.common.cancel")}
            </button>
          </div>
        </div>
      {/if}

      <div class="cf-list">
        {#each npvFlows as cf, idx}
          <div class="cf-row">
            <span class="cf-tag mono">
              {idx === 0 ? `t = 0 (${t("fin.npv.initial")})` : `t = ${idx}`}
            </span>
            <input
              type="number"
              class="input mono"
              value={cf}
              oninput={(e) => updateFlowAt(idx, Number((e.currentTarget as HTMLInputElement).value))}
            />
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              disabled={npvFlows.length <= 2}
              onclick={() => removeFlowRow(idx)}
              title={t("fin.common.remove")}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        {/each}
      </div>
    {/if}
  </div>

  <!-- Results -->
  {#if subMode === "pvfv"}
    {#if pvfvResult}
      <div class="panel">
        <div class="field-header" style="margin-bottom: 12px;">
          <span class="field-label">{t("fin.common.results")}</span>
          <CopyButton text={summaryText} label={t("fin.common.copySummary")} />
        </div>

        <div class="stat-grid">
          <div class="stat-card highlight">
            <div class="stat-value">{formatCurrency(pvfvResult.totalResult)}</div>
            <div class="stat-label">
              {pvfvDirection === "pv" ? t("fin.pv.resultPv") : t("fin.pv.resultFv")}
            </div>
          </div>

          {#if pmt !== 0}
            <div class="stat-card">
              <div class="stat-value">{formatCurrency(pvfvResult.lumpResult)}</div>
              <div class="stat-label">{t("fin.pv.lumpPart")}</div>
            </div>
            <div class="stat-card">
              <div class="stat-value">{formatCurrency(pvfvResult.annuityResult)}</div>
              <div class="stat-label">{t("fin.pv.annuityPart")}</div>
            </div>
          {/if}

          <div class="stat-card">
            <div class="stat-value">{formatCurrency(pvfvResult.totalDiscountOrInterest)}</div>
            <div class="stat-label">
              {pvfvDirection === "pv" ? t("fin.pv.totalDiscount") : t("fin.pv.totalInterest")}
            </div>
          </div>

          <div class="stat-card">
            <div class="stat-value">{pvfvResult.discountFactor.toFixed(4)}</div>
            <div class="stat-label">{t("fin.pv.discountFactor")}</div>
          </div>

          <div class="stat-card">
            <div class="stat-value">{formatPercent(pvfvResult.effectiveAnnualRatePercent, 3)}</div>
            <div class="stat-label">{t("fin.pv.ear")}</div>
          </div>
        </div>

        {#if pvfvResult.rows.length > 0}
          <div class="table-scroll" style="margin-top: 14px;">
            <table class="kv-table mono">
              <thead>
                <tr>
                  <th>{t("fin.loan.colYear")}</th>
                  <th class="num">{t("fin.pv.discountFactor")}</th>
                  <th class="num">{t("fin.pv.lumpPart")}</th>
                  {#if pmt !== 0}
                    <th class="num">{t("fin.pv.annuityPart")}</th>
                  {/if}
                  <th class="num">{pvfvDirection === "pv" ? "PV" : "FV"}</th>
                </tr>
              </thead>
              <tbody>
                {#each pvfvResult.rows as row (row.year)}
                  <tr>
                    <td>{t("fin.loan.yearRow", { n: row.year })}</td>
                    <td class="num">{row.discountFactor.toFixed(5)}</td>
                    <td class="num">{formatCurrency(row.lumpValue)}</td>
                    {#if pmt !== 0}
                      <td class="num">{formatCurrency(row.cumulativePmtValue)}</td>
                    {/if}
                    <td class="num"><strong>{formatCurrency(row.totalValue)}</strong></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </div>
    {:else}
      <div class="alert alert-error">{t("fin.common.invalidInput")}</div>
    {/if}
  {:else if npvResult}
    <div class="panel">
      <div class="field-header" style="margin-bottom: 12px;">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span class="field-label">{t("fin.common.results")}</span>
          {#if npvResult.npv > 0.005}
            <span class="badge badge-success">{t("fin.npv.badgePositive")}</span>
          {:else if npvResult.npv < -0.005}
            <span class="badge badge-danger">{t("fin.npv.badgeNegative")}</span>
          {:else}
            <span class="badge">{t("fin.npv.badgeBreakEven")}</span>
          {/if}
        </div>
        <CopyButton text={summaryText} label={t("fin.common.copySummary")} />
      </div>

      <div class="stat-grid">
        <div class="stat-card highlight">
          <div class="stat-value" class:pos={npvResult.npv > 0} class:neg={npvResult.npv < 0}>
            {formatCurrency(npvResult.npv)}
          </div>
          <div class="stat-label">{t("fin.npv.npvLabel")}</div>
        </div>

        <div class="stat-card">
          <div class="stat-value">{formatCurrency(npvResult.pvOfFutureFlows)}</div>
          <div class="stat-label">{t("fin.npv.pvFuture")}</div>
        </div>

        {#if npvResult.profitabilityIndex !== null}
          <div class="stat-card">
            <div class="stat-value">{npvResult.profitabilityIndex.toFixed(3)}×</div>
            <div class="stat-label">{t("fin.npv.pi")}</div>
          </div>
        {/if}

        {#if npvResult.irrPeriodPercent !== null}
          <div class="stat-card">
            <div class="stat-value">{formatPercent(npvResult.irrPeriodPercent, 3)}</div>
            <div class="stat-label">{t("fin.npv.periodIrr")}</div>
          </div>
        {/if}

        <div class="stat-card">
          <div class="stat-value">
            {npvResult.discountedPaybackPeriod !== null
              ? `${npvResult.discountedPaybackPeriod.toFixed(2)} ${t(`fin.period.${npvPeriodUnit}`)}`
              : "—"}
          </div>
          <div class="stat-label">{t("fin.npv.discountedPayback")}</div>
        </div>

        <div class="stat-card">
          <div class="stat-value">{formatCurrency(npvResult.totalNominalCashFlow)}</div>
          <div class="stat-label">{t("fin.npv.nominalNet")}</div>
        </div>
      </div>

      <div class="table-scroll" style="margin-top: 14px;">
        <table class="kv-table mono">
          <thead>
            <tr>
              <th>t</th>
              <th class="num">{t("fin.npv.colCf")}</th>
              <th class="num">{t("fin.pv.discountFactor")}</th>
              <th class="num">{t("fin.npv.colPv")}</th>
              <th class="num">{t("fin.npv.colCumPv")}</th>
            </tr>
          </thead>
          <tbody>
            {#each npvResult.rows as row (row.period)}
              <tr>
                <td>t = {row.period}</td>
                <td class="num" class:neg={row.cashFlow < 0} class:pos={row.cashFlow > 0}>
                  {formatCurrency(row.cashFlow)}
                </td>
                <td class="num">{row.discountFactor.toFixed(5)}</td>
                <td class="num" class:neg={row.presentValue < 0} class:pos={row.presentValue > 0}>
                  {formatCurrency(row.presentValue)}
                </td>
                <td class="num">{formatCurrency(row.cumulativePv)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
  {:else}
    <div class="alert alert-error">{t("fin.common.invalidInput")}</div>
  {/if}
</div>

<style>
  .fin-section {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .input-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 14px;
  }

  .quick-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chip {
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    border-radius: 999px;
    padding: 3px 10px;
    font-size: 12px;
  }

  .chip:hover {
    background: var(--bg-hover);
  }

  .batch-box {
    margin-bottom: 12px;
    padding: 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  .cf-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 8px;
  }

  .cf-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .cf-tag {
    min-width: 88px;
    font-size: 12px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .stat-card.highlight {
    border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
    background: color-mix(in srgb, var(--primary-soft) 50%, var(--bg));
  }

  .pos {
    color: var(--success);
  }

  .neg {
    color: var(--danger);
  }

  .table-scroll {
    max-height: 340px;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .table-scroll thead th {
    position: sticky;
    top: 0;
    z-index: 1;
  }

  .num {
    text-align: right;
  }
</style>
