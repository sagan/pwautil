<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import CryptConfigCard, { type CryptConfigState } from "./CryptConfigCard.svelte";
  import CryptFilePanel from "./CryptFilePanel.svelte";
  import CryptFilenamePanel from "./CryptFilenamePanel.svelte";
  import ObscurePanel from "./ObscurePanel.svelte";
  import { deriveRcloneCryptKeys, type RcloneCryptKeys } from "./crypt";
  import { rcloneReveal } from "./obscure";

  type RcloneTab = "obscure" | "filename" | "file";
  const VALID_TABS: readonly RcloneTab[] = ["obscure", "filename", "file"];

  function readTab(): RcloneTab {
    const raw = router.getQueryParams().get("tab");
    if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
      return raw as RcloneTab;
    }
    return "obscure";
  }

  let activeTab = $state<RcloneTab>(readTab());

  $effect(() => {
    void router.navigationTick;
    activeTab = readTab();
  });

  function selectTab(next: RcloneTab) {
    if (activeTab === next) return;
    activeTab = next;
    router.replaceQuery({ tab: next === "obscure" ? undefined : next });
  }

  let cryptConfig = $state<CryptConfigState>({
    password: "",
    passwordObscured: false,
    password2: "",
    password2Obscured: false,
    filenameEncryption: "standard",
    filenameEncoding: "base32",
    directoryNameEncryption: true,
    suffix: ".bin",
  });

  // Cache derived scrypt keys by (plainPassword, plainSalt) so switching tabs is instant.
  let cachedKeyId = "";
  let cachedKeys: RcloneCryptKeys | null = null;

  async function getKeys(): Promise<RcloneCryptKeys> {
    let plainPassword = cryptConfig.password;
    if (cryptConfig.passwordObscured && plainPassword.trim() !== "") {
      try {
        plainPassword = await rcloneReveal(plainPassword);
      } catch (e) {
        throw new Error(
          t("rclone.err.invalidObscuredPw", {
            msg: e instanceof Error ? e.message : String(e),
          }),
        );
      }
    }

    let plainSalt = cryptConfig.password2;
    if (cryptConfig.password2Obscured && plainSalt.trim() !== "") {
      try {
        plainSalt = await rcloneReveal(plainSalt);
      } catch (e) {
        throw new Error(
          t("rclone.err.invalidObscuredPw2", {
            msg: e instanceof Error ? e.message : String(e),
          }),
        );
      }
    }

    const keyId = `${plainPassword.length}:${plainPassword}\0${plainSalt}`;
    if (cachedKeys && cachedKeyId === keyId) {
      return cachedKeys;
    }
    const derived = await deriveRcloneCryptKeys(plainPassword, plainSalt);
    cachedKeyId = keyId;
    cachedKeys = derived;
    return derived;
  }
</script>

<div class="panel">
  <div class="top-tabs">
    <div class="segmented main-seg">
      <button type="button" class:active={activeTab === "obscure"} onclick={() => selectTab("obscure")}>
        <Icon name="key" size={15} />
        <span>{t("rclone.tab.obscure")}</span>
      </button>
      <button type="button" class:active={activeTab === "filename"} onclick={() => selectTab("filename")}>
        <Icon name="folder" size={15} />
        <span>{t("rclone.tab.filename")}</span>
      </button>
      <button type="button" class:active={activeTab === "file"} onclick={() => selectTab("file")}>
        <Icon name="file" size={15} />
        <span>{t("rclone.tab.file")}</span>
      </button>
    </div>
  </div>

  {#if activeTab === "obscure"}
    <ObscurePanel />
  {:else}
    <CryptConfigCard bind:config={cryptConfig} showFilenameOptions={true} />
    {#if activeTab === "filename"}
      <CryptFilenamePanel config={cryptConfig} {getKeys} />
    {:else}
      <CryptFilePanel config={cryptConfig} {getKeys} />
    {/if}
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
