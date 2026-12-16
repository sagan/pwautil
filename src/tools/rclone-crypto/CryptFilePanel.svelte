<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import {
    bytesToBase64,
    bytesToHex,
    decodeData,
    downloadBytes,
    encodeData,
    formatByteSize,
    type BinaryOutputFormat,
    type TextDataFormat,
  } from "../cryptography/bytes";
  import type { CryptConfigState } from "./CryptConfigCard.svelte";
  import {
    BLOCK_DATA_SIZE,
    decryptFileContent,
    decryptFileName,
    encryptFileContent,
    encryptFileName,
    type RcloneCryptKeys,
  } from "./crypt";

  interface Props {
    config: CryptConfigState;
    getKeys: () => Promise<RcloneCryptKeys>;
  }

  let { config, getKeys }: Props = $props();

  let operation = $state<"encrypt" | "decrypt">("encrypt");
  let inputKind = $state<"file" | "text">("file");

  // File mode state
  let selectedFile = $state<{ name: string; bytes: Uint8Array<ArrayBuffer> } | null>(null);
  let transformFileName = $state(true);
  let dragOver = $state(false);
  let fileInputEl = $state<HTMLInputElement | null>(null);

  // Text mode state
  let textInput = $state("");
  let decryptInputFmt = $state<BinaryOutputFormat>("base64");
  let encryptOutputFmt = $state<BinaryOutputFormat>("base64");
  let decryptOutputFmt = $state<TextDataFormat>("text");

  // Output state
  let outputBytes = $state<Uint8Array<ArrayBuffer> | null>(null);
  let outputFileName = $state("");
  let filenameWarning = $state("");
  let elapsedMs = $state(0);
  let progressPct = $state(0);
  let busy = $state(false);
  let error = $state("");

  const textOutputStr = $derived.by(() => {
    if (!outputBytes) return "";
    if (operation === "encrypt") {
      return encodeData(outputBytes, encryptOutputFmt);
    }
    return encodeData(outputBytes, decryptOutputFmt);
  });

  const filePreviewText = $derived.by(() => {
    if (!outputBytes || inputKind !== "file" || operation !== "decrypt") return null;
    if (outputBytes.length === 0 || outputBytes.length > 64 * 1024) return null;
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(outputBytes);
      // Skip preview if it looks binary (contains NUL byte)
      if (decoded.includes("\u0000")) return null;
      return decoded;
    } catch {
      return null;
    }
  });

  async function loadFile(file: File) {
    error = "";
    outputBytes = null;
    filenameWarning = "";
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

  async function run() {
    error = "";
    filenameWarning = "";
    outputBytes = null;
    outputFileName = "";
    progressPct = 0;

    let inputBytes: Uint8Array;
    if (inputKind === "file") {
      if (!selectedFile) {
        error = t("rclone.err.noFile");
        return;
      }
      inputBytes = selectedFile.bytes;
    } else {
      if (operation === "decrypt" && !textInput.trim()) {
        error = t("rclone.err.emptyInput");
        return;
      }
      try {
        inputBytes =
          operation === "encrypt"
            ? new TextEncoder().encode(textInput)
            : decodeData(textInput, decryptInputFmt);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
        return;
      }
    }

    busy = true;
    const t0 = performance.now();
    try {
      const keys = await getKeys();
      const onProgress = (done: number, total: number) => {
        progressPct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 100;
      };

      const result =
        operation === "encrypt"
          ? await encryptFileContent(inputBytes, keys, onProgress)
          : await decryptFileContent(inputBytes, keys, onProgress);

      elapsedMs = Math.round(performance.now() - t0);
      outputBytes = result;

      // Determine download filename
      if (inputKind === "file" && selectedFile) {
        const origName = selectedFile.name;
        if (transformFileName) {
          try {
            const fnOpts = {
              mode: config.filenameEncryption,
              encoding: config.filenameEncoding,
              directoryNameEncryption: false,
              suffix: config.suffix,
            };
            outputFileName =
              operation === "encrypt"
                ? encryptFileName(origName, keys, fnOpts)
                : decryptFileName(origName, keys, fnOpts);
          } catch {
            outputFileName = operation === "encrypt" ? `${origName}.rclone` : `${origName}.decrypted`;
            filenameWarning = t("rclone.file.fnFallbackWarn");
          }
        } else {
          outputFileName = operation === "encrypt" ? `${origName}.rclone` : `${origName}.decrypted`;
        }
      } else {
        outputFileName = operation === "encrypt" ? "encrypted.rclone.bin" : "decrypted.txt";
      }

      historyStore.recordDebounced("rclone-crypto", {
        summary: `rclone crypt content ${operation} (${formatByteSize(inputBytes.length)} → ${formatByteSize(result.length)})`,
        inputPreview: inputKind === "file" ? (selectedFile?.name ?? "") : textInput.slice(0, 60),
        outputPreview:
          inputKind === "file"
            ? `${outputFileName} (${formatByteSize(result.length)})`
            : (operation === "encrypt" ? bytesToBase64(result) : bytesToHex(result)).slice(0, 60),
        params: { tab: "file" },
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  function downloadResult() {
    if (!outputBytes) return;
    downloadBytes(outputBytes, outputFileName || "output.bin");
  }

  function swapText() {
    if (!outputBytes || inputKind !== "text") return;
    if (operation === "encrypt") {
      decryptInputFmt = encryptOutputFmt;
      textInput = encodeData(outputBytes, encryptOutputFmt);
      operation = "decrypt";
    } else {
      textInput = encodeData(outputBytes, "text");
      operation = "encrypt";
    }
    outputBytes = null;
    error = "";
  }

  function clear() {
    selectedFile = null;
    textInput = "";
    outputBytes = null;
    outputFileName = "";
    filenameWarning = "";
    error = "";
    progressPct = 0;
  }
</script>

<div class="toolbar">
  <div class="segmented">
    <button
      type="button"
      class:active={operation === "encrypt"}
      onclick={() => {
        operation = "encrypt";
        outputBytes = null;
        error = "";
      }}
    >
      <Icon name="lock" size={14} />
      <span>{t("rclone.common.encrypt")}</span>
    </button>
    <button
      type="button"
      class:active={operation === "decrypt"}
      onclick={() => {
        operation = "decrypt";
        outputBytes = null;
        error = "";
      }}
    >
      <Icon name="unlock" size={14} />
      <span>{t("rclone.common.decrypt")}</span>
    </button>
  </div>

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
      <span>{t("rclone.file.kindFile")}</span>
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
      <span>{t("rclone.file.kindText")}</span>
    </button>
  </div>

  {#if inputKind === "file"}
    <label class="checkbox-label">
      <input type="checkbox" bind:checked={transformFileName} />
      <span>{t("rclone.file.transformName")}</span>
    </label>
  {/if}

  <div class="toolbar-spacer"></div>

  <button type="button" class="btn btn-primary" onclick={run} disabled={busy}>
    <Icon name={operation === "encrypt" ? "lock" : "unlock"} size={15} />
    <span>{busy ? t("rclone.common.processing") : operation === "encrypt" ? t("rclone.file.btnEncrypt") : t("rclone.file.btnDecrypt")}</span>
  </button>

  {#if inputKind === "text"}
    <button type="button" class="btn" onclick={swapText} disabled={!outputBytes} title={t("rclone.common.swap")}>
      <Icon name="arrow-left-right" size={15} />
      <span>{t("rclone.common.swap")}</span>
    </button>
  {/if}

  <button type="button" class="btn btn-ghost" onclick={clear}>
    <Icon name="trash" size={15} />
    <span>{t("rclone.common.clear")}</span>
  </button>
</div>

{#if error}
  <div class="alert-error">{error}</div>
{/if}

{#if busy && progressPct > 0}
  <div class="progress-bar">
    <div class="progress-fill" style="width: {progressPct}%"></div>
  </div>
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
    <input
      bind:this={fileInputEl}
      type="file"
      class="sr-only"
      onchange={handleFileChange}
    />
    <Icon name="upload" size={24} />
    {#if selectedFile}
      <div class="file-picked-name mono">{selectedFile.name}</div>
      <div class="file-picked-meta">
        {formatByteSize(selectedFile.bytes.length)} · {t("rclone.file.clickToReplace")}
      </div>
    {:else}
      <div class="drop-title">{t("rclone.file.dropHint")}</div>
      <div class="drop-sub">{t("rclone.file.dropSub")}</div>
    {/if}
  </div>

  {#if outputBytes}
    <div class="result-card">
      <div class="result-main">
        <div class="result-info">
          <div class="result-title">
            <Icon name="check" size={16} />
            <span>{operation === "encrypt" ? t("rclone.file.encDone") : t("rclone.file.decDone")}</span>
          </div>
          <div class="result-filename mono">{outputFileName}</div>
          <div class="result-meta">
            <span class="badge">{formatByteSize(outputBytes.length)}</span>
            <span class="badge">
              {Math.ceil((operation === "encrypt" ? (selectedFile?.bytes.length ?? 0) : outputBytes.length) / BLOCK_DATA_SIZE)} {t("rclone.file.blocks")}
            </span>
            <span class="badge">{elapsedMs} ms</span>
          </div>
          {#if filenameWarning}
            <div class="warn-text">{filenameWarning}</div>
          {/if}
        </div>
        <button type="button" class="btn btn-primary" onclick={downloadResult}>
          <Icon name="download" size={15} />
          <span>{t("rclone.file.download")}</span>
        </button>
      </div>

      {#if filePreviewText !== null}
        <div class="preview-box">
          <div class="field-header">
            <span class="field-label">{t("rclone.file.textPreview")}</span>
            <CopyButton text={filePreviewText} />
          </div>
          <textarea class="textarea mono preview-textarea" value={filePreviewText} readonly></textarea>
        </div>
      {/if}
    </div>
  {/if}
{:else}
  <div class="split-grid">
    <div class="field-group">
      <div class="field-header">
        <label class="field-label" for="content-in">
          {operation === "encrypt" ? t("rclone.file.plainTextLabel") : t("rclone.file.cipherTextLabel")}
        </label>
        {#if operation === "decrypt"}
          <div class="segmented mini-seg">
            <button
              type="button"
              class:active={decryptInputFmt === "base64"}
              onclick={() => (decryptInputFmt = "base64")}
            >
              Base64
            </button>
            <button
              type="button"
              class:active={decryptInputFmt === "hex"}
              onclick={() => (decryptInputFmt = "hex")}
            >
              Hex
            </button>
          </div>
        {/if}
      </div>
      <textarea
        id="content-in"
        class="textarea mono"
        bind:value={textInput}
        placeholder={operation === "encrypt" ? t("rclone.file.plainTextPh") : t("rclone.file.cipherTextPh")}
        spellcheck="false"
      ></textarea>
    </div>

    <div class="field-group">
      <div class="field-header">
        <label class="field-label" for="content-out">
          {operation === "encrypt" ? t("rclone.file.cipherTextLabel") : t("rclone.file.plainTextLabel")}
        </label>
        <div class="out-controls">
          {#if operation === "encrypt"}
            <div class="segmented mini-seg">
              <button
                type="button"
                class:active={encryptOutputFmt === "base64"}
                onclick={() => (encryptOutputFmt = "base64")}
              >
                Base64
              </button>
              <button
                type="button"
                class:active={encryptOutputFmt === "hex"}
                onclick={() => (encryptOutputFmt = "hex")}
              >
                Hex
              </button>
            </div>
          {:else}
            <div class="segmented mini-seg">
              <button
                type="button"
                class:active={decryptOutputFmt === "text"}
                onclick={() => (decryptOutputFmt = "text")}
              >
                UTF-8
              </button>
              <button
                type="button"
                class:active={decryptOutputFmt === "hex"}
                onclick={() => (decryptOutputFmt = "hex")}
              >
                Hex
              </button>
              <button
                type="button"
                class:active={decryptOutputFmt === "base64"}
                onclick={() => (decryptOutputFmt = "base64")}
              >
                Base64
              </button>
            </div>
          {/if}
          {#if outputBytes}
            <button type="button" class="btn btn-sm" onclick={downloadResult} title={t("rclone.file.download")}>
              <Icon name="download" size={14} />
            </button>
          {/if}
          <CopyButton text={textOutputStr} />
        </div>
      </div>
      <textarea
        id="content-out"
        class="textarea mono"
        value={textOutputStr}
        readonly
        placeholder={t("rclone.common.outputPh")}
        spellcheck="false"
      ></textarea>
    </div>
  </div>
{/if}

<div class="info-note">
  <Icon name="info" size={15} />
  <span>{t("rclone.file.note")}</span>
</div>

<style>
  .toolbar .segmented button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .mini-seg button {
    padding: 2px 8px;
    font-size: 11px;
  }

  .out-controls {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .alert-error {
    margin-bottom: 12px;
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 13px;
  }

  .progress-bar {
    height: 5px;
    background: var(--bg-subtle);
    border-radius: 999px;
    overflow: hidden;
    margin-bottom: 12px;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    transition: width 0.12s linear;
  }

  .dropzone {
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-md);
    padding: 28px 16px;
    text-align: center;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    color: var(--text-secondary);
    background: var(--bg);
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .dropzone:hover,
  .dropzone.drag-over {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .sr-only {
    display: none;
  }

  .drop-title {
    font-weight: 500;
    color: var(--text);
  }

  .drop-sub,
  .file-picked-meta {
    font-size: 12px;
    color: var(--text-muted);
  }

  .file-picked-name {
    font-weight: 600;
    color: var(--text);
    word-break: break-all;
  }

  .result-card {
    margin-top: 14px;
    padding: 14px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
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
    gap: 4px;
    min-width: 0;
  }

  .result-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--success);
    font-size: 13px;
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
    margin-top: 2px;
  }

  .warn-text {
    font-size: 12px;
    color: var(--warning);
    margin-top: 2px;
  }

  .preview-box {
    border-top: 1px solid var(--border);
    padding-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .preview-textarea {
    min-height: 120px;
  }

  .info-note {
    margin-top: 14px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-secondary);
    font-size: 12.5px;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    line-height: 1.5;
  }
</style>
