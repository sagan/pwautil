<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import ConvertPanel from "./ConvertPanel.svelte";
  import GeneratePanel from "./GeneratePanel.svelte";
  import InspectPanel from "./InspectPanel.svelte";
  import SignCsrPanel from "./SignCsrPanel.svelte";

  type CertTab = "inspect" | "convert" | "generate" | "sign";
  const VALID_TABS: readonly CertTab[] = ["inspect", "convert", "generate", "sign"];

  function readTab(): CertTab {
    const raw = router.getQueryParams().get("tab");
    if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
      return raw as CertTab;
    }
    return "inspect";
  }

  let activeTab = $state<CertTab>(readTab());

  // Cross-tab handoff state
  let sharedInspectPem = $state("");
  let sharedConvertCertPem = $state("");
  let sharedConvertKeyPem = $state("");
  let sharedSignCsrPem = $state("");
  let sharedSignCaCertPem = $state("");
  let sharedSignCaKeyPem = $state("");

  $effect(() => {
    void router.navigationTick;
    activeTab = readTab();
  });

  function selectTab(next: CertTab) {
    if (activeTab === next) return;
    activeTab = next;
    router.replaceQuery({ tab: next === "inspect" ? undefined : next });
  }

  function handleInspectPem(pem: string) {
    sharedInspectPem = pem;
    selectTab("inspect");
  }

  function handleSendToConvert(certPem: string, keyPem = "") {
    sharedConvertCertPem = certPem;
    if (keyPem) sharedConvertKeyPem = keyPem;
    selectTab("convert");
  }

  function handleSendAsCa(caCertPem: string, caKeyPem: string) {
    sharedSignCaCertPem = caCertPem;
    sharedSignCaKeyPem = caKeyPem;
    selectTab("sign");
  }

  function handleSendCsrToSign(csrPem: string) {
    sharedSignCsrPem = csrPem;
    selectTab("sign");
  }
</script>

<div class="panel">
  <div class="top-tabs">
    <div class="segmented main-seg">
      <button type="button" class:active={activeTab === "inspect"} onclick={() => selectTab("inspect")}>
        <Icon name="search" size={15} />
        <span>{t("cert.tab.inspect")}</span>
      </button>
      <button type="button" class:active={activeTab === "convert"} onclick={() => selectTab("convert")}>
        <Icon name="file-swap" size={15} />
        <span>{t("cert.tab.convert")}</span>
      </button>
      <button type="button" class:active={activeTab === "generate"} onclick={() => selectTab("generate")}>
        <Icon name="sparkles" size={15} />
        <span>{t("cert.tab.generate")}</span>
      </button>
      <button type="button" class:active={activeTab === "sign"} onclick={() => selectTab("sign")}>
        <Icon name="pen-tool" size={15} />
        <span>{t("cert.tab.sign")}</span>
      </button>
    </div>
  </div>

  {#if activeTab === "inspect"}
    <InspectPanel
      bind:pemText={sharedInspectPem}
      onSendToConvert={handleSendToConvert}
      onSendAsCa={handleSendAsCa}
      onSendCsrToSign={handleSendCsrToSign}
    />
  {:else if activeTab === "convert"}
    <ConvertPanel
      bind:sourceCertPem={sharedConvertCertPem}
      bind:sourceKeyPem={sharedConvertKeyPem}
      onInspectPem={handleInspectPem}
    />
  {:else if activeTab === "generate"}
    <GeneratePanel
      onInspectPem={handleInspectPem}
      onSendToConvert={handleSendToConvert}
      onSendAsCa={handleSendAsCa}
      onSendCsrToSign={handleSendCsrToSign}
    />
  {:else}
    <SignCsrPanel
      bind:csrPem={sharedSignCsrPem}
      bind:caCertPem={sharedSignCaCertPem}
      bind:caKeyPem={sharedSignCaKeyPem}
      onInspectPem={handleInspectPem}
      onSendToConvert={handleSendToConvert}
    />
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
