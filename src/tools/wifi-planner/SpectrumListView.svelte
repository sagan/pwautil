<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    BAND_WIDTHS,
    computeOccupiedRange,
    formatFreqRange,
    getAllowedChannels,
    getBandChannels,
    getChannelCenterMhz,
    isChannelDfs,
    type ChannelInfo,
    type ChannelWidth,
    type CountryRegDomain,
    type OccupiedRange,
    type WifiBand,
  } from "./wifi-data";
  import { AP_COLORS, type APConflict, type WifiAP } from "./wifi-types";

  interface Props {
    aps: WifiAP[];
    band: WifiBand;
    country: CountryRegDomain;
    ranges: Map<string, OccupiedRange>;
    conflicts: APConflict[];
    selectedApId: string | null;
    onSelectAp: (id: string) => void;
    onUpdateAp: (id: string, updater: (ap: WifiAP) => WifiAP) => void;
    onDeleteAp: (id: string) => void;
    onAddAp: () => void;
    onReorderAp: (fromIndex: number, toIndex: number) => void;
  }

  let {
    aps,
    band,
    country,
    ranges,
    conflicts,
    selectedApId,
    onSelectAp,
    onUpdateAp,
    onDeleteAp,
    onAddAp,
    onReorderAp,
  }: Props = $props();

  let dragIndex = $state<number | null>(null);
  let dropIndex = $state<number | null>(null);
  let dropPos = $state<"above" | "below">("above");

  const FREQ_24_MIN = 2400;
  const FREQ_24_MAX = 2496;
  const FREQ_24_SPAN = FREQ_24_MAX - FREQ_24_MIN;

  let bandChannels = $derived(getBandChannels(band));
  let allowedSet = $derived(getAllowedChannels(country, band));
  let validWidths = $derived(BAND_WIDTHS[band]);

  // Slot layout for 5G (with visual gap between ch 64 and ch 100) and 6G
  let slotLayout = $derived.by(() => {
    const posMap = new Map<number, number>();
    let cursor = 0;
    for (const ch of bandChannels) {
      if (band === "5g" && ch.channel === 100) {
        cursor += 0.65; // visual gap between U-NII-2A (5330 MHz) and U-NII-2C (5490 MHz)
      }
      posMap.set(ch.channel, cursor);
      cursor += 1;
    }
    return { posMap, totalUnits: cursor };
  });

  let trackMinWidth = $derived(band === "6g" ? 1240 : band === "5g" ? 700 : 560);

  // Convert a channel or occupied range to [leftPct, widthPct]
  function getChannelSlotPct(ch: ChannelInfo): { left: number; width: number } {
    if (band === "2.4g") {
      // For tick positioning on 2.4G, center at centerMhz with 5 MHz width
      const centerPct = ((ch.centerMhz - FREQ_24_MIN) / FREQ_24_SPAN) * 100;
      const wPct = (5 / FREQ_24_SPAN) * 100;
      return { left: centerPct - wPct / 2, width: wPct };
    }
    const pos = slotLayout.posMap.get(ch.channel) ?? 0;
    return {
      left: (pos / slotLayout.totalUnits) * 100,
      width: (1 / slotLayout.totalUnits) * 100,
    };
  }

  function getRangePct(range: OccupiedRange): { left: number; width: number; primaryLeft: number; primaryWidth: number } {
    if (band === "2.4g") {
      const left = ((range.startMhz - FREQ_24_MIN) / FREQ_24_SPAN) * 100;
      const width = ((range.endMhz - range.startMhz) / FREQ_24_SPAN) * 100;
      const pCenter = getChannelCenterMhz("2.4g", range.primaryChannel);
      const primaryLeft = ((pCenter - 10 - FREQ_24_MIN) / FREQ_24_SPAN) * 100;
      const primaryWidth = (20 / FREQ_24_SPAN) * 100;
      return { left, width, primaryLeft, primaryWidth };
    }

    const firstCh = range.channels[0];
    const lastCh = range.channels[range.channels.length - 1];
    const startPos = slotLayout.posMap.get(firstCh) ?? 0;
    const endPos = (slotLayout.posMap.get(lastCh) ?? startPos) + 1;
    const pPos = slotLayout.posMap.get(range.primaryChannel) ?? startPos;

    return {
      left: (startPos / slotLayout.totalUnits) * 100,
      width: ((endPos - startPos) / slotLayout.totalUnits) * 100,
      primaryLeft: (pPos / slotLayout.totalUnits) * 100,
      primaryWidth: (1 / slotLayout.totalUnits) * 100,
    };
  }

  // Unavailable frequency overlays (percentage spans)
  let unavailableSpans = $derived.by(() => {
    const spans: { left: number; width: number }[] = [];
    if (band === "2.4g") {
      const maxAllowed = country.ch24.length > 0 ? Math.max(...country.ch24) : 0;
      if (maxAllowed === 0) {
        spans.push({ left: 0, width: 100 });
      } else if (maxAllowed < 14) {
        const cutoffMhz = getChannelCenterMhz("2.4g", maxAllowed) + 10;
        const left = ((cutoffMhz - FREQ_24_MIN) / FREQ_24_SPAN) * 100;
        spans.push({ left, width: Math.max(0, 100 - left) });
      }
      return spans;
    }

    // Group contiguous disallowed slots for 5G/6G
    let startIdx: number | null = null;
    for (let i = 0; i < bandChannels.length; i++) {
      const ch = bandChannels[i];
      const dis = !allowedSet.has(ch.channel);
      if (dis && startIdx === null) {
        startIdx = i;
      } else if (!dis && startIdx !== null) {
        const sPos = slotLayout.posMap.get(bandChannels[startIdx].channel) ?? 0;
        const ePos = (slotLayout.posMap.get(bandChannels[i - 1].channel) ?? sPos) + 1;
        spans.push({
          left: (sPos / slotLayout.totalUnits) * 100,
          width: ((ePos - sPos) / slotLayout.totalUnits) * 100,
        });
        startIdx = null;
      }
    }
    if (startIdx !== null) {
      const sPos = slotLayout.posMap.get(bandChannels[startIdx].channel) ?? 0;
      const ePos = (slotLayout.posMap.get(bandChannels[bandChannels.length - 1].channel) ?? sPos) + 1;
      spans.push({
        left: (sPos / slotLayout.totalUnits) * 100,
        width: ((ePos - sPos) / slotLayout.totalUnits) * 100,
      });
    }
    return spans;
  });

  // Sub-band group headers
  let subBandGroups = $derived.by(() => {
    if (band === "2.4g") {
      return [{ label: "2.4 GHz ISM (2400–2496 MHz)", left: 0, width: 100, isDfs: false }];
    }
    const groups: { label: string; left: number; width: number; isDfs: boolean }[] = [];
    let curLabel = "";
    let startPos = 0;
    let endPos = 0;
    let anyDfs = false;

    for (const ch of bandChannels) {
      const pos = slotLayout.posMap.get(ch.channel) ?? 0;
      const chDfs = isChannelDfs(country, band, ch.channel);
      if (ch.subBand !== curLabel) {
        if (curLabel) {
          groups.push({
            label: curLabel,
            left: (startPos / slotLayout.totalUnits) * 100,
            width: ((endPos - startPos) / slotLayout.totalUnits) * 100,
            isDfs: anyDfs,
          });
        }
        curLabel = ch.subBand;
        startPos = pos;
        endPos = pos + 1;
        anyDfs = chDfs;
      } else {
        endPos = pos + 1;
        if (chDfs) anyDfs = true;
      }
    }
    if (curLabel) {
      groups.push({
        label: curLabel,
        left: (startPos / slotLayout.totalUnits) * 100,
        width: ((endPos - startPos) / slotLayout.totalUnits) * 100,
        isDfs: anyDfs,
      });
    }
    return groups;
  });

  // Conflict count per AP
  let conflictCountByAp = $derived.by(() => {
    const map = new Map<string, number>();
    for (const c of conflicts) {
      map.set(c.apAId, (map.get(c.apAId) ?? 0) + 1);
      map.set(c.apBId, (map.get(c.apBId) ?? 0) + 1);
    }
    return map;
  });

  // Aggregate spectrum occupancy slices for bottom summary bar
  let occupancySegments = $derived.by(() => {
    const activeRanges = Array.from(ranges.values());
    if (activeRanges.length === 0) return [];

    if (band === "2.4g") {
      // Sample every 1 MHz from 2400 to 2496 and merge equal counts
      const segs: { left: number; width: number; count: number }[] = [];
      let curCount = 0;
      let segStart = FREQ_24_MIN;
      for (let m = FREQ_24_MIN; m <= FREQ_24_MAX; m++) {
        const count =
          m < FREQ_24_MAX
            ? activeRanges.filter((r) => m + 0.5 >= r.startMhz && m + 0.5 <= r.endMhz).length
            : -1;
        if (count !== curCount) {
          if (curCount > 0) {
            segs.push({
              left: ((segStart - FREQ_24_MIN) / FREQ_24_SPAN) * 100,
              width: ((m - segStart) / FREQ_24_SPAN) * 100,
              count: curCount,
            });
          }
          segStart = m;
          curCount = count;
        }
      }
      return segs;
    }

    // For 5G and 6G, count per 20 MHz channel slot
    const segs: { left: number; width: number; count: number }[] = [];
    for (const ch of bandChannels) {
      const count = activeRanges.filter((r) => r.channels.includes(ch.channel)).length;
      if (count > 0) {
        const slot = getChannelSlotPct(ch);
        segs.push({ left: slot.left, width: slot.width, count });
      }
    }
    return segs;
  });

  function handleTrackClick(e: MouseEvent, ap: WifiAP) {
    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));

    let nearestCh = bandChannels[0].channel;
    let bestDist = Infinity;

    if (band === "2.4g") {
      const clickedMhz = FREQ_24_MIN + pct * FREQ_24_SPAN;
      for (const ch of bandChannels) {
        const d = Math.abs(ch.centerMhz - clickedMhz);
        if (d < bestDist) {
          bestDist = d;
          nearestCh = ch.channel;
        }
      }
    } else {
      const clickedUnit = pct * slotLayout.totalUnits;
      for (const ch of bandChannels) {
        const pos = (slotLayout.posMap.get(ch.channel) ?? 0) + 0.5;
        const d = Math.abs(pos - clickedUnit);
        if (d < bestDist) {
          bestDist = d;
          nearestCh = ch.channel;
        }
      }
    }

    onUpdateAp(ap.id, (prev) => ({
      ...prev,
      radios: {
        ...prev.radios,
        [band]: {
          ...prev.radios[band],
          enabled: true,
          channel: nearestCh,
        },
      },
    }));
  }

  function cycleColor(ap: WifiAP) {
    const idx = AP_COLORS.indexOf(ap.color);
    const nextColor = AP_COLORS[(idx + 1) % AP_COLORS.length];
    onUpdateAp(ap.id, (prev) => ({ ...prev, color: nextColor }));
  }

  function channelOptionLabel(ch: ChannelInfo): string {
    const parts = [`Ch ${ch.channel}`];
    if (!allowedSet.has(ch.channel)) {
      parts.push(`[${t("wifi.unavailableShort")}]`);
    } else if (isChannelDfs(country, band, ch.channel)) {
      parts.push(ch.isWeatherRadar ? "[DFS·TDWR]" : "[DFS]");
    } else if (ch.isPsc) {
      parts.push("[PSC]");
    }
    return parts.join(" ");
  }

  function handleDragStart(e: DragEvent, idx: number) {
    dragIndex = idx;
    dropIndex = idx;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(idx));
    }
  }

  function handleDragOver(e: DragEvent, idx: number) {
    if (dragIndex === null) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    const row = e.currentTarget as HTMLElement;
    const rect = row.getBoundingClientRect();
    dropPos = e.clientY < rect.top + rect.height / 2 ? "above" : "below";
    dropIndex = idx;
  }

  function handleDrop(e: DragEvent, idx: number) {
    if (dragIndex === null) return;
    e.preventDefault();
    const from = dragIndex;
    let to = dropPos === "below" ? idx + 1 : idx;
    if (from < to) to -= 1;
    dragIndex = null;
    dropIndex = null;
    if (from !== to && to >= 0 && to < aps.length) {
      onReorderAp(from, to);
    }
  }

  function handleDragEnd() {
    dragIndex = null;
    dropIndex = null;
  }

  function getGapPct(): { left: number; width: number } | null {
    if (band !== "5g") return null;
    const pos64 = (slotLayout.posMap.get(64) ?? 7) + 1;
    const pos100 = slotLayout.posMap.get(100) ?? 8.65;
    return {
      left: (pos64 / slotLayout.totalUnits) * 100,
      width: ((pos100 - pos64) / slotLayout.totalUnits) * 100,
    };
  }
