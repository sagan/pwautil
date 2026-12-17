<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import {
    generateDocId,
    getDocument,
    getLastOpenedDocId,
    getLatestDocument,
    listDocumentsByTool,
    saveDocument,
    scheduleIdle,
    setLastOpenedDocId,
    type StoredDocument,
  } from "../../lib/storage/documents";
  import { historyStore } from "../../lib/storage/history.svelte";
  import SpectrumListView from "./SpectrumListView.svelte";
  import TopologyCanvasView from "./TopologyCanvasView.svelte";
  import {
    COUNTRIES,
    QUICK_COUNTRY_CODES,
    getCountryReg,
    type WifiBand,
  } from "./wifi-data";
  import {
    analyzeConflicts,
    autoOptimizeBand,
    createDefaultAp,
    createDefaultProfile,
    generateApId,
    parseImportedProfile,
    serializeProfileExport,
    type CanvasSettings,
    type UiMode,
    type WifiAP,
    type WifiProfilePayload,
  } from "./wifi-types";

  type AutoSaveState = "idle" | "saving" | "saved" | "error";

  let fileInput: HTMLInputElement | undefined = $state();
  let countryDropdownEl: HTMLDivElement | undefined = $state();

  // Active Profile state
  let profileId = $state("");
  let profileCreatedAt = $state(Date.now());
  let profileName = $state("Default Plan");
  let countryCode = $state("CN");
  let activeBand = $state<WifiBand>("5g");
  let uiMode = $state<UiMode>("list");
  let avoidDfs = $state(false);
  let aps = $state<WifiAP[]>([]);
  let canvasSettings = $state<CanvasSettings>({
    showGrid: true,
    snapToGrid: false,
    showInterference: true,
    showRings: true,
  });

  // UI state
  let selectedApId = $state<string | null>(null);
  let savedProfiles = $state<StoredDocument<WifiProfilePayload>[]>([]);
  let saveState = $state<AutoSaveState>("idle");
  let statusMsg = $state("");
  let errorMsg = $state("");
  let countrySearch = $state("");
  let countryMenuOpen = $state(false);
  let showConflictDetails = $state(false);

  // Derived regulatory & analysis
  let country = $derived(getCountryReg(countryCode));
  let analysis = $derived(analyzeConflicts(aps, country, activeBand));
  let enabledCount = $derived(aps.filter((a) => a.radios[activeBand].enabled).length);
  let highConflicts = $derived(analysis.conflicts.filter((c) => c.severity === "high"));

  let filteredCountries = $derived.by(() => {
    const q = countrySearch.trim().toLowerCase();
    if (!q) return COUNTRIES;
    return COUNTRIES.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.nameZh.toLowerCase().includes(q) ||
        c.nameEn.toLowerCase().includes(q) ||
        c.region.toLowerCase().includes(q),
    );
  });

  // Persistence internals
  let isInitialized = false;
  let isDestroyed = false;
  let isDirty = false;
  let saveInFlight = false;
  let saveQueued = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdle: (() => void) | null = null;
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  function defaultProfileName(): string {
    return i18n.locale === "zh-CN" ? "默认 WiFi 规划方案" : "Default WiFi Plan";
  }

  function flashStatus(msg: string) {
    statusMsg = msg;
    errorMsg = "";
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 2600);
  }

  function buildPayload(): WifiProfilePayload {
    return {
      version: 1,
      country: countryCode,
      activeBand,
      uiMode,
      avoidDfs,
      aps: JSON.parse(JSON.stringify(aps)) as WifiAP[],
      canvas: { ...canvasSettings },
    };
  }

  function buildHistoryPreviews(payload: WifiProfilePayload): { inputPreview: string; outputPreview: string } {
    const reg = getCountryReg(payload.country);
    const countryLabel = i18n.locale === "zh-CN" ? `${reg.flag} ${reg.nameZh} (${reg.code})` : `${reg.flag} ${reg.nameEn} (${reg.code})`;
    const inputPreview = `${countryLabel} · ${payload.aps.length} AP`;
    const summaryParts = payload.aps.slice(0, 5).map((ap) => {
      const r5 = ap.radios["5g"];
      const r2 = ap.radios["2.4g"];
      const chStr = r5.enabled
        ? `5G:Ch${r5.channel}/${r5.width}M`
        : r2.enabled
          ? `2.4G:Ch${r2.channel}/${r2.width}M`
          : "Off";
      return `${ap.name}(${chStr})`;
    });
    if (payload.aps.length > 5) summaryParts.push(`+${payload.aps.length - 5}`);
    return {
      inputPreview,
      outputPreview: summaryParts.join(", ") || "—",
    };
  }

  async function refreshProfileList() {
    const list = await listDocumentsByTool<WifiProfilePayload>("wifi-planner");
    if (!isDestroyed) {
      savedProfiles = list;
    }
  }

  async function persistProfile(
    id: string,
    name: string,
    createdAt: number,
    payload: WifiProfilePayload,
  ): Promise<void> {
    const now = Date.now();
    const cleanName = name.trim() || defaultProfileName();
    const bytes = new TextEncoder().encode(JSON.stringify(payload)).byteLength;

    await saveDocument<WifiProfilePayload>({
      id,
      toolId: "wifi-planner",
      fileName: cleanName,
      createdAt,
      updatedAt: now,
      size: bytes,
      payload,
    });

    const { inputPreview, outputPreview } = buildHistoryPreviews(payload);
    await historyStore.upsert({
      id,
      toolId: "wifi-planner",
      timestamp: now,
      summary: cleanName,
      inputPreview,
      outputPreview,
      params: { docId: id },
    });

    setLastOpenedDocId("wifi-planner", id);
    await refreshProfileList();
  }

  function clearScheduledSave() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (cancelIdle) {
      cancelIdle();
      cancelIdle = null;
    }
  }

  async function runAutoSave(): Promise<void> {
    if (!profileId || !isInitialized) return;
    if (saveInFlight) {
      saveQueued = true;
      return;
    }
    const targetId = profileId;
    const targetName = profileName;
    const targetCreated = profileCreatedAt;
    const payload = buildPayload();

    saveInFlight = true;
    isDirty = false;
    if (!isDestroyed) saveState = "saving";

    try {
      await persistProfile(targetId, targetName, targetCreated, payload);
      if (!isDestroyed && targetId === profileId && !isDirty) {
        saveState = "saved";
      }
    } catch (err) {
      console.warn("WiFi Planner auto-save failed:", err);
      if (!isDestroyed && targetId === profileId) {
        saveState = "error";
      }
    } finally {
      saveInFlight = false;
      if (saveQueued && !isDestroyed && isInitialized) {
        saveQueued = false;
        void runAutoSave();
      }
    }
  }

  function scheduleAutoSave(delayMs = 450) {
    if (!profileId || !isInitialized || isDestroyed) return;
    isDirty = true;
    saveState = "saving";
    clearScheduledSave();
    saveTimer = setTimeout(() => {
      saveTimer = null;
      cancelIdle = scheduleIdle(() => {
        cancelIdle = null;
        void runAutoSave();
      });
    }, delayMs);
  }

  function flushAutoSaveNow() {
    clearScheduledSave();
    if (!profileId || !isInitialized || !isDirty) return;
    void runAutoSave();
  }

  function applyLoadedProfile(doc: StoredDocument<WifiProfilePayload>) {
    profileId = doc.id;
    profileCreatedAt = doc.createdAt;
    profileName = doc.fileName || defaultProfileName();
    const p = doc.payload;
    countryCode = getCountryReg(p.country || "CN").code;
    activeBand = p.activeBand || "5g";
    uiMode = p.uiMode || "list";
    avoidDfs = Boolean(p.avoidDfs);
    aps = Array.isArray(p.aps) ? p.aps : [];
    canvasSettings = {
      showGrid: p.canvas?.showGrid ?? true,
      snapToGrid: p.canvas?.snapToGrid ?? false,
      showInterference: p.canvas?.showInterference ?? true,
      showRings: p.canvas?.showRings ?? true,
    };
    selectedApId = aps[0]?.id ?? null;
    isDirty = false;
    saveState = "saved";
    setLastOpenedDocId("wifi-planner", doc.id);
    router.replaceQuery({ docId: doc.id });
  }

  async function createNewProfile(initialPayload?: WifiProfilePayload, initialName?: string, msg?: string) {
    flushAutoSaveNow();
    const id = generateDocId("wifi-planner");
    const now = Date.now();
    const payload = initialPayload ?? createDefaultProfile(i18n.locale);
    const name =
      initialName?.trim() ||
      (savedProfiles.length > 0
        ? `${defaultProfileName()} ${savedProfiles.length + 1}`
        : defaultProfileName());

    profileId = id;
    profileCreatedAt = now;
    profileName = name;
    countryCode = payload.country;
    activeBand = payload.activeBand;
    uiMode = payload.uiMode;
    avoidDfs = payload.avoidDfs;
    aps = payload.aps;
    canvasSettings = { ...payload.canvas };
    selectedApId = aps[0]?.id ?? null;
    isInitialized = true;
    isDirty = false;
    saveState = "saving";
    router.replaceQuery({ docId: id });

    try {
      await persistProfile(id, name, now, buildPayload());
      if (!isDestroyed && profileId === id) {
        saveState = "saved";
      }
      if (msg) flashStatus(msg);
    } catch {
      if (!isDestroyed && profileId === id) {
        saveState = "error";
      }
    }
  }

  async function switchProfile(targetId: string) {
    if (!targetId || targetId === profileId) return;
    flushAutoSaveNow();
    const doc = await getDocument<WifiProfilePayload>(targetId);
    if (doc && doc.toolId === "wifi-planner" && doc.payload) {
      applyLoadedProfile(doc);
      flashStatus(t("wifi.status.switched", { name: doc.fileName }));
    }
  }

  async function duplicateCurrentProfile() {
    const payload = buildPayload();
    // Generate fresh AP IDs
    payload.aps = payload.aps.map((a) => ({ ...a, id: generateApId() }));
    const copySuffix = i18n.locale === "zh-CN" ? " (副本)" : " (Copy)";
    await createNewProfile(payload, `${profileName}${copySuffix}`, t("wifi.status.duplicated"));
  }

  function handleExportJson() {
    const json = serializeProfileExport(profileName, buildPayload());
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = (profileName || "wifi-plan").replace(/[\\/:*?"<>|]/g, "_");
    a.href = url;
    a.download = `${safeName}.wifi-plan.json`;
    a.click();
    URL.revokeObjectURL(url);
    flashStatus(t("wifi.status.exported"));
  }

  async function handleImportFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedProfile(text);
      if (!parsed) {
        errorMsg = t("wifi.error.invalidJson");
        return;
      }
      const fallbackName = file.name.replace(/\.wifi-plan\.json$/i, "").replace(/\.json$/i, "");
      await createNewProfile(
        parsed.profile,
        parsed.name !== "Imported Plan" ? parsed.name : fallbackName || parsed.name,
        t("wifi.status.imported"),
      );
    } catch {
      errorMsg = t("wifi.error.invalidJson");
    }
  }

  // AP mutation helpers
  function handleUpdateAp(id: string, updater: (ap: WifiAP) => WifiAP) {
    aps = aps.map((a) => (a.id === id ? updater(a) : a));
    scheduleAutoSave();
  }

  function handleDeleteAp(id: string) {
    aps = aps.filter((a) => a.id !== id);
    if (selectedApId === id) {
      selectedApId = aps[0]?.id ?? null;
    }
    scheduleAutoSave();
  }

  function handleAddAp() {
    const next = createDefaultAp(aps.length, country, i18n.locale);
    aps = [...aps, next];
    selectedApId = next.id;
    scheduleAutoSave();
  }

  function handleAddApAt(x: number, y: number) {
    const next = createDefaultAp(aps.length, country, i18n.locale, { x, y });
    aps = [...aps, next];
    selectedApId = next.id;
    scheduleAutoSave();
  }

  function handleReorderAp(fromIndex: number, toIndex: number) {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= aps.length ||
      toIndex >= aps.length
    ) {
      return;
    }
    const next = [...aps];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    aps = next;
    scheduleAutoSave();
  }

  function handleAutoOptimize() {
    aps = autoOptimizeBand(aps, country, activeBand, avoidDfs);
    scheduleAutoSave();
    flashStatus(t("wifi.status.optimized", { band: activeBand.toUpperCase() }));
  }

  function handleSelectCountry(code: string) {
    countryCode = code;
    countryMenuOpen = false;
    countrySearch = "";
    scheduleAutoSave();
  }

  function handleUpdateCanvasSettings(patch: Partial<CanvasSettings>) {
    canvasSettings = { ...canvasSettings, ...patch };
    scheduleAutoSave();
  }

  function handleWindowClick(e: MouseEvent) {
    if (countryMenuOpen && countryDropdownEl && !countryDropdownEl.contains(e.target as Node)) {
      countryMenuOpen = false;
    }
  }

  async function initProfile() {
    try {
      const queryDocId = router.getQueryParams().get("docId");
      let stored = queryDocId ? await getDocument<WifiProfilePayload>(queryDocId) : null;
      if (!stored) {
        const lastId = getLastOpenedDocId("wifi-planner");
        if (lastId) stored = await getDocument<WifiProfilePayload>(lastId);
      }
      if (!stored) {
        stored = await getLatestDocument<WifiProfilePayload>("wifi-planner");
      }

      if (isDestroyed) return;

      if (stored && stored.toolId === "wifi-planner" && stored.payload && Array.isArray(stored.payload.aps)) {
        applyLoadedProfile(stored);
        isInitialized = true;
        await refreshProfileList();
      } else {
        await refreshProfileList();
        await createNewProfile(createDefaultProfile(i18n.locale), defaultProfileName());
      }
    } catch {
      if (!isDestroyed) {
        await createNewProfile(createDefaultProfile(i18n.locale), defaultProfileName());
      }
    }
  }

  onMount(() => {
    void initProfile();
  });

  onDestroy(() => {
    flushAutoSaveNow();
    isDestroyed = true;
    clearScheduledSave();
    if (statusTimer) clearTimeout(statusTimer);
  });
