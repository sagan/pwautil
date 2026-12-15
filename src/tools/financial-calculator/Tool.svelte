<script lang="ts">
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import CompoundPanel from "./CompoundPanel.svelte";
  import IrrPanel from "./IrrPanel.svelte";
  import LoanPanel from "./LoanPanel.svelte";
  import PvNpvPanel from "./PvNpvPanel.svelte";
  import type { CompoundingFreq, LoanMethod, NominalProductType, PeriodUnit } from "./finance";

  type TabId = "loan" | "pv-npv" | "irr" | "compound";

  const params = createToolParams({
    tab: "loan",
    // Loan
    loanPrincipal: 1000000,
    loanRate: 3.1,
    loanTerm: 30,
    loanTermUnit: "years",
    loanMethod: "equal-payment",
    // PV / NPV
    pvSubMode: "pvfv",
    pvDir: "pv",
    pvAmount: 100000,
    pvRate: 5,
    pvYears: 10,
    pvComp: "annual",
    pvPmt: 0,
    pvPmtBeg: false,
    npvRate: 8,
    npvUnit: "year",
    npvFlows: "-100000,28000,32000,36000,40000",
    // IRR
    irrSubMode: "nominal",
    nomType: "simple-maturity",
    nomPrincipal: 100000,
    nomRate: 3,
    nomYears: 5,
    nomComp: "monthly",
    nomInstallMonths: 12,
    nomInstallUnit: "monthly",
    nomMaturity: 120000,
    irrUnit: "year",
    irrFlows: "-100000,0,0,0,0,115000",
    xirrData: "2024-01-15:-10000;2024-07-01:-5000;2025-03-10:-5000;2026-01-15:23500",
    // Compound & SIP
    compInit: 50000,
    compMonthly: 3000,
    compRate: 8,
    compYears: 20,
    compFreq: "monthly",
    compBeg: false,
    compInf: 2.5,
  });

  const VALID_TABS: TabId[] = ["loan", "pv-npv", "irr", "compound"];
  if (!VALID_TABS.includes(params.state.tab as TabId)) {
    params.state.tab = "loan";
  }

  let activeTab = $derived(params.state.tab as TabId);

  $effect(() => {
    // Track all reactive params to keep URL in sync
    JSON.stringify(params.state);
    params.syncToUrl();
  });

  function handleRecordHistory(summary: string, outputPreview: string) {
    historyStore.recordDebounced("financial-calculator", {
      summary,
      inputPreview: summary,
      outputPreview,
      params: { ...params.state },
    });
  }
</script>

<div class="fin-tool">
  <div class="tab-bar" role="tablist">
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "loan"}
      class="tab-btn"
      class:active={activeTab === "loan"}
      onclick={() => (params.state.tab = "loan")}
    >
      {t("fin.tab.loan")}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "pv-npv"}
      class="tab-btn"
      class:active={activeTab === "pv-npv"}
      onclick={() => (params.state.tab = "pv-npv")}
    >
      {t("fin.tab.pvNpv")}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "irr"}
      class="tab-btn"
      class:active={activeTab === "irr"}
      onclick={() => (params.state.tab = "irr")}
    >
      {t("fin.tab.irr")}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "compound"}
      class="tab-btn"
      class:active={activeTab === "compound"}
      onclick={() => (params.state.tab = "compound")}
    >
      {t("fin.tab.compound")}
    </button>
  </div>

  {#if activeTab === "loan"}
    <LoanPanel
      bind:principal={params.state.loanPrincipal}
      bind:annualRate={params.state.loanRate}
      bind:termValue={params.state.loanTerm}
      bind:termUnit={params.state.loanTermUnit as "years" | "months"}
      bind:method={params.state.loanMethod as LoanMethod}
      onChange={handleRecordHistory}
    />
  {:else if activeTab === "pv-npv"}
    <PvNpvPanel
      bind:subMode={params.state.pvSubMode as "pvfv" | "npv"}
      bind:pvfvDirection={params.state.pvDir as "pv" | "fv"}
      bind:amount={params.state.pvAmount}
      bind:rate={params.state.pvRate}
      bind:years={params.state.pvYears}
      bind:compounding={params.state.pvComp as CompoundingFreq}
      bind:pmt={params.state.pvPmt}
      bind:pmtAtBeginning={params.state.pvPmtBeg}
      bind:npvRate={params.state.npvRate}
      bind:npvPeriodUnit={params.state.npvUnit as PeriodUnit}
      bind:npvFlowsStr={params.state.npvFlows}
      onChange={handleRecordHistory}
    />
  {:else if activeTab === "irr"}
    <IrrPanel
      bind:subMode={params.state.irrSubMode as "nominal" | "periodic" | "xirr"}
      bind:productType={params.state.nomType as NominalProductType}
      bind:nomPrincipal={params.state.nomPrincipal}
      bind:nomRate={params.state.nomRate}
      bind:nomYears={params.state.nomYears}
      bind:nomCompounding={params.state.nomComp as CompoundingFreq}
      bind:nomInstallMonths={params.state.nomInstallMonths}
      bind:nomInstallFeeUnit={params.state.nomInstallUnit as "monthly" | "annual"}
      bind:nomMaturityValue={params.state.nomMaturity}
      bind:irrPeriodUnit={params.state.irrUnit as PeriodUnit}
      bind:irrFlowsStr={params.state.irrFlows}
      bind:xirrStr={params.state.xirrData}
      onChange={handleRecordHistory}
    />
  {:else}
    <CompoundPanel
      bind:initialPrincipal={params.state.compInit}
      bind:monthlyContribution={params.state.compMonthly}
      bind:annualRate={params.state.compRate}
      bind:years={params.state.compYears}
      bind:compounding={params.state.compFreq as CompoundingFreq}
      bind:contributeAtBeginning={params.state.compBeg}
      bind:inflationRate={params.state.compInf}
      onChange={handleRecordHistory}
    />
  {/if}
</div>

<style>
  .fin-tool {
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
    min-width: 120px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    padding: 8px 14px;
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
</style>
