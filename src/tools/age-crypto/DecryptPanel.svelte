<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { downloadBytes, formatByteSize } from "../cryptography/bytes";
  import {
    SshPassphraseRequiredError,
    countIdentitiesInText,
    decryptAge,
    hasEncryptedSshKey,
    inspectAgeData,
    type AgeInspectResult,
  } from "./age-engine";

  interface Props {
    identitiesText?: string;
  }

  let { identitiesText = $bindable("") }: Props = $props();

  let inputKind = $state<"file" | "text">("file");
  let authMode = $state<"identity" | "passphrase">("identity");

  // File input state
  let selectedFile = $state<{ name: string; bytes: Uint8Array<ArrayBuffer> } | null>(null);
  let dragOver = $state(false);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let keyFileEl = $state<HTMLInputElement | null>(null);

  // Armored text input state
  let armoredInput = $state("");

  // Credentials
  let passphrase = $state("");
  let showPassphrase = $state(false);
  let sshPassphrase = $state("");
  let showSshPassphrase = $state(false);

  // Output state
  let outputBytes = $state<Uint8Array<ArrayBuffer> | null>(null);
  let outputFileName = $state("");
  let elapsedMs = $state(0);
  let busy = $state(false);
  let error = $state("");

  const inspected = $derived.by<AgeInspectResult | null>(() => {
    if (inputKind === "file") {
      if (!selectedFile) return null;
      return inspectAgeData(selectedFile.bytes);
    }
    if (!armoredInput.trim()) return null;
    return inspectAgeData(armoredInput);
  });

  const identityStats = $derived.by(() => countIdentitiesInText(identitiesText));
  const needsSshPassphrase = $derived.by(() => hasEncryptedSshKey(identitiesText));

  // Automatically switch to passphrase tab if file uses scrypt
  $effect(() => {
    if (inspected?.valid) {
      if (inspected.isPassphrase) {
        authMode = "passphrase";
      } else if (authMode === "passphrase") {
        authMode = "identity";
      }
    }
  });

  const textPreview = $derived.by(() => {
    if (!outputBytes) return null;
    if (outputBytes.length > 64 * 1024) return null;
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(outputBytes);
      if (decoded.includes("\u0000")) return null;
      return decoded;
    } catch {
      return null;
    }
  });

  async function loadFile(file: File) {
    error = "";
    outputBytes = null;
    const buf = await file.arrayBuffer();
    selectedFile = { name: file.name, bytes: new Uint8Array(buf) };
  }

  function handleFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (f) void loadFile(f);
    input.value = "";
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    dragOver = false;
    const f = e.dataTransfer?.files?.[0];
    if (f) void loadFile(f);
  }

  async function handleKeyFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (f) {
      const content = await f.text();
      identitiesText = identitiesText.trim()
        ? `${identitiesText.trimEnd()}\n${content.trim()}`
        : content.trim();
    }
    input.value = "";
  }

  function deriveDecryptedFileName(origName: string): string {
    if (origName.endsWith(".age.asc")) return origName.slice(0, -8) || "decrypted.bin";
    if (origName.endsWith(".age")) return origName.slice(0, -4) || "decrypted.bin";
    if (origName.endsWith(".asc")) return origName.slice(0, -4) || "decrypted.bin";
    return `${origName}.decrypted`;
  }

  async function runDecrypt() {
    error = "";
    outputBytes = null;
    outputFileName = "";

    let input: Uint8Array | string;
    if (inputKind === "file") {
      if (!selectedFile) {
        error = t("age.err.noFile");
        return;
      }
      input = selectedFile.bytes;
    } else {
      if (!armoredInput.trim()) {
        error = t("age.err.emptyArmored");
        return;
      }
      input = armoredInput;
    }

    if (authMode === "passphrase" && !passphrase) {
      error = t("age.err.emptyPassphrase");
      return;
    }
    if (authMode === "identity" && !identitiesText.trim()) {
      error = t("age.err.noIdentities");
      return;
    }

    busy = true;
    await new Promise((r) => setTimeout(r, 10));
    const t0 = performance.now();
    try {
      const plaintext = await decryptAge(input, {
        passphrase: authMode === "passphrase" ? passphrase : undefined,
        identitiesText: authMode === "identity" ? identitiesText : undefined,
        sshPassphrase: sshPassphrase || undefined,
      });
      elapsedMs = Math.round(performance.now() - t0);
      outputBytes = plaintext;
      outputFileName =
        inputKind === "file" && selectedFile
          ? deriveDecryptedFileName(selectedFile.name)
          : "decrypted.txt";

      void historyStore.add("age-crypto", {
        summary: `Age decrypt · ${formatByteSize(plaintext.length)}`,
        inputPreview: inputKind === "file" && selectedFile ? selectedFile.name : "ASCII Armor",
        outputPreview: outputFileName,
        params: {
          tab: "decrypt",
          mode: authMode,
        },
      });
    } catch (e) {
      if (e instanceof SshPassphraseRequiredError) {
        error = t("age.err.sshPassphraseRequired");
      } else {
        error = e instanceof Error ? e.message : String(e);
      }
    } finally {
      busy = false;
    }
  }

  function downloadResult() {
    if (!outputBytes) return;
    downloadBytes(outputBytes, outputFileName || "decrypted.bin");
  }

  function clear() {
    selectedFile = null;
    armoredInput = "";
    outputBytes = null;
    outputFileName = "";
    error = "";
  }
