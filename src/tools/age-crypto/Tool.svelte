<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import DecryptPanel from "./DecryptPanel.svelte";
  import DeriveKeyPanel from "./DeriveKeyPanel.svelte";
  import EncryptPanel from "./EncryptPanel.svelte";
  import KeygenPanel from "./KeygenPanel.svelte";

  type AgeTab = "encrypt" | "decrypt" | "derive" | "keygen";
  const VALID_TABS: readonly AgeTab[] = ["encrypt", "decrypt", "derive", "keygen"];

  function readTab(): AgeTab {
    const raw = router.getQueryParams().get("tab");
    if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
      return raw as AgeTab;
    }
    return "encrypt";
  }

  let activeTab = $state<AgeTab>(readTab());
  let sharedRecipients = $state("");
  let sharedIdentities = $state("");

  $effect(() => {
    void router.navigationTick;
    activeTab = readTab();
  });

  function selectTab(next: AgeTab) {
    if (activeTab === next) return;
    activeTab = next;
    router.replaceQuery({ tab: next === "encrypt" ? undefined : next });
  }

  function handleUseRecipient(pubKey: string) {
    sharedRecipients = sharedRecipients.trim()
      ? `${sharedRecipients.trimEnd()}\n${pubKey}`
      : pubKey;
    selectTab("encrypt");
  }

  function handleUseIdentity(secretKey: string) {
    sharedIdentities = sharedIdentities.trim()
      ? `${sharedIdentities.trimEnd()}\n${secretKey}`
      : secretKey;
    selectTab("decrypt");
  }
</script>

<div class="panel">
  <div class="top-tabs">
    <div class="segmented main-seg">
      <button type="button" class:active={activeTab === "encrypt"} onclick={() => selectTab("encrypt")}>
        <Icon name="lock" size={15} />
        <span>{t("age.tab.encrypt")}</span>
      </button>
      <button type="button" class:active={activeTab === "decrypt"} onclick={() => selectTab("decrypt")}>
        <Icon name="unlock" size={15} />
        <span>{t("age.tab.decrypt")}</span>
      </button>
      <button type="button" class:active={activeTab === "derive"} onclick={() => selectTab("derive")}>
        <Icon name="arrow-right" size={15} />
        <span>{t("age.tab.derive")}</span>
      </button>
      <button type="button" class:active={activeTab === "keygen"} onclick={() => selectTab("keygen")}>
        <Icon name="sparkles" size={15} />
        <span>{t("age.tab.keygen")}</span>
      </button>
    </div>
  </div>

  {#if activeTab === "encrypt"}
    <EncryptPanel bind:recipientsText={sharedRecipients} />
  {:else if activeTab === "decrypt"}
    <DecryptPanel bind:identitiesText={sharedIdentities} />
  {:else if activeTab === "derive"}
    <DeriveKeyPanel onUseRecipient={handleUseRecipient} />
  {:else}
    <KeygenPanel onUseRecipient={handleUseRecipient} onUseIdentity={handleUseIdentity} />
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
