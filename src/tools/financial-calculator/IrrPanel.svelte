<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    calculateNominalYield,
    calculatePeriodicIrr,
    calculateXirr,
    formatCurrency,
    formatPercent,
    parseCashFlowText,
    periodUnitToPerYear,
    type CompoundingFreq,
    type DatedCashFlow,
    type NominalProductType,
    type PeriodUnit,
  } from "./finance";

  interface Props {
    subMode: "nominal" | "periodic" | "xirr";
    // Nominal converter state
    productType: NominalProductType;
    nomPrincipal: number;
    nomRate: number;
    nomYears: number;
    nomCompounding: CompoundingFreq;
    nomInstallMonths: number;
    nomInstallFeeUnit: "monthly" | "annual";
    nomMaturityValue: number;
    // Periodic IRR state
    irrPeriodUnit: PeriodUnit;
    irrFlowsStr: string;
    // XIRR state (serialized "YYYY-MM-DD:amount;...")
    xirrStr: string;
    onChange?: (summary: string, outputPreview: string) => void;
  }

  let {
    subMode = $bindable(),
    productType = $bindable(),
    nomPrincipal = $bindable(),
    nomRate = $bindable(),
    nomYears = $bindable(),
    nomCompounding = $bindable(),
    nomInstallMonths = $bindable(),
    nomInstallFeeUnit = $bindable(),
    nomMaturityValue = $bindable(),
    irrPeriodUnit = $bindable(),
    irrFlowsStr = $bindable(),
    xirrStr = $bindable(),
    onChange,
  }: Props = $props();

  let showBatch = $state(false);
  let batchDraft = $state("");

  // Periodic cash flows
  let irrFlows = $derived.by(() => {
    const parsed = parseCashFlowText(irrFlowsStr);
    return parsed.length >= 2 ? parsed : [-100000, 0, 0, 0, 0, 115000];
  });

  function updateFlowAt(idx: number, val: number) {
    const next = [...irrFlows];
    next[idx] = Number.isFinite(val) ? val : 0;
    irrFlowsStr = next.join(",");
  }

  function addFlowRow() {
    irrFlowsStr = [...irrFlows, 10000].join(",");
  }

  function removeFlowRow(idx: number) {
    if (irrFlows.length <= 2) return;
    irrFlowsStr = irrFlows.filter((_, i) => i !== idx).join(",");
  }

  function openBatch() {
    batchDraft = irrFlows.join(", ");
    showBatch = !showBatch;
  }

  function applyBatch() {
    const parsed = parseCashFlowText(batchDraft);
    if (parsed.length >= 2) {
      irrFlowsStr = parsed.join(",");
      showBatch = false;
    }
  }

  // XIRR entries
  const DEFAULT_XIRR: DatedCashFlow[] = [
    { date: "2024-01-15", amount: -10000 },
    { date: "2024-07-01", amount: -5000 },
    { date: "2025-03-10", amount: -5000 },
    { date: "2026-01-15", amount: 23500 },
  ];

  function parseXirr(raw: string): DatedCashFlow[] {
    if (!raw.trim()) return DEFAULT_XIRR;
    const list: DatedCashFlow[] = [];
    for (const part of raw.split(";")) {
      const [date, amt] = part.split(":");
      if (date && amt !== undefined && Number.isFinite(Number(amt))) {
        list.push({ date: date.trim(), amount: Number(amt) });
      }
    }
    return list.length >= 2 ? list : DEFAULT_XIRR;
  }

  function serializeXirr(entries: DatedCashFlow[]): string {
    return entries.map((e) => `${e.date}:${e.amount}`).join(";");
  }

  let xirrEntries = $derived(parseXirr(xirrStr));

  function updateXirr(idx: number, field: "date" | "amount", value: string) {
    const next = xirrEntries.map((e, i) => {
      if (i !== idx) return e;
      return field === "date" ? { ...e, date: value } : { ...e, amount: Number(value) || 0 };
    });
    xirrStr = serializeXirr(next);
  }

  function addXirrRow() {
    const lastDate = xirrEntries[xirrEntries.length - 1]?.date ?? "2026-01-01";
    const d = new Date(lastDate + "T00:00:00Z");
    if (Number.isFinite(d.getTime())) {
      d.setUTCMonth(d.getUTCMonth() + 6);
    }
    const nextDate = Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : "2026-07-01";
    xirrStr = serializeXirr([...xirrEntries, { date: nextDate, amount: 10000 }]);
  }

  function removeXirrRow(idx: number) {
    if (xirrEntries.length <= 2) return;
    xirrStr = serializeXirr(xirrEntries.filter((_, i) => i !== idx));
  }

  // Presets
  function applyNominalPreset(preset: "treasury5y" | "cd3y" | "install12" | "creditMonthly") {
    if (preset === "treasury5y") {
      productType = "simple-maturity";
      nomPrincipal = 100000;
      nomRate = 3;
      nomYears = 5;
    } else if (preset === "cd3y") {
      productType = "simple-maturity";
      nomPrincipal = 200000;
      nomRate = 2.6;
      nomYears = 3;
    } else if (preset === "install12") {
      productType = "installment-fee";
      nomPrincipal = 12000;
      nomRate = 0.5;
      nomInstallMonths = 12;
      nomInstallFeeUnit = "monthly";
    } else {
      productType = "nominal-compound";
      nomPrincipal = 10000;
      nomRate = 18;
      nomYears = 1;
      nomCompounding = "monthly";
    }
  }

  function applyPeriodicPreset(preset: "treasury" | "sip" | "annuity" | "installment") {
    if (preset === "treasury") {
      irrPeriodUnit = "year";
      irrFlowsStr = "-100000,0,0,0,0,115000";
    } else if (preset === "sip") {
      irrPeriodUnit = "year";
      irrFlowsStr = "-10000,-10000,-10000,-10000,-10000,62000";
    } else if (preset === "annuity") {
      irrPeriodUnit = "year";
      irrFlowsStr = "-50000,-50000,-50000,0,0,180000";
    } else {
      irrPeriodUnit = "month";
      // 12000 loan, 12 installments of 1060 (0.5% monthly flat fee)
      irrFlowsStr = "12000,-1060,-1060,-1060,-1060,-1060,-1060,-1060,-1060,-1060,-1060,-1060,-1060";
    }
  }

  // Calculations
  let nominalResult = $derived(
    calculateNominalYield({
      type: productType,
      principal: nomPrincipal,
      nominalRatePercent: nomRate,
      years: nomYears,
      compounding: nomCompounding,
      installmentMonths: nomInstallMonths,
      installmentFeeUnit: nomInstallFeeUnit,
      maturityValue: nomMaturityValue,
    }),
  );

  let periodicResult = $derived(calculatePeriodicIrr(irrFlows, periodUnitToPerYear(irrPeriodUnit)));
  let xirrResult = $derived(calculateXirr(xirrEntries));

  let summaryText = $derived.by(() => {
    if (subMode === "nominal" && nominalResult) {
      const lines = [
        `${t("fin.irr.effectiveAnnual")}: ${formatPercent(nominalResult.effectiveAnnualPercent, 4)}`,
        `${t("fin.irr.statedNominal")}: ${formatPercent(nominalResult.nominalAnnualPercent, 4)}`,
        `${t("fin.irr.rateGap")}: ${nominalResult.rateDiffPercent >= 0 ? "+" : ""}${formatPercent(nominalResult.rateDiffPercent, 4)}`,
        `${t("fin.irr.finalAmount")}: ${formatCurrency(nominalResult.finalAmount)}`,
        `${t("fin.irr.totalReturn")}: ${formatPercent(nominalResult.totalReturnPercent, 2)}`,
      ];
      if (nominalResult.nominalAprPercent !== undefined) {
        lines.push(`${t("fin.irr.nominalApr")}: ${formatPercent(nominalResult.nominalAprPercent, 4)}`);
      }
      return lines.join("\n");
    }
    if (subMode === "periodic" && periodicResult.ok) {
      return [
        `${t("fin.irr.annualIrr")}: ${formatPercent(periodicResult.annualIrrPercent, 4)}`,
        `${t("fin.irr.periodIrr")}: ${formatPercent(periodicResult.periodIrrPercent, 4)}`,
        `${t("fin.irr.totalOutflow")}: ${formatCurrency(periodicResult.totalOutflow)}`,
        `${t("fin.irr.totalInflow")}: ${formatCurrency(periodicResult.totalInflow)}`,
        `${t("fin.irr.netProfit")}: ${formatCurrency(periodicResult.netProfit)}`,
      ].join("\n");
    }
    if (subMode === "xirr" && xirrResult.ok) {
      return [
        `XIRR: ${formatPercent(xirrResult.annualIrrPercent, 4)}`,
        `${t("fin.irr.spanDays")}: ${xirrResult.spanDays}d`,
        `${t("fin.irr.totalOutflow")}: ${formatCurrency(xirrResult.totalOutflow)}`,
        `${t("fin.irr.totalInflow")}: ${formatCurrency(xirrResult.totalInflow)}`,
        `${t("fin.irr.netProfit")}: ${formatCurrency(xirrResult.netProfit)}`,
      ].join("\n");
    }
    return "";
  });

  $effect(() => {
    if (!onChange) return;
    if (subMode === "nominal" && nominalResult) {
      onChange(
        `${t("fin.irr.tabNominal")} · ${formatPercent(nominalResult.nominalAnnualPercent, 2)} → ${formatPercent(nominalResult.effectiveAnnualPercent, 4)}`,
        `CAGR/IRR = ${formatPercent(nominalResult.effectiveAnnualPercent, 4)}`,
      );
    } else if (subMode === "periodic" && periodicResult.ok) {
      onChange(
        `IRR (${irrFlows.length} ${t("fin.npv.periods")})`,
        `${t("fin.irr.annualIrr")} = ${formatPercent(periodicResult.annualIrrPercent, 4)}`,
      );
    } else if (subMode === "xirr" && xirrResult.ok) {
      onChange(
        `XIRR (${xirrEntries.length} ${t("fin.irr.entries")})`,
        `XIRR = ${formatPercent(xirrResult.annualIrrPercent, 4)}`,
      );
    }
  });
