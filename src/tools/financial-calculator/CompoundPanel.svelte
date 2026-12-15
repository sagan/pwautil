<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { calculateCompound, formatCurrency, formatPercent, type CompoundingFreq } from "./finance";

  interface Props {
    initialPrincipal: number;
    monthlyContribution: number;
    annualRate: number;
    years: number;
    compounding: CompoundingFreq;
    contributeAtBeginning: boolean;
    inflationRate: number;
    onChange?: (summary: string, outputPreview: string) => void;
  }

  let {
    initialPrincipal = $bindable(),
    monthlyContribution = $bindable(),
    annualRate = $bindable(),
    years = $bindable(),
    compounding = $bindable(),
    contributeAtBeginning = $bindable(),
    inflationRate = $bindable(),
    onChange,
  }: Props = $props();

  let result = $derived(
    calculateCompound({
      initialPrincipal,
      monthlyContribution,
      annualRatePercent: annualRate,
      years,
      compounding,
      contributeAtBeginning,
      inflationRatePercent: inflationRate,
    }),
  );

  function loadPreset(preset: "sip20" | "steady10" | "retire30") {
    if (preset === "sip20") {
      initialPrincipal = 50000;
      monthlyContribution = 3000;
      annualRate = 8;
      years = 20;
      compounding = "monthly";
      inflationRate = 2.5;
    } else if (preset === "steady10") {
      initialPrincipal = 100000;
      monthlyContribution = 0;
      annualRate = 4;
      years = 10;
      compounding = "annual";
      inflationRate = 2;
    } else {
      initialPrincipal = 100000;
      monthlyContribution = 5000;
      annualRate = 7;
      years = 30;
      compounding = "monthly";
      inflationRate = 2.5;
    }
  }

  let summaryText = $derived.by(() => {
    if (!result) return "";
    const lines = [
      `${t("fin.comp.finalBalance")}: ${formatCurrency(result.finalBalance)}`,
      `${t("fin.comp.totalContributed")}: ${formatCurrency(result.totalContributed)}`,
      `${t("fin.comp.totalInterest")}: ${formatCurrency(result.totalInterest)}`,
      `${t("fin.irr.totalReturn")}: ${formatPercent(result.roiPercent, 2)}`,
      `${t("fin.pv.ear")}: ${formatPercent(result.effectiveAnnualRatePercent, 3)}`,
    ];
    if (inflationRate > 0) {
      lines.push(`${t("fin.comp.realBalance")}: ${formatCurrency(result.realFinalBalance)}`);
    }
    return lines.join("\n");
  });

  $effect(() => {
    if (result && onChange) {
      onChange(
        `${t("fin.tab.compound")} · ${formatCurrency(initialPrincipal, 0)} + ${formatCurrency(monthlyContribution, 0)}/mo @ ${annualRate}% × ${years}y`,
        `${formatCurrency(result.finalBalance)} (+${formatPercent(result.roiPercent, 1)})`,
      );
    }
  });

  function downloadCsv() {
    if (!result) return;
    const header = [
      t("fin.loan.colYear"),
      t("fin.comp.totalContributed"),
      t("fin.comp.totalInterest"),
      t("fin.comp.finalBalance"),
      t("fin.comp.realBalance"),
    ];
    const rows = result.yearlyRows.map((r) => [
      r.year,
      r.contributed.toFixed(2),
      r.interestEarned.toFixed(2),
      r.endingBalance.toFixed(2),
      r.realBalance.toFixed(2),
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "compound-growth.csv";
    a.click();
    URL.revokeObjectURL(url);
  }
</script>

<div class="fin-section">
  <div class="panel">
    <div class="toolbar">
      <span class="field-label">{t("fin.comp.title")}</span>
      <div class="toolbar-spacer"></div>
      <div class="quick-chips">
        <button type="button" class="chip" onclick={() => loadPreset("sip20")}>
          {t("fin.comp.presetSip20")}
        </button>
        <button type="button" class="chip" onclick={() => loadPreset("steady10")}>
          {t("fin.comp.presetSteady10")}
        </button>
        <button type="button" class="chip" onclick={() => loadPreset("retire30")}>
          {t("fin.comp.presetRetire30")}
        </button>
      </div>
    </div>

    <div class="input-grid">
      <div class="field-group">
        <label class="field-label" for="comp-init">{t("fin.comp.initialPrincipal")}</label>
        <input id="comp-init" type="number" class="input mono" min="0" step="10000" bind:value={initialPrincipal} />
      </div>

      <div class="field-group">
        <label class="field-label" for="comp-monthly">{t("fin.comp.monthlyContribution")}</label>
        <input id="comp-monthly" type="number" class="input mono" min="0" step="500" bind:value={monthlyContribution} />
      </div>

      <div class="field-group">
        <label class="field-label" for="comp-rate">{t("fin.comp.annualRate")} (%)</label>
        <input id="comp-rate" type="number" class="input mono" step="0.25" min="-99" bind:value={annualRate} />
      </div>

      <div class="field-group">
        <label class="field-label" for="comp-years">{t("fin.pv.years")}</label>
        <input id="comp-years" type="number" class="input mono" min="1" max="100" step="1" bind:value={years} />
      </div>

      <div class="field-group">
        <label class="field-label" for="comp-freq">{t("fin.common.compounding")}</label>
        <select id="comp-freq" class="select" bind:value={compounding}>
          <option value="annual">{t("fin.freq.annual")}</option>
          <option value="semiannual">{t("fin.freq.semiannual")}</option>
          <option value="quarterly">{t("fin.freq.quarterly")}</option>
          <option value="monthly">{t("fin.freq.monthly")}</option>
          <option value="daily">{t("fin.freq.daily")}</option>
          <option value="continuous">{t("fin.freq.continuous")}</option>
        </select>
      </div>

      <div class="field-group">
        <label class="field-label" for="comp-inf">{t("fin.comp.inflationRate")} (%)</label>
        <input id="comp-inf" type="number" class="input mono" min="0" max="50" step="0.5" bind:value={inflationRate} />
      </div>
    </div>

    <div style="margin-top: 12px;">
      <label class="checkbox-label">
        <input type="checkbox" bind:checked={contributeAtBeginning} />
        {t("fin.comp.contributeAtBeginning")}
      </label>
    </div>
  </div>

  {#if result}
    <div class="panel">
      <div class="field-header" style="margin-bottom: 12px;">
        <span class="field-label">{t("fin.common.results")}</span>
        <div style="display: flex; gap: 8px;">
          <CopyButton text={summaryText} label={t("fin.common.copySummary")} />
          <button type="button" class="btn btn-sm" onclick={downloadCsv}>
            <Icon name="download" size={14} />
            CSV
          </button>
        </div>
      </div>

      <div class="stat-grid">
        <div class="stat-card highlight">
          <div class="stat-value">{formatCurrency(result.finalBalance)}</div>
          <div class="stat-label">{t("fin.comp.finalBalance")}</div>
        </div>

        <div class="stat-card">
          <div class="stat-value">{formatCurrency(result.totalContributed)}</div>
          <div class="stat-label">{t("fin.comp.totalContributed")}</div>
        </div>

        <div class="stat-card">
          <div class="stat-value pos">{formatCurrency(result.totalInterest)}</div>
          <div class="stat-label">{t("fin.comp.totalInterest")}</div>
        </div>

        <div class="stat-card">
          <div class="stat-value pos">+{formatPercent(result.roiPercent, 1)}</div>
          <div class="stat-label">{t("fin.irr.totalReturn")}</div>
        </div>

        {#if inflationRate > 0}
          <div class="stat-card">
            <div class="stat-value">{formatCurrency(result.realFinalBalance)}</div>
            <div class="stat-label">{t("fin.comp.realBalance")}</div>
          </div>
        {/if}

        {#if result.doublingYears !== null}
          <div class="stat-card">
            <div class="stat-value">{result.doublingYears.toFixed(1)} {t("fin.unit.yearShort")}</div>
            <div class="stat-label">{t("fin.comp.doublingTime")}</div>
          </div>
        {/if}
      </div>

      {#if result.finalBalance > 0}
        <div class="ratio-bar-wrap">
          <div class="ratio-bar">
            <div
              class="ratio-seg ratio-principal"
              style="width: {Math.max(0, Math.min(100, (result.totalContributed / result.finalBalance) * 100)).toFixed(2)}%"
            ></div>
            <div
              class="ratio-seg ratio-gain"
              style="width: {Math.max(0, Math.min(100, (result.totalInterest / result.finalBalance) * 100)).toFixed(2)}%"
            ></div>
          </div>
          <div class="ratio-legend">
            <span class="legend-item">
              <span class="dot dot-principal"></span>
              {t("fin.comp.totalContributed")}: {formatPercent((result.totalContributed / result.finalBalance) * 100, 1)}
            </span>
            <span class="legend-item">
              <span class="dot dot-gain"></span>
              {t("fin.comp.totalInterest")}: {formatPercent((result.totalInterest / result.finalBalance) * 100, 1)}
            </span>
          </div>
        </div>
      {/if}

      <div class="table-scroll" style="margin-top: 14px;">
        <table class="kv-table mono">
          <thead>
            <tr>
              <th>{t("fin.loan.colYear")}</th>
              <th class="num">{t("fin.comp.totalContributed")}</th>
              <th class="num">{t("fin.comp.totalInterest")}</th>
              <th class="num">{t("fin.comp.finalBalance")}</th>
              {#if inflationRate > 0}
                <th class="num">{t("fin.comp.realBalance")}</th>
              {/if}
            </tr>
          </thead>
          <tbody>
            {#each result.yearlyRows as row (row.year)}
              <tr>
                <td>{t("fin.loan.yearRow", { n: row.year })}</td>
                <td class="num">{formatCurrency(row.contributed)}</td>
                <td class="num pos">{formatCurrency(row.interestEarned)}</td>
                <td class="num"><strong>{formatCurrency(row.endingBalance)}</strong></td>
                {#if inflationRate > 0}
                  <td class="num">{formatCurrency(row.realBalance)}</td>
                {/if}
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

  .ratio-bar-wrap {
    margin-top: 14px;
  }

  .ratio-bar {
    height: 10px;
    border-radius: 999px;
    overflow: hidden;
    display: flex;
    background: var(--bg-subtle);
  }

  .ratio-principal {
    background: var(--primary);
  }

  .ratio-gain {
    background: var(--success);
  }

  .ratio-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    margin-top: 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
  }

  .dot-principal {
    background: var(--primary);
  }

  .dot-gain {
    background: var(--success);
  }

  .table-scroll {
    max-height: 360px;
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
