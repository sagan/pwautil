<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { dissectPackets } from "./dissector";
  import { compileDisplayFilter } from "./filter";
  import FollowStreamModal from "./FollowStreamModal.svelte";
  import PacketBytes from "./PacketBytes.svelte";
  import { buildCaptureMetadata, exportPacketsToPcap, parseCaptureBuffer } from "./pcap-parser";
  import ProtocolTree from "./ProtocolTree.svelte";
  import { generateSamplePcap } from "./sample-pcap";
  import { computeCaptureStats } from "./stats";
  import StatsModal from "./StatsModal.svelte";
  import { followStream } from "./stream";
  import type { CaptureMetadata, FollowStreamResult, ParsedPacket } from "./types";

  type TimeMode = "relative" | "delta" | "utc";
  type SortKey = "index" | "time" | "src" | "dst" | "protocol" | "length";

  let fileInputEl = $state<HTMLInputElement | null>(null);
  let listScrollEl = $state<HTMLDivElement | null>(null);
  let workbenchEl = $state<HTMLDivElement | null>(null);
  let bottomAreaEl = $state<HTMLDivElement | null>(null);

  let isDragging = $state(false);
  let isParsing = $state(false);
  let parseError = $state("");

  let metadata = $state<CaptureMetadata | null>(null);
  let allPackets = $state<ParsedPacket[]>([]);

  // Display filter state
  let filterInput = $state("");
  let appliedFilter = $state("");
  let liveFilterCheck = $derived(compileDisplayFilter(filterInput));
  let activeCompiled = $derived(compileDisplayFilter(appliedFilter));

  // Sorting & Time display
  let timeMode = $state<TimeMode>("relative");
  let sortKey = $state<SortKey>("index");
  let sortAsc = $state(true);

  // Selection & Byte highlighting
  let selectedPacketIndex = $state<number | null>(null);
  let selectedTreeNodeId = $state<string | null>(null);
  let highlightOffset = $state(0);
  let highlightLength = $state(0);

  // Modals
  let activeStream = $state<FollowStreamResult | null>(null);
  let statsOpen = $state(false);

  // Resizable panes
  let topPanePct = $state(46);
  let leftPanePct = $state(52);

  // Virtual scroll state
  const ROW_HEIGHT = 25;
  const OVERSCAN = 14;
  let scrollTop = $state(0);
  let viewportHeight = $state(320);

  let filteredPackets = $derived.by(() => {
    const base = activeCompiled.ok ? allPackets.filter(activeCompiled.predicate) : allPackets;
    if (sortKey === "index" && sortAsc) return base;
    const copy = [...base];
    const dir = sortAsc ? 1 : -1;
    copy.sort((a, b) => {
      switch (sortKey) {
        case "index":
          return (a.index - b.index) * dir;
        case "time":
          return (a.relativeTimeSec - b.relativeTimeSec) * dir;
        case "src":
          return a.src.localeCompare(b.src) * dir;
        case "dst":
          return a.dst.localeCompare(b.dst) * dir;
        case "protocol":
          return a.protocol.localeCompare(b.protocol) * dir;
        case "length":
          return (a.origLen - b.origLen) * dir;
      }
    });
    return copy;
  });

  let selectedPacket = $derived.by(() => {
    if (selectedPacketIndex === null) return null;
    return filteredPackets.find((p) => p.index === selectedPacketIndex) ?? null;
  });

  let stats = $derived.by(() => {
    if (!statsOpen || allPackets.length === 0) return null;
    return computeCaptureStats(filteredPackets);
  });

  let virtualWindow = $derived.by(() => {
    const total = filteredPackets.length;
    const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2;
    const endIdx = Math.min(total, startIdx + visibleCount);
    return {
      totalHeight: total * ROW_HEIGHT,
      startIdx,
      endIdx,
      offsetY: startIdx * ROW_HEIGHT,
      rows: filteredPackets.slice(startIdx, endIdx),
    };
  });

  const QUICK_FILTERS = [
    { label: "All", expr: "" },
    { label: "TCP", expr: "tcp" },
    { label: "UDP", expr: "udp" },
    { label: "HTTP", expr: "http" },
    { label: "TLS", expr: "tls" },
    { label: "DNS", expr: "dns" },
    { label: "ARP", expr: "arp" },
    { label: "ICMP", expr: "icmp" },
    { label: "SYN", expr: "tcp.flags.syn == 1" },
    { label: "RST", expr: "tcp.flags.rst == 1" },
  ];

  async function loadBuffer(fileName: string, buffer: ArrayBuffer) {
    isParsing = true;
    parseError = "";
    activeStream = null;
    statsOpen = false;
    try {
      const rawCap = parseCaptureBuffer(buffer);
      const packets = dissectPackets(rawCap.records);
      metadata = buildCaptureMetadata(fileName, buffer.byteLength, rawCap);
      allPackets = packets;
      filterInput = "";
      appliedFilter = "";
      sortKey = "index";
      sortAsc = true;
      scrollTop = 0;
      if (listScrollEl) listScrollEl.scrollTop = 0;
      if (packets.length > 0) {
        selectPacket(packets[0]);
      } else {
        selectedPacketIndex = null;
        selectedTreeNodeId = null;
        highlightOffset = 0;
        highlightLength = 0;
      }
    } catch (err) {
      parseError = err instanceof Error ? err.message : String(err);
    } finally {
      isParsing = false;
    }
  }

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const file = files[0];
    const buffer = await file.arrayBuffer();
    await loadBuffer(file.name, buffer);
  }

  async function loadSample() {
    const pcapBytes = generateSamplePcap();
    const copy = new Uint8Array(pcapBytes.byteLength);
    copy.set(pcapBytes);
    await loadBuffer("sample-capture.pcap", copy.buffer);
  }

  function closeCapture() {
    metadata = null;
    allPackets = [];
    selectedPacketIndex = null;
    selectedTreeNodeId = null;
    highlightOffset = 0;
    highlightLength = 0;
    filterInput = "";
    appliedFilter = "";
    parseError = "";
    activeStream = null;
    statsOpen = false;
  }

  function selectPacket(pkt: ParsedPacket) {
    selectedPacketIndex = pkt.index;
    selectedTreeNodeId = null;
    highlightOffset = 0;
    highlightLength = 0;
  }

  function applyFilter(expr?: string) {
    const next = expr !== undefined ? expr : filterInput;
    if (expr !== undefined) filterInput = expr;
    const compiled = compileDisplayFilter(next);
    if (!compiled.ok) return;
    appliedFilter = next.trim();
    scrollTop = 0;
    if (listScrollEl) listScrollEl.scrollTop = 0;
    // Keep selection if still visible, else select first visible packet
    const stillVisible = filteredPackets.some((p) => p.index === selectedPacketIndex);
    if (!stillVisible) {
      if (filteredPackets.length > 0) selectPacket(filteredPackets[0]);
      else {
        selectedPacketIndex = null;
        selectedTreeNodeId = null;
        highlightOffset = 0;
        highlightLength = 0;
      }
    }
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      sortAsc = !sortAsc;
    } else {
      sortKey = key;
      sortAsc = true;
    }
  }

  function formatTime(pkt: ParsedPacket): string {
    if (timeMode === "relative") return pkt.relativeTimeSec.toFixed(6);
    if (timeMode === "delta") return pkt.deltaTimeSec.toFixed(6);
    if (pkt.timestampSec <= 0) return "00:00:00.000000";
    const d = new Date(pkt.timestampSec * 1000);
    const iso = d.toISOString();
    const micros = Math.floor((pkt.timestampSec % 1) * 1_000_000)
      .toString()
      .padStart(6, "0");
    return `${iso.slice(11, 19)}.${micros}`;
  }

  function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function openFollowStream() {
    if (!selectedPacket) return;
    if (selectedPacket.tcp) {
      activeStream = followStream(allPackets, "tcp", selectedPacket.tcp.streamId);
    } else if (selectedPacket.udp) {
      activeStream = followStream(allPackets, "udp", selectedPacket.udp.streamId);
    }
  }

  function handleListKeydown(e: KeyboardEvent) {
    if (filteredPackets.length === 0) return;
    const curPos = filteredPackets.findIndex((p) => p.index === selectedPacketIndex);
    let nextPos = curPos;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      nextPos = Math.min(filteredPackets.length - 1, curPos + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      nextPos = Math.max(0, curPos - 1);
    } else if (e.key === "PageDown") {
      e.preventDefault();
      nextPos = Math.min(filteredPackets.length - 1, curPos + 15);
    } else if (e.key === "PageUp") {
      e.preventDefault();
      nextPos = Math.max(0, curPos - 15);
    } else {
      return;
    }

    if (nextPos >= 0 && nextPos !== curPos) {
      selectPacket(filteredPackets[nextPos]);
      if (listScrollEl) {
        const targetTop = nextPos * ROW_HEIGHT;
        const targetBot = targetTop + ROW_HEIGHT;
        if (targetTop < listScrollEl.scrollTop) {
          listScrollEl.scrollTop = targetTop;
        } else if (targetBot > listScrollEl.scrollTop + listScrollEl.clientHeight) {
          listScrollEl.scrollTop = targetBot - listScrollEl.clientHeight;
        }
      }
    }
  }

  function startHorizontalResize(e: PointerEvent) {
    if (!workbenchEl) return;
    e.preventDefault();
    const rect = workbenchEl.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      topPanePct = Math.max(20, Math.min(78, pct));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startVerticalResize(e: PointerEvent) {
    if (!bottomAreaEl) return;
    e.preventDefault();
    const rect = bottomAreaEl.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      leftPanePct = Math.max(22, Math.min(78, pct));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function exportFiltered(kind: "pcap" | "csv" | "json") {
    if (!metadata || filteredPackets.length === 0) return;
    const baseName = metadata.fileName.replace(/\.(pcapng|pcap|cap)$/i, "");
    let blob: Blob;
    let ext: string;

    if (kind === "pcap") {
      const bytes = exportPacketsToPcap(filteredPackets, metadata.linkType);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      blob = new Blob([copy.buffer], { type: "application/vnd.tcpdump.pcap" });
      ext = "pcap";
    } else if (kind === "csv") {
      const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
      const lines = [
        "No.,Time,Source,Destination,Protocol,Length,Info",
        ...filteredPackets.map((p) =>
          [p.index, formatTime(p), p.src, p.dst, p.protocol, p.origLen, p.info].map(esc).join(","),
        ),
      ];
      blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
      ext = "csv";
    } else {
      const data = filteredPackets.map((p) => ({
        no: p.index,
        timestampSec: p.timestampSec,
        relativeTimeSec: p.relativeTimeSec,
        source: p.src,
        destination: p.dst,
        protocol: p.protocol,
        length: p.origLen,
        info: p.info,
        protocols: p.protocols,
      }));
      blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
      ext = "json";
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName}-filtered.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  $effect(() => {
    const el = listScrollEl;
    if (!el) return;
    viewportHeight = el.clientHeight || 320;
    const ro = new ResizeObserver(() => {
      viewportHeight = el.clientHeight || 320;
    });
    ro.observe(el);
    return () => ro.disconnect();
  });
</script>

<input
  bind:this={fileInputEl}
  type="file"
  accept=".pcap,.pcapng,.cap,.dmp,application/vnd.tcpdump.pcap"
  hidden
  onchange={(e) => {
    const input = e.currentTarget as HTMLInputElement;
    handleFiles(input.files);
    input.value = "";
  }}
/>

<div
  class="pcap-root"
  role="region"
  aria-label={t("tool.packet-analyzer.name")}
  ondragover={(e) => {
    e.preventDefault();
    isDragging = true;
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) isDragging = false;
  }}
  ondrop={(e) => {
    e.preventDefault();
    isDragging = false;
    handleFiles(e.dataTransfer?.files ?? null);
  }}
>
  {#if parseError}
    <div class="alert alert-error error-banner">
      <span>{parseError}</span>
      <button type="button" class="btn btn-sm" onclick={() => (parseError = "")}>{t("nav.close")}</button>
    </div>
  {/if}

  {#if !metadata}
    <!-- Empty / Welcome Dropzone -->
    <div class="panel dropzone" class:dragging={isDragging}>
      <div class="drop-icon">
        <Icon name="activity" size={38} />
      </div>
      <h2>{t("pcap.dropTitle")}</h2>
      <p class="drop-desc">{t("pcap.dropDesc")}</p>

      <div class="drop-actions">
        <button type="button" class="btn btn-primary" onclick={() => fileInputEl?.click()} disabled={isParsing}>
          <Icon name="folder-open" size={16} />
          <span>{isParsing ? t("pcap.parsing") : t("pcap.openFile")}</span>
        </button>
        <button type="button" class="btn" onclick={loadSample} disabled={isParsing}>
          <Icon name="sparkles" size={16} />
          <span>{t("pcap.loadSample")}</span>
        </button>
      </div>

      <div class="feature-pills">
        <span class="pill">.pcap / .pcapng</span>
        <span class="pill">Ethernet / IPv4 / IPv6 / ARP</span>
        <span class="pill">TCP / UDP / ICMP / DNS / HTTP / TLS / DHCP / QUIC</span>
        <span class="pill">{t("pcap.pillFilter")}</span>
        <span class="pill">{t("pcap.pillStream")}</span>
      </div>
    </div>
  {:else}
    <!-- Wireshark-like Main Workspace -->
    <div class="ws-shell" class:dragging={isDragging}>
      <!-- 1. Main Toolbar -->
      <div class="ws-toolbar">
        <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()}>
          <Icon name="folder-open" size={14} />
          <span>{t("pcap.openFile")}</span>
        </button>
        <button type="button" class="btn btn-sm" onclick={loadSample}>
          <Icon name="sparkles" size={14} />
          <span>{t("common.sample")}</span>
        </button>
        <span class="tb-sep"></span>
        <button
          type="button"
          class="btn btn-sm"
          disabled={!selectedPacket || (!selectedPacket.tcp && !selectedPacket.udp)}
          onclick={openFollowStream}
          title={t("pcap.followStreamHint")}
        >
          <Icon name="arrow-left-right" size={14} />
          <span>{t("pcap.followStream")}</span>
        </button>
        <button type="button" class="btn btn-sm" onclick={() => (statsOpen = true)}>
          <Icon name="activity" size={14} />
          <span>{t("pcap.statistics")}</span>
        </button>
        <span class="tb-sep"></span>
        <label class="time-select-wrap">
          <span class="time-label">{t("pcap.timeFormat")}</span>
          <select class="select select-xs" bind:value={timeMode}>
            <option value="relative">{t("pcap.timeRelative")}</option>
            <option value="delta">{t("pcap.timeDelta")}</option>
            <option value="utc">{t("pcap.timeUtc")}</option>
          </select>
        </label>

        <div class="toolbar-spacer"></div>

        <button type="button" class="btn btn-sm" onclick={() => exportFiltered("pcap")} title={t("pcap.exportPcap")}>
          <Icon name="download" size={14} />
          <span>PCAP</span>
        </button>
        <button type="button" class="btn btn-sm" onclick={() => exportFiltered("csv")} title={t("pcap.exportCsv")}>
          <span>CSV</span>
        </button>
        <button type="button" class="btn btn-sm" onclick={() => exportFiltered("json")} title={t("pcap.exportJson")}>
          <span>JSON</span>
        </button>
        <button type="button" class="btn btn-sm" onclick={closeCapture} title={t("pcap.closeFile")}>
          <Icon name="x" size={14} />
        </button>
      </div>

      <!-- 2. Wireshark Display Filter Bar -->
      <div class="filter-bar">
        <div
          class="filter-input-wrap"
          class:valid={filterInput.trim().length > 0 && liveFilterCheck.ok}
          class:invalid={filterInput.trim().length > 0 && !liveFilterCheck.ok}
        >
          <Icon name="search" size={14} />
          <input
            type="text"
            class="filter-input"
            bind:value={filterInput}
            placeholder={t("pcap.filterPlaceholder")}
            onkeydown={(e) => {
              if (e.key === "Enter") applyFilter();
              if (e.key === "Escape") applyFilter("");
            }}
          />
          {#if filterInput}
            <button type="button" class="filter-clear" onclick={() => applyFilter("")} aria-label={t("common.clear")}>
              <Icon name="x" size={13} />
            </button>
          {/if}
        </div>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          disabled={!liveFilterCheck.ok}
          onclick={() => applyFilter()}
        >
          {t("pcap.applyFilter")}
        </button>
        {#if !liveFilterCheck.ok}
          <span class="filter-err">{liveFilterCheck.error}</span>
        {/if}
      </div>

      <!-- Quick Filter Chips -->
      <div class="quick-chips">
        {#each QUICK_FILTERS as qf (qf.label)}
          <button
            type="button"
            class="qchip"
            class:active={appliedFilter === qf.expr}
            onclick={() => applyFilter(qf.expr)}
          >
            {qf.label}
          </button>
        {/each}
      </div>

      <!-- 3. Classic 3-Pane Resizable Wireshark Layout -->
      <div class="workbench" bind:this={workbenchEl}>
        <!-- Top Pane: Packet List -->
        <div class="pane-top" style:height={`${topPanePct}%`}>
          <div class="pkt-header-row">
            <button type="button" class="col-no" onclick={() => toggleSort("index")}>
              {t("pcap.colNo")}{#if sortKey === "index"}{sortAsc ? " ▲" : " ▼"}{/if}
            </button>
            <button type="button" class="col-time" onclick={() => toggleSort("time")}>
              {t("pcap.colTime")}{#if sortKey === "time"}{sortAsc ? " ▲" : " ▼"}{/if}
            </button>
            <button type="button" class="col-src" onclick={() => toggleSort("src")}>
              {t("pcap.colSource")}{#if sortKey === "src"}{sortAsc ? " ▲" : " ▼"}{/if}
            </button>
            <button type="button" class="col-dst" onclick={() => toggleSort("dst")}>
              {t("pcap.colDestination")}{#if sortKey === "dst"}{sortAsc ? " ▲" : " ▼"}{/if}
            </button>
            <button type="button" class="col-proto" onclick={() => toggleSort("protocol")}>
              {t("pcap.colProtocol")}{#if sortKey === "protocol"}{sortAsc ? " ▲" : " ▼"}{/if}
            </button>
            <button type="button" class="col-len" onclick={() => toggleSort("length")}>
              {t("pcap.colLength")}{#if sortKey === "length"}{sortAsc ? " ▲" : " ▼"}{/if}
            </button>
            <div class="col-info">{t("pcap.colInfo")}</div>
          </div>

          <div
            class="pkt-scroll"
            bind:this={listScrollEl}
            tabindex="0"
            role="listbox"
            aria-label={t("pcap.packetList")}
            onscroll={(e) => (scrollTop = (e.currentTarget as HTMLDivElement).scrollTop)}
            onkeydown={handleListKeydown}
          >
            {#if filteredPackets.length === 0}
              <div class="no-packets">{t("pcap.noMatchingPackets")}</div>
            {:else}
              <div class="virtual-spacer" style:height={`${virtualWindow.totalHeight}px`}>
                <div class="virtual-slice" style:transform={`translateY(${virtualWindow.offsetY}px)`}>
                  {#each virtualWindow.rows as pkt (pkt.index)}
                    <div
                      class={`pkt-row color-${pkt.colorCategory}`}
                      class:selected={selectedPacketIndex === pkt.index}
                      style:height={`${ROW_HEIGHT}px`}
                      role="option"
                      aria-selected={selectedPacketIndex === pkt.index}
                      tabindex="-1"
                      onclick={() => selectPacket(pkt)}
                      onkeydown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          selectPacket(pkt);
                        }
                      }}
                      ondblclick={() => {
                        selectPacket(pkt);
                        if (pkt.tcp || pkt.udp) openFollowStream();
                      }}
                    >
                      <span class="col-no">{pkt.index}</span>
                      <span class="col-time">{formatTime(pkt)}</span>
                      <span class="col-src" title={pkt.src}>{pkt.src}</span>
                      <span class="col-dst" title={pkt.dst}>{pkt.dst}</span>
                      <span class="col-proto">{pkt.protocol}</span>
                      <span class="col-len">{pkt.origLen}</span>
                      <span class="col-info" title={pkt.info}>{pkt.info}</span>
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        </div>

        <!-- Horizontal Resizer -->
        <div
          class="splitter-h"
          role="separator"
          aria-orientation="horizontal"
          onpointerdown={startHorizontalResize}
        ></div>

        <!-- Bottom Area: Packet Details + Packet Bytes -->
        <div class="pane-bottom" bind:this={bottomAreaEl} style:height={`calc(${100 - topPanePct}% - 5px)`}>
          <div class="pane-details" style:width={`${leftPanePct}%`}>
            <ProtocolTree
              layers={selectedPacket?.layers ?? []}
              selectedNodeId={selectedTreeNodeId}
              onselectrange={(id, offset, length) => {
                selectedTreeNodeId = id;
                highlightOffset = offset;
                highlightLength = length;
              }}
              onapplyfilter={(expr) => applyFilter(expr)}
            />
          </div>

          <div
            class="splitter-v"
            role="separator"
            aria-orientation="vertical"
            onpointerdown={startVerticalResize}
          ></div>

          <div class="pane-bytes" style:width={`calc(${100 - leftPanePct}% - 5px)`}>
            <PacketBytes
              bytes={selectedPacket?.raw ?? null}
              {highlightOffset}
              {highlightLength}
            />
          </div>
        </div>
      </div>

      <!-- 4. Wireshark Status Bar -->
      <div class="ws-statusbar">
        <span class="sb-item sb-file" title={metadata.fileName}>
          <Icon name="file" size={12} />
          {metadata.fileName} ({metadata.format.toUpperCase()}, {formatSize(metadata.fileSize)})
        </span>
        <span class="sb-sep"></span>
        <span class="sb-item">
          {t("pcap.statusPackets")}: <strong>{allPackets.length.toLocaleString()}</strong>
        </span>
        <span class="sb-item">
          {t("pcap.statusDisplayed")}: <strong>{filteredPackets.length.toLocaleString()}</strong>
          ({allPackets.length > 0 ? ((filteredPackets.length / allPackets.length) * 100).toFixed(1) : "0.0"}%)
        </span>
        {#if selectedPacket}
          <span class="sb-sep"></span>
          <span class="sb-item">
            #{selectedPacket.index} · {selectedPacket.protocol} · {selectedPacket.origLen} B
          </span>
        {/if}
        <div class="toolbar-spacer"></div>
        <span class="sb-item sb-muted">{metadata.linkTypeName} · {metadata.durationSec.toFixed(3)}s</span>
      </div>
    </div>
  {/if}
</div>

<FollowStreamModal
  stream={activeStream}
  onclose={() => (activeStream = null)}
  onfilterstream={(expr) => applyFilter(expr)}
/>

<StatsModal
  open={statsOpen}
  {metadata}
  {stats}
  onclose={() => (statsOpen = false)}
  onapplyfilter={(expr) => applyFilter(expr)}
/>

<style>
  .pcap-root {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  /* Dropzone */
  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 56px 24px;
    border: 2px dashed var(--border-strong);
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .dropzone.dragging {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .drop-icon {
    width: 68px;
    height: 68px;
    border-radius: 16px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 16px;
  }

  .dropzone h2 {
    margin: 0 0 8px;
    font-size: 19px;
  }

  .drop-desc {
    margin: 0 0 22px;
    max-width: 520px;
    color: var(--text-secondary);
    font-size: 14px;
  }

  .drop-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-bottom: 24px;
  }

  .feature-pills {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    max-width: 680px;
  }

  .pill {
    font-size: 12px;
    color: var(--text-secondary);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    padding: 3px 10px;
    border-radius: 999px;
  }

  /* Wireshark Workspace */
  .ws-shell {
    display: flex;
    flex-direction: column;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    overflow: hidden;
    box-shadow: var(--shadow-sm);
  }

  .ws-shell.dragging {
    outline: 2px dashed var(--primary);
    outline-offset: -2px;
  }

  .ws-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
  }

  .tb-sep {
    width: 1px;
    height: 20px;
    background: var(--border-strong);
    margin: 0 2px;
  }

  .time-select-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .select-xs {
    width: auto;
    padding: 3px 8px;
    font-size: 12px;
  }

  /* Display Filter Bar */
  .filter-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .filter-input-wrap {
    flex: 1;
    min-width: 240px;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 0 9px;
    height: 30px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-muted);
    transition:
      background 0.15s,
      border-color 0.15s;
  }

  .filter-input-wrap:focus-within {
    border-color: var(--primary);
  }

  /* Classic Wireshark green/red filter validation feedback */
  .filter-input-wrap.valid {
    background: rgba(22, 163, 74, 0.12);
    border-color: rgba(22, 163, 74, 0.55);
  }

  .filter-input-wrap.invalid {
    background: rgba(220, 38, 38, 0.12);
    border-color: rgba(220, 38, 38, 0.6);
  }

  .filter-input {
    flex: 1;
    border: none;
    background: transparent;
    outline: none;
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 12.5px;
  }

  .filter-clear {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 2px;
    display: inline-flex;
  }

  .filter-clear:hover {
    color: var(--text);
  }

  .filter-err {
    font-size: 12px;
    color: var(--danger);
  }

  .quick-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
  }

  .qchip {
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    border-radius: 4px;
    padding: 1px 8px;
    font-size: 11px;
    font-family: var(--font-mono);
  }

  .qchip:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .qchip.active {
    background: var(--primary);
    color: var(--primary-text);
    border-color: var(--primary);
  }

  /* 3-Pane Workbench */
  .workbench {
    display: flex;
    flex-direction: column;
    height: clamp(540px, calc(100vh - 280px), 860px);
    min-height: 460px;
  }

  .pane-top {
    display: flex;
    flex-direction: column;
    min-height: 120px;
    overflow: hidden;
  }

  .pkt-header-row {
    display: grid;
    grid-template-columns: 62px 108px 155px 155px 86px 66px minmax(220px, 1fr);
    align-items: center;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border-strong);
    font-size: 11px;
    font-weight: 700;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .pkt-header-row > button,
  .pkt-header-row > div {
    border: none;
    border-right: 1px solid var(--border);
    background: transparent;
    text-align: left;
    padding: 5px 8px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pkt-header-row > button:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .pkt-scroll {
    flex: 1;
    overflow: auto;
    outline: none;
    background: var(--bg-elevated);
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .virtual-spacer {
    position: relative;
    min-width: 852px;
  }

  .virtual-slice {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
  }

  .pkt-row {
    display: grid;
    grid-template-columns: 62px 108px 155px 155px 86px 66px minmax(220px, 1fr);
    align-items: center;
    cursor: pointer;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
    user-select: none;
  }

  .pkt-row > span {
    padding: 0 8px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .col-no,
  .col-len {
    text-align: right;
  }

  .pkt-header-row .col-no,
  .pkt-header-row .col-len {
    text-align: right;
  }

  /* Wireshark-inspired Protocol Coloring (Light Theme) */
  .color-tcp {
    background: #eef2ff;
    color: #1e1b4b;
  }
  .color-http {
    background: #dcfce7;
    color: #14532d;
  }
  .color-tls {
    background: #f3e8ff;
    color: #3b0764;
  }
  .color-dns {
    background: #e0f2fe;
    color: #0c4a6e;
  }
  .color-udp {
    background: #dbeafe;
    color: #1e3a8a;
  }
  .color-arp {
    background: #fef3c7;
    color: #78350f;
  }
  .color-icmp {
    background: #fce7f3;
    color: #831843;
  }
  .color-dhcp {
    background: #ccfbf1;
    color: #134e4a;
  }
  .color-ssh {
    background: #e0e7ff;
    color: #312e81;
  }
  .color-synfin {
    background: #e2e8f0;
    color: #1e293b;
  }
  .color-error {
    background: #fee2e2;
    color: #991b1b;
    font-weight: 600;
  }
  .color-other {
    background: var(--bg-elevated);
    color: var(--text);
  }

  /* Wireshark-inspired Protocol Coloring (Dark Theme) */
  :global([data-theme="dark"]) .color-tcp {
    background: rgba(99, 102, 241, 0.16);
    color: #e0e7ff;
  }
  :global([data-theme="dark"]) .color-http {
    background: rgba(34, 197, 94, 0.17);
    color: #bbf7d0;
  }
  :global([data-theme="dark"]) .color-tls {
    background: rgba(168, 85, 247, 0.18);
    color: #e9d5ff;
  }
  :global([data-theme="dark"]) .color-dns {
    background: rgba(14, 165, 233, 0.18);
    color: #bae6fd;
  }
  :global([data-theme="dark"]) .color-udp {
    background: rgba(59, 130, 246, 0.16);
    color: #bfdbfe;
  }
  :global([data-theme="dark"]) .color-arp {
    background: rgba(245, 158, 11, 0.18);
    color: #fde68a;
  }
  :global([data-theme="dark"]) .color-icmp {
    background: rgba(236, 72, 153, 0.18);
    color: #fbcfe8;
  }
  :global([data-theme="dark"]) .color-dhcp {
    background: rgba(20, 184, 166, 0.18);
    color: #99f6e4;
  }
  :global([data-theme="dark"]) .color-ssh {
    background: rgba(129, 140, 248, 0.18);
    color: #c7d2fe;
  }
  :global([data-theme="dark"]) .color-synfin {
    background: rgba(148, 163, 184, 0.16);
    color: #cbd5e1;
  }
  :global([data-theme="dark"]) .color-error {
    background: rgba(239, 68, 68, 0.25);
    color: #fecaca;
  }

  .pkt-row:hover {
    filter: brightness(0.96);
  }

  :global([data-theme="dark"]) .pkt-row:hover {
    filter: brightness(1.14);
  }

  .pkt-row.selected {
    background: var(--primary) !important;
    color: var(--primary-text) !important;
    filter: none !important;
  }

  .no-packets {
    padding: 40px 16px;
    text-align: center;
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 13px;
  }

  /* Splitters */
  .splitter-h {
    height: 5px;
    cursor: row-resize;
    background: var(--border);
    flex-shrink: 0;
    transition: background 0.12s;
  }

  .splitter-h:hover {
    background: var(--primary);
  }

  .pane-bottom {
    display: flex;
    min-height: 140px;
    overflow: hidden;
  }

  .pane-details,
  .pane-bytes {
    height: 100%;
    min-width: 180px;
    overflow: hidden;
  }

  .splitter-v {
    width: 5px;
    cursor: col-resize;
    background: var(--border);
    flex-shrink: 0;
    transition: background 0.12s;
  }

  .splitter-v:hover {
    background: var(--primary);
  }

  /* Status Bar */
  .ws-statusbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 5px 12px;
    background: var(--bg-subtle);
    border-top: 1px solid var(--border);
    font-size: 11.5px;
    color: var(--text-secondary);
  }

  .sb-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .sb-file {
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sb-sep {
    width: 1px;
    height: 12px;
    background: var(--border-strong);
  }

  .sb-muted {
    color: var(--text-muted);
  }

  @media (max-width: 860px) {
    .pane-bottom {
      flex-direction: column;
    }
    .pane-details,
    .pane-bytes {
      width: 100% !important;
      height: 50%;
    }
    .splitter-v {
      display: none;
    }
  }
</style>
