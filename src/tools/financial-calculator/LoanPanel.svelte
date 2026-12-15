<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { calculateLoan, formatCurrency, formatPercent, type LoanMethod } from "./finance";

  interface Props {
    principal: number;
    annualRate: number;
    termValue: number;
    termUnit: "years" | "months";
    method: LoanMethod;
    onChange?: (summary: string, outputPreview: string) => void;
  }

  let {
    principal = $bindable(),
    annualRate = $bindable(),
    termValue = $bindable(),
    termUnit = $bindable(),
    method = $bindable(),
    onChange,
  }: Props = $props();

  let scheduleView = $state<"yearly" | "monthly">("yearly");
  let showSchedule = $state(true);

  let totalMonths = $derived(termUnit === "years" ? Math.round(termValue * 12) : Math.round(termValue));

  let result = $derived(
    calculateLoan({
      principal,
      annualRatePercent: annualRate,
      months: totalMonths,
      method,
    }),
  );

  // Comparison between equal-payment and equal-principal for the same loan terms
  let eqPayResult = $derived(
    calculateLoan({
      principal,
      annualRatePercent: annualRate,
      months: totalMonths,
      method: "equal-payment",
    }),
  );

  let eqPrincResult = $derived(
    calculateLoan({
      principal,
      annualRatePercent: annualRate,
      months: totalMonths,
      method: "equal-principal",
    }),
  );

  let summaryText = $derived.by(() => {
    if (!result) return "";
    const methodLabel =
      method === "equal-payment"
        ? t("fin.loan.equalPayment")
        : method === "equal-principal"
          ? t("fin.loan.equalPrincipal")
          : t("fin.loan.interestOnly");
    const lines = [
      `${t("fin.loan.method")}: ${methodLabel}`,
      `${t("fin.loan.principal")}: ${formatCurrency(result.principal)}`,
      `${t("fin.loan.annualRate")}: ${formatPercent(result.annualRatePercent, 3)}`,
      `${t("fin.loan.term")}: ${result.months} ${t("fin.loan.monthsUnit")}`,
      `${t("fin.loan.firstMonth")}: ${formatCurrency(result.firstMonthPayment)}`,
    ];
    if (method === "equal-principal") {
      lines.push(`${t("fin.loan.monthlyDecrease")}: ${formatCurrency(result.monthlyDecrease)}`);
      lines.push(`${t("fin.loan.lastMonth")}: ${formatCurrency(result.lastMonthPayment)}`);
    } else if (method === "interest-only") {
      lines.push(`${t("fin.loan.lastMonth")}: ${formatCurrency(result.lastMonthPayment)}`);
    }
    lines.push(`${t("fin.loan.totalInterest")}: ${formatCurrency(result.totalInterest)}`);
    lines.push(`${t("fin.loan.totalPayment")}: ${formatCurrency(result.totalPayment)}`);
    return lines.join("\n");
  });

  $effect(() => {
    if (result && onChange) {
      const mLabel =
        method === "equal-payment"
          ? t("fin.loan.equalPayment")
          : method === "equal-principal"
            ? t("fin.loan.equalPrincipal")
            : t("fin.loan.interestOnly");
      onChange(
        `${mLabel} · ${formatCurrency(result.principal, 0)} · ${result.annualRatePercent}% · ${result.months}m`,
        `${formatCurrency(result.firstMonthPayment)}/mo · ${t("fin.loan.totalInterest")} ${formatCurrency(result.totalInterest)}`,
      );
    }
  });

  function switchTermUnit(next: "years" | "months") {
    if (next === termUnit) return;
    if (next === "months") {
      termValue = Math.max(1, Math.round(termValue * 12));
    } else {
      termValue = Math.max(1, Number((termValue / 12).toFixed(1)));
    }
    termUnit = next;
  }

  function downloadCsv() {
    if (!result) return;
    const isYearly = scheduleView === "yearly";
    const header = isYearly
      ? [
          t("fin.loan.colYear"),
          t("fin.loan.colPayment"),
          t("fin.loan.colPrincipal"),
          t("fin.loan.colInterest"),
          t("fin.loan.colBalance"),
        ]
      : [
          t("fin.loan.colMonth"),
          t("fin.loan.colPayment"),
          t("fin.loan.colPrincipal"),
          t("fin.loan.colInterest"),
          t("fin.loan.colBalance"),
        ];

    const rows = isYearly
      ? result.yearlySchedule.map((r) => [
          r.year,
          r.payment.toFixed(2),
          r.principal.toFixed(2),
          r.interest.toFixed(2),
          r.endingBalance.toFixed(2),
        ])
      : result.schedule.map((r) => [
          r.month,
          r.payment.toFixed(2),
          r.principal.toFixed(2),
          r.interest.toFixed(2),
          r.remainingBalance.toFixed(2),
        ]);

    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `loan-schedule-${scheduleView}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
</script>

<div class="fin-section">
  <div class="panel">
    <div class="toolbar">
      <div class="segmented">
        <button
          type="button"
          class:active={method === "equal-payment"}
          onclick={() => (method = "equal-payment")}
        >
          {t("fin.loan.equalPayment")}
        </button>
        <button
          type="button"
          class:active={method === "equal-principal"}
          onclick={() => (method = "equal-principal")}
        >
          {t("fin.loan.equalPrincipal")}
        </button>
        <button
          type="button"
          class:active={method === "interest-only"}
          onclick={() => (method = "interest-only")}
        >
          {t("fin.loan.interestOnly")}
        </button>
      </div>
      <span class="method-hint">
        {#if method === "equal-payment"}
          {t("fin.loan.equalPaymentHint")}
        {:else if method === "equal-principal"}
          {t("fin.loan.equalPrincipalHint")}
        {:else}
          {t("fin.loan.interestOnlyHint")}
        {/if}
      </span>
    </div>

    <div class="input-grid">
      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="loan-principal">{t("fin.loan.principal")}</label>
          <div class="quick-chips">
            {#each [100000, 500000, 1000000, 3000000] as preset}
              <button
                type="button"
                class="chip"
                class:active={principal === preset}
                onclick={() => (principal = preset)}
              >
                {preset >= 10000 ? `${preset / 10000}${t("fin.unit.wan")}` : preset}
              </button>
            {/each}
          </div>
        </div>
        <input
          id="loan-principal"
          type="number"
          class="input mono"
          min="1"
          step="10000"
          bind:value={principal}
        />
      </div>

      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="loan-rate">{t("fin.loan.annualRate")} (%)</label>
          <div class="quick-chips">
            {#each [2.85, 3.1, 3.5, 4.2] as preset}
              <button
                type="button"
                class="chip"
                class:active={annualRate === preset}
                onclick={() => (annualRate = preset)}
              >
                {preset}%
              </button>
            {/each}
          </div>
        </div>
        <input
          id="loan-rate"
          type="number"
          class="input mono"
          min="0"
          max="100"
          step="0.05"
          bind:value={annualRate}
        />
      </div>

      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="loan-term">{t("fin.loan.term")}</label>
          <div class="quick-chips">
            {#if termUnit === "years"}
              {#each [5, 10, 20, 30] as yr}
                <button
                  type="button"
                  class="chip"
                  class:active={termValue === yr}
                  onclick={() => (termValue = yr)}
                >
                  {yr}{t("fin.unit.yearShort")}
                </button>
              {/each}
            {:else}
              {#each [12, 36, 60, 120] as mo}
                <button
                  type="button"
                  class="chip"
                  class:active={termValue === mo}
                  onclick={() => (termValue = mo)}
                >
                  {mo}{t("fin.unit.monthShort")}
                </button>
              {/each}
            {/if}
          </div>
        </div>
        <div class="input-with-unit">
          <input
            id="loan-term"
            type="number"
            class="input mono"
            min="1"
            max={termUnit === "years" ? 100 : 1200}
            step="1"
            bind:value={termValue}
          />
          <div class="segmented">
            <button type="button" class:active={termUnit === "years"} onclick={() => switchTermUnit("years")}>
              {t("fin.loan.yearsUnit")}
            </button>
            <button type="button" class:active={termUnit === "months"} onclick={() => switchTermUnit("months")}>
              {t("fin.loan.monthsUnit")}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>

  {#if result}
    <div class="panel">
      <div class="field-header" style="margin-bottom: 12px;">
        <span class="field-label">{t("fin.common.results")}</span>
        <CopyButton text={summaryText} label={t("fin.common.copySummary")} />
      </div>

      <div class="stat-grid">
        <div class="stat-card highlight">
          <div class="stat-value">
            {formatCurrency(result.firstMonthPayment)}
          </div>
          <div class="stat-label">
            {#if method === "equal-payment"}
              {t("fin.loan.monthlyPayment")}
            {:else if method === "equal-principal"}
              {t("fin.loan.firstMonth")}
            {:else}
              {t("fin.loan.monthlyInterest")}
            {/if}
          </div>
        </div>

        {#if method === "equal-principal"}
          <div class="stat-card">
            <div class="stat-value">−{formatCurrency(result.monthlyDecrease)}</div>
            <div class="stat-label">{t("fin.loan.monthlyDecrease")}</div>
          </div>
          <div class="stat-card">
            <div class="stat-value">{formatCurrency(result.lastMonthPayment)}</div>
            <div class="stat-label">{t("fin.loan.lastMonth")}</div>
          </div>
        {:else if method === "interest-only"}
          <div class="stat-card">
            <div class="stat-value">{formatCurrency(result.lastMonthPayment)}</div>
            <div class="stat-label">{t("fin.loan.lastMonth")}</div>
          </div>
        {/if}

        <div class="stat-card">
          <div class="stat-value accent-warn">{formatCurrency(result.totalInterest)}</div>
          <div class="stat-label">{t("fin.loan.totalInterest")}</div>
        </div>

        <div class="stat-card">
          <div class="stat-value">{formatCurrency(result.totalPayment)}</div>
          <div class="stat-label">{t("fin.loan.totalPayment")}</div>
        </div>

        <div class="stat-card">
          <div class="stat-value">{formatPercent(result.interestRatio * 100)}</div>
          <div class="stat-label">{t("fin.loan.interestRatio")}</div>
        </div>
      </div>

      <!-- Principal vs Interest stacked bar -->
      <div class="ratio-bar-wrap">
        <div class="ratio-bar">
          <div
            class="ratio-seg ratio-principal"
            style="width: {((result.principal / result.totalPayment) * 100).toFixed(2)}%"
          ></div>
          <div
            class="ratio-seg ratio-interest"
            style="width: {((result.totalInterest / result.totalPayment) * 100).toFixed(2)}%"
          ></div>
        </div>
        <div class="ratio-legend">
          <span class="legend-item">
            <span class="dot dot-principal"></span>
            {t("fin.loan.principal")}: {formatCurrency(result.principal)} ({formatPercent(
              (1 - result.interestRatio) * 100,
              1,
            )})
          </span>
          <span class="legend-item">
            <span class="dot dot-interest"></span>
            {t("fin.loan.totalInterest")}: {formatCurrency(result.totalInterest)} ({formatPercent(
              result.interestRatio * 100,
              1,
            )})
          </span>
        </div>
      </div>

      <!-- Comparison Strip -->
      {#if eqPayResult && eqPrincResult && annualRate > 0}
        <div class="compare-strip">
          <Icon name="info" size={15} />
          <span>
            {t("fin.loan.compareNote", {
              saved: formatCurrency(eqPayResult.totalInterest - eqPrincResult.totalInterest),
              firstDiff: formatCurrency(eqPrincResult.firstMonthPayment - eqPayResult.firstMonthPayment),
            })}
          </span>
        </div>
      {/if}
    </div>

    <!-- Amortization Schedule -->
    <div class="panel">
      <div class="toolbar" style="margin-bottom: {showSchedule ? '12px' : '0'};">
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => (showSchedule = !showSchedule)}>
          <Icon name={showSchedule ? "chevron-down" : "chevron-right"} size={15} />
          <strong>{t("fin.loan.scheduleTitle")}</strong>
          <span class="badge">{result.months} {t("fin.loan.monthsUnit")}</span>
        </button>
        <div class="toolbar-spacer"></div>
        {#if showSchedule}
          <div class="segmented">
            <button
              type="button"
              class:active={scheduleView === "yearly"}
              onclick={() => (scheduleView = "yearly")}
            >
              {t("fin.loan.yearlyView")}
            </button>
            <button
              type="button"
              class:active={scheduleView === "monthly"}
              onclick={() => (scheduleView = "monthly")}
            >
              {t("fin.loan.monthlyView")}
            </button>
          </div>
          <button type="button" class="btn btn-sm" onclick={downloadCsv}>
            <Icon name="download" size={14} />
            CSV
          </button>
        {/if}
      </div>

      {#if showSchedule}
        <div class="table-scroll">
          <table class="kv-table mono">
            <thead>
              <tr>
                <th>{scheduleView === "yearly" ? t("fin.loan.colYear") : t("fin.loan.colMonth")}</th>
                <th class="num">{t("fin.loan.colPayment")}</th>
                <th class="num">{t("fin.loan.colPrincipal")}</th>
                <th class="num">{t("fin.loan.colInterest")}</th>
                <th class="num">{t("fin.loan.colBalance")}</th>
              </tr>
            </thead>
            <tbody>
              {#if scheduleView === "yearly"}
                {#each result.yearlySchedule as row (row.year)}
                  <tr>
                    <td>{t("fin.loan.yearRow", { n: row.year })}</td>
                    <td class="num">{formatCurrency(row.payment)}</td>
                    <td class="num">{formatCurrency(row.principal)}</td>
                    <td class="num accent-warn">{formatCurrency(row.interest)}</td>
                    <td class="num">{formatCurrency(row.endingBalance)}</td>
                  </tr>
                {/each}
              {:else}
                {#each result.schedule as row (row.month)}
                  <tr>
                    <td>#{row.month}</td>
                    <td class="num">{formatCurrency(row.payment)}</td>
                    <td class="num">{formatCurrency(row.principal)}</td>
                    <td class="num accent-warn">{formatCurrency(row.interest)}</td>
                    <td class="num">{formatCurrency(row.remainingBalance)}</td>
                  </tr>
                {/each}
              {/if}
            </tbody>
          </table>
        </div>
      {/if}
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

  .method-hint {
    font-size: 12px;
    color: var(--text-muted);
  }

  .input-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
    gap: 14px;
  }

  .quick-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .chip {
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    border-radius: 999px;
    padding: 2px 8px;
    font-size: 11px;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }

  .chip:hover {
    background: var(--bg-hover);
  }

  .chip.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 600;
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

  .stat-card.highlight {
    border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
    background: color-mix(in srgb, var(--primary-soft) 50%, var(--bg));
  }

  .stat-card.highlight .stat-value {
    color: var(--primary);
  }

  .accent-warn {
    color: var(--warning);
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

  .ratio-interest {
    background: var(--warning);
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

  .dot-interest {
    background: var(--warning);
  }

  .compare-strip {
    margin-top: 12px;
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font-size: 12.5px;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .table-scroll {
    max-height: 380px;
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