</script>

<div class="toolbar">
  <div class="segmented">
    <button
      type="button"
      class:active={inputKind === "file"}
      onclick={() => {
        inputKind = "file";
        outputBytes = null;
        error = "";
      }}
    >
      <Icon name="file" size={14} />
      <span>{t("age.common.kindFile")}</span>
    </button>
    <button
      type="button"
      class:active={inputKind === "text"}
      onclick={() => {
        inputKind = "text";
        outputBytes = null;
        error = "";
      }}
    >
      <Icon name="file-text" size={14} />
      <span>{t("age.dec.kindArmor")}</span>
    </button>
  </div>

  <div class="toolbar-spacer"></div>

  <button type="button" class="btn btn-primary" onclick={runDecrypt} disabled={busy}>
    <Icon name="unlock" size={15} />
    <span>{busy ? t("age.common.processing") : t("age.dec.btnDecrypt")}</span>
  </button>

  <button type="button" class="btn btn-ghost" onclick={clear}>
    <Icon name="trash" size={15} />
    <span>{t("age.common.clear")}</span>
  </button>
</div>

{#if inputKind === "file"}
  <div
    class="dropzone"
    class:drag-over={dragOver}
    role="button"
    tabindex="0"
    onclick={() => fileInputEl?.click()}
    onkeydown={(e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInputEl?.click();
      }
    }}
    ondragover={(e) => {
      e.preventDefault();
      dragOver = true;
    }}
    ondragleave={() => (dragOver = false)}
    ondrop={handleDrop}
  >
    <input bind:this={fileInputEl} type="file" class="sr-only" onchange={handleFileChange} />
    <Icon name="upload" size={24} />
    {#if selectedFile}
      <div class="file-picked-name mono">{selectedFile.name}</div>
      <div class="file-picked-meta">
        {formatByteSize(selectedFile.bytes.length)} · {t("age.common.clickToReplace")}
      </div>
    {:else}
      <div class="drop-title">{t("age.dec.dropHint")}</div>
      <div class="drop-sub">{t("age.dec.dropSub")}</div>
    {/if}
  </div>
{:else}
  <div class="field-group">
    <label class="field-label" for="age-armor-in">{t("age.dec.armorLabel")}</label>
    <textarea
      id="age-armor-in"
      class="textarea mono armor-textarea"
      bind:value={armoredInput}
      placeholder={t("age.dec.armorPh")}
      spellcheck="false"
    ></textarea>
  </div>
{/if}

{#if inspected}
  {#if inspected.valid}
    <div class="inspect-bar">
      <div class="inspect-title">
        <Icon name="info" size={14} />
        <span>{t("age.inspect.title")}</span>
      </div>
      <div class="inspect-badges">
        <span class="badge">{inspected.isArmored ? "ASCII Armor" : t("age.common.binary")}</span>
        {#if inspected.isPostQuantum}
          <span class="badge badge-pq">
            <Icon name="shield" size={12} />
            <span>{t("age.inspect.postQuantum")}</span>
          </span>
        {/if}
        {#each inspected.stanzas as st, idx (idx)}
          <span class="badge mono">
            {st.type}{st.workFactor !== undefined ? ` (2^${st.workFactor})` : st.tag ? ` [${st.tag}]` : ""}
          </span>
        {/each}
        <span class="badge">{t("age.inspect.payload", { size: formatByteSize(inspected.payloadSize) })}</span>
      </div>
    </div>
  {:else}
    <div class="alert-warn">
      <Icon name="alert-triangle" size={15} />
      <span>{inspected.error || t("age.inspect.invalid")}</span>
    </div>
  {/if}
{/if}

<div class="section-card">
  <div class="section-head">
    <span class="section-title">
      <Icon name="key" size={15} />
      <span>{t("age.dec.credTitle")}</span>
    </span>
    <div class="segmented">
      <button
        type="button"
        class:active={authMode === "identity"}
        onclick={() => {
          authMode = "identity";
          error = "";
        }}
      >
        <Icon name="key" size={14} />
        <span>{t("age.dec.modeIdentity")}</span>
      </button>
      <button
        type="button"
        class:active={authMode === "passphrase"}
        onclick={() => {
          authMode = "passphrase";
          error = "";
        }}
      >
        <Icon name="lock" size={14} />
        <span>{t("age.dec.modePassphrase")}</span>
      </button>
    </div>
  </div>

  {#if authMode === "identity"}
    <div class="field-group">
      <div class="field-header">
        <label class="field-label" for="age-dec-identities">
          {t("age.dec.identitiesLabel")}
        </label>
        <div class="field-actions">
          <input bind:this={keyFileEl} type="file" class="sr-only" onchange={handleKeyFile} />
          <button type="button" class="btn btn-sm" onclick={() => keyFileEl?.click()}>
            <Icon name="upload" size={13} />
            <span>{t("age.dec.importKeyFile")}</span>
          </button>
          {#if identitiesText.trim()}
            <button type="button" class="btn btn-sm btn-ghost" onclick={() => (identitiesText = "")}>
              <Icon name="x" size={13} />
              <span>{t("age.common.clear")}</span>
            </button>
          {/if}
        </div>
      </div>
      <textarea
        id="age-dec-identities"
        class="textarea mono key-textarea"
        bind:value={identitiesText}
        placeholder={t("age.dec.identitiesPh")}
        spellcheck="false"
      ></textarea>

      {#if identityStats.total > 0}
        <div class="identity-stats">
          {#if identityStats.agePq > 0}
            <span class="badge badge-pq">PQ ×{identityStats.agePq}</span>
          {/if}
          {#if identityStats.ageX25519 > 0}
            <span class="badge">age X25519 ×{identityStats.ageX25519}</span>
          {/if}
          {#if identityStats.ssh > 0}
            <span class="badge">SSH ×{identityStats.ssh}</span>
          {/if}
        </div>
      {/if}

      {#if needsSshPassphrase}
        <div class="field-group ssh-pw-box">
          <label class="field-label" for="age-ssh-pw">{t("age.dec.sshPassphraseLabel")}</label>
          <div class="pw-row">
            <input
              id="age-ssh-pw"
              class="input mono"
              type={showSshPassphrase ? "text" : "password"}
              bind:value={sshPassphrase}
              placeholder={t("age.dec.sshPassphrasePh")}
              autocomplete="off"
            />
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => (showSshPassphrase = !showSshPassphrase)}
            >
              <Icon name={showSshPassphrase ? "eye-off" : "eye"} size={14} />
            </button>
          </div>
        </div>
      {/if}
    </div>
  {:else}
    <div class="field-group">
      <label class="field-label" for="age-dec-passphrase">{t("age.dec.passphraseLabel")}</label>
      <div class="pw-row">
        <input
          id="age-dec-passphrase"
          class="input mono"
          type={showPassphrase ? "text" : "password"}
          bind:value={passphrase}
          placeholder={t("age.dec.passphrasePh")}
          autocomplete="off"
        />
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => (showPassphrase = !showPassphrase)}
        >
          <Icon name={showPassphrase ? "eye-off" : "eye"} size={14} />
        </button>
      </div>
    </div>
  {/if}
</div>

{#if error}
  <div class="alert-error">{error}</div>
{/if}

{#if outputBytes}
  <div class="result-card">
    <div class="result-main">
      <div class="result-info">
        <div class="result-title">
          <Icon name="check" size={16} />
          <span>{t("age.dec.done")}</span>
        </div>
        <div class="result-filename mono">{outputFileName}</div>
        <div class="result-meta">
          <span class="badge">{formatByteSize(outputBytes.length)}</span>
          <span class="badge">{elapsedMs} ms</span>
        </div>
      </div>
      <button type="button" class="btn btn-primary" onclick={downloadResult}>
        <Icon name="download" size={15} />
        <span>{t("age.common.download")}</span>
      </button>
    </div>

    {#if textPreview !== null}
      <div class="preview-box">
        <div class="field-header">
          <span class="field-label">{t("age.dec.textPreview")}</span>
          <CopyButton text={textPreview} />
        </div>
        <textarea class="textarea mono preview-textarea" value={textPreview} readonly></textarea>
      </div>
    {/if}
  </div>
{/if}

<style>
  .toolbar {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 14px;
  }

  .toolbar-spacer {
    flex: 1;
  }

  .section-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-lg, 10px);
    background: var(--bg-subtle);
    padding: 14px;
    margin-top: 14px;
    margin-bottom: 14px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }

  .section-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .inspect-bar {
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .inspect-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .inspect-badges,
  .identity-stats {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .badge-pq {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--accent);
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--bg-surface));
  }

  .alert-warn {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    background: color-mix(in srgb, #f59e0b 14%, transparent);
    border: 1px solid color-mix(in srgb, #f59e0b 45%, transparent);
    color: var(--text);
    font-size: 12px;
    margin-top: 12px;
  }

  .field-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .field-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .field-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .field-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .key-textarea {
    min-height: 110px;
    font-size: 12px;
  }

  .armor-textarea {
    min-height: 150px;
    font-size: 12px;
  }

  .ssh-pw-box {
    margin-top: 6px;
    padding-top: 10px;
    border-top: 1px dashed var(--border);
  }

  .pw-row {
    display: flex;
    gap: 6px;
  }

  .pw-row .input {
    flex: 1;
    min-width: 0;
  }

  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 28px 20px;
    border: 2px dashed var(--border);
    border-radius: var(--radius-lg, 10px);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    cursor: pointer;
    transition: border-color 0.15s ease, background 0.15s ease;
    text-align: center;
  }

  .dropzone:hover,
  .dropzone.drag-over {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 6%, var(--bg-subtle));
  }

  .drop-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
  }

  .drop-sub,
  .file-picked-meta {
    font-size: 12px;
    color: var(--text-muted);
  }

  .file-picked-name {
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
    word-break: break-all;
  }

  .result-card {
    margin-top: 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg, 10px);
    background: var(--bg-subtle);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .result-main {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .result-info {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .result-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--success, #16a34a);
  }

  .result-filename {
    font-size: 13px;
    color: var(--text);
    word-break: break-all;
  }

  .result-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .preview-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .preview-textarea {
    min-height: 160px;
    font-size: 12px;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }
</style>
