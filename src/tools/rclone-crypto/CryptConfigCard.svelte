<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import type { FilenameEncryptionMode } from "./crypt";
  import type { FilenameEncoding } from "./filename-encoding";
  import { parseRcloneCryptConf } from "./obscure";

  export interface CryptConfigState {
    password: string;
    passwordObscured: boolean;
    password2: string;
    password2Obscured: boolean;
    filenameEncryption: FilenameEncryptionMode;
    filenameEncoding: FilenameEncoding;
    directoryNameEncryption: boolean;
    suffix: string;
  }

  interface Props {
    config: CryptConfigState;
    showFilenameOptions?: boolean;
  }

  let { config = $bindable(), showFilenameOptions = true }: Props = $props();

  let showPassword = $state(false);
  let showPassword2 = $state(false);
  let showConfImport = $state(false);
  let confText = $state("");
  let confStatus = $state("");
  let confError = $state("");

  function applyRcloneConf() {
    confError = "";
    confStatus = "";
    const parsed = parseRcloneCryptConf(confText);
    const foundKeys: string[] = [];

    if (parsed.password !== undefined) {
      config.password = parsed.password;
      config.passwordObscured = true;
      foundKeys.push("password");
    }
    if (parsed.password2 !== undefined) {
      config.password2 = parsed.password2;
      config.password2Obscured = true;
      foundKeys.push("password2");
    }
    if (parsed.filenameEncryption !== undefined) {
      config.filenameEncryption = parsed.filenameEncryption;
      foundKeys.push("filename_encryption");
    }
    if (parsed.filenameEncoding !== undefined) {
      config.filenameEncoding = parsed.filenameEncoding;
      foundKeys.push("filename_encoding");
    }
    if (parsed.directoryNameEncryption !== undefined) {
      config.directoryNameEncryption = parsed.directoryNameEncryption;
      foundKeys.push("directory_name_encryption");
    }
    if (parsed.suffix !== undefined) {
      config.suffix = parsed.suffix;
      foundKeys.push("suffix");
    }

    if (foundKeys.length === 0) {
      confError = t("rclone.conf.noFields");
      return;
    }

    confStatus = t("rclone.conf.imported", { fields: foundKeys.join(", ") });
    showConfImport = false;
    confText = "";
  }
</script>

