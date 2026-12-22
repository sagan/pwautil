<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { downloadBytes, formatByteSize } from "../cryptography/bytes";
  import { encryptAge, parseRecipientsText, type RecipientKind } from "./age-engine";

  interface Props {
    recipientsText?: string;
  }

  let { recipientsText = $bindable("") }: Props = $props();

  let inputKind = $state<"file" | "text">("file");
  let authMode = $state<"recipients" | "passphrase">("recipients");
  let armorOutput = $state(false);

  // File input state
  let selectedFile = $state<{ name: string; bytes: Uint8Array<ArrayBuffer> } | null>(null);
  let dragOver = $state(false);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let recipientFileEl = $state<HTMLInputElement | null>(null);

  // Text input state
  let textInput = $state("");

  // Passphrase state
  let passphrase = $state("");
  let showPassphrase = $state(false);
  let workFactor = $state(18);

  // Output state
  let outputBytes = $state<Uint8Array<ArrayBuffer> | null>(null);
  let outputArmored = $state<string | null>(null);
  let outputFileName = $state("");
  let outputRecipientCount = $state(0);
  let elapsedMs = $state(0);
  let busy = $state(false);
  let error = $state("");

  const parsedRecipients = $derived.by(() => parseRecipientsText(recipientsText));

  function kindBadgeLabel(kind: RecipientKind): string {
    switch (kind) {
      case "age-pq":
        return "PQ · ML-KEM-768+X25519";
      case "age-x25519":
        return "age X25519";
      case "ssh-ed25519":
        return "SSH Ed25519";
      case "ssh-rsa":
        return "SSH RSA";
    }
  }

  async function loadFile(file: File) {
    error = "";
    outputBytes = null;
    outputArmored = null;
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

  async function handleRecipientFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (f) {
      const content = await f.text();
      recipientsText = recipientsText.trim()
        ? `${recipientsText.trimEnd()}\n${content.trim()}`
        : content.trim();
    }
    input.value = "";
  }

  function switchInputKind(next: "file" | "text") {
    inputKind = next;
    if (next === "text") {
      armorOutput = true;
    }
    outputBytes = null;
    outputArmored = null;
    error = "";
  }

  async function runEncrypt() {
    error = "";
    outputBytes = null;
    outputArmored = null;
    outputFileName = "";

    let inputBytes: Uint8Array;
    if (inputKind === "file") {
      if (!selectedFile) {
        error = t("age.err.noFile");
        return;
      }
      inputBytes = selectedFile.bytes;
    } else {
      inputBytes = new TextEncoder().encode(textInput);
    }

    if (authMode === "passphrase") {
      if (!passphrase) {
        error = t("age.err.emptyPassphrase");
        return;
      }
    } else {
      if (parsedRecipients.errors.length > 0) {
        const first = parsedRecipients.errors[0];
        error = t("age.err.recipientLine", { line: first.line, msg: first.message });
        return;
      }
      if (parsedRecipients.entries.length === 0) {
        error = t("age.err.noRecipients");
        return;
      }
      if (parsedRecipients.hasMixedPqAndClassic) {
        error = t("age.err.mixedPqClassic");
        return;
      }
    }

    busy = true;
    // Let UI paint busy state before heavy scrypt/PQ work
    await new Promise((r) => setTimeout(r, 10));
    const t0 = performance.now();
    try {
      const result = await encryptAge(inputBytes, {
        mode: authMode,
        recipientsText,
        passphrase,
        scryptWorkFactor: workFactor,
        armorOutput,
      });
      elapsedMs = Math.round(performance.now() - t0);
      outputBytes = result.bytes;
      outputArmored = result.armoredText ?? null;
      outputRecipientCount = authMode === "passphrase" ? 1 : parsedRecipients.entries.length;

      const ext = armorOutput ? ".age.asc" : ".age";
      if (inputKind === "file" && selectedFile) {
        outputFileName = `${selectedFile.name}${ext}`;
      } else {
        outputFileName = `message${ext}`;
      }

      void historyStore.add("age-crypto", {
        summary: `Age encrypt (${authMode === "passphrase" ? "scrypt" : `${outputRecipientCount} recipient(s)`}) · ${formatByteSize(result.bytes.length)}`,
        inputPreview: inputKind === "file" && selectedFile ? selectedFile.name : textInput.slice(0, 120),
        outputPreview: outputFileName,
        params: {
          tab: "encrypt",
          mode: authMode,
          armor: armorOutput,
        },
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  function downloadResult() {
    if (!outputBytes) return;
    downloadBytes(
      outputBytes,
      outputFileName || (armorOutput ? "encrypted.age.asc" : "encrypted.age"),
      armorOutput ? "text/plain;charset=utf-8" : "application/octet-stream",
    );
  }

  function clear() {
    selectedFile = null;
    textInput = "";
    outputBytes = null;
    outputArmored = null;
    outputFileName = "";
    error = "";
  }
</script>

<div class="section-card">
  <div class="section-head">
    <span class="section-title">
      <Icon name="key" size={15} />
      <span>{t("age.enc.authTitle")}</span>
    </span>
    <div class="segmented">
      <button
        type="button"
        class:active={authMode === "recipients"}
        onclick={() => {
          authMode = "recipients";
          error = "";
        }}
      >
        <Icon name="shield" size={14} />
        <span>{t("age.enc.modeRecipients")}</span>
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
        <span>{t("age.enc.modePassphrase")}</span>
      </button>
    </div>
  </div>

  {#if authMode === "recipients"}
    <div class="field-group">
      <div class="field-header">
        <label class="field-label" for="age-recipients">
          {t("age.enc.recipientsLabel")}
        </label>
        <div class="field-actions">
          <input
            bind:this={recipientFileEl}
            type="file"
            class="sr-only"
            accept=".txt,.pub,.age,text/plain"
            onchange={handleRecipientFile}
          />
          <button type="button" class="btn btn-sm" onclick={() => recipientFileEl?.click()}>
            <Icon name="upload" size={13} />
            <span>{t("age.enc.importRecipients")}</span>
          </button>
          {#if recipientsText.trim()}
            <button type="button" class="btn btn-sm btn-ghost" onclick={() => (recipientsText = "")}>
              <Icon name="x" size={13} />
              <span>{t("age.common.clear")}</span>
            </button>
          {/if}
        </div>
      </div>
      <textarea
        id="age-recipients"
        class="textarea mono recipients-textarea"
        bind:value={recipientsText}
        placeholder={t("age.enc.recipientsPh")}
        spellcheck="false"
      ></textarea>

      {#if parsedRecipients.entries.length > 0}
        <div class="recipient-chips">
          {#each parsedRecipients.entries as entry (entry.line)}
            <span class="recipient-chip" class:chip-pq={entry.isPostQuantum}>
              <span class="chip-kind">{kindBadgeLabel(entry.kind)}</span>
              <span class="chip-label mono">{entry.label}</span>
            </span>
          {/each}
        </div>
      {/if}

      {#if parsedRecipients.hasMixedPqAndClassic}
        <div class="alert-warn">
          <Icon name="alert-triangle" size={15} />
          <span>{t("age.err.mixedPqClassic")}</span>
        </div>
      {/if}

      {#if parsedRecipients.errors.length > 0}
        <div class="inline-errors">
          {#each parsedRecipients.errors as err (err.line)}
            <div class="inline-error-item">
              {t("age.err.recipientLine", { line: err.line, msg: err.message })}
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {:else}
    <div class="passphrase-grid">
      <div class="field-group">
        <label class="field-label" for="age-enc-passphrase">{t("age.enc.passphraseLabel")}</label>
        <div class="pw-row">
          <input
            id="age-enc-passphrase"
            class="input mono"
            type={showPassphrase ? "text" : "password"}
            bind:value={passphrase}
            placeholder={t("age.enc.passphrasePh")}
            autocomplete="off"
          />
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => (showPassphrase = !showPassphrase)}
            title={showPassphrase ? t("age.common.hide") : t("age.common.show")}
          >
            <Icon name={showPassphrase ? "eye-off" : "eye"} size={14} />
          </button>
        </div>
      </div>

      <div class="field-group wf-field">
        <label class="field-label" for="age-scrypt-wf">
          {t("age.enc.workFactor")} (2<sup>{workFactor}</sup>)
        </label>
        <select id="age-scrypt-wf" class="select" bind:value={workFactor}>
          <option value={12}>12 ({t("age.enc.wfFast")})</option>
          <option value={14}>14</option>
          <option value={16}>16</option>
          <option value={18}>18 ({t("age.enc.wfDefault")})</option>
          <option value={19}>19</option>
          <option value={20}>20 ({t("age.enc.wfStrong")})</option>
        </select>
      </div>
    </div>
    <p class="hint-note">{t("age.enc.passphraseNote")}</p>
  {/if}
</div>

<div class="toolbar">
  <div class="segmented">
    <button
      type="button"
      class:active={inputKind === "file"}
      onclick={() => switchInputKind("file")}
    >
      <Icon name="file" size={14} />
      <span>{t("age.common.kindFile")}</span>
    </button>
    <button
      type="button"
      class:active={inputKind === "text"}
      onclick={() => switchInputKind("text")}
    >
      <Icon name="file-text" size={14} />
      <span>{t("age.common.kindText")}</span>
    </button>
  </div>

  <label class="checkbox-label">
    <input type="checkbox" bind:checked={armorOutput} />
    <span>{t("age.enc.armorOutput")}</span>
  </label>

  <div class="toolbar-spacer"></div>

  <button type="button" class="btn btn-primary" onclick={runEncrypt} disabled={busy}>
    <Icon name="lock" size={15} />
    <span>{busy ? t("age.common.processing") : t("age.enc.btnEncrypt")}</span>
  </button>

  <button type="button" class="btn btn-ghost" onclick={clear}>
    <Icon name="trash" size={15} />
    <span>{t("age.common.clear")}</span>
  </button>
</div>

{#if error}
  <div class="alert-error">{error}</div>
{/if}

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
      <div class="drop-title">{t("age.enc.dropHint")}</div>
      <div class="drop-sub">{t("age.enc.dropSub")}</div>
    {/if}
  </div>
{:else}
  <div class="field-group">
    <div class="field-header">
      <label class="field-label" for="age-plain-text">{t("age.enc.plainTextLabel")}</label>
      <span class="char-count">{formatByteSize(new TextEncoder().encode(textInput).length)}</span>
    </div>
    <textarea
      id="age-plain-text"
      class="textarea mono plain-textarea"
      bind:value={textInput}
      placeholder={t("age.enc.plainTextPh")}
      spellcheck="false"
    ></textarea>
  </div>
{/if}

{#if outputBytes}
  <div class="result-card">
    <div class="result-main">
      <div class="result-info">
        <div class="result-title">
          <Icon name="check" size={16} />
          <span>{t("age.enc.done")}</span>
        </div>
        <div class="result-filename mono">{outputFileName}</div>
        <div class="result-meta">
          <span class="badge">{formatByteSize(outputBytes.length)}</span>
          <span class="badge">{outputArmored ? "ASCII Armor" : t("age.common.binary")}</span>
          {#if authMode === "recipients"}
            <span class="badge">{t("age.enc.recipientCount", { count: outputRecipientCount })}</span>
          {:else}
            <span class="badge">scrypt (2^{workFactor})</span>
          {/if}
          <span class="badge">{elapsedMs} ms</span>
        </div>
      </div>
      <button type="button" class="btn btn-primary" onclick={downloadResult}>
        <Icon name="download" size={15} />
        <span>{t("age.common.download")}</span>
      </button>
    </div>

    {#if outputArmored}
      <div class="preview-box">
        <div class="field-header">
          <span class="field-label">{t("age.enc.armoredPreview")}</span>
          <CopyButton text={outputArmored} />
        </div>
        <textarea class="textarea mono preview-textarea" value={outputArmored} readonly></textarea>
      </div>
    {/if}
  </div>
{/if}

<style>
  .section-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-lg, 10px);
    background: var(--bg-subtle);
    padding: 14px;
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

  .char-count {
    font-size: 12px;
    color: var(--text-muted);
  }

  .recipients-textarea {
    min-height: 92px;
    font-size: 12px;
    line-height: 1.5;
  }

  .plain-textarea {
    min-height: 140px;
  }

  .recipient-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 4px;
  }

  .recipient-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-surface);
    font-size: 11px;
  }

  .recipient-chip.chip-pq {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--bg-surface));
  }

  .chip-kind {
    font-weight: 600;
    color: var(--accent);
  }

  .chip-label {
    color: var(--text-secondary);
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
    margin-top: 4px;
  }

  .inline-errors {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 4px;
  }

  .inline-error-item {
    font-size: 12px;
    color: var(--danger, #ef4444);
  }

  .passphrase-grid {
    display: grid;
    grid-template-columns: 1fr 200px;
    gap: 12px;
  }

  .pw-row {
    display: flex;
    gap: 6px;
  }

  .pw-row .input {
    flex: 1;
    min-width: 0;
  }

  .hint-note {
    margin: 8px 0 0;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.5;
  }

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

  .checkbox-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--text-secondary);
    cursor: pointer;
    user-select: none;
  }

  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 32px 20px;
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

  @media (max-width: 720px) {
    .passphrase-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
