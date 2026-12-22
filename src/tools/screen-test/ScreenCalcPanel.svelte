<script lang="ts">
  import { onMount } from "svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import ScreenCompareCanvas from "./ScreenCompareCanvas.svelte";
  import {
    ASPECT_RATIO_PRESETS,
    PALETTE_COLORS,
    RESOLUTION_PRESETS,
    calculateScreenMetrics,
    createPresetScreens,
    exportScreensToCsv,
    exportScreensToJson,
    exportScreensToMarkdown,
    generateScreenId,
    loadSavedScreens,
    parseImportedScreens,
    saveScreens,
    type ScreenCategory,
    type ScreenSpec,
  } from "./screen-calc";

  type FilterCat = "all" | ScreenCategory;
  type SortKey = "default" | "diagonal" | "area" | "video16x9" | "ppi" | "retina";

  let screens = $state<ScreenSpec[]>(createPresetScreens());
  let initialized = $state(false);

  // Calculator / Form state
  let editingId = $state<string | null>(null);
  let formName = $state("");
  let formCategory = $state<ScreenCategory>("monitor");
  let formDiagonal = $state(27);
  let formWidthPx = $state(3840);
  let formHeightPx = $state(2160);
  let formAspectPreset = $state("auto");
  let formCustomAspectW = $state(16);
  let formCustomAspectH = $state(9);
  let formColor = $state(PALETTE_COLORS[0]);

  // List filter & sort state
  let filterCat = $state<FilterCat>("all");
  let onlyChecked = $state(false);
  let searchQuery = $state("");
  let sortKey = $state<SortKey>("default");
  let sortAsc = $state(true);
  let referenceId = $state<string | null>(null);
  let exportOnlyChecked = $state(false);

  let statusMsg = $state("");
  let errorMsg = $state("");
  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let importInput: HTMLInputElement | undefined = $state();

  const CATEGORIES: { id: FilterCat; labelKey: string }[] = [
    { id: "all", labelKey: "screen.cat.all" },
    { id: "phone", labelKey: "screen.cat.phone" },
    { id: "tablet", labelKey: "screen.cat.tablet" },
    { id: "laptop", labelKey: "screen.cat.laptop" },
    { id: "monitor", labelKey: "screen.cat.monitor" },
    { id: "tv", labelKey: "screen.cat.tv" },
    { id: "custom", labelKey: "screen.cat.custom" },
  ];

  let liveSpec = $derived<Pick<ScreenSpec, "diagonalInch" | "widthPx" | "heightPx" | "aspectW" | "aspectH">>({
    diagonalInch: Number(formDiagonal) || 1,
    widthPx: Math.max(1, Math.round(Number(formWidthPx) || 1)),
    heightPx: Math.max(1, Math.round(Number(formHeightPx) || 1)),
    ...(formAspectPreset === "custom"
      ? { aspectW: Number(formCustomAspectW) || 16, aspectH: Number(formCustomAspectH) || 9 }
      : {}),
  });

  let liveMetrics = $derived(calculateScreenMetrics(liveSpec));

  let visibleScreens = $derived(screens.filter((s) => s.visible));

  let referenceMetrics = $derived.by(() => {
    const target =
      (referenceId ? screens.find((s) => s.id === referenceId) : null) ??
      visibleScreens[0] ??
      screens[0] ??
      null;
    return target ? { id: target.id, metrics: calculateScreenMetrics(target) } : null;
  });

  let filteredScreens = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = screens.filter((s) => {
      if (filterCat !== "all" && s.category !== filterCat) return false;
      if (onlyChecked && !s.visible) return false;
      if (q) {
        const hay = `${s.name} ${s.diagonalInch} ${s.widthPx}x${s.heightPx} ${s.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortKey !== "default") {
      list = [...list].sort((a, b) => {
        const ma = calculateScreenMetrics(a);
        const mb = calculateScreenMetrics(b);
        let diff = 0;
        if (sortKey === "diagonal") diff = a.diagonalInch - b.diagonalInch;
        else if (sortKey === "area") diff = ma.areaSqCm - mb.areaSqCm;
        else if (sortKey === "video16x9") diff = ma.video16x9AreaSqCm - mb.video16x9AreaSqCm;
        else if (sortKey === "ppi") diff = ma.ppi - mb.ppi;
        else if (sortKey === "retina") diff = ma.retinaDistCm - mb.retinaDistCm;
        return sortAsc ? diff : -diff;
      });
    }
    return list;
  });

  let exportTargetScreens = $derived(exportOnlyChecked ? visibleScreens : screens);

  onMount(() => {
    screens = loadSavedScreens();
    initialized = true;
  });

  $effect(() => {
    if (!initialized) return;
    saveScreens(screens);
  });

  function flashStatus(msg: string) {
    statusMsg = msg;
    errorMsg = "";
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 2600);
  }

  function handleAspectPresetChange(value: string) {
    formAspectPreset = value;
    if (value === "auto" || value === "custom") return;
    const preset = ASPECT_RATIO_PRESETS.find((p) => p.label === value);
    if (preset && formWidthPx > 0) {
      formHeightPx = Math.max(1, Math.round((formWidthPx * preset.h) / preset.w));
    }
  }

  function applyResolutionPreset(w: number, h: number, ratioLabel: string) {
    formWidthPx = w;
    formHeightPx = h;
    formAspectPreset = ASPECT_RATIO_PRESETS.some((p) => p.label === ratioLabel) ? ratioLabel : "auto";
  }

  function fillCurrentDevice() {
    if (typeof window === "undefined") return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round((window.screen?.width || window.innerWidth) * dpr);
    const h = Math.round((window.screen?.height || window.innerHeight) * dpr);
    formWidthPx = w;
    formHeightPx = h;
    formAspectPreset = "auto";
    if (!formName.trim()) {
      formName = i18n.locale === "zh-CN" ? `当前设备 (${w}×${h})` : `Current Display (${w}×${h})`;
    }
    flashStatus(t("screen.calc.filledCurrent"));
  }

  function handleSaveSpec(e: Event) {
    e.preventDefault();
    const diag = Number(formDiagonal);
    const wPx = Math.round(Number(formWidthPx));
    const hPx = Math.round(Number(formHeightPx));
    if (!Number.isFinite(diag) || diag <= 0 || !Number.isFinite(wPx) || wPx <= 0 || !Number.isFinite(hPx) || hPx <= 0) {
      errorMsg = t("screen.calc.invalidInput");
      return;
    }

    const name = formName.trim() || `${diag}" ${wPx}×${hPx}`;
    const customAspect =
      formAspectPreset === "custom" && formCustomAspectW > 0 && formCustomAspectH > 0
        ? { aspectW: Number(formCustomAspectW), aspectH: Number(formCustomAspectH) }
        : {};

    if (editingId) {
      screens = screens.map((s) =>
        s.id === editingId
          ? {
              ...s,
              name,
              category: formCategory,
              diagonalInch: diag,
              widthPx: wPx,
              heightPx: hPx,
              aspectW: customAspect.aspectW,
              aspectH: customAspect.aspectH,
              color: formColor,
            }
          : s,
      );
      editingId = null;
      flashStatus(t("screen.calc.updated"));
    } else {
      const nextColor = PALETTE_COLORS[screens.length % PALETTE_COLORS.length];
      const newSpec: ScreenSpec = {
        id: generateScreenId(),
        name,
        category: formCategory,
        diagonalInch: diag,
        widthPx: wPx,
        heightPx: hPx,
        ...customAspect,
        visible: true,
        color: formColor || nextColor,
        isPreset: false,
      };
      screens = [newSpec, ...screens];
      formColor = PALETTE_COLORS[(screens.length + 1) % PALETTE_COLORS.length];
      flashStatus(t("screen.calc.added"));
    }
    formName = "";
  }

  function startEdit(spec: ScreenSpec) {
    editingId = spec.id;
    formName = spec.name;
    formCategory = spec.category;
    formDiagonal = spec.diagonalInch;
    formWidthPx = spec.widthPx;
    formHeightPx = spec.heightPx;
    formColor = spec.color;
    if (spec.aspectW && spec.aspectH) {
      formAspectPreset = "custom";
      formCustomAspectW = spec.aspectW;
      formCustomAspectH = spec.aspectH;
    } else {
      formAspectPreset = "auto";
    }
  }

  function cancelEdit() {
    editingId = null;
    formName = "";
  }

  function deleteSpec(id: string) {
    screens = screens.filter((s) => s.id !== id);
    if (editingId === id) editingId = null;
    if (referenceId === id) referenceId = null;
  }

  function toggleVisible(id: string) {
    screens = screens.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s));
  }

  function setFilteredVisible(visible: boolean) {
    const ids = new Set(filteredScreens.map((s) => s.id));
    screens = screens.map((s) => (ids.has(s.id) ? { ...s, visible } : s));
  }

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      sortAsc = !sortAsc;
    } else {
      sortKey = key;
      sortAsc = true;
    }
  }

  function resetPresets() {
    if (!confirm(t("screen.calc.resetConfirm"))) return;
    screens = createPresetScreens();
    editingId = null;
    referenceId = null;
    flashStatus(t("screen.calc.resetDone"));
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

  function handleExportMarkdown() {
    const md = exportScreensToMarkdown(exportTargetScreens, i18n.locale);
    downloadFile(md, "screens-comparison.md", "text/markdown;charset=utf-8");
    flashStatus(t("screen.calc.exportedMd"));
  }

  function handleExportJson() {
    const json = exportScreensToJson(exportTargetScreens);
    downloadFile(json, "screens-comparison.json", "application/json;charset=utf-8");
    flashStatus(t("screen.calc.exportedJson"));
  }

  function handleExportCsv() {
    const csv = exportScreensToCsv(exportTargetScreens);
    downloadFile(csv, "screens-comparison.csv", "text/csv;charset=utf-8");
    flashStatus(t("screen.calc.exportedCsv"));
  }

  async function handleImportFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseImportedScreens(text);
      const existingIds = new Set(screens.map((s) => s.id));
      const merged = [
        ...imported.map((item) => (existingIds.has(item.id) ? { ...item, id: generateScreenId() } : item)),
        ...screens,
      ];
      screens = merged;
      flashStatus(t("screen.calc.importedCount", { count: imported.length }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      input.value = "";
    }
  }

  function categoryLabel(cat: ScreenCategory): string {
    return t(`screen.cat.${cat}`);
  }
</script>

<div class="calc-wrap">
  <!-- Quick Calculator & Add Form -->
  <div class="panel calc-panel">
    <div class="section-head">
      <div class="section-title">
        <Icon name="calculator" size={16} />
        <h3>{editingId ? t("screen.calc.editTitle") : t("screen.calc.title")}</h3>
      </div>
      <div class="head-actions">
        <button type="button" class="btn btn-sm" onclick={fillCurrentDevice}>
          <Icon name="monitor" size={14} />
          <span>{t("screen.calc.fillCurrent")}</span>
        </button>
      </div>
    </div>

    <form class="calc-form" onsubmit={handleSaveSpec}>
      <div class="form-grid">
        <div class="field-group span-2">
          <label class="field-label" for="sc-name">{t("screen.calc.name")}</label>
          <input
            id="sc-name"
            class="input"
            type="text"
            bind:value={formName}
            placeholder={t("screen.calc.namePlaceholder")}
          />
        </div>

        <div class="field-group">
          <label class="field-label" for="sc-cat">{t("screen.calc.category")}</label>
          <select id="sc-cat" class="select" bind:value={formCategory}>
            <option value="phone">{t("screen.cat.phone")}</option>
            <option value="tablet">{t("screen.cat.tablet")}</option>
            <option value="laptop">{t("screen.cat.laptop")}</option>
            <option value="monitor">{t("screen.cat.monitor")}</option>
            <option value="tv">{t("screen.cat.tv")}</option>
            <option value="custom">{t("screen.cat.custom")}</option>
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="sc-diag">{t("screen.calc.diagonal")}</label>
          <input
            id="sc-diag"
            class="input mono"
            type="number"
            step="0.1"
            min="0.5"
            max="500"
            bind:value={formDiagonal}
            required
          />
        </div>

        <div class="field-group">
          <label class="field-label" for="sc-aspect">{t("screen.calc.aspect")}</label>
          <select
            id="sc-aspect"
            class="select"
            value={formAspectPreset}
            onchange={(e) => handleAspectPresetChange((e.currentTarget as HTMLSelectElement).value)}
          >
            <option value="auto">{t("screen.calc.aspectAuto")} ({liveMetrics.aspectLabel})</option>
            {#each ASPECT_RATIO_PRESETS as ap}
              <option value={ap.label}>{ap.label}</option>
            {/each}
            <option value="custom">{t("screen.calc.aspectCustom")}</option>
          </select>
        </div>

        {#if formAspectPreset === "custom"}
          <div class="field-group">
            <span class="field-label">{t("screen.calc.customRatio")}</span>
            <div class="res-pair">
              <input class="input mono" type="number" step="0.1" min="0.1" bind:value={formCustomAspectW} aria-label="Aspect W" />
              <span class="sep">:</span>
              <input class="input mono" type="number" step="0.1" min="0.1" bind:value={formCustomAspectH} aria-label="Aspect H" />
            </div>
          </div>
        {/if}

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
            <input type="color" class="color-input" bind:value={formColor} title={t("screen.calc.color")} />
          </div>
        </div>
      </div>

      <!-- Quick Resolution Chips -->
      <div class="quick-chips">
        <span class="chips-label">{t("screen.calc.quickRes")}:</span>
        {#each RESOLUTION_PRESETS as rp}
          <button
            type="button"
            class="chip-btn"
            onclick={() => applyResolutionPreset(rp.w, rp.h, rp.ratioLabel)}
          >
            {rp.label} <span class="mono">({rp.w}×{rp.h})</span>
          </button>
        {/each}
      </div>

      <!-- Live Calculated Results -->
      <div class="stat-grid live-stats">
        <div class="stat-card">
          <div class="stat-value mono">{liveMetrics.widthCm.toFixed(1)} × {liveMetrics.heightCm.toFixed(1)}</div>
          <div class="stat-label">
            {t("screen.calc.physicalCm")} ({liveMetrics.widthInch.toFixed(1)}" × {liveMetrics.heightInch.toFixed(1)}")
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-value mono">{liveMetrics.areaSqCm.toFixed(1)} <small>cm²</small></div>
          <div class="stat-label">{t("screen.calc.area")} ({liveMetrics.areaSqInch.toFixed(1)} in²)</div>
        </div>
        <div class="stat-card">
          <div class="stat-value mono">{liveMetrics.video16x9AreaSqCm.toFixed(1)} <small>cm²</small></div>
          <div class="stat-label">
            {t("screen.calc.video16x9Area")} ({(liveMetrics.video16x9Utilization * 100).toFixed(1)}% · ≈{liveMetrics.video16x9DiagonalInch.toFixed(1)}")
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-value mono">{liveMetrics.ppi.toFixed(1)}</div>
          <div class="stat-label">PPI · {t("screen.calc.dotPitch")} {liveMetrics.dotPitchMm.toFixed(4)} mm</div>
        </div>
        <div class="stat-card">
          <div class="stat-value mono">{liveMetrics.retinaDistCm.toFixed(1)} <small>cm</small></div>
          <div class="stat-label">{t("screen.calc.retina")} ({liveMetrics.retinaDistInch.toFixed(1)}")</div>
        </div>
        <div class="stat-card">
          <div class="stat-value mono">{liveMetrics.megapixels.toFixed(2)} <small>MP</small></div>
          <div class="stat-label">{t("screen.calc.aspect")}: {liveMetrics.aspectLabel}</div>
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

  <!-- Visual Area Comparison -->
  <ScreenCompareCanvas
    screens={visibleScreens}
    {referenceId}
    onSelectReference={(id) => (referenceId = id)}
  />

  <!-- Comparison List & Export -->
  <div class="panel list-panel">
    <div class="list-toolbar">
      <div class="cat-tabs">
        {#each CATEGORIES as cat}
          <button
            type="button"
            class="cat-tab"
            class:active={filterCat === cat.id}
            onclick={() => (filterCat = cat.id)}
          >
            {t(cat.labelKey)}
          </button>
        {/each}
      </div>

      <div class="list-right-controls">
        <input
          class="input search-input"
          type="search"
          bind:value={searchQuery}
          placeholder={t("screen.calc.searchPlaceholder")}
        />
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={onlyChecked} />
          <span>{t("screen.calc.onlyChecked")}</span>
        </label>
        <button type="button" class="btn btn-sm" onclick={() => setFilteredVisible(true)}>
          {t("screen.calc.selectAll")}
        </button>
        <button type="button" class="btn btn-sm" onclick={() => setFilteredVisible(false)}>
          {t("screen.calc.clearSelect")}
        </button>
      </div>
    </div>

    <div class="table-wrap">
      <table class="kv-table compare-table">
        <thead>
          <tr>
            <th class="col-check">{t("screen.table.viz")}</th>
            <th>{t("screen.calc.name")}</th>
            <th>{t("screen.calc.category")}</th>
            <th>
              <button type="button" class="sort-btn" onclick={() => handleSort("diagonal")}>
                {t("screen.table.size")} {sortKey === "diagonal" ? (sortAsc ? "↑" : "↓") : ""}
              </button>
            </th>
            <th>{t("screen.calc.aspect")}</th>
            <th>{t("screen.calc.resolution")}</th>
            <th>{t("screen.table.whCm")}</th>
            <th>
              <button type="button" class="sort-btn" onclick={() => handleSort("area")}>
                {t("screen.table.areaCm2")} {sortKey === "area" ? (sortAsc ? "↑" : "↓") : ""}
              </button>
            </th>
            <th>
              <button type="button" class="sort-btn" onclick={() => handleSort("video16x9")}>
                {t("screen.table.video16x9Cm2")} {sortKey === "video16x9" ? (sortAsc ? "↑" : "↓") : ""}
              </button>
            </th>
            <th>
              <button type="button" class="sort-btn" onclick={() => handleSort("ppi")}>
                PPI {sortKey === "ppi" ? (sortAsc ? "↑" : "↓") : ""}
              </button>
            </th>
            <th>
              <button type="button" class="sort-btn" onclick={() => handleSort("retina")}>
                {t("screen.table.retinaCm")} {sortKey === "retina" ? (sortAsc ? "↑" : "↓") : ""}
              </button>
            </th>
            <th>{t("screen.table.relArea")}</th>
            <th class="col-actions">{t("screen.table.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {#each filteredScreens as spec (spec.id)}
            {@const m = calculateScreenMetrics(spec)}
            {@const isRef = referenceMetrics?.id === spec.id}
            {@const relRatio = referenceMetrics ? m.areaSqCm / referenceMetrics.metrics.areaSqCm : 1}
            <tr class:row-checked={spec.visible} class:row-ref={isRef}>
              <td class="col-check">
                <input
                  type="checkbox"
                  checked={spec.visible}
                  onchange={() => toggleVisible(spec.id)}
                  aria-label={spec.name}
                />
              </td>
              <td class="col-name">
                <span class="color-dot" style:background={spec.color}></span>
                <span>{spec.name}</span>
              </td>
              <td><span class="badge">{categoryLabel(spec.category)}</span></td>
              <td class="mono">{spec.diagonalInch}"</td>
              <td class="mono">{m.aspectLabel}</td>
              <td class="mono">{spec.widthPx}×{spec.heightPx}</td>
              <td class="mono">{m.widthCm.toFixed(1)} × {m.heightCm.toFixed(1)}</td>
              <td class="mono">
                <strong>{m.areaSqCm.toFixed(1)}</strong>
                <span class="sub-val">({m.areaSqInch.toFixed(1)} in²)</span>
              </td>
              <td class="mono">
                <strong>{m.video16x9AreaSqCm.toFixed(1)}</strong>
                <span class="sub-val">({(m.video16x9Utilization * 100).toFixed(0)}%)</span>
              </td>
              <td class="mono">
                <strong>{m.ppi.toFixed(1)}</strong>
                <span class="sub-val">({m.dotPitchMm.toFixed(3)}mm)</span>
              </td>
              <td class="mono">{m.retinaDistCm.toFixed(1)} cm</td>
              <td class="mono">
                {#if isRef}
                  <span class="badge badge-primary">{t("screen.viz.baseline")}</span>
                {:else}
                  <span>{relRatio.toFixed(2)}×</span>
                {/if}
              </td>
              <td class="col-actions">
                <div class="row-btns">
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    onclick={() => (referenceId = spec.id)}
                    title={t("screen.table.setBaseline")}
                  >
                    <Icon name={isRef ? "star-filled" : "star"} size={14} />
                  </button>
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
              <td colspan="13" class="empty-cell">{t("screen.table.empty")}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    <!-- Export & Data Management Bar -->
    <div class="export-bar">
      <div class="export-group">
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={exportOnlyChecked} />
          <span>{t("screen.export.onlyChecked")} ({exportTargetScreens.length})</span>
        </label>

        <CopyButton
          getText={() => exportScreensToMarkdown(exportTargetScreens, i18n.locale)}
          label={t("screen.export.copyMd")}
          disabled={exportTargetScreens.length === 0}
        />
        <button
          type="button"
          class="btn btn-sm"
          onclick={handleExportMarkdown}
          disabled={exportTargetScreens.length === 0}
        >
          <Icon name="download" size={14} />
          <span>Markdown (.md)</span>
        </button>

        <CopyButton
          getText={() => exportScreensToJson(exportTargetScreens)}
          label={t("screen.export.copyJson")}
          disabled={exportTargetScreens.length === 0}
        />
        <button
          type="button"
          class="btn btn-sm"
          onclick={handleExportJson}
          disabled={exportTargetScreens.length === 0}
        >
          <Icon name="download" size={14} />
          <span>JSON</span>
        </button>

        <button
          type="button"
          class="btn btn-sm"
          onclick={handleExportCsv}
          disabled={exportTargetScreens.length === 0}
        >
          <Icon name="download" size={14} />
          <span>CSV</span>
        </button>
      </div>

      <div class="export-group">
        <input
          bind:this={importInput}
          type="file"
          accept=".json,application/json"
          class="hidden-file"
          onchange={handleImportFile}
        />
        <button type="button" class="btn btn-sm" onclick={() => importInput?.click()}>
          <Icon name="upload" size={14} />
          <span>{t("screen.export.importJson")}</span>
        </button>
        <button type="button" class="btn btn-sm btn-danger" onclick={resetPresets}>
          <Icon name="refresh" size={14} />
          <span>{t("screen.calc.resetPresets")}</span>
        </button>
      </div>
    </div>
  </div>
</div>

<style>
  .calc-wrap {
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

  .calc-form {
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

  .color-input {
    width: 38px;
    height: 36px;
    padding: 2px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    cursor: pointer;
    flex-shrink: 0;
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

  .chip-btn:hover {
    border-color: var(--primary);
    color: var(--primary);
    background: var(--primary-soft);
  }

  .live-stats .stat-value {
    font-size: 18px;
  }

  .live-stats small {
    font-size: 12px;
    font-weight: 500;
    color: var(--text-muted);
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

  .cat-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .cat-tab {
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    transition:
      background 0.15s,
      color 0.15s,
      border-color 0.15s;
  }

  .cat-tab:hover {
    border-color: var(--primary);
    color: var(--text);
  }

  .cat-tab.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .list-right-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .search-input {
    width: 180px;
    padding: 5px 9px;
    font-size: 12.5px;
  }

  .table-wrap {
    width: 100%;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .compare-table th,
  .compare-table td {
    white-space: nowrap;
    word-break: normal;
    vertical-align: middle;
  }

  .compare-table tr.row-checked {
    background: color-mix(in srgb, var(--primary) 4%, transparent);
  }

  .compare-table tr.row-ref {
    background: color-mix(in srgb, var(--primary) 9%, transparent);
  }

  .col-check {
    width: 44px;
    text-align: center;
  }

  .col-check input {
    accent-color: var(--primary);
    width: 15px;
    height: 15px;
    cursor: pointer;
  }

  .col-name {
    display: flex;
    align-items: center;
    gap: 7px;
    font-weight: 500;
  }

  .color-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .sub-val {
    font-size: 11px;
    color: var(--text-muted);
    margin-left: 3px;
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

  .hidden-file {
    display: none;
  }
</style>