</script>

<div class="fin-section">
  <div class="panel">
    <div class="toolbar">
      <div class="segmented">
        <button type="button" class:active={subMode === "nominal"} onclick={() => (subMode = "nominal")}>
          {t("fin.irr.tabNominal")}
        </button>
        <button type="button" class:active={subMode === "periodic"} onclick={() => (subMode = "periodic")}>
          {t("fin.irr.tabPeriodic")}
        </button>
        <button type="button" class:active={subMode === "xirr"} onclick={() => (subMode = "xirr")}>
          {t("fin.irr.tabXirr")}
        </button>
      </div>

      <div class="toolbar-spacer"></div>

      {#if subMode === "nominal"}
        <div class="quick-chips">
          <button type="button" class="chip" onclick={() => applyNominalPreset("treasury5y")}>
            {t("fin.irr.presetTreasury5y")}
          </button>
          <button type="button" class="chip" onclick={() => applyNominalPreset("cd3y")}>
            {t("fin.irr.presetCd3y")}
          </button>
          <button type="button" class="chip" onclick={() => applyNominalPreset("install12")}>
            {t("fin.irr.presetInstall12")}
          </button>
          <button type="button" class="chip" onclick={() => applyNominalPreset("creditMonthly")}>
            {t("fin.irr.presetCredit")}
          </button>
        </div>
      {:else if subMode === "periodic"}
        <div class="quick-chips">
          <button type="button" class="chip" onclick={() => applyPeriodicPreset("treasury")}>
            {t("fin.irr.presetTreasury5y")}
          </button>
          <button type="button" class="chip" onclick={() => applyPeriodicPreset("sip")}>
            {t("fin.irr.presetSip")}
          </button>
          <button type="button" class="chip" onclick={() => applyPeriodicPreset("annuity")}>
            {t("fin.irr.presetAnnuity")}
          </button>
          <button type="button" class="chip" onclick={() => applyPeriodicPreset("installment")}>
            {t("fin.irr.presetInstall12")}
          </button>
        </div>
      {/if}
    </div>

    {#if subMode === "nominal"}
      <div class="field-group" style="margin-bottom: 14px;">
        <label class="field-label" for="irr-product-type">{t("fin.irr.productType")}</label>
        <select id="irr-product-type" class="select" bind:value={productType}>
          <option value="simple-maturity">{t("fin.irr.typeSimpleMaturity")}</option>
          <option value="nominal-compound">{t("fin.irr.typeNominalCompound")}</option>
          <option value="installment-fee">{t("fin.irr.typeInstallmentFee")}</option>
          <option value="zero-coupon">{t("fin.irr.typeZeroCoupon")}</option>
        </select>
      </div>

      <div class="input-grid">
        <div class="field-group">
          <label class="field-label" for="nom-principal">
            {productType === "zero-coupon" ? t("fin.irr.purchasePrice") : t("fin.loan.principal")}
          </label>
          <input id="nom-principal" type="number" class="input mono" min="1" step="1000" bind:value={nomPrincipal} />
        </div>

        {#if productType === "simple-maturity"}
          <div class="field-group">
            <label class="field-label" for="nom-rate">{t("fin.irr.nominalAnnualRate")} (%)</label>
            <input id="nom-rate" type="number" class="input mono" step="0.1" bind:value={nomRate} />
          </div>
          <div class="field-group">
            <label class="field-label" for="nom-years">{t("fin.pv.years")}</label>
            <input id="nom-years" type="number" class="input mono" min="0.1" step="0.5" bind:value={nomYears} />
          </div>
        {:else if productType === "nominal-compound"}
          <div class="field-group">
            <label class="field-label" for="nom-rate">{t("fin.irr.nominalAnnualRate")} (%)</label>
            <input id="nom-rate" type="number" class="input mono" step="0.1" bind:value={nomRate} />
          </div>
          <div class="field-group">
            <label class="field-label" for="nom-comp">{t("fin.common.compounding")}</label>
            <select id="nom-comp" class="select" bind:value={nomCompounding}>
              <option value="annual">{t("fin.freq.annual")}</option>
              <option value="semiannual">{t("fin.freq.semiannual")}</option>
              <option value="quarterly">{t("fin.freq.quarterly")}</option>
              <option value="monthly">{t("fin.freq.monthly")}</option>
              <option value="daily">{t("fin.freq.daily")}</option>
              <option value="continuous">{t("fin.freq.continuous")}</option>
            </select>
          </div>
          <div class="field-group">
            <label class="field-label" for="nom-years">{t("fin.pv.years")}</label>
            <input id="nom-years" type="number" class="input mono" min="0.1" step="1" bind:value={nomYears} />
          </div>
        {:else if productType === "installment-fee"}
          <div class="field-group">
            <label class="field-label" for="nom-rate">
              {nomInstallFeeUnit === "monthly" ? t("fin.irr.monthlyFeeRate") : t("fin.irr.annualFeeRate")} (%)
            </label>
            <div class="input-with-unit">
              <input id="nom-rate" type="number" class="input mono" min="0" step="0.05" bind:value={nomRate} />
              <div class="segmented">
                <button
                  type="button"
                  class:active={nomInstallFeeUnit === "monthly"}
                  onclick={() => (nomInstallFeeUnit = "monthly")}
                >
                  /{t("fin.unit.monthShort")}
                </button>
                <button
                  type="button"
                  class:active={nomInstallFeeUnit === "annual"}
                  onclick={() => (nomInstallFeeUnit = "annual")}
                >
                  /{t("fin.unit.yearShort")}
                </button>
              </div>
            </div>
          </div>
          <div class="field-group">
            <label class="field-label" for="nom-months">{t("fin.irr.installmentMonths")}</label>
            <input
              id="nom-months"
              type="number"
              class="input mono"
              min="2"
              max="360"
              step="1"
              bind:value={nomInstallMonths}
            />
          </div>
        {:else}
          <div class="field-group">
            <label class="field-label" for="nom-maturity">{t("fin.irr.maturityValue")}</label>
            <input
              id="nom-maturity"
              type="number"
              class="input mono"
              min="1"
              step="1000"
              bind:value={nomMaturityValue}
            />
          </div>
          <div class="field-group">
            <label class="field-label" for="nom-years">{t("fin.pv.years")}</label>
            <input id="nom-years" type="number" class="input mono" min="0.1" step="0.5" bind:value={nomYears} />
          </div>
        {/if}
      </div>
    {:else if subMode === "periodic"}
      <div class="toolbar" style="margin-bottom: 10px;">
        <div class="field-group" style="max-width: 220px;">
          <label class="field-label" for="irr-unit">{t("fin.common.periodUnit")}</label>
          <select id="irr-unit" class="select" bind:value={irrPeriodUnit}>
            <option value="year">{t("fin.period.year")}</option>
            <option value="half-year">{t("fin.period.half-year")}</option>
            <option value="quarter">{t("fin.period.quarter")}</option>
            <option value="month">{t("fin.period.month")}</option>
          </select>
        </div>
        <div class="toolbar-spacer"></div>
        <button type="button" class="btn btn-sm" onclick={openBatch}>{t("fin.common.batchPaste")}</button>
        <button type="button" class="btn btn-sm btn-primary" onclick={addFlowRow}>
          <Icon name="plus" size={13} />
          {t("fin.common.addPeriod")}
        </button>
      </div>

      <p class="hint-text">{t("fin.irr.cashFlowHint")}</p>

      {#if showBatch}
        <div class="batch-box">
          <textarea
            class="textarea mono"
            style="min-height: 76px;"
            bind:value={batchDraft}
            placeholder="-100000, 0, 0, 0, 0, 115000"
          ></textarea>
          <div style="display: flex; gap: 8px; margin-top: 6px;">
            <button type="button" class="btn btn-sm btn-primary" onclick={applyBatch}>
              {t("fin.common.apply")}
            </button>
            <button type="button" class="btn btn-sm" onclick={() => (showBatch = false)}>
              {t("fin.common.cancel")}
            </button>
          </div>
        </div>
      {/if}

      <div class="cf-list">
        {#each irrFlows as cf, idx}
          <div class="cf-row">
            <span class="cf-tag mono">t = {idx}</span>
            <input
              type="number"
              class="input mono"
              value={cf}
              oninput={(e) => updateFlowAt(idx, Number((e.currentTarget as HTMLInputElement).value))}
            />
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              disabled={irrFlows.length <= 2}
              onclick={() => removeFlowRow(idx)}
              title={t("fin.common.remove")}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        {/each}
      </div>
    {:else}
      <div class="field-header" style="margin-bottom: 10px;">
        <span class="hint-text">{t("fin.irr.xirrHint")}</span>
        <button type="button" class="btn btn-sm btn-primary" onclick={addXirrRow}>
          <Icon name="plus" size={13} />
          {t("fin.common.addRow")}
        </button>
      </div>

      <div class="xirr-list">
        {#each xirrEntries as entry, idx}
          <div class="xirr-row">
            <input
              type="date"
              class="input mono"
              value={entry.date}
              oninput={(e) => updateXirr(idx, "date", (e.currentTarget as HTMLInputElement).value)}
            />
            <input
              type="number"
              class="input mono"
              value={entry.amount}
              oninput={(e) => updateXirr(idx, "amount", (e.currentTarget as HTMLInputElement).value)}
            />
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              disabled={xirrEntries.length <= 2}
              onclick={() => removeXirrRow(idx)}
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
  {#if subMode === "nominal"}
    {#if nominalResult}
      <div class="panel">
        <div class="field-header" style="margin-bottom: 12px;">
          <span class="field-label">{t("fin.common.results")}</span>
          <CopyButton text={summaryText} label={t("fin.common.copySummary")} />
        </div>

        <div class="stat-grid">
          <div class="stat-card highlight">
            <div class="stat-value">{formatPercent(nominalResult.effectiveAnnualPercent, 4)}</div>
            <div class="stat-label">{t("fin.irr.effectiveAnnual")}</div>
          </div>

          <div class="stat-card">
            <div class="stat-value">{formatPercent(nominalResult.nominalAnnualPercent, 4)}</div>
            <div class="stat-label">{t("fin.irr.statedNominal")}</div>
          </div>

          <div class="stat-card">
            <div
              class="stat-value"
              class:pos={nominalResult.rateDiffPercent > 0.0001}
              class:neg={nominalResult.rateDiffPercent < -0.0001}
            >
              {nominalResult.rateDiffPercent >= 0 ? "+" : ""}{formatPercent(nominalResult.rateDiffPercent, 4)}
            </div>
            <div class="stat-label">{t("fin.irr.rateGap")}</div>
          </div>

          {#if nominalResult.nominalAprPercent !== undefined}
            <div class="stat-card">
              <div class="stat-value">{formatPercent(nominalResult.nominalAprPercent, 4)}</div>
              <div class="stat-label">{t("fin.irr.nominalApr")}</div>
            </div>
          {/if}

          {#if nominalResult.monthlyPayment !== undefined}
            <div class="stat-card">
              <div class="stat-value">{formatCurrency(nominalResult.monthlyPayment)}</div>
              <div class="stat-label">{t("fin.loan.monthlyPayment")}</div>
            </div>
          {/if}

          <div class="stat-card">
            <div class="stat-value">{formatCurrency(nominalResult.finalAmount)}</div>
            <div class="stat-label">
              {productType === "installment-fee" ? t("fin.loan.totalPayment") : t("fin.irr.finalAmount")}
            </div>
          </div>

          <div class="stat-card">
            <div class="stat-value">{formatCurrency(nominalResult.totalInterestOrFee)}</div>
            <div class="stat-label">
              {productType === "installment-fee" ? t("fin.irr.totalFee") : t("fin.loan.totalInterest")}
            </div>
          </div>
        </div>

        <div class="formula-note">
          <Icon name="info" size={15} />
          <span>
            {#if productType === "simple-maturity"}
              {t("fin.irr.noteSimpleMaturity", {
                years: nomYears,
                nominal: formatPercent(nominalResult.nominalAnnualPercent, 2),
                cagr: formatPercent(nominalResult.effectiveAnnualPercent, 4),
              })}
            {:else if productType === "nominal-compound"}
              {t("fin.irr.noteNominalCompound", {
                nominal: formatPercent(nominalResult.nominalAnnualPercent, 2),
                ear: formatPercent(nominalResult.effectiveAnnualPercent, 4),
              })}
            {:else if productType === "installment-fee"}
              {t("fin.irr.noteInstallment", {
                stated: formatPercent(nominalResult.nominalAnnualPercent, 2),
                real: formatPercent(nominalResult.effectiveAnnualPercent, 4),
              })}
            {:else}
              {t("fin.irr.noteZeroCoupon", {
                years: nomYears,
                cagr: formatPercent(nominalResult.effectiveAnnualPercent, 4),
              })}
            {/if}
          </span>
        </div>
      </div>
    {:else}
      <div class="alert alert-error">{t("fin.common.invalidInput")}</div>
    {/if}
  {:else if subMode === "periodic"}
    <div class="panel">
      <div class="field-header" style="margin-bottom: 12px;">
        <span class="field-label">{t("fin.common.results")}</span>
        {#if periodicResult.ok}
          <CopyButton text={summaryText} label={t("fin.common.copySummary")} />
        {/if}
      </div>

      {#if periodicResult.ok}
        <div class="stat-grid">
          <div class="stat-card highlight">
            <div class="stat-value">{formatPercent(periodicResult.annualIrrPercent, 4)}</div>
            <div class="stat-label">{t("fin.irr.annualIrr")}</div>
          </div>

          {#if irrPeriodUnit !== "year"}
            <div class="stat-card">
              <div class="stat-value">{formatPercent(periodicResult.periodIrrPercent, 4)}</div>
              <div class="stat-label">{t("fin.irr.periodIrr")} (/{t(`fin.period.${irrPeriodUnit}`)})</div>
            </div>
          {/if}

          <div class="stat-card">
            <div class="stat-value">{formatCurrency(periodicResult.totalOutflow)}</div>
            <div class="stat-label">{t("fin.irr.totalOutflow")}</div>
          </div>

          <div class="stat-card">
            <div class="stat-value">{formatCurrency(periodicResult.totalInflow)}</div>
            <div class="stat-label">{t("fin.irr.totalInflow")}</div>
          </div>

          <div class="stat-card">
            <div
              class="stat-value"
              class:pos={periodicResult.netProfit > 0}
              class:neg={periodicResult.netProfit < 0}
            >
              {formatCurrency(periodicResult.netProfit)}
            </div>
            <div class="stat-label">{t("fin.irr.netProfit")}</div>
          </div>

          {#if periodicResult.roiPercent !== null}
            <div class="stat-card">
              <div class="stat-value">{formatPercent(periodicResult.roiPercent, 2)}</div>
              <div class="stat-label">{t("fin.irr.totalReturn")}</div>
            </div>
          {/if}
        </div>

        {#if periodicResult.signChanges > 1}
          <div class="formula-note" style="margin-top: 12px;">
            <Icon name="info" size={15} />
            <span>{t("fin.irr.multiSignWarning", { count: periodicResult.signChanges })}</span>
          </div>
        {/if}
      {:else}
        <div class="alert alert-error">
          {#if periodicResult.errorCode === "no_sign_change"}
            {t("fin.irr.errNoSignChange")}
          {:else if periodicResult.errorCode === "no_convergence"}
            {t("fin.irr.errNoConvergence")}
          {:else}
            {t("fin.common.invalidInput")}
          {/if}
        </div>
      {/if}
    </div>
  {:else}
    <div class="panel">
      <div class="field-header" style="margin-bottom: 12px;">
        <span class="field-label">{t("fin.common.results")}</span>
        {#if xirrResult.ok}
          <CopyButton text={summaryText} label={t("fin.common.copySummary")} />
        {/if}
      </div>

      {#if xirrResult.ok}
        <div class="stat-grid">
          <div class="stat-card highlight">
            <div class="stat-value">{formatPercent(xirrResult.annualIrrPercent, 4)}</div>
            <div class="stat-label">{t("fin.irr.annualXirr")}</div>
          </div>

          <div class="stat-card">
            <div class="stat-value">{xirrResult.spanDays} {t("fin.irr.daysUnit")}</div>
            <div class="stat-label">{t("fin.irr.spanDays")} ({(xirrResult.spanDays / 365).toFixed(2)}{t("fin.unit.yearShort")})</div>
          </div>

          <div class="stat-card">
            <div class="stat-value">{formatCurrency(xirrResult.totalOutflow)}</div>
            <div class="stat-label">{t("fin.irr.totalOutflow")}</div>
          </div>

          <div class="stat-card">
            <div class="stat-value">{formatCurrency(xirrResult.totalInflow)}</div>
            <div class="stat-label">{t("fin.irr.totalInflow")}</div>
          </div>

          <div class="stat-card">
            <div class="stat-value" class:pos={xirrResult.netProfit > 0} class:neg={xirrResult.netProfit < 0}>
              {formatCurrency(xirrResult.netProfit)}
            </div>
            <div class="stat-label">{t("fin.irr.netProfit")}</div>
          </div>
        </div>
      {:else}
        <div class="alert alert-error">
          {#if xirrResult.errorCode === "no_sign_change"}
            {t("fin.irr.errNoSignChange")}
          {:else if xirrResult.errorCode === "no_convergence"}
            {t("fin.irr.errNoConvergence")}
          {:else}
            {t("fin.irr.errXirrInvalid")}
          {/if}
        </div>
      {/if}
    </div>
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
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 14px;
  }

  .input-with-unit {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .input-with-unit .input {
    flex: 1;
    min-width: 80px;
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

  .hint-text {
    margin: 0 0 10px;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .batch-box {
    margin-bottom: 12px;
    padding: 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  .cf-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 8px;
  }

  .cf-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .cf-tag {
    min-width: 44px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .xirr-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .xirr-row {
    display: grid;
    grid-template-columns: 165px 1fr auto;
    gap: 8px;
    align-items: center;
  }

  @media (max-width: 560px) {
    .xirr-row {
      grid-template-columns: 1fr 1fr auto;
    }
  }

  .stat-card.highlight {
    border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
    background: color-mix(in srgb, var(--primary-soft) 50%, var(--bg));
  }

  .stat-card.highlight .stat-value {
    color: var(--primary);
  }

  .pos {
    color: var(--success);
  }

  .neg {
    color: var(--danger);
  }

  .formula-note {
    margin-top: 12px;
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font-size: 12.5px;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    line-height: 1.5;
  }
</style>
