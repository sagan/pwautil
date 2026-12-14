<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import {
    EXPORT_FORMATS,
    exportJimpImage,
    type EditorJimpImage,
    type ExportMime,
  } from "./jimp-instance";

  interface Props {
    open: boolean;
    image: EditorJimpImage | null;
    fileNameBase: string;
    onclose: () => void;
  }

  let { open, image, fileNameBase, onclose }: Props = $props();

  let selectedMime = $state<ExportMime>("image/png");
  let quality = $state(88);
  let lossless = $state(false);
  let bgColor = $state("#ffffff");
  let exportName = $state("edited-image");
  let encoding = $state(false);
  let error = $state("");
  let lastBlob = $state<Blob | null>(null);
  let lastMime = $state<ExportMime | null>(null);

  let formatInfo = $derived(EXPORT_FORMATS.find((f) => f.mime === selectedMime) ?? EXPORT_FORMATS[0]!);

  $effect(() => {
    if (open) {
      exportName = fileNameBase || "edited-image";
      error = "";
      lastBlob = null;
      lastMime = null;
    }
  });

  async function encodeNow(): Promise<Blob | null> {
    if (!image) return null;
    encoding = true;
    error = "";
    try {
      const blob = await exportJimpImage(image, selectedMime, {
        quality,
        lossless,
        bgColor,
      });
      lastBlob = blob;
      lastMime = selectedMime;
      return blob;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      return null;
    } finally {
      encoding = false;
    }
  }

  async function handleDownload() {
    const blob = await encodeNow();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${exportName.trim() || "edited-image"}.${formatInfo.ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
</script>

{#if open}
  <div class="modal-backdrop" role="presentation" onclick={onclose}>
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
    <div class="modal-card" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
      <div class="modal-header">
        <h3>{t("ie.export.title")}</h3>
        <button type="button" class="btn-icon" onclick={onclose} aria-label={t("nav.close")}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <div class="modal-body">
        <div class="field">
          <label for="ie-export-name">{t("ie.export.filename")}</label>
          <div class="filename-row">
            <input id="ie-export-name" type="text" class="input" bind:value={exportName} />
            <span class="ext-badge">.{formatInfo.ext}</span>
          </div>
        </div>

        <div class="field">
          <span class="field-label">{t("ie.export.format")}</span>
          <div class="format-grid">
            {#each EXPORT_FORMATS as fmt (fmt.mime)}
              <button
                type="button"
                class="fmt-btn"
                class:active={selectedMime === fmt.mime}
                onclick={() => {
                  selectedMime = fmt.mime;
                  lastBlob = null;
                  error = "";
                }}
              >
                <span class="fmt-name">{fmt.label}</span>
                {#if fmt.wasm}
                  <span class="wasm-pill">WASM</span>
                {:else}
                  <span class="js-pill">JS</span>
                {/if}
              </button>
            {/each}
          </div>
        </div>

        {#if formatInfo.supportsQuality}
          <div class="field">
            <div class="slider-header">
              <label for="ie-export-quality">{t("ie.export.quality")}</label>
              <span class="mono">{quality}%</span>
            </div>
            <input
              id="ie-export-quality"
              type="range"
              min="1"
              max="100"
              bind:value={quality}
              disabled={lossless}
            />
          </div>
        {/if}

        {#if formatInfo.supportsLossless}
          <label class="check-row">
            <input type="checkbox" bind:checked={lossless} />
            <span>{t("ie.export.lossless")}</span>
          </label>
        {/if}

        {#if !formatInfo.supportsAlpha}
          <div class="field inline-field">
            <label for="ie-export-bg">{t("ie.export.matteBg")}</label>
            <input id="ie-export-bg" type="color" bind:value={bgColor} />
            <span class="mono">{bgColor}</span>
          </div>
        {/if}

        {#if image}
          <div class="export-meta">
            <span>{image.width} × {image.height} px</span>
            {#if lastBlob && lastMime === selectedMime}
              <span class="size-badge">{formatBytes(lastBlob.size)}</span>
            {/if}
          </div>
        {/if}

        {#if error}
          <div class="alert alert-error">{error}</div>
        {/if}
      </div>

      <div class="modal-footer">
        <button type="button" class="btn btn-sm" onclick={encodeNow} disabled={encoding || !image}>
          {encoding ? t("ie.export.encoding") : t("ie.export.estimate")}
        </button>
        <div class="footer-right">
          <button type="button" class="btn btn-sm" onclick={onclose}>{t("ie.common.cancel")}</button>
          <button type="button" class="btn btn-primary btn-sm" onclick={handleDownload} disabled={encoding || !image}>
            <Icon name="download" size={14} />
            <span>{encoding ? t("ie.export.encoding") : t("ie.export.download")}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.55);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 200;
    padding: 16px;
  }

  .modal-card {
    width: 100%;
    max-width: 500px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
  }

  .modal-header h3 {
    margin: 0;
    font-size: 16px;
  }

  .modal-body {
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    max-height: 70vh;
    overflow-y: auto;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .field label,
  .field-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .filename-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .filename-row .input {
    flex: 1;
  }

  .ext-badge {
    font-family: var(--font-mono);
    font-size: 12px;
    padding: 6px 10px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
  }

  .format-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
  }

  .fmt-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 7px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    font-size: 12px;
    transition: border-color 0.12s, background 0.12s;
  }

  .fmt-btn:hover {
    border-color: var(--primary);
  }

  .fmt-btn.active {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .wasm-pill,
  .js-pill {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 999px;
  }

  .wasm-pill {
    background: rgba(139, 92, 246, 0.15);
    color: #8b5cf6;
  }

  .js-pill {
    background: var(--bg-hover);
    color: var(--text-muted);
  }

  .slider-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .inline-field {
    flex-direction: row;
    align-items: center;
    gap: 10px;
  }

  .check-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    cursor: pointer;
  }

  .export-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    font-size: 12px;
    font-family: var(--font-mono);
    color: var(--text-secondary);
  }

  .size-badge {
    font-weight: 600;
    color: var(--primary);
  }

  .modal-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 18px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .footer-right {
    display: flex;
    gap: 8px;
  }

  .mono {
    font-family: var(--font-mono);
    font-size: 12px;
  }
</style>
