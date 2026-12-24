<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  interface Props {
    onCreate: (opts: {
      width: number;
      height: number;
      bgColor: string;
      delayMs: number;
      initialFrames: number;
    }) => void;
    onClose: () => void;
  }

  let { onCreate, onClose }: Props = $props();

  let width = $state(480);
  let height = $state(320);
  let useTransparent = $state(true);
  let bgColor = $state("#ffffff");
  let delayMs = $state(100);
  let initialFrames = $state(1);

  const PRESETS = [
    { label: "320×240", w: 320, h: 240 },
    { label: "480×320", w: 480, h: 320 },
    { label: "512×512", w: 512, h: 512 },
    { label: "640×480", w: 640, h: 480 },
    { label: "800×600", w: 800, h: 600 },
    { label: "1280×720", w: 1280, h: 720 },
  ];

  function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    const w = Math.max(16, Math.min(4096, Math.round(width || 480)));
    const h = Math.max(16, Math.min(4096, Math.round(height || 320)));
    const d = Math.max(10, Math.min(60000, Math.round(delayMs || 100)));
    const count = Math.max(1, Math.min(20, Math.round(initialFrames || 1)));
    onCreate({
      width: w,
      height: h,
      bgColor: useTransparent ? "transparent" : bgColor,
      delayMs: d,
      initialFrames: count,
    });
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape") onClose();
  }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  class="modal-backdrop"
  role="dialog"
  aria-modal="true"
  tabindex="-1"
  onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}
>
  <form class="modal-card new-modal" onsubmit={handleSubmit}>
    <div class="modal-header">
      <h3>
        <Icon name="file-plus" size={18} />
        {t("gifEditor.newAnimationTitle")}
      </h3>
      <button type="button" class="icon-btn" onclick={onClose} aria-label={t("common.close")}>
        <Icon name="x" size={18} />
      </button>
    </div>

    <div class="modal-body">
      <div class="field-group">
        <span class="field-label">{t("gifEditor.sizePresets")}</span>
        <div class="preset-row">
          {#each PRESETS as p}
            <button
              type="button"
              class="preset-chip mono"
              class:active={width === p.w && height === p.h}
              onclick={() => {
                width = p.w;
                height = p.h;
              }}
            >
              {p.label}
            </button>
          {/each}
        </div>
      </div>

      <div class="two-col">
        <label class="field-group">
          <span class="field-label">{t("gifEditor.width")} (px)</span>
          <input type="number" class="input mono" min="16" max="4096" bind:value={width} required />
        </label>
        <label class="field-group">
          <span class="field-label">{t("gifEditor.height")} (px)</span>
          <input type="number" class="input mono" min="16" max="4096" bind:value={height} required />
        </label>
      </div>

      <div class="two-col">
        <label class="field-group">
          <span class="field-label">{t("gifEditor.defaultDelay")} (ms)</span>
          <input type="number" class="input mono" min="10" max="60000" step="10" bind:value={delayMs} required />
        </label>
        <label class="field-group">
          <span class="field-label">{t("gifEditor.initialFrames")}</span>
          <input type="number" class="input mono" min="1" max="20" bind:value={initialFrames} required />
        </label>
      </div>

      <div class="field-group">
        <span class="field-label">{t("gifEditor.background")}</span>
        <div class="bg-row">
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={useTransparent} />
            <span>{t("gifEditor.transparentBg")}</span>
          </label>
          {#if !useTransparent}
            <input type="color" class="color-input" bind:value={bgColor} />
          {/if}
        </div>
      </div>
    </div>

    <div class="modal-footer">
      <button type="button" class="btn" onclick={onClose}>{t("common.cancel")}</button>
      <button type="submit" class="btn btn-primary">
        <Icon name="check" size={15} />
        {t("gifEditor.createAction")}
      </button>
    </div>
  </form>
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

  .modal-card.new-modal {
    width: min(440px, 100%);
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

  .icon-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .modal-body {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .preset-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .preset-chip {
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-secondary);
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    font-size: 12px;
  }

  .preset-chip.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .two-col {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  .bg-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .checkbox-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    cursor: pointer;
  }

  .color-input {
    width: 40px;
    height: 30px;
    padding: 1px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    cursor: pointer;
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 16px;
    border-top: 1px solid var(--border);
  }
</style>
