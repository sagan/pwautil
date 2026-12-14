<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import AesPanel from "./AesPanel.svelte";
  import AsymmetricPanel from "./AsymmetricPanel.svelte";
  import TotpPanel from "./TotpPanel.svelte";

  const params = createToolParams({
    tab: "aes",
  });

  $effect(() => {
    params.syncToUrl();
  });

  let activeTab = $derived(params.state.tab === "asymmetric" || params.state.tab === "totp" ? params.state.tab : "aes");
</script>

<div class="panel">
  <div class="top-tabs">
    <div class="segmented main-seg">
      <button type="button" class:active={activeTab === "aes"} onclick={() => (params.state.tab = "aes")}>
        <Icon name="lock" size={15} />
        <span>{t("crypto.tab.aes")}</span>
      </button>
      <button type="button" class:active={activeTab === "asymmetric"} onclick={() => (params.state.tab = "asymmetric")}>
        <Icon name="key" size={15} />
        <span>{t("crypto.tab.asymmetric")}</span>
      </button>
      <button type="button" class:active={activeTab === "totp"} onclick={() => (params.state.tab = "totp")}>
        <Icon name="clock" size={15} />
        <span>{t("crypto.tab.totp")}</span>
      </button>
    </div>
  </div>

  {#if activeTab === "aes"}
    <AesPanel />
  {:else if activeTab === "asymmetric"}
    <AsymmetricPanel />
  {:else}
    <TotpPanel />
  {/if}
</div>

<style>
  .top-tabs {
    display: flex;
    align-items: center;
    padding-bottom: 14px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--border);
  }

  .main-seg {
    flex-wrap: wrap;
  }

  .main-seg button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 14px;
  }
</style>
