<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatAsciiPayload, formatHexDump } from "./stream";
  import type { FollowStreamResult } from "./types";

  interface Props {
    stream: FollowStreamResult | null;
    onclose: () => void;
    onfilterstream: (expr: string) => void;
  }

  let { stream, onclose, onfilterstream }: Props = $props();

  let viewMode = $state<"ascii" | "utf8" | "hex">("ascii");
  let directionFilter = $state<"both" | "client" | "server">("both");
  let copied = $state(false);

  const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

  let filteredSegments = $derived.by(() => {
    if (!stream) return [];
    if (directionFilter === "both") return stream.segments;
    return stream.segments.filter((s) => s.direction === directionFilter);
  });

  function renderSegment(data: Uint8Array): string {
    if (viewMode === "hex") return formatHexDump(data);
    if (viewMode === "utf8") return utf8Decoder.decode(data);
    return formatAsciiPayload(data);
  }

  async function copyAll() {
    const text = filteredSegments.map((s) => renderSegment(s.data)).join("\n");
    if (await copyToClipboard(text)) {
      copied = true;
      setTimeout(() => (copied = false), 1400);
    }
  }

  function downloadRaw() {
    if (!stream) return;
    const total = filteredSegments.reduce((sum, s) => sum + s.data.length, 0);
    const merged = new Uint8Array(total);
    let off = 0;
    for (const seg of filteredSegments) {
      merged.set(seg.data, off);
      off += seg.data.length;
    }
    const blob = new Blob([merged], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${stream.protocol}-stream-${stream.streamId}.bin`;
    a.click();
    URL.revokeObjectURL(url);
  }
</script>

{#if stream}
  <div class="modal-backdrop" role="presentation" onclick={onclose}>
    <div
      class="modal-card"
      role="dialog"
      aria-modal="true"
      aria-label={t("pcap.followStream")}
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.key === "Escape" && onclose()}
    >
      <div class="modal-head">
        <div>
          <h3>{t("pcap.followStream")} ({stream.protocol.toUpperCase()} Stream #{stream.streamId})</h3>
          <p class="modal-sub">
            <span class="tag-client">{stream.clientEndpoint}</span>
            <span>↔</span>
            <span class="tag-server">{stream.serverEndpoint}</span>
            <span>· {stream.packetCount} {t("pcap.packetsUnit")} · {stream.totalBytes} B</span>
          </p>
        </div>
        <button type="button" class="icon-close" onclick={onclose} aria-label={t("nav.close")}>
          <Icon name="x" size={18} />
        </button>
      </div>

      <div class="modal-controls">
        <div class="seg-group">
          <button type="button" class:active={directionFilter === "both"} onclick={() => (directionFilter = "both")}>
            {t("pcap.streamBoth")} ({stream.totalBytes} B)
          </button>
          <button type="button" class:active={directionFilter === "client"} onclick={() => (directionFilter = "client")}>
            {t("pcap.streamClient")} ({stream.clientBytes} B)
          </button>
          <button type="button" class:active={directionFilter === "server"} onclick={() => (directionFilter = "server")}>
            {t("pcap.streamServer")} ({stream.serverBytes} B)
          </button>
        </div>

        <div class="seg-group">
          <button type="button" class:active={viewMode === "ascii"} onclick={() => (viewMode = "ascii")}>ASCII</button>
          <button type="button" class:active={viewMode === "utf8"} onclick={() => (viewMode = "utf8")}>UTF-8</button>
          <button type="button" class:active={viewMode === "hex"} onclick={() => (viewMode = "hex")}>Hex Dump</button>
        </div>
      </div>

      <div class="stream-body">
        {#if filteredSegments.length === 0}
          <div class="empty-stream">{t("pcap.streamNoPayload")}</div>
        {:else}
          {#each filteredSegments as seg, i (`${seg.packetIndex}-${i}`)}
            <div class="stream-seg" class:client={seg.direction === "client"} class:server={seg.direction === "server"}>
              <div class="seg-meta">
                #{seg.packetIndex} · {seg.src} → {seg.dst} ({seg.data.length} B)
              </div>
              <pre class="seg-pre">{renderSegment(seg.data)}</pre>
            </div>
          {/each}
        {/if}
      </div>

      <div class="modal-foot">
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => {
            onfilterstream(`${stream.protocol}.stream == ${stream.streamId}`);
            onclose();
          }}
        >
          <Icon name="search" size={14} />
          <span>{t("pcap.filterThisStream")}</span>
        </button>
        <div class="foot-right">
          <button type="button" class="btn btn-sm" onclick={copyAll}>
            <Icon name={copied ? "check" : "copy"} size={14} />
            <span>{copied ? t("common.copied") : t("common.copy")}</span>
          </button>
          <button type="button" class="btn btn-sm" onclick={downloadRaw}>
            <Icon name="download" size={14} />
            <span>{t("common.download")}</span>
          </button>
          <button type="button" class="btn btn-sm btn-primary" onclick={onclose}>{t("nav.close")}</button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 90;
    background: rgba(15, 23, 42, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 18px;
  }

  .modal-card {
    width: min(920px, 100%);
    max-height: 86vh;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .modal-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px;
    border-bottom: 1px solid var(--border);
  }

  .modal-head h3 {
    margin: 0;
    font-size: 16px;
  }

  .modal-sub {
    margin: 4px 0 0;
    font-size: 12px;
    color: var(--text-secondary);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-family: var(--font-mono);
  }

  .tag-client {
    color: #dc2626;
    font-weight: 600;
  }

  .tag-server {
    color: #2563eb;
    font-weight: 600;
  }

  :global([data-theme="dark"]) .tag-client {
    color: #f87171;
  }

  :global([data-theme="dark"]) .tag-server {
    color: #60a5fa;
  }

  .icon-close {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 4px;
    border-radius: 6px;
  }

  .icon-close:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .modal-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 16px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
  }

  .seg-group {
    display: inline-flex;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    overflow: hidden;
  }

  .seg-group button {
    border: none;
    background: var(--bg-elevated);
    color: var(--text-secondary);
    padding: 4px 10px;
    font-size: 12px;
    border-right: 1px solid var(--border);
  }

  .seg-group button:last-child {
    border-right: none;
  }

  .seg-group button.active {
    background: var(--primary);
    color: var(--primary-text);
  }

  .stream-body {
    flex: 1;
    overflow: auto;
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--bg);
  }

  .empty-stream {
    text-align: center;
    padding: 36px;
    color: var(--text-muted);
  }

  .stream-seg {
    border-radius: 6px;
    border: 1px solid var(--border);
    overflow: hidden;
  }

  .stream-seg.client {
    background: rgba(220, 38, 38, 0.06);
    border-color: rgba(220, 38, 38, 0.25);
  }

  .stream-seg.server {
    background: rgba(37, 99, 235, 0.06);
    border-color: rgba(37, 99, 235, 0.25);
  }

  .seg-meta {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 4px 10px;
    border-bottom: 1px solid var(--border);
    color: var(--text-secondary);
  }

  .stream-seg.client .seg-meta {
    color: #b91c1c;
  }

  .stream-seg.server .seg-meta {
    color: #1d4ed8;
  }

  :global([data-theme="dark"]) .stream-seg.client .seg-meta {
    color: #fca5a5;
  }

  :global([data-theme="dark"]) .stream-seg.server .seg-meta {
    color: #93c5fd;
  }

  .seg-pre {
    margin: 0;
    padding: 10px;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.45;
    white-space: pre-wrap;
    word-break: break-all;
    color: var(--text);
  }

  .modal-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 16px;
    border-top: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .foot-right {
    display: flex;
    gap: 8px;
  }
</style>