<div class="config-card">
  <div class="config-header">
    <div class="config-title">
      <Icon name="settings" size={15} />
      <span>{t("rclone.config.title")}</span>
    </div>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => {
        showConfImport = !showConfImport;
        confError = "";
      }}
    >
      <Icon name="code" size={14} />
      <span>{t("rclone.conf.importBtn")}</span>
    </button>
  </div>

  {#if confStatus}
    <div class="status-banner">{confStatus}</div>
  {/if}

  {#if showConfImport}
    <div class="conf-import-box">
      <textarea
        class="textarea mono conf-textarea"
        bind:value={confText}
        placeholder={t("rclone.conf.placeholder")}
        spellcheck="false"
      ></textarea>
      {#if confError}
        <div class="inline-error">{confError}</div>
      {/if}
      <div class="conf-actions">
        <button type="button" class="btn btn-primary btn-sm" onclick={applyRcloneConf} disabled={!confText.trim()}>
          <Icon name="check" size={14} />
          <span>{t("rclone.conf.apply")}</span>
        </button>
        <button type="button" class="btn btn-sm" onclick={() => (showConfImport = false)}>
          {t("rclone.conf.cancel")}
        </button>
      </div>
    </div>
  {/if}

  <div class="cred-grid">
    <div class="field-group">
      <div class="field-header">
        <label class="field-label" for="rclone-pw">{t("rclone.config.password")}</label>
        <div class="segmented mini-seg">
          <button
            type="button"
            class:active={!config.passwordObscured}
            onclick={() => (config.passwordObscured = false)}
          >
            {t("rclone.config.plaintext")}
          </button>
          <button
            type="button"
            class:active={config.passwordObscured}
            onclick={() => (config.passwordObscured = true)}
          >
            {t("rclone.config.obscured")}
          </button>
        </div>
      </div>
      <div class="pw-input-wrap">
        <input
          id="rclone-pw"
          class="input mono"
          type={showPassword ? "text" : "password"}
          bind:value={config.password}
          placeholder={config.passwordObscured ? t("rclone.config.pwObscuredPh") : t("rclone.config.pwPlainPh")}
          autocomplete="off"
          spellcheck="false"
        />
        <button
          type="button"
          class="eye-btn"
          onclick={() => (showPassword = !showPassword)}
          title={showPassword ? t("rclone.config.hide") : t("rclone.config.show")}
        >
          <Icon name={showPassword ? "eye-off" : "eye"} size={16} />
        </button>
      </div>
    </div>

    <div class="field-group">
      <div class="field-header">
        <label class="field-label" for="rclone-pw2">{t("rclone.config.password2")}</label>
        <div class="segmented mini-seg">
          <button
            type="button"
            class:active={!config.password2Obscured}
            onclick={() => (config.password2Obscured = false)}
          >
            {t("rclone.config.plaintext")}
          </button>
          <button
            type="button"
            class:active={config.password2Obscured}
            onclick={() => (config.password2Obscured = true)}
          >
            {t("rclone.config.obscured")}
          </button>
        </div>
      </div>
      <div class="pw-input-wrap">
        <input
          id="rclone-pw2"
          class="input mono"
          type={showPassword2 ? "text" : "password"}
          bind:value={config.password2}
          placeholder={config.password2Obscured ? t("rclone.config.pw2ObscuredPh") : t("rclone.config.pw2PlainPh")}
          autocomplete="off"
          spellcheck="false"
        />
        <button
          type="button"
          class="eye-btn"
          onclick={() => (showPassword2 = !showPassword2)}
          title={showPassword2 ? t("rclone.config.hide") : t("rclone.config.show")}
        >
          <Icon name={showPassword2 ? "eye-off" : "eye"} size={16} />
        </button>
      </div>
    </div>
  </div>

  {#if showFilenameOptions}
    <div class="fn-opts-row">
      <div class="field-group opt-item">
        <label class="field-label" for="rclone-fn-enc">{t("rclone.config.fnEncryption")}</label>
        <select id="rclone-fn-enc" class="select" bind:value={config.filenameEncryption}>
          <option value="standard">standard (AES-256-EME)</option>
          <option value="obfuscate">obfuscate</option>
          <option value="off">off</option>
        </select>
      </div>

      {#if config.filenameEncryption === "standard"}
        <div class="field-group opt-item">
          <label class="field-label" for="rclone-fn-encoding">{t("rclone.config.fnEncoding")}</label>
          <select id="rclone-fn-encoding" class="select" bind:value={config.filenameEncoding}>
            <option value="base32">base32 ({t("rclone.config.default")})</option>
            <option value="base64">base64</option>
            <option value="base32768">base32768</option>
          </select>
        </div>
      {/if}

      {#if config.filenameEncryption === "off"}
        <div class="field-group opt-item">
          <label class="field-label" for="rclone-suffix">{t("rclone.config.suffix")}</label>
          <input
            id="rclone-suffix"
            class="input mono"
            type="text"
            bind:value={config.suffix}
            placeholder=".bin"
            spellcheck="false"
          />
        </div>
      {/if}

      {#if config.filenameEncryption !== "off"}
        <div class="opt-check">
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={config.directoryNameEncryption} />
            <span>{t("rclone.config.dirNameEncryption")}</span>
          </label>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .config-card {
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 14px;
    margin-bottom: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .config-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .config-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .status-banner {
    font-size: 12px;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    background: var(--success-soft);
    color: var(--success);
  }

  .conf-import-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .conf-textarea {
    min-height: 110px;
  }

  .conf-actions {
    display: flex;
    gap: 8px;
  }

  .inline-error {
    font-size: 12px;
    color: var(--danger);
  }

  .cred-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  @media (max-width: 780px) {
    .cred-grid {
      grid-template-columns: 1fr;
    }
  }

  .mini-seg button {
    padding: 2px 8px;
    font-size: 11px;
  }

  .pw-input-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .pw-input-wrap .input {
    padding-right: 36px;
  }

  .eye-btn {
    position: absolute;
    right: 6px;
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 4px;
    display: inline-flex;
    align-items: center;
    border-radius: 4px;
  }

  .eye-btn:hover {
    color: var(--text);
    background: var(--bg-subtle);
  }

  .fn-opts-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 12px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }

  .opt-item {
    min-width: 170px;
    flex: 1;
    max-width: 240px;
  }

  .opt-check {
    padding-bottom: 8px;
  }
</style>