</script>

<svelte:window onclick={handleWindowClick} />

<div class="wifi-tool">
  <!-- Top Profile & IO Bar -->
  <div class="panel profile-bar">
    <div class="profile-left">
      <div class="profile-name-wrap">
        <Icon name="wifi" size={16} class="brand-icon" />
        <input
          type="text"
          class="input profile-name-input"
          value={profileName}
          placeholder={t("wifi.profileNamePlaceholder")}
          aria-label={t("wifi.profileName")}
          oninput={(e) => {
            profileName = (e.currentTarget as HTMLInputElement).value;
            scheduleAutoSave();
          }}
        />
      </div>

      {#if savedProfiles.length > 1}
        <select
          class="select profile-switcher"
          value={profileId}
          aria-label={t("wifi.switchProfile")}
          onchange={(e) => switchProfile((e.currentTarget as HTMLSelectElement).value)}
        >
          {#each savedProfiles as doc (doc.id)}
            <option value={doc.id}>{doc.fileName} ({doc.payload?.aps?.length ?? 0} AP)</option>
          {/each}
        </select>
      {/if}

      <span class="save-badge" class:saving={saveState === "saving"} class:error={saveState === "error"}>
        {#if saveState === "saving"}
          {t("wifi.saveState.saving")}
        {:else if saveState === "error"}
          {t("wifi.saveState.error")}
        {:else if saveState === "saved"}
          <Icon name="check" size={12} />
          <span>{t("wifi.saveState.saved")}</span>
        {/if}
      </span>
    </div>

    <div class="profile-actions">
      <button type="button" class="btn btn-sm" onclick={() => createNewProfile()}>
        <Icon name="file-plus" size={14} />
        <span>{t("wifi.newProfile")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={duplicateCurrentProfile}>
        <Icon name="copy" size={14} />
        <span>{t("wifi.duplicateProfile")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={() => fileInput?.click()}>
        <Icon name="upload" size={14} />
        <span>{t("wifi.importJson")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={handleExportJson}>
        <Icon name="download" size={14} />
        <span>{t("wifi.exportJson")}</span>
      </button>
      <input
        bind:this={fileInput}
        type="file"
        accept=".json,application/json"
        class="sr-only"
        onchange={handleImportFile}
      />
    </div>
  </div>

  <!-- Country & Controls Bar -->
  <div class="panel controls-bar">
    <!-- Country Row -->
    <div class="control-row">
      <div class="control-group country-group">
        <span class="control-label">{t("wifi.country")}:</span>
        <div class="quick-countries">
          {#each QUICK_COUNTRY_CODES as code}
            {@const c = getCountryReg(code)}
            <button
              type="button"
              class="btn btn-sm country-pill"
              class:btn-primary={countryCode === code}
              onclick={() => handleSelectCountry(code)}
            >
              <span>{c.flag}</span>
              <span>{i18n.locale === "zh-CN" ? c.nameZh : c.nameEn}</span>
            </button>
          {/each}
        </div>

        <!-- Searchable Country Picker -->
        <div class="country-picker" bind:this={countryDropdownEl}>
          <button
            type="button"
            class="btn btn-sm country-select-btn"
            onclick={() => (countryMenuOpen = !countryMenuOpen)}
          >
            <span>{country.flag}</span>
            <span>{i18n.locale === "zh-CN" ? country.nameZh : country.nameEn} ({country.code})</span>
            <Icon name="chevron-down" size={13} />
          </button>

          {#if countryMenuOpen}
            <div class="country-popover">
              <div class="country-search-box">
                <Icon name="search" size={14} />
                <input
                  type="text"
                  class="country-search-input"
                  bind:value={countrySearch}
                  placeholder={t("wifi.countrySearchPlaceholder")}
                />
              </div>
              <div class="country-list">
                {#each filteredCountries as c (c.code)}
                  <button
                    type="button"
                    class="country-option"
                    class:active={c.code === countryCode}
                    onclick={() => handleSelectCountry(c.code)}
                  >
                    <span class="opt-flag">{c.flag}</span>
                    <span class="opt-name">{i18n.locale === "zh-CN" ? c.nameZh : c.nameEn}</span>
                    <span class="opt-meta mono">{c.code} · {c.region}</span>
                  </button>
                {:else}
                  <div class="country-empty">{t("nav.noResults")}</div>
                {/each}
              </div>
            </div>
          {/if}
        </div>
      </div>

      {#if country.noteZh || country.noteEn}
        <div class="reg-note">
          <Icon name="info" size={13} />
          <span>{i18n.locale === "zh-CN" ? country.noteZh : country.noteEn}</span>
        </div>
      {/if}
    </div>

    <!-- Band + UI Mode + Auto-Optimize Row -->
    <div class="control-row">
      <div class="control-group">
        <span class="control-label">{t("wifi.band")}:</span>
        <div class="segmented">
          <button
            type="button"
            class:active={activeBand === "2.4g"}
            onclick={() => {
              activeBand = "2.4g";
              scheduleAutoSave();
            }}
          >
            2.4 GHz
          </button>
          <button
            type="button"
            class:active={activeBand === "5g"}
            onclick={() => {
              activeBand = "5g";
              scheduleAutoSave();
            }}
          >
            5 GHz
          </button>
          <button
            type="button"
            class:active={activeBand === "6g"}
            onclick={() => {
              activeBand = "6g";
              scheduleAutoSave();
            }}
          >
            6 GHz
            {#if country.ch6.length === 0}
              <span class="unavail-dot" title={t("wifi.bandUnavailableInCountry")}></span>
            {/if}
          </button>
        </div>
      </div>

      <div class="control-group">
        <span class="control-label">{t("wifi.viewMode")}:</span>
        <div class="segmented">
          <button
            type="button"
            class:active={uiMode === "list"}
            onclick={() => {
              uiMode = "list";
              scheduleAutoSave();
            }}
          >
            {t("wifi.mode.list")}
          </button>
          <button
            type="button"
            class:active={uiMode === "canvas"}
            onclick={() => {
              uiMode = "canvas";
              scheduleAutoSave();
            }}
          >
            {t("wifi.mode.canvas")}
          </button>
          <button
            type="button"
            class:active={uiMode === "split"}
            onclick={() => {
              uiMode = "split";
              scheduleAutoSave();
            }}
          >
            {t("wifi.mode.split")}
          </button>
        </div>
      </div>

      <div class="toolbar-spacer"></div>

      <div class="control-group">
        {#if activeBand === "5g"}
          <label class="checkbox-label">
            <input
              type="checkbox"
              checked={avoidDfs}
              onchange={(e) => {
                avoidDfs = (e.currentTarget as HTMLInputElement).checked;
                scheduleAutoSave();
              }}
            />
            <span>{t("wifi.avoidDfs")}</span>
          </label>
        {/if}

        <button
          type="button"
          class="btn btn-sm btn-primary"
          disabled={enabledCount === 0 || (activeBand === "6g" && country.ch6.length === 0)}
          onclick={handleAutoOptimize}
        >
          <Icon name="sparkles" size={14} />
          <span>{t("wifi.autoOptimize")}</span>
        </button>
      </div>
    </div>

    <!-- Diagnostics Strip -->
    <div class="diag-strip">
      <span class="badge">
        {t("wifi.diag.activeAps", { active: enabledCount, total: aps.length })}
      </span>

      {#if analysis.conflicts.length === 0}
        <span class="badge badge-success">
          <Icon name="check" size={12} />
          <span>{t("wifi.diag.noConflicts")}</span>
        </span>
      {:else}
        <button
          type="button"
          class="badge badge-btn"
          class:badge-danger={highConflicts.length > 0}
          class:badge-warning={highConflicts.length === 0}
          onclick={() => (showConflictDetails = !showConflictDetails)}
        >
          <Icon name="alert-triangle" size={12} />
          <span>
            {t("wifi.diag.conflicts", {
              count: analysis.conflicts.length,
              spatial: highConflicts.length,
            })}
          </span>
          <Icon name="chevron-down" size={12} />
        </button>
      {/if}

      {#if analysis.dfsApIds.size > 0}
        <span class="badge badge-warning">
          {t("wifi.diag.dfsCount", { count: analysis.dfsApIds.size })}
        </span>
      {/if}

      {#if analysis.invalidApIds.size > 0}
        <span class="badge badge-danger">
          <Icon name="alert-triangle" size={12} />
          <span>{t("wifi.diag.invalidCount", { count: analysis.invalidApIds.size })}</span>
        </span>
      {/if}

      {#if statusMsg}
        <span class="status-toast">{statusMsg}</span>
      {/if}
      {#if errorMsg}
        <span class="error-toast">{errorMsg}</span>
      {/if}
    </div>

    {#if showConflictDetails && analysis.conflicts.length > 0}
      <div class="conflict-list">
        {#each analysis.conflicts as c}
          <div class="conflict-item" class:high={c.severity === "high"}>
            <span class="conflict-pair">
              <strong>{c.apAName}</strong> ↔ <strong>{c.apBName}</strong>
            </span>
            <span class="mono conflict-mhz">{t("wifi.diag.overlapMhz", { mhz: c.overlapMhz })}</span>
            {#if c.spatialOverlap}
              <span class="badge badge-danger">{t("wifi.diag.spatialOverlap", { dist: c.distanceM })}</span>
            {:else}
              <span class="badge badge-warning">{t("wifi.diag.spectralOnly", { dist: c.distanceM })}</span>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </div>

  <!-- Main Workspace Views -->
  {#if uiMode === "list"}
    <SpectrumListView
      {aps}
      band={activeBand}
      {country}
      ranges={analysis.ranges}
      conflicts={analysis.conflicts}
      {selectedApId}
      onSelectAp={(id) => (selectedApId = id)}
      onUpdateAp={handleUpdateAp}
      onDeleteAp={handleDeleteAp}
      onAddAp={handleAddAp}
      onReorderAp={handleReorderAp}
    />
  {:else if uiMode === "canvas"}
    <TopologyCanvasView
      {aps}
      band={activeBand}
      {country}
      ranges={analysis.ranges}
      conflicts={analysis.conflicts}
      {selectedApId}
      {canvasSettings}
      onSelectAp={(id) => (selectedApId = id)}
      onUpdateAp={handleUpdateAp}
      onDeleteAp={handleDeleteAp}
      onAddApAt={handleAddApAt}
      onUpdateCanvasSettings={handleUpdateCanvasSettings}
    />
  {:else}
    <div class="split-views">
      <TopologyCanvasView
        {aps}
        band={activeBand}
        {country}
        ranges={analysis.ranges}
        conflicts={analysis.conflicts}
        {selectedApId}
        {canvasSettings}
        compact={true}
        onSelectAp={(id) => (selectedApId = id)}
        onUpdateAp={handleUpdateAp}
        onDeleteAp={handleDeleteAp}
        onAddApAt={handleAddApAt}
        onUpdateCanvasSettings={handleUpdateCanvasSettings}
      />
      <SpectrumListView
        {aps}
        band={activeBand}
        {country}
        ranges={analysis.ranges}
        conflicts={analysis.conflicts}
        {selectedApId}
        onSelectAp={(id) => (selectedApId = id)}
        onUpdateAp={handleUpdateAp}
        onDeleteAp={handleDeleteAp}
        onAddAp={handleAddAp}
        onReorderAp={handleReorderAp}
      />
    </div>
  {/if}
</div>

<style>
  .wifi-tool {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .profile-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 14px;
  }

  .profile-left {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    flex: 1;
    min-width: 240px;
  }

  .profile-name-wrap {
    display: flex;
    align-items: center;
    gap: 7px;
    flex: 0 1 240px;
    min-width: 160px;
  }

  .profile-name-wrap :global(.brand-icon) {
    color: var(--primary);
    flex-shrink: 0;
  }

  .profile-name-input {
    padding: 5px 9px;
    font-weight: 600;
    font-size: 13.5px;
  }

  .profile-switcher {
    width: auto;
    max-width: 220px;
    padding: 5px 8px;
    font-size: 12.5px;
  }

  .save-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11.5px;
    color: var(--success);
  }

  .save-badge.saving {
    color: var(--text-muted);
  }

  .save-badge.error {
    color: var(--danger);
  }

  .profile-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
  }

  .controls-bar {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
  }

  .control-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .control-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .control-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .quick-countries {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .country-pill {
    padding: 4px 8px;
    font-size: 12px;
  }

  .country-picker {
    position: relative;
  }

  .country-select-btn {
    padding: 4px 9px;
    font-size: 12px;
  }

  .country-popover {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 40;
    width: 280px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }

  .country-search-box {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    color: var(--text-muted);
  }

  .country-search-input {
    border: none;
    background: transparent;
    width: 100%;
    font-size: 13px;
    color: var(--text);
    outline: none;
  }

  .country-list {
    max-height: 260px;
    overflow-y: auto;
    padding: 4px;
  }

  .country-option {
    width: 100%;
    border: none;
    background: transparent;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 5px;
    text-align: left;
    font-size: 12.5px;
  }

  .country-option:hover {
    background: var(--bg-subtle);
  }

  .country-option.active {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .opt-flag {
    font-size: 14px;
  }

  .opt-name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .opt-meta {
    font-size: 11px;
    color: var(--text-muted);
  }

  .country-empty {
    padding: 16px;
    text-align: center;
    font-size: 12px;
    color: var(--text-muted);
  }

  .reg-note {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .unavail-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--text-muted);
    margin-left: 3px;
    vertical-align: middle;
  }

  .diag-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }

  .badge-btn {
    border: none;
    cursor: pointer;
  }

  .status-toast {
    margin-left: auto;
    font-size: 12px;
    color: var(--success);
    font-weight: 500;
  }

  .error-toast {
    margin-left: auto;
    font-size: 12px;
    color: var(--danger);
    font-weight: 500;
  }

  .conflict-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 8px 10px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .conflict-item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    font-size: 12px;
  }

  .conflict-pair {
    color: var(--text);
  }

  .conflict-mhz {
    font-size: 11.5px;
    color: var(--text-secondary);
  }

  .split-views {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
</style>
