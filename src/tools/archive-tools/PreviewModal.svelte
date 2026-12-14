<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import { detectPreviewKind, formatHexPreview, getMimeType } from "./archive-tree";
  import type { PreviewKind } from "./archive-types";

  interface Props {
    fileName: string;
    filePath: string;
    data: Uint8Array;
    onClose: () => void;
    onDownload: () => void;
  }

  let { fileName, filePath, data, onClose, onDownload }: Props = $props();

  const MAX_TEXT_PREVIEW_BYTES = 512 * 1024; // 512 KB

  let kind: PreviewKind = $derived(detectPreviewKind(fileName, data));
  let wordWrap = $state(true);
  let imgZoom = $state(100);
  let imgDims = $state<{ w: number; h: number } | null>(null);
  let objectUrl = $state("");

  let textPreview = $derived.by(() => {
    if (kind !== "text") return { text: "", truncated: false, lineCount: 0 };
    const truncated = data.byteLength > MAX_TEXT_PREVIEW_BYTES;
    const slice = truncated ? data.subarray(0, MAX_TEXT_PREVIEW_BYTES) : data;
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const text = decoder.decode(slice);
    const lineCount = text.length === 0 ? 0 : text.split("\n").length;
    return { text, truncated, lineCount };
  });

  let hexPreview = $derived(kind === "binary" ? formatHexPreview(data, 512) : "");

  $effect(() => {
    if (kind === "image" || kind === "audio" || kind === "video" || kind === "pdf") {
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      const blob = new Blob([copy], { type: getMimeType(fileName) });
      const url = URL.createObjectURL(blob);
      objectUrl = url;
      return () => {
        URL.revokeObjectURL(url);
      };
    } else {
      objectUrl = "";
    }
  });

  onDestroy(() => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  });

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      onClose();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="modal-backdrop" onclick={onClose}>
  <div class="modal-box" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={fileName} tabindex="-1">
    <div class="modal-header">
      <div class="modal-title-group">
        <Icon
          name={kind === "image" ? "image" : kind === "text" ? "file-text" : "file"}
          size={18}
        />
        <div class="modal-title-text">
          <div class="modal-title" title={filePath}>{fileName}</div>
          <div class="modal-sub mono">
            {filePath} · {formatBytes(data.byteLength)}
            {#if kind === "image" && imgDims}
              · {imgDims.w} × {imgDims.h}
            {:else if kind === "text"}
              · {textPreview.lineCount} {t("archive.lines")}
            {/if}
          </div>
        </div>
      </div>

      <div class="modal-actions">
        {#if kind === "image"}
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => (imgZoom = Math.max(25, imgZoom - 25))}
            title={t("archive.zoomOut")}
          >
            <Icon name="zoom-out" size={14} />
          </button>
          <span class="zoom-label mono">{imgZoom}%</span>
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => (imgZoom = Math.min(400, imgZoom + 25))}
            title={t("archive.zoomIn")}
          >
            <Icon name="zoom-in" size={14} />
          </button>
          <button type="button" class="btn btn-sm" onclick={() => (imgZoom = 100)}>1:1</button>
        {:else if kind === "text"}
          <label class="checkbox-label wrap-toggle">
            <input type="checkbox" bind:checked={wordWrap} />
            {t("archive.wordWrap")}
          </label>
          <CopyButton text={textPreview.text} />
        {/if}

        <button type="button" class="btn btn-primary btn-sm" onclick={onDownload}>
          <Icon name="download" size={14} />
          {t("common.download")}
        </button>

        <button type="button" class="btn btn-ghost btn-sm" onclick={onClose} aria-label={t("nav.close")}>
          <Icon name="x" size={16} />
        </button>
      </div>
    </div>

    <div class="modal-body">
      {#if kind === "image" && objectUrl}
        <div class="image-stage">
          <img
            src={objectUrl}
            alt={fileName}
            style="width: {imgZoom === 100 ? 'auto' : imgZoom + '%'}; max-width: {imgZoom === 100 ? '100%' : 'none'}; max-height: {imgZoom === 100 ? '68vh' : 'none'};"
            onload={(e) => {
              const img = e.currentTarget as HTMLImageElement;
              imgDims = { w: img.naturalWidth, h: img.naturalHeight };
            }}
          />
        </div>
      {:else if kind === "text"}
        {#if textPreview.truncated}
          <div class="truncate-notice">
            {t("archive.textTruncated", { shown: formatBytes(MAX_TEXT_PREVIEW_BYTES), total: formatBytes(data.byteLength) })}
          </div>
        {/if}
        <pre class="text-preview mono" class:wrap={wordWrap}>{textPreview.text}</pre>
      {:else if kind === "audio" && objectUrl}
        <div class="media-stage">
          <audio controls src={objectUrl}></audio>
        </div>
      {:else if kind === "video" && objectUrl}
        <div class="media-stage">
          <!-- svelte-ignore a11y_media_has_caption -->
          <video controls src={objectUrl} class="video-player"></video>
        </div>
      {:else if kind === "pdf" && objectUrl}
        <iframe src={objectUrl} title={fileName} class="pdf-frame"></iframe>
      {:else}
        <div class="binary-stage">
          <div class="binary-note">{t("archive.binaryPreviewNote")}</div>
          <pre class="text-preview mono">{hexPreview}</pre>
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1000;
    background: rgba(15, 23, 42, 0.65);
    backdrop-filter: blur(3px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }

  .modal-box {
    width: min(980px, 100%);
    max-height: 88vh;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }

  .modal-title-group {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1;
    color: var(--primary);
  }

  .modal-title-text {
    min-width: 0;
    flex: 1;
  }

  .modal-title {
    font-weight: 600;
    font-size: 14px;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .modal-sub {
    font-size: 11px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .modal-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .zoom-label {
    font-size: 12px;
    min-width: 42px;
    text-align: center;
    color: var(--text-secondary);
  }

  .wrap-toggle {
    font-size: 12px;
    margin-right: 4px;
  }

  .modal-body {
    flex: 1;
    overflow: auto;
    min-height: 240px;
    background: var(--bg);
    display: flex;
    flex-direction: column;
  }

  .image-stage {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    overflow: auto;
    background-image:
      linear-gradient(45deg, var(--bg-subtle) 25%, transparent 25%),
      linear-gradient(-45deg, var(--bg-subtle) 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, var(--bg-subtle) 75%),
      linear-gradient(-45deg, transparent 75%, var(--bg-subtle) 75%);
    background-size: 16px 16px;
    background-position:
      0 0,
      0 8px,
      8px -8px,
      -8px 0;
  }

  .image-stage img {
    display: block;
    border-radius: 4px;
    box-shadow: var(--shadow-md);
  }

  .truncate-notice {
    padding: 8px 14px;
    font-size: 12px;
    background: var(--warning-soft);
    color: var(--warning);
    border-bottom: 1px solid var(--border);
  }

  .text-preview {
    margin: 0;
    padding: 14px 16px;
    font-size: 12.5px;
    line-height: 1.6;
    color: var(--text);
    white-space: pre;
    overflow: auto;
    flex: 1;
    tab-size: 2;
  }

  .text-preview.wrap {
    white-space: pre-wrap;
    word-break: break-word;
  }

  .media-stage {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 28px;
  }

  .video-player {
    max-width: 100%;
    max-height: 68vh;
    border-radius: var(--radius-sm);
    background: #000;
  }

  .pdf-frame {
    width: 100%;
    height: 70vh;
    border: none;
  }

  .binary-stage {
    display: flex;
    flex-direction: column;
    flex: 1;
  }

  .binary-note {
    padding: 10px 16px;
    font-size: 12px;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
  }
</style>
