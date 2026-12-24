<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import { encodeAnimation } from "./encoders";
  import type { AnimFormat, AnimFrame, ExportResult } from "./types";

  interface Props {
    frames: AnimFrame[];
    width: number;
    height: number;
    loopCount: number;
    projectName: string;
    onExported?: (result: ExportResult) => void;
    onClose: () => void;
  }

  let { frames, width, height, loopCount, projectName, onExported, onClose }: Props = $props();

  let format = $state<AnimFormat>("gif");
  let scalePct = $state(100);
  let outLoopCount = $state(untrack(() => loopCount));
  let gifColors = $state(256);
  let gifDither = $state(true);
  let webpQuality = $state(85);

  let encoding = $state(false);
  let progress = $state(0);
  let error = $state("");
  let result = $state<ExportResult | null>(null);
  let resultUrl = $state("");

  let outWidth = $derived(Math.max(1, Math.round((width * scalePct) / 100)));
  let outHeight = $derived(Math.max(1, Math.round((height * scalePct) / 100)));

  function revokeResultUrl() {
    if (resultUrl) {
      URL.revokeObjectURL(resultUrl);
      resultUrl = "";
    }
  }

  onDestroy(() => {
    revokeResultUrl();
  });

  async function handleEncode() {
    if (encoding || frames.length === 0) return;
    encoding = true;
    progress = 0;
    error = "";
    revokeResultUrl();
    result = null;

    try {
      const res = await encodeAnimation(
        frames,
        {
          format,
          width: outWidth,
          height: outHeight,
          loopCount: Math.max(0, Math.round(outLoopCount || 0)),
          gifColors,
          gifDither,
          webpQuality,
        },
        (pct) => {
          progress = pct;
        },
      );
      result = res;
      resultUrl = URL.createObjectURL(res.blob);
      onExported?.(res);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      encoding = false;
    }
  }

  function handleDownload() {
    if (!result || !resultUrl) return;
    const baseName = projectName.replace(/\.[^.]+$/, "") || "animation";
    const a = document.createElement("a");
    a.href = resultUrl;
    a.download = `${baseName}.${result.extension}`;
    a.click();
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape" && !encoding) onClose();
  }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  class="modal-backdrop"
  role="dialog"
  aria-modal="true"
  tabindex="-1"
  onclick={(e) => { if (e.target === e.currentTarget && !encoding) onClose(); }}
