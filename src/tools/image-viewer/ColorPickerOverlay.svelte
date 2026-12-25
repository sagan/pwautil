<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import {
    isLightColor,
    type PickedColor,
    type SampleResult,
  } from "./color-picker";

  interface Props {
    active: boolean;
    hoverSample: SampleResult | null;
    pointerPos: { x: number; y: number } | null;
    pickedColor: PickedColor | null;
    history: PickedColor[];
    autoCopiedHex: string;
    onSelectHistory: (color: PickedColor) => void;
    onClearHistory: () => void;
    onToggleActive: () => void;
    onClose: () => void;
  }

  let {
    active,
    hoverSample,
    pointerPos,
    pickedColor,
    history,
    autoCopiedHex,
    onSelectHistory,
    onClearHistory,
    onToggleActive,
    onClose,
  }: Props = $props();

  let loupeCanvas = $state<HTMLCanvasElement | null>(null);
  let copiedKey = $state("");
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  let mobileExpanded = $state(false);

  const PIXEL_CELL = 10;
  const LOUPE_CANVAS_SIZE = 11 * PIXEL_CELL; // 110px

  let displayColor = $derived<PickedColor | null>(
    (active ? hoverSample?.color : null) ?? pickedColor ?? null,
  );
  let isLivePreview = $derived(Boolean(active && hoverSample));

  // Draw magnifier loupe grid whenever hoverSample updates
  $effect(() => {
    const canvas = loupeCanvas;
    const sample = hoverSample;
    if (!canvas || !sample) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { grid, gridSize } = sample;
    const cell = PIXEL_CELL;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw checkerboard background for transparent pixels
    const halfCell = cell / 2;
    for (let y = 0; y < gridSize * 2; y++) {
      for (let x = 0; x < gridSize * 2; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? "#e2e8f0" : "#cbd5e1";
        ctx.fillRect(x * halfCell, y * halfCell, halfCell, halfCell);
      }
    }

    // Draw sampled pixels
    for (let row = 0; row < gridSize; row++) {
      for (let col = 0; col < gridSize; col++) {
        const idx = (row * gridSize + col) * 4;
        const r = grid[idx];
        const g = grid[idx + 1];
        const b = grid[idx + 2];
        const a = grid[idx + 3] / 255;
        if (a > 0) {
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a})`;
          ctx.fillRect(col * cell, row * cell, cell, cell);
        }
      }
    }

    // Subtle pixel grid lines
    ctx.strokeStyle = "rgba(15, 23, 42, 0.14)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < gridSize; i++) {
      const p = i * cell + 0.5;
      ctx.moveTo(p, 0);
      ctx.lineTo(p, canvas.height);
      ctx.moveTo(0, p);
      ctx.lineTo(canvas.width, p);
    }
    ctx.stroke();

    // Highlight center pixel with dual-contrast border
    const center = Math.floor(gridSize / 2);
    const cx = center * cell;
    const cy = center * cell;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.strokeRect(cx + 1, cy + 1, cell - 2, cell - 2);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 1;
    ctx.strokeRect(cx + 0.5, cy + 0.5, cell - 1, cell - 1);
  });

  // Compute loupe position so it stays inside the viewport
  let loupeStyle = $derived.by(() => {
    if (!pointerPos) return "";
    const loupeW = 136;
    const loupeH = 166;
    const offset = 20;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;

    let left = pointerPos.x + offset;
    let top = pointerPos.y + offset;
    if (left + loupeW > vw - 12) {
      left = pointerPos.x - loupeW - offset;
    }
    if (top + loupeH > vh - 12) {
      top = pointerPos.y - loupeH - offset;
    }
    left = Math.max(8, left);
    top = Math.max(8, top);
    return `left: ${left}px; top: ${top}px;`;
  });

  async function handleCopy(key: string, value: string) {
    const ok = await copyToClipboard(value);
    if (!ok) return;
    copiedKey = key;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedKey = "";
      copiedTimer = null;
    }, 1500);
  }

  let colorRows = $derived.by(() => {
    if (!displayColor) return [];
    const rows: Array<{ key: string; label: string; value: string }> = [
      { key: "hex", label: "HEX", value: displayColor.hex },
    ];
    if (displayColor.a < 255) {
      rows.push({ key: "hexa", label: "HEXA", value: displayColor.hexAlpha });
    }
    rows.push(
      { key: "rgb", label: displayColor.a < 255 ? "RGBA" : "RGB", value: displayColor.rgb },
      { key: "hsl", label: displayColor.a < 255 ? "HSLA" : "HSL", value: displayColor.hsl },
      { key: "hsv", label: "HSV", value: displayColor.hsv },
      { key: "cmyk", label: "CMYK", value: displayColor.cmyk },
    );
    return rows;
  });

  onDestroy(() => {
    if (copiedTimer) clearTimeout(copiedTimer);
  });
</script>

<!-- Live Magnifier Loupe following cursor -->
{#if active && hoverSample && pointerPos}
  {@const hc = hoverSample.color}
  <div class="cp-loupe" style={loupeStyle} aria-hidden="true">
    <div class="loupe-canvas-wrap">
      <canvas
        bind:this={loupeCanvas}
        width={LOUPE_CANVAS_SIZE}
        height={LOUPE_CANVAS_SIZE}
      ></canvas>
    </div>
    <div class="loupe-meta">
      <span class="loupe-swatch">
        <span
          class="loupe-swatch-fill"
          style:background="rgba({hc.r}, {hc.g}, {hc.b}, {hc.a / 255})"
        ></span>
      </span>
      <div class="loupe-text">
        <span class="loupe-hex mono">{hc.hex}</span>
        <span class="loupe-xy mono">{hc.x}, {hc.y}</span>
      </div>
    </div>
  </div>
{/if}

<!-- Floating Color Inspector Panel -->
{#if active || pickedColor}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="cp-panel"
    class:mobile-expanded={mobileExpanded}
    onclick={(e) => e.stopPropagation()}
    onpointerdown={(e) => e.stopPropagation()}
    onpointerup={(e) => e.stopPropagation()}
  >
    <!-- Compact docked bar shown on mobile when collapsed -->
    <div class="cp-mobile-bar">
      {#if displayColor}
        {@const copyVal = displayColor.a < 255 ? displayColor.hexAlpha : displayColor.hex}
        <button
          type="button"
          class="cp-mobile-color"
          title="{t('common.copy')} HEX"
          onclick={() => handleCopy("mobile-hex", copyVal)}
        >
          <span class="cp-mobile-swatch">
            <span
              class="cp-mobile-swatch-fill"
              style:background="rgba({displayColor.r}, {displayColor.g}, {displayColor.b}, {displayColor.a / 255})"
            ></span>
          </span>
          <span class="cp-mobile-info">
            <span class="cp-mobile-hex mono">
              {copyVal}
              {#if copiedKey === "mobile-hex" || autoCopiedHex === displayColor.hex}
                <span class="cp-mobile-copied">{t("common.copied")}</span>
              {/if}
            </span>
            <span class="cp-mobile-sub mono">
              {displayColor.rgb} · ({displayColor.x}, {displayColor.y})
            </span>
          </span>
        </button>
      {:else}
        <div class="cp-mobile-empty">
          <Icon name="pipette" size={14} />
          {#if active}
            <span class="cp-live-dot"></span>
          {/if}
          <span>{t("iv.colorPicker.emptyHint")}</span>
        </div>
      {/if}

      <div class="cp-head-actions">
        <button
          type="button"
          class="cp-icon-btn"
          title={t("iv.meta.expandAll")}
          onclick={() => (mobileExpanded = true)}
        >
          <Icon name="chevron-down" size={14} class="cp-chev-up" />
        </button>
        <button
          type="button"
          class="cp-icon-btn"
          class:active={active}
          title={active ? t("iv.colorPicker.pause") : t("iv.colorPicker.resume")}
          onclick={onToggleActive}
        >
          <Icon name="pipette" size={13} />
        </button>
        <button
          type="button"
          class="cp-icon-btn"
          title={t("common.close")}
          onclick={onClose}
        >
          <Icon name="x" size={13} />
        </button>
      </div>
    </div>

    <div class="cp-full-content">
      <div class="cp-head">
        <div class="cp-title">
          <Icon name="pipette" size={14} />
          <span>{t("iv.colorPicker.title")}</span>
          {#if active}
            <span class="cp-live-dot" title={t("iv.colorPicker.active")}></span>
          {/if}
        </div>
        <div class="cp-head-actions">
          <button
            type="button"
            class="cp-icon-btn cp-mobile-only"
            title={t("iv.meta.collapse")}
            onclick={() => (mobileExpanded = false)}
          >
            <Icon name="chevron-down" size={14} />
          </button>
          <button
            type="button"
            class="cp-icon-btn"
            class:active={active}
            title={active ? t("iv.colorPicker.pause") : t("iv.colorPicker.resume")}
            onclick={onToggleActive}
          >
            <Icon name="pipette" size={13} />
          </button>
          <button
            type="button"
            class="cp-icon-btn"
            title={t("common.close")}
            onclick={onClose}
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      </div>

    {#if displayColor}
      {@const light = isLightColor(displayColor.r, displayColor.g, displayColor.b)}
      <div class="cp-swatch-hero">
        <div
          class="cp-swatch-fill"
          class:dark-text={light}
          style:background="rgba({displayColor.r}, {displayColor.g}, {displayColor.b}, {displayColor.a / 255})"
        >
          <div class="cp-swatch-top">
            <span class="cp-hero-hex mono">
              {displayColor.a < 255 ? displayColor.hexAlpha : displayColor.hex}
            </span>
            {#if isLivePreview}
              <span class="cp-live-tag">{t("iv.colorPicker.live")}</span>
            {:else if autoCopiedHex === displayColor.hex}
              <span class="cp-copied-tag">
                <Icon name="check" size={11} />
                {t("common.copied")}
              </span>
            {/if}
          </div>
          <div class="cp-swatch-sub mono">
            <span>({displayColor.x}, {displayColor.y})</span>
            <span>·</span>
            <span>{displayColor.imageWidth}×{displayColor.imageHeight}</span>
            {#if displayColor.a < 255}
              <span>·</span>
              <span>α {Math.round((displayColor.a / 255) * 100)}%</span>
            {/if}
          </div>
        </div>
      </div>

      <div class="cp-rows">
        {#each colorRows as row (row.key)}
          <button
            type="button"
            class="cp-row"
            class:copied={copiedKey === row.key}
            title="{t('common.copy')} {row.label}"
            onclick={() => handleCopy(row.key, row.value)}
          >
            <span class="cp-row-label">{row.label}</span>
            <span class="cp-row-val mono">{row.value}</span>
            <span class="cp-row-copy">
              <Icon name={copiedKey === row.key ? "check" : "copy"} size={12} />
            </span>
          </button>
        {/each}
      </div>
    {:else}
      <div class="cp-empty">
        <Icon name="pipette" size={22} />
        <p>{t("iv.colorPicker.emptyHint")}</p>
      </div>
    {/if}

    {#if history.length > 0}
      <div class="cp-history">
        <div class="cp-history-head">
          <span>{t("iv.colorPicker.history")} ({history.length})</span>
          <button
            type="button"
            class="cp-clear-btn"
            onclick={onClearHistory}
            title={t("common.clear")}
          >
            {t("common.clear")}
          </button>
        </div>
        <div class="cp-swatches">
          {#each history as item, idx (`${item.hexAlpha}-${item.timestamp}-${idx}`)}
            <button
              type="button"
              class="cp-hist-swatch"
              class:selected={pickedColor?.timestamp === item.timestamp}
              title="{item.hex} · {item.rgb} ({item.x}, {item.y})"
              onclick={() => {
                onSelectHistory(item);
                void handleCopy("hist", item.hex);
              }}
            >
              <span
                class="cp-hist-fill"
                style:background="rgba({item.r}, {item.g}, {item.b}, {item.a / 255})"
              ></span>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    {#if active}
      <div class="cp-foot">
        {t("iv.colorPicker.hint")}
      </div>
    {/if}
    </div>
  </div>
{/if}

<style>
  .cp-loupe {
    position: fixed;
    z-index: 90;
    pointer-events: none;
    background: rgba(15, 23, 42, 0.92);
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: 10px;
    padding: 6px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
    backdrop-filter: blur(8px);
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 124px;
  }

  .loupe-canvas-wrap {
    width: 110px;
    height: 110px;
    border-radius: 6px;
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: #1e293b;
  }

  .loupe-canvas-wrap canvas {
    display: block;
    width: 110px;
    height: 110px;
    image-rendering: pixelated;
  }

  .loupe-meta {
    display: flex;
    align-items: center;
    gap: 7px;
  }

  .loupe-swatch {
    width: 24px;
    height: 24px;
    border-radius: 5px;
    overflow: hidden;
    flex-shrink: 0;
    border: 1px solid rgba(255, 255, 255, 0.35);
    background-image:
      linear-gradient(45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(-45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #cbd5e1 75%),
      linear-gradient(-45deg, transparent 75%, #cbd5e1 75%);
    background-size: 8px 8px;
    background-position: 0 0, 0 4px, 4px -4px, -4px 0;
    background-color: #f8fafc;
  }

  .loupe-swatch-fill {
    display: block;
    width: 100%;
    height: 100%;
  }

  .loupe-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.25;
  }

  .loupe-hex {
    font-size: 11.5px;
    font-weight: 600;
    color: #f8fafc;
  }

  .loupe-xy {
    font-size: 10px;
    color: #94a3b8;
  }

  /* Floating Color Inspector Panel */
  .cp-panel {
    position: absolute;
    top: 52px;
    right: 12px;
    z-index: 40;
    width: 256px;
    max-width: calc(100% - 24px);
    background: color-mix(in srgb, var(--bg-elevated) 95%, transparent);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    backdrop-filter: blur(12px);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    user-select: none;
  }

  .cp-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .cp-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
  }

  .cp-live-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .cp-head-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .cp-icon-btn {
    width: 24px;
    height: 24px;
    border-radius: var(--radius-sm);
    border: none;
    background: transparent;
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
  }

  .cp-icon-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .cp-icon-btn.active {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .cp-swatch-hero {
    margin: 10px 10px 6px;
    border-radius: var(--radius-sm);
    overflow: hidden;
    border: 1px solid var(--border);
    background-image:
      linear-gradient(45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(-45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #cbd5e1 75%),
      linear-gradient(-45deg, transparent 75%, #cbd5e1 75%);
    background-size: 12px 12px;
    background-position: 0 0, 0 6px, 6px -6px, -6px 0;
    background-color: #f8fafc;
  }

  .cp-swatch-fill {
    padding: 10px 11px;
    color: #ffffff;
    display: flex;
    flex-direction: column;
    gap: 4px;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  }

  .cp-swatch-fill.dark-text {
    color: #0f172a;
    text-shadow: none;
  }

  .cp-swatch-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .cp-hero-hex {
    font-size: 16px;
    font-weight: 700;
    letter-spacing: 0.02em;
  }

  .cp-live-tag,
  .cp-copied-tag {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 10.5px;
    font-weight: 600;
    padding: 2px 6px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.28);
    color: #fff;
    text-shadow: none;
  }

  .cp-swatch-fill.dark-text .cp-live-tag,
  .cp-swatch-fill.dark-text .cp-copied-tag {
    background: rgba(15, 23, 42, 0.14);
    color: #0f172a;
  }

  .cp-swatch-sub {
    font-size: 11px;
    opacity: 0.88;
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }

  .cp-rows {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 4px 10px 8px;
  }

  .cp-row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 5px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: var(--bg-subtle);
    color: var(--text);
    text-align: left;
    cursor: pointer;
    transition: background 0.12s, border-color 0.12s;
  }

  .cp-row:hover {
    background: var(--bg-hover);
    border-color: var(--border);
  }

  .cp-row.copied {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .cp-row-label {
    font-size: 10.5px;
    font-weight: 600;
    color: var(--text-muted);
    width: 38px;
    flex-shrink: 0;
  }

  .cp-row-val {
    flex: 1;
    min-width: 0;
    font-size: 11.5px;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cp-row-copy {
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  .cp-row.copied .cp-row-copy {
    color: var(--primary);
  }

  .cp-empty {
    padding: 20px 14px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    text-align: center;
    color: var(--text-muted);
    font-size: 12px;
  }

  .cp-empty p {
    margin: 0;
  }

  .cp-history {
    padding: 8px 10px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .cp-history-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: var(--text-muted);
  }

  .cp-clear-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    font-size: 11px;
    cursor: pointer;
    padding: 0 2px;
  }

  .cp-clear-btn:hover {
    color: var(--danger);
  }

  .cp-swatches {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    gap: 5px;
  }

  .cp-hist-swatch {
    aspect-ratio: 1;
    padding: 0;
    border-radius: 5px;
    border: 1.5px solid var(--border);
    overflow: hidden;
    cursor: pointer;
    background-image:
      linear-gradient(45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(-45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #cbd5e1 75%),
      linear-gradient(-45deg, transparent 75%, #cbd5e1 75%);
    background-size: 8px 8px;
    background-position: 0 0, 0 4px, 4px -4px, -4px 0;
    background-color: #f8fafc;
    transition: transform 0.12s, border-color 0.12s;
  }

  .cp-hist-swatch:hover {
    transform: scale(1.12);
    border-color: var(--text);
  }

  .cp-hist-swatch.selected {
    border-color: var(--primary);
    box-shadow: 0 0 0 1.5px var(--primary);
  }

  .cp-hist-fill {
    display: block;
    width: 100%;
    height: 100%;
  }

  .cp-foot {
    padding: 6px 10px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 11px;
    color: var(--text-muted);
    text-align: center;
  }

  .cp-mobile-bar {
    display: none;
  }

  .cp-mobile-only {
    display: none;
  }

  .cp-full-content {
    display: flex;
    flex-direction: column;
  }

  .cp-panel :global(.cp-chev-up) {
    transform: rotate(180deg);
  }

  .mono {
    font-family: var(--font-mono);
  }

  /* On mobile / narrow viewports, dock the color picker at the bottom of .iv-main
     in normal flex flow so it never overlaps the toolbar or the image area. */
  @media (max-width: 768px) {
    .cp-panel {
      position: static;
      top: auto;
      right: auto;
      width: 100%;
      max-width: none;
      border-radius: 0;
      border: none;
      border-top: 1px solid var(--border);
      box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.08);
      flex-shrink: 0;
      max-height: 44vh;
      overflow-y: auto;
    }

    .cp-mobile-only {
      display: inline-flex;
    }

    .cp-panel:not(.mobile-expanded) .cp-full-content {
      display: none;
    }

    .cp-panel:not(.mobile-expanded) .cp-mobile-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
      background: var(--bg-elevated);
    }

    .cp-mobile-color {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 2px 4px;
      border: none;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--text);
      text-align: left;
      cursor: pointer;
    }

    .cp-mobile-color:hover {
      background: var(--bg-subtle);
    }

    .cp-mobile-swatch {
      width: 28px;
      height: 28px;
      border-radius: 6px;
      overflow: hidden;
      flex-shrink: 0;
      border: 1px solid var(--border);
      background-image:
        linear-gradient(45deg, #cbd5e1 25%, transparent 25%),
        linear-gradient(-45deg, #cbd5e1 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #cbd5e1 75%),
        linear-gradient(-45deg, transparent 75%, #cbd5e1 75%);
      background-size: 8px 8px;
      background-position: 0 0, 0 4px, 4px -4px, -4px 0;
      background-color: #f8fafc;
    }

    .cp-mobile-swatch-fill {
      display: block;
      width: 100%;
      height: 100%;
    }

    .cp-mobile-info {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .cp-mobile-hex {
      font-size: 13px;
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .cp-mobile-copied {
      font-family: inherit;
      font-size: 10.5px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--primary-soft);
      color: var(--primary);
    }

    .cp-mobile-sub {
      font-size: 11px;
      color: var(--text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .cp-mobile-empty {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: var(--text-secondary);
      overflow: hidden;
    }

    .cp-mobile-empty span:last-child {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .cp-foot {
      display: none;
    }
  }
</style>
