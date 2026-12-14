<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { bytesToBase64, bytesToHex, decodeData, formatByteSize, randomBytes, type InputFormat } from "./bytes";

  export interface FileValue {
    name: string;
    size: number;
    bytes: Uint8Array<ArrayBuffer>;
  }

  interface Props {
    label: string;
    format: InputFormat;
    textValue: string;
    fileValue: FileValue | null;
    multiline?: boolean;
    rows?: number;
    placeholder?: string;
    hint?: string;
    generateSizes?: { label: string; bytes: number }[];
    allowedFormats?: InputFormat[];
  }

  let {
    label,
    format = $bindable<InputFormat>("text"),
    textValue = $bindable(""),
    fileValue = $bindable<FileValue | null>(null),
    multiline = false,
    rows = 4,
    placeholder = "",
    hint = "",
    generateSizes = [],
    allowedFormats = ["text", "hex", "base64", "file"],
  }: Props = $props();

  let fileInputEl = $state<HTMLInputElement | null>(null);
  let dragOver = $state(false);

  let byteStatus = $derived.by(() => {
    if (format === "file") {
      if (!fileValue) return { count: 0, error: "" };
      return { count: fileValue.size, error: "" };
    }
    if (!textValue) return { count: 0, error: "" };
    try {
      const b = decodeData(textValue, format);
      return { count: b.length, error: "" };
    } catch (e) {
      return { count: -1, error: e instanceof Error ? e.message : String(e) };
    }
  });

  function formatLabel(fmt: InputFormat): string {
    switch (fmt) {
      case "text":
        return t("crypto.fmt.text");
      case "hex":
        return "Hex";
      case "base64":
        return "Base64";
      case "file":
        return t("crypto.fmt.file");
    }
  }

  async function loadFile(file: File | undefined) {
    if (!file) return;
    const buf = await file.arrayBuffer();
    fileValue = {
      name: file.name,
      size: file.size,
      bytes: new Uint8Array(buf),
    };
  }

  function clearFile() {
    fileValue = null;
    if (fileInputEl) fileInputEl.value = "";
  }

  function generateRandom(byteLen: number) {
    const bytes = randomBytes(byteLen);
    if (format === "file" || format === "text") {
      format = "hex";
    }
    fileValue = null;
    textValue = format === "base64" ? bytesToBase64(bytes) : bytesToHex(bytes);
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    dragOver = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      format = "file";
      void loadFile(file);
    }
  }
</script>

<div class="field-group">
  <div class="field-header bin-header">
    <div class="bin-title-row">
      <span class="field-label">{label}</span>
      {#if byteStatus.error}
        <span class="badge badge-danger">{t("common.invalid")}</span>
      {:else if byteStatus.count > 0}
        <span class="badge">{formatByteSize(byteStatus.count)} ({byteStatus.count} B)</span>
      {/if}
      {#if hint}
        <span class="bin-hint">{hint}</span>
      {/if}
    </div>

    <div class="bin-controls">
      {#each generateSizes as gen (gen.bytes)}
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => generateRandom(gen.bytes)}
          title={t("crypto.generateRandom")}
        >
          <Icon name="sparkles" size={12} />
          <span>{gen.label}</span>
        </button>
      {/each}

      <div class="segmented bin-seg">
        {#each allowedFormats as fmt (fmt)}
          <button type="button" class:active={format === fmt} onclick={() => (format = fmt)}>
            {formatLabel(fmt)}
          </button>
        {/each}
      </div>
    </div>
  </div>

  {#if format === "file"}
    <div
      class="file-dropzone"
      class:drag-over={dragOver}
      role="region"
      aria-label={label}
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
        onchange={(e) => loadFile((e.currentTarget as HTMLInputElement).files?.[0])}
      />
      {#if fileValue}
        <div class="file-chip">
          <Icon name="file" size={16} />
          <span class="file-name mono">{fileValue.name}</span>
          <span class="badge">{formatByteSize(fileValue.size)}</span>
          <div class="toolbar-spacer"></div>
          <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()}>
            {t("crypto.changeFile")}
          </button>
          <button type="button" class="btn btn-sm btn-ghost" onclick={clearFile} title={t("common.clear")}>
            <Icon name="x" size={14} />
          </button>
        </div>
      {:else}
        <button type="button" class="file-pick-btn" onclick={() => fileInputEl?.click()}>
          <Icon name="upload" size={16} />
          <span>{t("crypto.dropOrPickFile")}</span>
        </button>
      {/if}
    </div>
  {:else if multiline}
    <textarea
      class="textarea mono bin-textarea"
      {rows}
      style="min-height: {Math.max(84, rows * 24)}px"
      placeholder={placeholder ||
        (format === "hex" ? "48656c6c6f..." : format === "base64" ? "SGVsbG8=..." : t("crypto.inputPlaceholder"))}
      bind:value={textValue}></textarea>
  {:else}
    <input
      type="search"
      class="input mono"
      placeholder={placeholder ||
        (format === "hex"
          ? "00112233445566778899aabbccddeeff"
          : format === "base64"
            ? "Base64..."
            : t("crypto.inputPlaceholder"))}
      bind:value={textValue}
    />
  {/if}

  {#if byteStatus.error}
    <div class="bin-inline-err mono">{byteStatus.error}</div>
  {/if}
</div>

<style>
  .bin-header {
    flex-wrap: wrap;
    gap: 6px;
  }

  .bin-title-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .bin-hint {
    font-size: 11px;
    color: var(--text-muted);
  }

  .bin-controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .bin-seg button {
    padding: 3px 8px;
    font-size: 12px;
  }

  .bin-textarea {
    min-height: 96px;
  }

  .file-dropzone {
    border: 1.5px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    padding: 10px 12px;
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .file-dropzone.drag-over {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .file-pick-btn {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 8px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 13px;
  }

  .file-pick-btn:hover {
    color: var(--primary);
  }

  .file-chip {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .file-name {
    font-weight: 500;
    word-break: break-all;
  }

  .bin-inline-err {
    font-size: 12px;
    color: var(--danger);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
</style>