>
  <div class="modal-card export-modal">
    <div class="modal-header">
      <h3>
        <Icon name="download" size={18} />
        {t("gifEditor.exportTitle")}
      </h3>
      <button type="button" class="icon-btn" disabled={encoding} onclick={onClose} aria-label={t("common.close")}>
        <Icon name="x" size={18} />
      </button>
    </div>

    <div class="modal-body">
      <div class="field-group">
        <span class="field-label">{t("gifEditor.exportFormat")}</span>
        <div class="format-tabs">
          <button
            type="button"
            class="format-tab"
            class:active={format === "gif"}
            onclick={() => { format = "gif"; result = null; revokeResultUrl(); }}
          >
            <strong>GIF</strong>
            <span>{t("gifEditor.formatGifHint")}</span>
          </button>
          <button
            type="button"
            class="format-tab"
            class:active={format === "apng"}
            onclick={() => { format = "apng"; result = null; revokeResultUrl(); }}
          >
            <strong>APNG</strong>
            <span>{t("gifEditor.formatApngHint")}</span>
          </button>
          <button
            type="button"
            class="format-tab"
            class:active={format === "webp"}
            onclick={() => { format = "webp"; result = null; revokeResultUrl(); }}
          >
            <strong>WebP</strong>
            <span>{t("gifEditor.formatWebpHint")}</span>
          </button>
        </div>
      </div>

      <div class="two-col">
        <label class="field-group">
          <span class="field-label">{t("gifEditor.outputScale")} ({outWidth}×{outHeight})</span>
          <select class="select mono" bind:value={scalePct}>
            <option value={100}>100% ({width}×{height})</option>
            <option value={75}>75% ({Math.max(1, Math.round(width * 0.75))}×{Math.max(1, Math.round(height * 0.75))})</option>
            <option value={50}>50% ({Math.max(1, Math.round(width * 0.5))}×{Math.max(1, Math.round(height * 0.5))})</option>
            <option value={25}>25% ({Math.max(1, Math.round(width * 0.25))}×{Math.max(1, Math.round(height * 0.25))})</option>
          </select>
        </label>

        <label class="field-group">
          <span class="field-label">{t("gifEditor.loopCountLabel")}</span>
          <input
            type="number"
            class="input mono"
            min="0"
            max="1000"
            bind:value={outLoopCount}
            title={t("gifEditor.loopZeroHint")}
          />
        </label>
      </div>

      {#if format === "gif"}
        <div class="two-col">
          <label class="field-group">
            <span class="field-label">{t("gifEditor.gifColors")}</span>
            <select class="select mono" bind:value={gifColors}>
              <option value={256}>256</option>
              <option value={128}>128</option>
              <option value={64}>64</option>
              <option value={32}>32</option>
              <option value={16}>16</option>
            </select>
          </label>
          <div class="field-group dither-col">
            <span class="field-label">{t("gifEditor.gifDither")}</span>
            <label class="checkbox-label">
              <input type="checkbox" bind:checked={gifDither} />
              <span>{t("gifEditor.gifDitherDesc")}</span>
            </label>
          </div>
        </div>
      {:else if format === "webp"}
        <div class="field-group">
          <div class="slider-header">
            <span class="field-label">{t("gifEditor.webpQuality")}</span>
            <span class="mono">{webpQuality}%</span>
          </div>
          <input type="range" min="10" max="100" step="1" bind:value={webpQuality} />
        </div>
      {/if}

      {#if encoding}
        <div class="progress-wrap">
          <div class="progress-label">
            <span>{t("gifEditor.encoding")}</span>
            <span class="mono">{progress}%</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style:width="{progress}%"></div>
          </div>
        </div>
      {/if}

      {#if error}
        <div class="error-banner">{error}</div>
      {/if}

      {#if result && resultUrl}
        <div class="result-card">
          <div class="result-preview checker-bg">
            <img src={resultUrl} alt="Export preview" />
          </div>
          <div class="result-meta">
            <div><strong>{result.format.toUpperCase()}</strong> · <span class="mono">{result.width}×{result.height}</span></div>
            <div class="mono">{formatBytes(result.blob.size)} · {result.frameCount} {t("gifEditor.framesUnit")} · {(result.durationMs / 1000).toFixed(2)}s</div>
          </div>
        </div>
      {/if}
    </div>

    <div class="modal-footer">
      <button type="button" class="btn" disabled={encoding} onclick={onClose}>
        {t("common.close")}
      </button>
      <button type="button" class="btn" disabled={encoding} onclick={handleEncode}>
        <Icon name="zap" size={15} />
        {result ? t("gifEditor.reEncode") : t("gifEditor.generateExport")}
      </button>
      {#if result && resultUrl}
        <button type="button" class="btn btn-primary" onclick={handleDownload}>
          <Icon name="download" size={15} />
          {t("common.download")} (.{result.extension})
        </button>
      {/if}
    </div>
  </div>
</div>

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1200;
    background: rgba(15, 23, 42, 0.62);
    backdrop-filter: blur(3px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .modal-card.export-modal {
    width: min(520px, 100%);
    max-height: 90vh;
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
    padding: 13px 16px;
    border-bottom: 1px solid var(--border);
  }

  .modal-header h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }

  .icon-btn {
    background: transparent;
    border: none;
    color: var(--text-muted);
    padding: 4px;
    border-radius: var(--radius-sm);
    display: inline-flex;
  }

  .icon-btn:hover:not(:disabled) {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .modal-body {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow-y: auto;
  }

  .format-tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }

  .format-tab {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 9px 10px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg);
    text-align: left;
  }

  .format-tab strong {
    font-size: 13.5px;
  }

  .format-tab span {
    font-size: 11px;
    color: var(--text-muted);
  }

  .format-tab.active {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .two-col {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  .dither-col {
    justify-content: center;
  }

  .checkbox-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    cursor: pointer;
    margin-top: 4px;
  }

  .slider-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .progress-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .progress-label {
    display: flex;
    justify-content: space-between;
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .progress-track {
    height: 8px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    transition: width 0.12s linear;
  }

  .error-banner {
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 13px;
  }

  .result-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--bg);
  }

  .result-preview {
    height: 180px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 8px;
  }

  .result-preview img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }

  .checker-bg {
    background-image:
      linear-gradient(45deg, rgba(128, 128, 128, 0.14) 25%, transparent 25%),
      linear-gradient(-45deg, rgba(128, 128, 128, 0.14) 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, rgba(128, 128, 128, 0.14) 75%),
      linear-gradient(-45deg, transparent 75%, rgba(128, 128, 128, 0.14) 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  }

  .result-meta {
    padding: 8px 12px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 16px;
    border-top: 1px solid var(--border);
  }
</style>
