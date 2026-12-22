<script lang="ts">
  import { onMount } from "svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    DP_TIERS,
    HDMI_TIERS,
    USBC_TIERS,
    VIDEO_HZ_PRESETS,
    VIDEO_RES_PRESETS,
    calculateVideoBandwidth,
    createPresetVideoSpecs,
    exportVideoSpecsToCsv,
    exportVideoSpecsToJson,
    exportVideoSpecsToMarkdown,
    generateVideoSpecId,
    loadSavedVideoSpecs,
    saveVideoSpecs,
    type ChromaSubsampling,
    type InterfaceMatch,
    type TimingStandard,
    type VideoSpec,
  } from "./video-interface";

  type SortKey = "default" | "pixels" | "hz" | "bpc" | "bandwidth";

  let specs = $state<VideoSpec[]>(createPresetVideoSpecs());
  let initialized = $state(false);

  // Calculator form state
  let editingId = $state<string | null>(null);
  let formName = $state("");
  let formWidthPx = $state(3840);
  let formHeightPx = $state(2160);
  let formRefreshHz = $state(144);
  let formBpc = $state<8 | 10 | 12>(10);
  let formChroma = $state<ChromaSubsampling>("4:4:4");
  let formTiming = $state<TimingStandard>("cvt-rbv2");

  // List filter & display state
  let searchQuery = $state("");
  let sortKey = $state<SortKey>("default");
  let sortAsc = $state(true);
  let preferDsc = $state(false);
  let showRefTable = $state(false);

  let statusMsg = $state("");
  let errorMsg = $state("");
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  let liveResult = $derived(
    calculateVideoBandwidth({
      widthPx: Math.max(1, Math.round(Number(formWidthPx) || 1)),
      heightPx: Math.max(1, Math.round(Number(formHeightPx) || 1)),
      refreshHz: Math.max(1, Number(formRefreshHz) || 60),
      bpc: formBpc,
      chroma: formChroma,
      timing: formTiming,
    }),
  );

  let filteredSpecs = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = specs.filter((s) => {
      if (!q) return true;
      const hay = `${s.name} ${s.widthPx}x${s.heightPx} ${s.refreshHz}hz ${s.bpc}bit ${s.chroma}`.toLowerCase();
      return hay.includes(q);
    });

    if (sortKey !== "default") {
      list = [...list].sort((a, b) => {
        let diff = 0;
        if (sortKey === "pixels") diff = a.widthPx * a.heightPx - b.widthPx * b.heightPx;
        else if (sortKey === "hz") diff = a.refreshHz - b.refreshHz;
        else if (sortKey === "bpc") diff = a.bpc - b.bpc;
        else if (sortKey === "bandwidth") {
          diff = calculateVideoBandwidth(a).dataRateGbps - calculateVideoBandwidth(b).dataRateGbps;
        }
        return sortAsc ? diff : -diff;
      });
    }
    return list;
  });

  onMount(() => {
    specs = loadSavedVideoSpecs();
    initialized = true;
  });

  $effect(() => {
    if (!initialized) return;
    saveVideoSpecs(specs);
  });

  function flashStatus(msg: string) {
    statusMsg = msg;
    errorMsg = "";
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 2600);
  }

  function handleSave(e: Event) {
    e.preventDefault();
    const w = Math.round(Number(formWidthPx));
    const h = Math.round(Number(formHeightPx));
    const hz = Number(formRefreshHz);
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0 || !Number.isFinite(hz) || hz <= 0) {
      errorMsg = t("screen.vid.invalidInput");
      return;
    }

    const name = formName.trim() || `${w}×${h} ${hz}Hz ${formBpc}bit`;

    if (editingId) {
      specs = specs.map((s) =>
        s.id === editingId
          ? {
              ...s,
              name,
              widthPx: w,
              heightPx: h,
              refreshHz: hz,
              bpc: formBpc,
              chroma: formChroma,
              timing: formTiming,
            }
          : s,
      );
      editingId = null;
      flashStatus(t("screen.vid.updated"));
    } else {
      const next: VideoSpec = {
        id: generateVideoSpecId(),
        name,
        widthPx: w,
        heightPx: h,
        refreshHz: hz,
        bpc: formBpc,
        chroma: formChroma,
        timing: formTiming,
        isPreset: false,
      };
      specs = [next, ...specs];
      flashStatus(t("screen.vid.added"));
    }
    formName = "";
  }

  function startEdit(spec: VideoSpec) {
    editingId = spec.id;
    formName = spec.name;
    formWidthPx = spec.widthPx;
    formHeightPx = spec.heightPx;
    formRefreshHz = spec.refreshHz;
    formBpc = spec.bpc;
    formChroma = spec.chroma;
    formTiming = spec.timing;
  }

  function cancelEdit() {
    editingId = null;
    formName = "";
  }

  function deleteSpec(id: string) {
    specs = specs.filter((s) => s.id !== id);
    if (editingId === id) editingId = null;
  }

  function resetPresets() {
    if (!confirm(t("screen.vid.resetConfirm"))) return;
    specs = createPresetVideoSpecs();
    editingId = null;
    flashStatus(t("screen.vid.resetDone"));
  }

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      sortAsc = !sortAsc;
    } else {
      sortKey = key;
      sortAsc = true;
    }
  }

  function downloadFile(content: string, filename: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function primaryLabel(match: InterfaceMatch): string {
    if (match.exceedsAll) return t("screen.vid.exceeds");
    if (preferDsc && match.withDsc) return match.withDsc;
    return match.recommended;
  }

  function secondaryLabel(match: InterfaceMatch): string | null {
    if (match.exceedsAll) return null;
    if (preferDsc) {
      if (match.uncompressed && match.uncompressed !== match.withDsc) {
        return `${t("screen.vid.uncompressedPrefix")}: ${match.uncompressed}`;
      }
      return null;
    }
    if (match.withDsc && match.uncompressed && match.withDsc !== match.uncompressed) {
      return `${t("screen.vid.orDsc")}: ${match.withDsc}`;
    }
    return null;
  }

  function badgeTone(match: InterfaceMatch): "danger" | "warning" | "success" {
    if (match.exceedsAll) return "danger";
    const shown = primaryLabel(match);
    if (shown.includes("DSC")) return "warning";
    return "success";
  }

  function usbc2LaneText(note: ReturnType<typeof calculateVideoBandwidth>["usbc2LaneNote"]): string {
    return t(`screen.vid.usbc2lane.${note}`);
  }
</script>

<div class="vid-wrap">
  <!-- Interactive Bandwidth & Protocol Calculator -->
  <div class="panel">
    <div class="section-head">
      <div class="section-title">
        <Icon name="zap" size={16} />
        <h3>{editingId ? t("screen.vid.editTitle") : t("screen.vid.title")}</h3>
      </div>
      <div class="segmented">
        <button type="button" class:active={!preferDsc} onclick={() => (preferDsc = false)}>
          {t("screen.vid.modeUncompressed")}
        </button>
        <button type="button" class:active={preferDsc} onclick={() => (preferDsc = true)}>
          {t("screen.vid.modeDsc")}
        </button>
      </div>
    </div>

    <form class="vid-form" onsubmit={handleSave}>
      <div class="form-grid">
        <div class="field-group span-2">
          <label class="field-label" for="vid-name">{t("screen.vid.specName")}</label>
          <input
            id="vid-name"
            class="input"
            type="text"
            bind:value={formName}
            placeholder={t("screen.vid.namePlaceholder")}
          />
        </div>

        <div class="field-group span-2">
          <span class="field-label">{t("screen.calc.resolution")}</span>
          <div class="res-pair">
            <input
              class="input mono"
              type="number"
              min="1"
              max="32768"
              bind:value={formWidthPx}
              aria-label="Width px"
              required
            />
            <span class="sep">×</span>
            <input
              class="input mono"
              type="number"
              min="1"
              max="32768"
              bind:value={formHeightPx}
              aria-label="Height px"
              required
            />
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="vid-hz">{t("screen.vid.refreshHz")}</label>
          <input
            id="vid-hz"
            class="input mono"
            type="number"
            step="1"
            min="1"
            max="1000"
            bind:value={formRefreshHz}
            required
          />
        </div>

        <div class="field-group">
          <label class="field-label" for="vid-bpc">{t("screen.vid.bitDepth")}</label>
          <select id="vid-bpc" class="select" bind:value={formBpc}>
            <option value={8}>8-bit (24 bpp · 1670万色)</option>
            <option value={10}>10-bit (30 bpp · 10.7亿色 / HDR)</option>
            <option value={12}>12-bit (36 bpp · 专业/杜比视界)</option>
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="vid-chroma">{t("screen.vid.chroma")}</label>
          <select id="vid-chroma" class="select" bind:value={formChroma}>
            <option value="4:4:4">4:4:4 (RGB / 全色度)</option>
            <option value="4:2:2">4:2:2 (YCbCr 色度半采样)</option>
            <option value="4:2:0">4:2:0 (YCbCr 四分之一采样)</option>
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="vid-timing">{t("screen.vid.timing")}</label>
          <select id="vid-timing" class="select" bind:value={formTiming}>
            <option value="cvt-rbv2">CVT-RBv2 ({t("screen.vid.recommended")})</option>
            <option value="cvt-rb">CVT-RB v1</option>
            <option value="active">{t("screen.vid.timingActive")}</option>
          </select>
        </div>
      </div>

      <!-- Quick Resolution & Refresh Chips -->
      <div class="quick-rows">
        <div class="quick-chips">
          <span class="chips-label">{t("screen.calc.quickRes")}:</span>
          {#each VIDEO_RES_PRESETS as rp}
            <button
              type="button"
              class="chip-btn"
              class:chip-active={formWidthPx === rp.w && formHeightPx === rp.h}
              onclick={() => {
                formWidthPx = rp.w;
                formHeightPx = rp.h;
              }}
            >
              {rp.label}
            </button>
          {/each}
        </div>
        <div class="quick-chips">
          <span class="chips-label">{t("screen.vid.quickHz")}:</span>
          {#each VIDEO_HZ_PRESETS as hz}
            <button
              type="button"
              class="chip-btn mono"
              class:chip-active={formRefreshHz === hz}
              onclick={() => (formRefreshHz = hz)}
            >
              {hz}Hz
            </button>
          {/each}
        </div>
      </div>

      <!-- Live Bandwidth & Protocol Results -->
      <div class="result-grid">
        <div class="result-card result-bw">
          <div class="rc-label">{t("screen.vid.requiredBw")}</div>
          <div class="rc-value mono">{liveResult.dataRateGbps.toFixed(2)} <small>Gbps</small></div>
          <div class="rc-sub mono">
            {t("screen.vid.activeBw")}: {liveResult.activeGbps.toFixed(2)} Gbps · DSC 3:1 ≈ {liveResult.dscDataRateGbps.toFixed(2)} Gbps
          </div>
          <div class="rc-sub mono">
            Pixel Clock: {liveResult.pixelClockMHz.toFixed(1)} MHz ({liveResult.bitsPerPixel} bpp)
          </div>
        </div>

        <div class="result-card">
          <div class="rc-head">
            <span class="rc-label">HDMI</span>
            <span class="badge badge-{badgeTone(liveResult.hdmi)}">{primaryLabel(liveResult.hdmi)}</span>
          </div>
          <div class="rc-proto">{primaryLabel(liveResult.hdmi)}</div>
          {#if secondaryLabel(liveResult.hdmi)}
            <div class="rc-sub">{secondaryLabel(liveResult.hdmi)}</div>
          {:else}
            <div class="rc-sub">{t("screen.vid.directOk")}</div>
          {/if}
        </div>

        <div class="result-card">
          <div class="rc-head">
            <span class="rc-label">DisplayPort</span>
            <span class="badge badge-{badgeTone(liveResult.dp)}">{primaryLabel(liveResult.dp)}</span>
          </div>
          <div class="rc-proto">{primaryLabel(liveResult.dp)}</div>
          {#if secondaryLabel(liveResult.dp)}
            <div class="rc-sub">{secondaryLabel(liveResult.dp)}</div>
          {:else}
            <div class="rc-sub">{t("screen.vid.directOk")}</div>
          {/if}
        </div>

        <div class="result-card">
          <div class="rc-head">
            <span class="rc-label">USB-C / Thunderbolt</span>
            <span class="badge badge-{badgeTone(liveResult.usbc)}">{primaryLabel(liveResult.usbc)}</span>
          </div>
          <div class="rc-proto">{primaryLabel(liveResult.usbc)}</div>
          {#if secondaryLabel(liveResult.usbc)}
            <div class="rc-sub">{secondaryLabel(liveResult.usbc)}</div>
          {/if}
          <div class="rc-sub rc-note">{usbc2LaneText(liveResult.usbc2LaneNote)}</div>
        </div>
      </div>

      <div class="form-actions">
        <button type="submit" class="btn btn-primary">
          <Icon name={editingId ? "check" : "plus"} size={15} />
          <span>{editingId ? t("screen.calc.saveEdit") : t("screen.calc.addToList")}</span>
        </button>
        {#if editingId}
          <button type="button" class="btn" onclick={cancelEdit}>{t("common.cancel")}</button>
        {/if}
        <span class="storage-hint">
          <Icon name="save" size={13} />
          <span>{t("screen.calc.localStorageHint")}</span>
        </span>
      </div>
    </form>

    {#if statusMsg}
      <div class="alert alert-success">{statusMsg}</div>
    {/if}
    {#if errorMsg}
      <div class="alert alert-error">{errorMsg}</div>
    {/if}
  </div>

  <!-- Preset & Custom Video Specs Table -->
  <div class="panel">
    <div class="list-toolbar">
      <div class="section-title">
        <Icon name="table" size={16} />
        <h3>{t("screen.vid.listTitle")}</h3>
        <span class="badge">{filteredSpecs.length}</span>
      </div>

      <div class="list-right-controls">
        <input
          class="input search-input"
          type="search"
          bind:value={searchQuery}
          placeholder={t("screen.vid.searchPlaceholder")}
        />
        <button type="button" class="btn btn-sm" onclick={() => (showRefTable = !showRefTable)}>
          <Icon name="info" size={14} />
          <span>{showRefTable ? t("screen.vid.hideRef") : t("screen.vid.showRef")}</span>
        </button>
      </div>
    </div>

    {#if showRefTable}
      <div class="ref-grid">
        {#each [
          { title: "HDMI", tiers: HDMI_TIERS },
          { title: "DisplayPort", tiers: DP_TIERS },
          { title: "USB-C / Thunderbolt (4-Lane)", tiers: USBC_TIERS },
        ] as group}
          <div class="ref-card">
            <h4>{group.title}</h4>
            <table class="kv-table ref-table">
              <thead>
                <tr>
                  <th>{t("screen.vid.refVer")}</th>
                  <th>{t("screen.vid.refEff")}</th>
                  <th>DSC</th>
                  <th>{t("screen.vid.refTypical")}</th>
                </tr>
              </thead>
              <tbody>
                {#each group.tiers as tier}
                  <tr>
                    <td class="mono"><strong>{tier.name}</strong></td>
                    <td class="mono">{tier.effectiveGbps.toFixed(2)} G</td>
                    <td class="mono">{tier.dscMaxGbps ? `~${tier.dscMaxGbps} G` : "—"}</td>
                    <td class="ref-note">{i18n.locale === "zh-CN" ? tier.noteZh : tier.noteEn}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/each}
      </div>
    {/if}

    <div class="table-wrap">
      <table class="kv-table vid-table">
        <thead>
          <tr>
            <th>{t("screen.vid.specName")}</th>
            <th>
              <button type="button" class="sort-btn" onclick={() => handleSort("pixels")}>
                {t("screen.calc.resolution")} {sortKey === "pixels" ? (sortAsc ? "↑" : "↓") : ""}
              </button>
            </th>
            <th>
              <button type="button" class="sort-btn" onclick={() => handleSort("hz")}>
                {t("screen.vid.refreshShort")} {sortKey === "hz" ? (sortAsc ? "↑" : "↓") : ""}
              </button>
            </th>
            <th>
              <button type="button" class="sort-btn" onclick={() => handleSort("bpc")}>
                {t("screen.vid.depthChroma")} {sortKey === "bpc" ? (sortAsc ? "↑" : "↓") : ""}
              </button>
            </th>
            <th>
              <button type="button" class="sort-btn" onclick={() => handleSort("bandwidth")}>
                {t("screen.vid.bwCol")} {sortKey === "bandwidth" ? (sortAsc ? "↑" : "↓") : ""}
              </button>
            </th>
            <th>HDMI</th>
            <th>DisplayPort</th>
            <th>USB-C / Thunderbolt</th>
            <th class="col-actions">{t("screen.table.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {#each filteredSpecs as spec (spec.id)}
            {@const r = calculateVideoBandwidth(spec)}
            <tr>
              <td class="col-name">{spec.name}</td>
              <td class="mono">{spec.widthPx}×{spec.heightPx}</td>
              <td class="mono">{spec.refreshHz} Hz</td>
              <td class="mono">{spec.bpc}-bit · {spec.chroma}</td>
              <td class="mono">
                <strong>{r.dataRateGbps.toFixed(2)} Gbps</strong>
                <div class="sub-line">DSC ≈ {r.dscDataRateGbps.toFixed(1)}G</div>
              </td>
              <td>
                <span class="badge badge-{badgeTone(r.hdmi)}">{primaryLabel(r.hdmi)}</span>
                {#if secondaryLabel(r.hdmi)}
                  <div class="sub-line">{secondaryLabel(r.hdmi)}</div>
                {/if}
              </td>
              <td>
                <span class="badge badge-{badgeTone(r.dp)}">{primaryLabel(r.dp)}</span>
                {#if secondaryLabel(r.dp)}
                  <div class="sub-line">{secondaryLabel(r.dp)}</div>
                {/if}
              </td>
              <td>
                <span class="badge badge-{badgeTone(r.usbc)}">{primaryLabel(r.usbc)}</span>
                {#if secondaryLabel(r.usbc)}
                  <div class="sub-line">{secondaryLabel(r.usbc)}</div>
                {/if}
              </td>
              <td class="col-actions">
                <div class="row-btns">
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    onclick={() => startEdit(spec)}
                    title={t("screen.table.edit")}
                  >
                    <Icon name="pencil" size={14} />
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost danger-icon"
                    onclick={() => deleteSpec(spec.id)}
                    title={t("common.delete")}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </td>
            </tr>
          {:else}
            <tr>
              <td colspan="9" class="empty-cell">{t("screen.table.empty")}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    <!-- Export Bar -->
    <div class="export-bar">
      <div class="export-group">
        <CopyButton
          getText={() => exportVideoSpecsToMarkdown(filteredSpecs, i18n.locale)}
          label={t("screen.export.copyMd")}
          disabled={filteredSpecs.length === 0}
        />
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => {
            downloadFile(exportVideoSpecsToMarkdown(filteredSpecs, i18n.locale), "video-interfaces.md", "text/markdown;charset=utf-8");
            flashStatus(t("screen.calc.exportedMd"));
          }}
          disabled={filteredSpecs.length === 0}
        >
          <Icon name="download" size={14} />
          <span>Markdown (.md)</span>
        </button>

        <CopyButton
          getText={() => exportVideoSpecsToJson(filteredSpecs)}
          label={t("screen.export.copyJson")}
          disabled={filteredSpecs.length === 0}
        />
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => {
            downloadFile(exportVideoSpecsToJson(filteredSpecs), "video-interfaces.json", "application/json;charset=utf-8");
            flashStatus(t("screen.calc.exportedJson"));
          }}
          disabled={filteredSpecs.length === 0}
        >
          <Icon name="download" size={14} />
          <span>JSON</span>
        </button>

        <button
          type="button"
          class="btn btn-sm"
          onclick={() => {
            downloadFile(exportVideoSpecsToCsv(filteredSpecs), "video-interfaces.csv", "text/csv;charset=utf-8");
            flashStatus(t("screen.calc.exportedCsv"));
          }}
          disabled={filteredSpecs.length === 0}
        >
          <Icon name="download" size={14} />
          <span>CSV</span>
        </button>
      </div>

      <div class="export-group">
        <button type="button" class="btn btn-sm btn-danger" onclick={resetPresets}>
          <Icon name="refresh" size={14} />
          <span>{t("screen.calc.resetPresets")}</span>
        </button>
      </div>
    </div>
  </div>
</div>

<style>
  .vid-wrap {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
    flex-wrap: wrap;
  }

  .section-title {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .section-title h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .vid-form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .form-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(155px, 1fr));
    gap: 10px;
  }

  .span-2 {
    grid-column: span 2;
  }

  @media (max-width: 640px) {
    .span-2 {
      grid-column: span 1;
    }
  }

  .res-pair {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .res-pair .sep {
    color: var(--text-muted);
    font-weight: 600;
  }

  .quick-rows {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .quick-chips {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chips-label {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .chip-btn {
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    transition:
      border-color 0.15s,
      color 0.15s,
      background 0.15s;
  }

  .chip-btn:hover,
  .chip-btn.chip-active {
    border-color: var(--primary);
    color: var(--primary);
    background: var(--primary-soft);
  }

  .result-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(215px, 1fr));
    gap: 10px;
  }

  .result-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .result-bw {
    border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
    background: color-mix(in srgb, var(--primary) 4%, var(--bg));
  }

  .rc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .rc-label {
    font-size: 11.5px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .rc-value {
    font-size: 22px;
    font-weight: 700;
    color: var(--text);
  }

  .rc-value small {
    font-size: 13px;
    font-weight: 500;
    color: var(--text-muted);
  }

  .rc-proto {
    font-size: 15px;
    font-weight: 700;
    color: var(--text);
  }

  .rc-sub {
    font-size: 11.5px;
    color: var(--text-muted);
    line-height: 1.4;
  }

  .rc-note {
    color: var(--text-secondary);
  }

  .form-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .storage-hint {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .list-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }

  .list-right-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .search-input {
    width: 210px;
    padding: 5px 9px;
    font-size: 12.5px;
  }

  .ref-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
    gap: 10px;
    margin-bottom: 14px;
  }

  .ref-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 10px 12px;
    overflow-x: auto;
  }

  .ref-card h4 {
    margin: 0 0 8px;
    font-size: 13px;
    font-weight: 600;
  }

  .ref-table th,
  .ref-table td {
    padding: 5px 7px;
    font-size: 11.5px;
    white-space: nowrap;
  }

  .ref-note {
    color: var(--text-muted);
    white-space: normal !important;
  }

  .table-wrap {
    width: 100%;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .vid-table th,
  .vid-table td {
    white-space: nowrap;
    word-break: normal;
    vertical-align: middle;
  }

  .col-name {
    font-weight: 500;
  }

  .sub-line {
    font-size: 11px;
    color: var(--text-muted);
    margin-top: 2px;
  }

  .sort-btn {
    border: none;
    background: transparent;
    padding: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
  }

  .sort-btn:hover {
    color: var(--primary);
  }

  .row-btns {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .danger-icon:hover {
    color: var(--danger);
  }

  .empty-cell {
    text-align: center;
    padding: 28px !important;
    color: var(--text-muted);
  }

  .export-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .export-group {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
</style>
