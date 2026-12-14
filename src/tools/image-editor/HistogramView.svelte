<script lang="ts">
  import { t } from "../../lib/i18n/i18n.svelte";
  import type { HistogramData } from "./editor-types";

  interface Props {
    histogram: HistogramData | null;
    palette: string[];
    onpickcolor: (hex: string) => void;
  }

  let { histogram, palette, onpickcolor }: Props = $props();
  let channel = $state<"rgb" | "luma">("rgb");

  function buildPath(values: number[], maxVal: number): string {
    if (!values.length || maxVal <= 0) return "";
    const w = 240;
    const h = 76;
    const step = w / (values.length - 1);
    const pts = values.map((v, i) => {
      const x = (i * step).toFixed(1);
      const y = (h - (v / maxVal) * (h - 4)).toFixed(1);
      return `${x},${y}`;
    });
    return `M0,${h} L${pts.join(" L")} L${w},${h} Z`;
  }
</script>

<div class="hist-box">
  <div class="hist-header">
    <span class="hist-title">{t("ie.info.histogram")}</span>
    <div class="hist-tabs">
      <button type="button" class:active={channel === "rgb"} onclick={() => (channel = "rgb")}>RGB</button>
      <button type="button" class:active={channel === "luma"} onclick={() => (channel = "luma")}>Luma</button>
    </div>
  </div>

  {#if histogram}
    <svg viewBox="0 0 240 76" class="hist-svg" preserveAspectRatio="none">
      {#if channel === "rgb"}
        <path d={buildPath(histogram.r, histogram.maxVal)} fill="rgba(239, 68, 68, 0.45)" />
        <path d={buildPath(histogram.g, histogram.maxVal)} fill="rgba(34, 197, 94, 0.45)" />
        <path d={buildPath(histogram.b, histogram.maxVal)} fill="rgba(59, 130, 246, 0.45)" />
      {:else}
        <path d={buildPath(histogram.luma, histogram.maxVal)} fill="rgba(148, 163, 184, 0.65)" />
      {/if}
    </svg>
  {/if}

  {#if palette.length > 0}
    <div class="palette-section">
      <span class="hist-title">{t("ie.info.palette")}</span>
      <div class="palette-swatches">
        {#each palette as hex}
          <button
            type="button"
            class="swatch-btn"
            style="background: {hex}"
            title={hex}
            onclick={() => onpickcolor(hex)}
            aria-label={hex}
          ></button>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .hist-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .hist-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .hist-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .hist-tabs {
    display: flex;
    gap: 2px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 1px;
  }

  .hist-tabs button {
    border: none;
    background: transparent;
    padding: 2px 7px;
    font-size: 11px;
    border-radius: 4px;
    color: var(--text-muted);
  }

  .hist-tabs button.active {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .hist-svg {
    width: 100%;
    height: 76px;
    background: var(--bg-elevated);
    border-radius: 4px;
    border: 1px solid var(--border);
    display: block;
  }

  .palette-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .palette-swatches {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    gap: 4px;
  }

  .swatch-btn {
    height: 22px;
    border-radius: 4px;
    border: 1px solid rgba(15, 23, 42, 0.2);
    padding: 0;
    transition: transform 0.1s;
  }

  .swatch-btn:hover {
    transform: scale(1.12);
  }
</style>
