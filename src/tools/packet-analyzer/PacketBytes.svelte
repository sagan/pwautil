<script lang="ts">
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import { t } from "../../lib/i18n/i18n.svelte";

  interface Props {
    bytes: Uint8Array | null;
    highlightOffset: number;
    highlightLength: number;
  }

  let { bytes, highlightOffset, highlightLength }: Props = $props();

  let hoveredByte = $state<number | null>(null);
  let copiedMode = $state<"hex" | "ascii" | null>(null);

  const BYTES_PER_ROW = 16;

  let rows = $derived.by(() => {
    if (!bytes || bytes.length === 0) return [];
    const list: { offset: number; slice: Uint8Array }[] = [];
    for (let off = 0; off < bytes.length; off += BYTES_PER_ROW) {
      list.push({ offset: off, slice: bytes.subarray(off, Math.min(bytes.length, off + BYTES_PER_ROW)) });
    }
    return list;
  });

  function isHighlighted(idx: number): boolean {
    return highlightLength > 0 && idx >= highlightOffset && idx < highlightOffset + highlightLength;
  }

  function toAsciiChar(b: number): string {
    return b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".";
  }

  async function copyHex() {
    if (!bytes) return;
    const hex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(" ");
    if (await copyToClipboard(hex)) {
      copiedMode = "hex";
      setTimeout(() => (copiedMode = null), 1400);
    }
  }

  async function copyAscii() {
    if (!bytes) return;
    let text = "";
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      text += b >= 0x20 && b <= 0x7e || b === 0x0a || b === 0x0d || b === 0x09 ? String.fromCharCode(b) : ".";
    }
    if (await copyToClipboard(text)) {
      copiedMode = "ascii";
      setTimeout(() => (copiedMode = null), 1400);
    }
  }
</script>

<div class="pane-shell">
  <div class="pane-header">
    <div class="header-left">
      <span class="pane-title">{t("pcap.packetBytes")}</span>
      {#if bytes && highlightLength > 0}
        <span class="range-badge">
          {highlightOffset}..{highlightOffset + highlightLength - 1} ({highlightLength} B)
        </span>
      {/if}
      {#if bytes && hoveredByte !== null && hoveredByte < bytes.length}
        {@const bv = bytes[hoveredByte]}
        <span class="byte-probe">
          @{hoveredByte.toString(16).padStart(4, "0")}: 0x{bv.toString(16).padStart(2, "0")} ({bv})
        </span>
      {/if}
    </div>
    {#if bytes && bytes.length > 0}
      <div class="pane-actions">
        <button type="button" class="mini-btn" onclick={copyHex}>
          {copiedMode === "hex" ? t("common.copied") : t("pcap.copyHex")}
        </button>
        <button type="button" class="mini-btn" onclick={copyAscii}>
          {copiedMode === "ascii" ? t("common.copied") : t("pcap.copyAscii")}
        </button>
      </div>
    {/if}
  </div>

  <div class="hex-scroll" role="presentation" onmouseleave={() => (hoveredByte = null)}>
    {#if !bytes || bytes.length === 0}
      <div class="pane-empty">{t("pcap.noBytes")}</div>
    {:else}
      <div class="hex-grid">
        {#each rows as row (row.offset)}
          <div class="hex-row">
            <span class="hex-offset">{row.offset.toString(16).padStart(4, "0")}</span>
            <span class="hex-bytes">
              {#each Array.from(row.slice) as b, i}
                {@const absIdx = row.offset + i}
                <span
                  class="hb"
                  class:hl={isHighlighted(absIdx)}
                  class:hov={hoveredByte === absIdx}
                  class:gap={i === 8}
                  onmouseenter={() => (hoveredByte = absIdx)}
                  role="presentation"
                >
                  {b.toString(16).padStart(2, "0")}
                </span>
              {/each}
              {#if row.slice.length < BYTES_PER_ROW}
                {#each Array(BYTES_PER_ROW - row.slice.length) as _, padIdx}
                  <span class="hb pad" class:gap={row.slice.length + padIdx === 8}>&nbsp;&nbsp;</span>
                {/each}
              {/if}
            </span>
            <span class="hex-ascii">
              {#each Array.from(row.slice) as b, i}
                {@const absIdx = row.offset + i}
                <span
                  class="ac"
                  class:hl={isHighlighted(absIdx)}
                  class:hov={hoveredByte === absIdx}
                  class:nonprint={b < 0x20 || b > 0x7e}
                  onmouseenter={() => (hoveredByte = absIdx)}
                  role="presentation"
                >
                  {toAsciiChar(b)}
                </span>
              {/each}
            </span>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .pane-shell {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-elevated);
  }

  .pane-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    flex-shrink: 0;
  }

  .header-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    overflow: hidden;
  }

  .pane-title {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .range-badge,
  .byte-probe {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .range-badge {
    color: var(--primary);
    background: var(--primary-soft);
    padding: 0 5px;
    border-radius: 4px;
  }

  .pane-actions {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }

  .mini-btn {
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    border-radius: 4px;
    padding: 1px 7px;
    font-size: 11px;
    line-height: 1.5;
  }

  .mini-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .hex-scroll {
    flex: 1;
    overflow: auto;
    padding: 6px 10px;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.45;
  }

  .pane-empty {
    padding: 24px;
    text-align: center;
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 13px;
  }

  .hex-grid {
    display: inline-flex;
    flex-direction: column;
    min-width: max-content;
  }

  .hex-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .hex-offset {
    color: var(--text-muted);
    user-select: none;
    width: 38px;
    flex-shrink: 0;
  }

  .hex-bytes {
    display: inline-flex;
    gap: 4px;
  }

  .hb {
    padding: 0 1px;
    border-radius: 2px;
    color: var(--text);
  }

  .hb.gap {
    margin-left: 6px;
  }

  .hb.pad {
    visibility: hidden;
  }

  .hex-ascii {
    display: inline-flex;
    border-left: 1px solid var(--border);
    padding-left: 10px;
  }

  .ac {
    width: 7.5px;
    text-align: center;
    border-radius: 2px;
    color: var(--text);
  }

  .ac.nonprint {
    color: var(--text-muted);
  }

  .hb.hl,
  .ac.hl {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .hb.hov,
  .ac.hov {
    background: var(--primary);
    color: var(--primary-text);
  }
</style>
