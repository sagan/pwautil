<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import type { CaptureMetadata, CaptureStats } from "./types";

  interface Props {
    open: boolean;
    metadata: CaptureMetadata | null;
    stats: CaptureStats | null;
    onclose: () => void;
    onapplyfilter: (expr: string) => void;
  }

  let { open, metadata, stats, onclose, onapplyfilter }: Props = $props();

  let tab = $state<"summary" | "protocols" | "conversations">("summary");

  function formatBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  let maxBucketPackets = $derived.by(() => {
    if (!stats || stats.timeline.length === 0) return 1;
    return Math.max(1, ...stats.timeline.map((b) => b.packets));
  });
</script>

{#if open && metadata && stats}
  <div class="modal-backdrop" role="presentation" onclick={onclose}>
    <div
      class="modal-card"
      role="dialog"
      aria-modal="true"
      aria-label={t("pcap.statistics")}
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.key === "Escape" && onclose()}
    >
      <div class="modal-head">
        <div>
          <h3>{t("pcap.statistics")}</h3>
          <p class="modal-sub">{metadata.fileName} · {metadata.format.toUpperCase()} ({metadata.linkTypeName})</p>
        </div>
        <button type="button" class="icon-close" onclick={onclose} aria-label={t("nav.close")}>
          <Icon name="x" size={18} />
        </button>
      </div>

      <div class="tab-bar">
        <button type="button" class:active={tab === "summary"} onclick={() => (tab = "summary")}>
          {t("pcap.tabSummary")}
        </button>
        <button type="button" class:active={tab === "protocols"} onclick={() => (tab = "protocols")}>
          {t("pcap.tabProtocols")} ({stats.protocols.length})
        </button>
        <button type="button" class:active={tab === "conversations"} onclick={() => (tab = "conversations")}>
          {t("pcap.tabConversations")} ({stats.conversations.length})
        </button>
      </div>

      <div class="modal-body">
        {#if tab === "summary"}
          <div class="stat-cards">
            <div class="stat-card">
              <div class="stat-label">{t("pcap.statPackets")}</div>
              <div class="stat-val">{stats.totalPackets.toLocaleString()}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">{t("pcap.statBytes")}</div>
              <div class="stat-val">{formatBytes(stats.totalBytes)}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">{t("pcap.statDuration")}</div>
              <div class="stat-val">{stats.durationSec.toFixed(3)} s</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">{t("pcap.statAvgSize")}</div>
              <div class="stat-val">{stats.avgPacketSize.toFixed(1)} B</div>
            </div>
          </div>

          <div class="io-section">
            <h4>{t("pcap.ioGraph")}</h4>
            <div class="io-chart">
              {#each stats.timeline as bucket, i (i)}
                {@const pct = (bucket.packets / maxBucketPackets) * 100}
                <div
                  class="io-bar-wrap"
                  title={`t=${bucket.timeSec.toFixed(2)}s · ${bucket.packets} pkts · ${formatBytes(bucket.bytes)}`}
                >
                  <div class="io-bar" style:height={`${Math.max(bucket.packets > 0 ? 6 : 0, pct)}%`}></div>
                </div>
              {/each}
            </div>
          </div>

          <div class="props-table">
            <div class="prop-row"><span>{t("pcap.propFormat")}</span><strong>{metadata.format.toUpperCase()} v{metadata.versionMajor}.{metadata.versionMinor} ({metadata.byteOrder}-endian)</strong></div>
            <div class="prop-row"><span>{t("pcap.propLinkType")}</span><strong>{metadata.linkTypeName} ({metadata.linkType})</strong></div>
            <div class="prop-row"><span>{t("pcap.propSnapLen")}</span><strong>{metadata.snapLen} bytes</strong></div>
            <div class="prop-row"><span>{t("pcap.propFileSize")}</span><strong>{formatBytes(metadata.fileSize)}</strong></div>
            <div class="prop-row"><span>{t("pcap.propStartTime")}</span><strong>{metadata.startTimeSec > 0 ? new Date(metadata.startTimeSec * 1000).toISOString() : "N/A"}</strong></div>
          </div>
        {:else if tab === "protocols"}
          <table class="data-table">
            <thead>
              <tr>
                <th>{t("pcap.colProtocol")}</th>
                <th>{t("pcap.statPackets")}</th>
                <th>%</th>
                <th>{t("pcap.statBytes")}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {#each stats.protocols as p (p.protocol)}
                <tr>
                  <td><strong>{p.protocol}</strong></td>
                  <td>{p.packets}</td>
                  <td class="bar-cell">
                    <div class="pct-bar"><div class="pct-fill" style:width={`${p.packetPct}%`}></div></div>
                    <span>{p.packetPct.toFixed(1)}%</span>
                  </td>
                  <td>{formatBytes(p.bytes)}</td>
                  <td>
                    <button
                      type="button"
                      class="mini-filter"
                      onclick={() => {
                        onapplyfilter(`protocol == "${p.protocol}"`);
                        onclose();
                      }}
                    >
                      {t("pcap.filterBtn")}
                    </button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else}
          <table class="data-table">
            <thead>
              <tr>
                <th>{t("pcap.convAddressA")}</th>
                <th>{t("pcap.convAddressB")}</th>
                <th>{t("pcap.statPackets")}</th>
                <th>{t("pcap.statBytes")}</th>
                <th>{t("pcap.colProtocol")}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {#each stats.conversations.slice(0, 100) as c (c.key)}
                <tr>
                  <td class="mono">{c.addressA}</td>
                  <td class="mono">{c.addressB}</td>
                  <td>{c.packets}</td>
                  <td>{formatBytes(c.bytes)}</td>
                  <td>{c.protocols.slice(0, 3).join(", ")}</td>
                  <td>
                    <button
                      type="button"
                      class="mini-filter"
                      onclick={() => {
                        onapplyfilter(`ip.addr == ${c.addressA} && ip.addr == ${c.addressB}`);
                        onclose();
                      }}
                    >
                      {t("pcap.filterBtn")}
                    </button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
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
    width: min(860px, 100%);
    max-height: 84vh;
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
    padding: 14px 16px;
    border-bottom: 1px solid var(--border);
  }

  .modal-head h3 {
    margin: 0;
    font-size: 16px;
  }

  .modal-sub {
    margin: 3px 0 0;
    font-size: 12px;
    color: var(--text-muted);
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

  .tab-bar {
    display: flex;
    gap: 4px;
    padding: 8px 16px 0;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
  }

  .tab-bar button {
    border: 1px solid transparent;
    border-bottom: none;
    background: transparent;
    color: var(--text-secondary);
    padding: 7px 14px;
    font-size: 13px;
    font-weight: 500;
    border-radius: 6px 6px 0 0;
  }

  .tab-bar button.active {
    background: var(--bg-elevated);
    border-color: var(--border);
    color: var(--primary);
    font-weight: 600;
  }

  .modal-body {
    flex: 1;
    overflow: auto;
    padding: 16px;
  }

  .stat-cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 10px;
    margin-bottom: 16px;
  }

  .stat-card {
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px;
  }

  .stat-label {
    font-size: 11px;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .stat-val {
    font-size: 20px;
    font-weight: 700;
    margin-top: 4px;
    font-family: var(--font-mono);
  }

  .io-section {
    margin-bottom: 16px;
  }

  .io-section h4 {
    margin: 0 0 8px;
    font-size: 12px;
    text-transform: uppercase;
    color: var(--text-secondary);
  }

  .io-chart {
    height: 110px;
    display: flex;
    align-items: flex-end;
    gap: 3px;
    padding: 10px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .io-bar-wrap {
    flex: 1;
    height: 100%;
    display: flex;
    align-items: flex-end;
  }

  .io-bar {
    width: 100%;
    background: var(--primary);
    border-radius: 2px 2px 0 0;
    opacity: 0.85;
    transition: opacity 0.12s;
  }

  .io-bar-wrap:hover .io-bar {
    opacity: 1;
  }

  .props-table {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .prop-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 12px;
    font-size: 13px;
    border-bottom: 1px solid var(--border);
  }

  .prop-row:last-child {
    border-bottom: none;
  }

  .prop-row span {
    color: var(--text-secondary);
  }

  .data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }

  .data-table th,
  .data-table td {
    text-align: left;
    padding: 7px 10px;
    border-bottom: 1px solid var(--border);
  }

  .data-table th {
    font-size: 11px;
    text-transform: uppercase;
    color: var(--text-muted);
    background: var(--bg-subtle);
  }

  .mono {
    font-family: var(--font-mono);
  }

  .bar-cell {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .pct-bar {
    width: 80px;
    height: 6px;
    background: var(--bg-subtle);
    border-radius: 99px;
    overflow: hidden;
  }

  .pct-fill {
    height: 100%;
    background: var(--primary);
  }

  .mini-filter {
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    color: var(--primary);
    border-radius: 4px;
    padding: 2px 8px;
    font-size: 11px;
  }

  .mini-filter:hover {
    background: var(--primary);
    color: var(--primary-text);
    border-color: var(--primary);
  }
</style>
