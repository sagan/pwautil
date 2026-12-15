<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import AesPanel from "./AesPanel.svelte";
  import AsymmetricPanel from "./AsymmetricPanel.svelte";
  import ChaCha20Panel from "./ChaCha20Panel.svelte";
  import JwtPanel from "./JwtPanel.svelte";
  import PasswordHashPanel from "./PasswordHashPanel.svelte";
  import TotpPanel from "./TotpPanel.svelte";
  import { readQueryEnum, switchCryptoTabUrl, VALID_CRYPTO_TABS, type CryptoTab } from "./url-state";

  let activeTab = $state<CryptoTab>(readQueryEnum(router.getQueryParams(), "tab", VALID_CRYPTO_TABS, "aes"));

  $effect(() => {
    void router.navigationTick;
    activeTab = readQueryEnum(router.getQueryParams(), "tab", VALID_CRYPTO_TABS, "aes");
  });

  function selectTab(next: CryptoTab) {
    if (activeTab === next) return;
    switchCryptoTabUrl(next);
    activeTab = next;
  }
</script>

<div class="panel">
  <div class="top-tabs">
    <div class="segmented main-seg">
      <button type="button" class:active={activeTab === "aes"} onclick={() => selectTab("aes")}>
        <Icon name="lock" size={15} />
        <span>{t("crypto.tab.aes")}</span>
      </button>
      <button type="button" class:active={activeTab === "chacha20"} onclick={() => selectTab("chacha20")}>
        <Icon name="zap" size={15} />
        <span>{t("crypto.tab.chacha20")}</span>
      </button>
      <button type="button" class:active={activeTab === "asymmetric"} onclick={() => selectTab("asymmetric")}>
        <Icon name="key" size={15} />
        <span>{t("crypto.tab.asymmetric")}</span>
      </button>
      <button type="button" class:active={activeTab === "totp"} onclick={() => selectTab("totp")}>
        <Icon name="clock" size={15} />
        <span>{t("crypto.tab.totp")}</span>
      </button>
      <button type="button" class:active={activeTab === "pwhash"} onclick={() => selectTab("pwhash")}>
        <Icon name="shield" size={15} />
        <span>{t("crypto.tab.pwhash")}</span>
      </button>
      <button type="button" class:active={activeTab === "jwt"} onclick={() => selectTab("jwt")}>
        <Icon name="file-json" size={15} />
        <span>{t("crypto.tab.jwt")}</span>
      </button>
    </div>
  </div>

  {#if activeTab === "aes"}
    <AesPanel />
  {:else if activeTab === "chacha20"}
    <ChaCha20Panel />
  {:else if activeTab === "asymmetric"}
    <AsymmetricPanel />
  {:else if activeTab === "totp"}
    <TotpPanel />
  {:else if activeTab === "pwhash"}
    <PasswordHashPanel />
  {:else}
    <JwtPanel />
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
