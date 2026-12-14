<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  interface Props {
    open: boolean;
    onclose: () => void;
    oncreate: (width: number, height: number, bg: string | "transparent") => void;
  }

  let { open, onclose, oncreate }: Props = $props();

  let width = $state(800);
  let height = $state(600);
  let bgMode = $state<"transparent" | "white" | "black" | "custom">("transparent");
  let customBg = $state("#ffffff");

  const presets = [
    { label: "800 × 600", w: 800, h: 600 },
    { label: "1080 × 1080", w: 1080, h: 1080 },
    { label: "1280 × 720", w: 1280, h: 720 },
    { label: "1920 × 1080", w: 1920, h: 1080 },
    { label: "512 × 512", w: 512, h: 512 },
    { label: "256 × 256", w: 256, h: 256 },
  ];

  function submit() {
    const w = Math.max(1, Math.min(4096, Math.round(width) || 800));
    const h = Math.max(1, Math.min(4096, Math.round(height) || 600));
    const bg =
      bgMode === "transparent"
        ? "transparent"
        : bgMode === "white"
          ? "#ffffff"
          : bgMode === "black"
            ? "#000000"
            : customBg;
    oncreate(w, h, bg);
    onclose();
  }
</script>

{#if open}
  <div class="modal-backdrop" role="presentation" onclick={onclose}>
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
    <div class="modal-card" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
      <div class="modal-header">
        <h3>{t("ie.newCanvas.title")}</h3>
        <button type="button" class="btn-icon" onclick={onclose} aria-label={t("nav.close")}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <div class="modal-body">
        <div class="preset-row">
          {#each presets as p}
            <button
              type="button"
              class="btn btn-sm"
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

        <div class="dims-grid">
          <label class="field">
            <span>{t("ie.transform.width")} (px)</span>
            <input type="number" class="input" min="1" max="4096" bind:value={width} />
          </label>
          <label class="field">
            <span>{t("ie.transform.height")} (px)</span>
            <input type="number" class="input" min="1" max="4096" bind:value={height} />
          </label>
        </div>

        <div class="field">
          <span>{t("ie.newCanvas.background")}</span>
          <div class="bg-options">
            <button type="button" class="btn btn-sm" class:active={bgMode === "transparent"} onclick={() => (bgMode = "transparent")}>
              {t("ie.newCanvas.transparent")}
            </button>
            <button type="button" class="btn btn-sm" class:active={bgMode === "white"} onclick={() => (bgMode = "white")}>
              {t("ie.newCanvas.white")}
            </button>
            <button type="button" class="btn btn-sm" class:active={bgMode === "black"} onclick={() => (bgMode = "black")}>
              {t("ie.newCanvas.black")}
            </button>
            <button type="button" class="btn btn-sm" class:active={bgMode === "custom"} onclick={() => (bgMode = "custom")}>
              {t("ie.newCanvas.custom")}
            </button>
          </div>
          {#if bgMode === "custom"}
            <div class="custom-color-row">
              <input type="color" bind:value={customBg} />
              <span class="mono">{customBg}</span>
            </div>
          {/if}
        </div>
      </div>

      <div class="modal-footer">
        <button type="button" class="btn btn-sm" onclick={onclose}>{t("ie.common.cancel")}</button>
        <button type="button" class="btn btn-primary btn-sm" onclick={submit}>{t("ie.newCanvas.create")}</button>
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
    max-width: 440px;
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
  }

  .preset-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .dims-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .bg-options {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .btn.active {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
  }

  .custom-color-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
  }

  .mono {
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 18px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
  }
</style>