</script>

<div class="spectrum-wrap panel">
  <div class="spectrum-scroll">
    <div class="spectrum-table" style="--track-min-w: {trackMinWidth}px">
      <!-- Header Row -->
      <div class="spec-row spec-header-row">
        <div class="ap-col ap-header-col">
          <span>{t("wifi.apListHeader")} ({aps.length})</span>
          <button type="button" class="btn btn-sm btn-primary" onclick={onAddAp}>
            <Icon name="plus" size={13} />
            <span>{t("wifi.addAp")}</span>
          </button>
        </div>

        <div class="track-col">
          <!-- Sub-band strip -->
          <div class="subband-strip">
            {#each subBandGroups as grp}
              <div
                class="subband-chip"
                class:subband-dfs={grp.isDfs}
                style="left: {grp.left}%; width: {grp.width}%"
              >
                <span class="subband-label">{grp.label}</span>
                {#if grp.isDfs}
                  <span class="dfs-pill">DFS</span>
                {/if}
              </div>
            {/each}
          </div>

          <!-- Channel ticks strip -->
          <div class="ticks-strip">
            {#each unavailableSpans as span}
              <div class="unavail-overlay" style="left: {span.left}%; width: {span.width}%"></div>
            {/each}

            {#if getGapPct()}
              {@const gap = getGapPct()!}
              <div class="band-gap" style="left: {gap.left}%; width: {gap.width}%" title="5330–5490 MHz">
                <span>⋮</span>
              </div>
            {/if}

            {#each bandChannels as ch (ch.channel)}
              {@const slot = getChannelSlotPct(ch)}
              {@const allowed = allowedSet.has(ch.channel)}
              {@const dfs = allowed && isChannelDfs(country, band, ch.channel)}
              <div
                class="ch-tick"
                class:ch-unavail={!allowed}
                class:ch-dfs={dfs}
                class:ch-psc={Boolean(ch.isPsc)}
                style="left: {slot.left}%; width: {slot.width}%"
                title="Ch {ch.channel} ({ch.centerMhz} MHz){dfs ? ' · DFS' : ''}{ch.isWeatherRadar ? ' · Weather Radar' : ''}{ch.isPsc ? ' · PSC' : ''}{!allowed ? ` · ${t('wifi.unavailable')}` : ''}"
              >
                <span class="ch-num">{ch.channel}</span>
                {#if dfs}
                  <span class="tick-dfs-dot" aria-label="DFS"></span>
                {:else if ch.isPsc}
                  <span class="tick-psc-dot" aria-label="PSC"></span>
                {/if}
              </div>
            {/each}
          </div>
        </div>
      </div>

      <!-- AP Rows -->
      {#if aps.length === 0}
        <div class="empty-aps">
          <span>{t("wifi.emptyAps")}</span>
          <button type="button" class="btn btn-sm btn-primary" onclick={onAddAp}>
            <Icon name="plus" size={14} />
            <span>{t("wifi.addAp")}</span>
          </button>
        </div>
      {:else}
        {#each aps as ap, idx (ap.id)}
          {@const radio = ap.radios[band]}
          {@const range = radio.enabled ? (ranges.get(ap.id) ?? computeOccupiedRange(country, band, radio.channel, radio.width)) : null}
          {@const bar = range ? getRangePct(range) : null}
          {@const apConflicts = conflictCountByAp.get(ap.id) ?? 0}

          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="spec-row ap-row"
            class:selected={selectedApId === ap.id}
            class:disabled-row={!radio.enabled}
            class:dragging={dragIndex === idx}
            class:drop-above={dropIndex === idx && dragIndex !== null && dragIndex !== idx && dropPos === "above"}
            class:drop-below={dropIndex === idx && dragIndex !== null && dragIndex !== idx && dropPos === "below"}
            onclick={() => onSelectAp(ap.id)}
            ondragover={(e) => handleDragOver(e, idx)}
            ondrop={(e) => handleDrop(e, idx)}
            ondragend={handleDragEnd}
          >
            <div class="ap-col ap-controls">
              <div class="ap-top-line">
                <span
                  class="drag-handle"
                  role="button"
                  tabindex="-1"
                  draggable="true"
                  title={t("wifi.dragReorder")}
                  aria-label={t("wifi.dragReorder")}
                  onclick={(e) => e.stopPropagation()}
                  ondragstart={(e) => handleDragStart(e, idx)}
                >
                  <Icon name="grip-vertical" size={13} />
                </span>

                <button
                  type="button"
                  class="color-dot"
                  style="background: {ap.color}"
                  title={t("wifi.cycleColor")}
                  onclick={(e) => {
                    e.stopPropagation();
                    cycleColor(ap);
                  }}
                ></button>

                <input
                  type="checkbox"
                  class="band-toggle"
                  checked={radio.enabled}
                  title={t("wifi.toggleBand")}
                  onclick={(e) => e.stopPropagation()}
                  onchange={(e) => {
                    const checked = (e.currentTarget as HTMLInputElement).checked;
                    onUpdateAp(ap.id, (prev) => ({
                      ...prev,
                      radios: {
                        ...prev.radios,
                        [band]: { ...prev.radios[band], enabled: checked },
                      },
                    }));
                  }}
                />

                <input
                  type="text"
                  class="ap-name-input"
                  value={ap.name}
                  aria-label={t("wifi.apName")}
                  onclick={(e) => e.stopPropagation()}
                  oninput={(e) => {
                    const val = (e.currentTarget as HTMLInputElement).value;
                    onUpdateAp(ap.id, (prev) => ({ ...prev, name: val }));
                  }}
                />

                <div class="row-order-btns">
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost order-btn"
                    disabled={idx === 0}
                    title={t("wifi.moveUp")}
                    aria-label={t("wifi.moveUp")}
                    onclick={(e) => {
                      e.stopPropagation();
                      onReorderAp(idx, idx - 1);
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost order-btn"
                    disabled={idx === aps.length - 1}
                    title={t("wifi.moveDown")}
                    aria-label={t("wifi.moveDown")}
                    onclick={(e) => {
                      e.stopPropagation();
                      onReorderAp(idx, idx + 1);
                    }}
                  >
                    ↓
                  </button>
                </div>

                <button
                  type="button"
                  class="btn btn-sm btn-ghost del-btn"
                  title={t("common.delete")}
                  aria-label={t("common.delete")}
                  onclick={(e) => {
                    e.stopPropagation();
                    onDeleteAp(ap.id);
                  }}
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>

              <div class="ap-bottom-line">
                <select
                  class="mini-select"
                  value={radio.enabled ? radio.channel : 0}
                  aria-label={t("wifi.channel")}
                  onclick={(e) => e.stopPropagation()}
                  onchange={(e) => {
                    const ch = Number((e.currentTarget as HTMLSelectElement).value);
                    onUpdateAp(ap.id, (prev) => ({
                      ...prev,
                      radios: {
                        ...prev.radios,
                        [band]:
                          ch === 0
                            ? { ...prev.radios[band], enabled: false }
                            : { ...prev.radios[band], enabled: true, channel: ch },
                      },
                    }));
                  }}
                >
                  <option value={0}>{t("wifi.channelNone")}</option>
                  {#each bandChannels as ch (ch.channel)}
                    <option value={ch.channel}>{channelOptionLabel(ch)}</option>
                  {/each}
                </select>

                <select
                  class="mini-select width-select"
                  value={radio.width}
                  disabled={!radio.enabled}
                  aria-label={t("wifi.width")}
                  onclick={(e) => e.stopPropagation()}
                  onchange={(e) => {
                    const w = Number((e.currentTarget as HTMLSelectElement).value) as ChannelWidth;
                    onUpdateAp(ap.id, (prev) => ({
                      ...prev,
                      radios: {
                        ...prev.radios,
                        [band]: { ...prev.radios[band], width: w },
                      },
                    }));
                  }}
                >
                  {#each validWidths as w (w)}
                    <option value={w}>{w} MHz</option>
                  {/each}
                </select>

                {#if range && !range.isAllowed}
                  <span class="mini-tag tag-danger" title={t("wifi.invalidChannelHint")}>!</span>
                {:else if range?.usesDfs}
                  <span class="mini-tag tag-dfs" title={t("wifi.dfsHint")}>DFS</span>
                {/if}
                {#if apConflicts > 0}
                  <span class="mini-tag tag-conflict" title={t("wifi.conflictCountHint", { count: apConflicts })}>
                    ×{apConflicts}
                  </span>
                {/if}
              </div>
            </div>

            <!-- Spectrum Track -->
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              class="track-col ap-track"
              title={t("wifi.clickTrackHint")}
              onclick={(e) => {
                e.stopPropagation();
                onSelectAp(ap.id);
                handleTrackClick(e, ap);
              }}
            >
              <!-- Grid columns & DFS tint -->
              {#each bandChannels as ch (ch.channel)}
                {@const slot = getChannelSlotPct(ch)}
                {@const allowed = allowedSet.has(ch.channel)}
                {@const dfs = allowed && isChannelDfs(country, band, ch.channel)}
                <div
                  class="track-grid-cell"
                  class:grid-dfs={dfs}
                  style="left: {slot.left}%; width: {slot.width}%"
                ></div>
              {/each}

              <!-- Unavailable gray overlay -->
              {#each unavailableSpans as span}
                <div class="unavail-overlay" style="left: {span.left}%; width: {span.width}%"></div>
              {/each}

              {#if getGapPct()}
                {@const gap = getGapPct()!}
                <div class="band-gap" style="left: {gap.left}%; width: {gap.width}%"></div>
              {/if}

              <!-- Active AP Occupied Band Bar -->
              {#if range && bar}
                <div
                  class="ap-bar"
                  class:bar-invalid={!range.isAllowed}
                  class:bar-dfs={range.isAllowed && range.usesDfs}
                  class:bar-conflict={apConflicts > 0}
                  style="left: {bar.left}%; width: {bar.width}%; --ap-color: {ap.color};"
                  title="{ap.name} · Ch {range.primaryChannel} ({range.widthMhz} MHz) · {formatFreqRange(range.startMhz, range.endMhz)}{range.usesDfs ? ' · DFS' : ''}{!range.isAllowed ? ` · ${t('wifi.unavailable')}` : ''}"
                >
                  <!-- Primary 20 MHz channel highlight inside bonded block -->
                  {#if range.widthMhz > 20}
                    <div
                      class="primary-sub-marker"
                      style="left: {((bar.primaryLeft - bar.left) / Math.max(bar.width, 0.01)) * 100}%; width: {(bar.primaryWidth / Math.max(bar.width, 0.01)) * 100}%;"
                    ></div>
                  {/if}

                  <div class="ap-bar-label">
                    <span class="bar-ch">Ch {range.primaryChannel}</span>
                    <span class="bar-w">{range.widthMhz}M</span>
                    {#if !range.isAllowed}
                      <span class="bar-badge-err">{t("wifi.unavailableShort")}</span>
                    {:else if range.usesDfs}
                      <span class="bar-badge-dfs">DFS</span>
                    {/if}
                  </div>
                </div>
              {:else}
                <div class="disabled-track-hint">{t("wifi.bandDisabled")}</div>
              {/if}
            </div>
          </div>
        {/each}
      {/if}

      <!-- Aggregate Overlap Summary Row -->
      {#if aps.length > 0}
        <div class="spec-row summary-row">
          <div class="ap-col summary-label-col">
            <span class="summary-title">{t("wifi.spectrumOccupancy")}</span>
            <span class="summary-sub">{t("wifi.overlapHighlight")}</span>
          </div>
          <div class="track-col summary-track">
            {#each unavailableSpans as span}
              <div class="unavail-overlay" style="left: {span.left}%; width: {span.width}%"></div>
            {/each}
            {#if getGapPct()}
              {@const gap = getGapPct()!}
              <div class="band-gap" style="left: {gap.left}%; width: {gap.width}%"></div>
            {/if}
            {#each occupancySegments as seg}
              <div
                class="occ-seg"
                class:occ-single={seg.count === 1}
                class:occ-overlap={seg.count === 2}
                class:occ-heavy={seg.count >= 3}
                style="left: {seg.left}%; width: {seg.width}%"
                title="{seg.count} AP"
              >
                {#if seg.count >= 2}
                  <span>{seg.count}×</span>
                {/if}
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  </div>

  <!-- Legend -->
  <div class="spectrum-legend">
    <span class="legend-item">
      <span class="legend-swatch swatch-primary"></span>
      <span>{t("wifi.legend.primary")}</span>
    </span>
    <span class="legend-item">
      <span class="legend-swatch swatch-dfs"></span>
      <span>{t("wifi.legend.dfs")}</span>
    </span>
    <span class="legend-item">
      <span class="legend-swatch swatch-unavail"></span>
      <span>{t("wifi.legend.unavailable")}</span>
    </span>
    <span class="legend-item">
      <span class="legend-swatch swatch-overlap"></span>
      <span>{t("wifi.legend.overlap")}</span>
    </span>
    {#if band === "6g"}
      <span class="legend-item">
        <span class="tick-psc-dot inline-dot"></span>
        <span>{t("wifi.legend.psc")}</span>
      </span>
    {/if}
  </div>
</div>

<style>
  .spectrum-wrap {
    padding: 0;
    overflow: hidden;
  }

  .spectrum-scroll {
    overflow-x: auto;
    width: 100%;
    container-type: inline-size;
  }

  .spectrum-table {
    display: flex;
    flex-direction: column;
    min-width: calc(var(--track-min-w) + 325px);
  }

  .spec-row {
    display: grid;
    grid-template-columns: 308px 1fr;
    border-bottom: 1px solid var(--border);
  }

  .spec-header-row {
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border-strong);
  }

  .ap-col {
    position: sticky;
    left: 0;
    z-index: 5;
    background: var(--bg-elevated);
    border-right: 1px solid var(--border-strong);
    padding: 8px 10px;
  }

  .ap-header-col {
    background: var(--bg-subtle);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .track-col {
    position: relative;
    min-height: 54px;
    user-select: none;
  }

  .subband-strip {
    position: relative;
    height: 22px;
    border-bottom: 1px solid var(--border);
  }

  .subband-chip {
    position: absolute;
    top: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-secondary);
    border-right: 1px solid var(--border);
    overflow: hidden;
    white-space: nowrap;
  }

  .subband-dfs {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .dfs-pill {
    font-size: 9px;
    font-weight: 700;
    padding: 0 4px;
    border-radius: 3px;
    background: var(--warning);
    color: #fff;
    line-height: 1.4;
  }

  .ticks-strip {
    position: relative;
    height: 30px;
  }

  .ch-tick {
    position: absolute;
    top: 0;
    bottom: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    font-size: 10px;
    font-family: var(--font-mono);
    color: var(--text-secondary);
    border-right: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  }

  .ch-tick.ch-unavail {
    color: var(--text-muted);
    opacity: 0.65;
  }

  .ch-tick.ch-dfs {
    color: var(--warning);
    font-weight: 600;
  }

  .ch-num {
    line-height: 1.1;
  }

  .tick-dfs-dot {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--warning);
    margin-top: 2px;
  }

  .tick-psc-dot {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--primary);
    margin-top: 2px;
  }

  .inline-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-top: 0;
  }

  .unavail-overlay {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 1;
    pointer-events: none;
    background: repeating-linear-gradient(
      -45deg,
      rgba(148, 163, 184, 0.22),
      rgba(148, 163, 184, 0.22) 4px,
      rgba(148, 163, 184, 0.34) 4px,
      rgba(148, 163, 184, 0.34) 8px
    );
  }

  .band-gap {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 2;
    background: var(--bg-subtle);
    border-left: 1px dashed var(--border-strong);
    border-right: 1px dashed var(--border-strong);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted);
    font-size: 11px;
    pointer-events: none;
  }

  .ap-row {
    transition: background 0.12s;
  }

  .ap-row:hover .ap-col,
  .ap-row:hover .ap-track {
    background: color-mix(in srgb, var(--primary-soft) 35%, var(--bg-elevated));
  }

  .ap-row.selected .ap-col {
    box-shadow: inset 3px 0 0 var(--primary);
    background: color-mix(in srgb, var(--primary-soft) 50%, var(--bg-elevated));
  }

  .ap-row.disabled-row {
    opacity: 0.6;
  }

  .ap-row.dragging {
    opacity: 0.45;
  }

  .ap-row.drop-above {
    box-shadow: inset 0 2px 0 var(--primary);
  }

  .ap-row.drop-below {
    box-shadow: inset 0 -2px 0 var(--primary);
  }

  .drag-handle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted);
    cursor: grab;
    padding: 2px 1px;
    border-radius: 3px;
    flex-shrink: 0;
  }

  .drag-handle:hover {
    color: var(--text);
    background: var(--bg-subtle);
  }

  .drag-handle:active {
    cursor: grabbing;
  }

  .row-order-btns {
    display: inline-flex;
    align-items: center;
    gap: 1px;
    flex-shrink: 0;
  }

  .order-btn {
    padding: 1px 4px;
    font-size: 11px;
    line-height: 1.2;
    color: var(--text-muted);
  }

  .order-btn:hover:not(:disabled) {
    color: var(--text);
  }

  .ap-controls {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .ap-top-line {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .color-dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid var(--bg-elevated);
    box-shadow: 0 0 0 1px var(--border-strong);
    flex-shrink: 0;
    padding: 0;
  }

  .band-toggle {
    accent-color: var(--primary);
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    cursor: pointer;
  }

  .ap-name-input {
    flex: 1;
    min-width: 0;
    border: 1px solid transparent;
    background: transparent;
    border-radius: 4px;
    padding: 2px 5px;
    font-weight: 600;
    font-size: 13px;
    color: var(--text);
  }

  .ap-name-input:hover,
  .ap-name-input:focus {
    border-color: var(--border-strong);
    background: var(--bg);
    outline: none;
  }

  .del-btn {
    padding: 3px 5px;
    color: var(--text-muted);
  }

  .del-btn:hover {
    color: var(--danger);
  }

  .ap-bottom-line {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .mini-select {
    flex: 1;
    min-width: 0;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    padding: 3px 5px;
    font-size: 11.5px;
    font-family: var(--font-mono);
    color: var(--text);
  }

  .width-select {
    flex: 0 0 74px;
  }

  .mini-tag {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 4px;
    line-height: 1.4;
    white-space: nowrap;
  }

  .tag-dfs {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .tag-danger {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .tag-conflict {
    background: var(--danger-soft);
    color: var(--danger);
    font-family: var(--font-mono);
  }

  .ap-track {
    cursor: crosshair;
    background: var(--bg);
  }

  .track-grid-cell {
    position: absolute;
    top: 0;
    bottom: 0;
    border-right: 1px solid color-mix(in srgb, var(--border) 50%, transparent);
    pointer-events: none;
  }

  .track-grid-cell.grid-dfs {
    background: color-mix(in srgb, var(--warning-soft) 35%, transparent);
  }

  .ap-bar {
    position: absolute;
    top: 8px;
    bottom: 8px;
    z-index: 3;
    border-radius: 6px;
    background: color-mix(in srgb, var(--ap-color) 24%, var(--bg-elevated));
    border: 2px solid var(--ap-color);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    pointer-events: none;
    transition: left 0.12s ease, width 0.12s ease;
  }

  .ap-bar.bar-dfs {
    background: repeating-linear-gradient(
      45deg,
      color-mix(in srgb, var(--ap-color) 24%, var(--bg-elevated)),
      color-mix(in srgb, var(--ap-color) 24%, var(--bg-elevated)) 6px,
      color-mix(in srgb, var(--warning) 22%, var(--bg-elevated)) 6px,
      color-mix(in srgb, var(--warning) 22%, var(--bg-elevated)) 12px
    );
  }

  .ap-bar.bar-invalid {
    border-style: dashed;
    border-color: var(--danger);
    background: var(--danger-soft);
  }

  .ap-bar.bar-conflict {
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--danger) 45%, transparent);
  }

  .primary-sub-marker {
    position: absolute;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, var(--ap-color) 32%, transparent);
    border-left: 1px solid color-mix(in srgb, var(--ap-color) 65%, transparent);
    border-right: 1px solid color-mix(in srgb, var(--ap-color) 65%, transparent);
    pointer-events: none;
  }

  .ap-bar-label {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    font-weight: 700;
    font-family: var(--font-mono);
    color: var(--text);
    background: color-mix(in srgb, var(--bg-elevated) 82%, transparent);
    padding: 1px 5px;
    border-radius: 4px;
    white-space: nowrap;
  }

  .bar-w {
    font-weight: 500;
    color: var(--text-secondary);
  }

  .bar-badge-dfs {
    font-size: 9px;
    padding: 0 3px;
    border-radius: 3px;
    background: var(--warning);
    color: #fff;
  }

  .bar-badge-err {
    font-size: 9px;
    padding: 0 3px;
    border-radius: 3px;
    background: var(--danger);
    color: #fff;
  }

  .disabled-track-hint {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    color: var(--text-muted);
    pointer-events: none;
  }

  .summary-row {
    background: var(--bg-subtle);
    border-bottom: none;
  }

  .summary-label-col {
    background: var(--bg-subtle);
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
  }

  .summary-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
  }

  .summary-sub {
    font-size: 11px;
    color: var(--text-muted);
  }

  .summary-track {
    min-height: 36px;
    background: var(--bg-subtle);
  }

  .occ-seg {
    position: absolute;
    top: 7px;
    bottom: 7px;
    z-index: 2;
    border-radius: 3px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 10px;
    font-weight: 700;
    font-family: var(--font-mono);
    color: #fff;
  }

  .occ-single {
    background: color-mix(in srgb, var(--success) 55%, transparent);
  }

  .occ-overlap {
    background: color-mix(in srgb, var(--warning) 85%, transparent);
  }

  .occ-heavy {
    background: color-mix(in srgb, var(--danger) 88%, transparent);
  }

  .empty-aps {
    padding: 36px 16px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: var(--text-muted);
  }

  .spectrum-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
    padding: 9px 14px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 12px;
    color: var(--text-secondary);
  }

  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .legend-swatch {
    width: 14px;
    height: 10px;
    border-radius: 2px;
    display: inline-block;
  }

  .swatch-primary {
    background: var(--primary-soft);
    border: 1.5px solid var(--primary);
  }

  .swatch-dfs {
    background: var(--warning-soft);
    border: 1.5px solid var(--warning);
  }

  .swatch-unavail {
    background: repeating-linear-gradient(
      -45deg,
      rgba(148, 163, 184, 0.35),
      rgba(148, 163, 184, 0.35) 3px,
      rgba(148, 163, 184, 0.6) 3px,
      rgba(148, 163, 184, 0.6) 6px
    );
    border: 1px solid var(--border-strong);
  }

  .swatch-overlap {
    background: var(--danger);
  }

  /* Mobile / narrow screens: stack AP controls above each aligned spectrum row
     so the full viewport width is available for both controls and spectrum chart */
  @media (max-width: 768px) {
    .spectrum-table {
      min-width: var(--track-min-w);
    }

    .spec-row {
      display: flex;
      flex-direction: column;
    }

    .ap-col {
      width: 100cqw;
      max-width: 100%;
      border-right: none;
      border-bottom: 1px dashed var(--border);
      padding: 7px 10px;
    }

    .ap-header-col {
      border-bottom: 1px solid var(--border-strong);
    }

    .ap-track {
      min-height: 44px;
    }

    .ap-bar {
      top: 6px;
      bottom: 6px;
    }

    .summary-label-col {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      padding: 6px 10px;
    }

    .summary-track {
      min-height: 30px;
    }
  }
</style>
