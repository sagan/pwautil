<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    CITY_COUNT,
    MAJOR_CITIES,
    findClosestMajorCity,
    type CityRegion,
    type MajorCity,
  } from "./cities-data";
  import { type SavedLocation } from "./location-storage";
  import { estimateUtcZoneFromLng, formatLat, formatLng } from "./solar-engine";

  interface Props {
    lat: number;
    lng: number;
    timeZone: string;
    locationName: string;
    savedLocations: SavedLocation[];
    onSelectLocation: (loc: { name: string; lat: number; lng: number; timeZone: string }) => void;
    onSaveLocation: (loc: { name: string; lat: number; lng: number; timeZone: string }) => void;
    onDeleteSaved: (id: string) => void;
  }

  let {
    lat,
    lng,
    timeZone,
    locationName,
    savedLocations,
    onSelectLocation,
    onSaveLocation,
    onDeleteSaved,
  }: Props = $props();

  let activeTab = $state<"cities" | "saved" | "custom">("cities");
  let searchQuery = $state("");
  let selectedRegion = $state<CityRegion | "all">("all");

  // Manual input draft fields
  let draftName = $state("");
  let draftLat = $state("39.9042");
  let draftLng = $state("116.4074");
  let draftTz = $state("Asia/Shanghai");
  let draftError = $state("");
  let saveFeedback = $state("");
  let geoLoading = $state(false);
  let geoError = $state("");

  // Keep custom draft synced when switching to custom tab
  function openCustomTab() {
    draftName = locationName;
    draftLat = lat.toFixed(4);
    draftLng = lng.toFixed(4);
    draftTz = timeZone;
    draftError = "";
    saveFeedback = "";
    activeTab = "custom";
  }

  const REGIONS: { id: CityRegion | "all"; labelKey: string }[] = [
    { id: "all", labelKey: "sun.region.all" },
    { id: "east-asia", labelKey: "sun.region.eastAsia" },
    { id: "south-se-asia", labelKey: "sun.region.southSeAsia" },
    { id: "europe", labelKey: "sun.region.europe" },
    { id: "north-america", labelKey: "sun.region.northAmerica" },
    { id: "latin-america", labelKey: "sun.region.latinAmerica" },
    { id: "middle-east-central-asia", labelKey: "sun.region.middleEast" },
    { id: "africa", labelKey: "sun.region.africa" },
    { id: "oceania", labelKey: "sun.region.oceania" },
  ];

  const TIMEZONE_OPTIONS = (() => {
    const list: string[] = [];
    try {
      const supported = Intl.supportedValuesOf("timeZone");
      list.push(...supported);
    } catch {
      list.push("UTC", "Asia/Shanghai", "Asia/Tokyo", "Europe/London", "America/New_York", "America/Los_Angeles");
    }
    const fixedOffsets: string[] = ["UTC"];
    for (let h = -12; h <= 14; h++) {
      if (h !== 0) fixedOffsets.push(h > 0 ? `UTC+${h}` : `UTC${h}`);
    }
    return [...fixedOffsets, ...list.filter((z) => z !== "UTC")];
  })();

  let filteredCities = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return MAJOR_CITIES.filter((c) => {
      if (selectedRegion !== "all" && c.region !== selectedRegion) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.nameZh.includes(q) ||
        c.countryEn.toLowerCase().includes(q) ||
        c.countryZh.includes(q) ||
        c.countryCode.toLowerCase() === q ||
        c.timeZone.toLowerCase().includes(q)
      );
    });
  });

  function cityDisplayName(c: MajorCity): string {
    return i18n.locale === "zh-CN" ? c.nameZh : c.name;
  }

  function citySubLabel(c: MajorCity): string {
    return i18n.locale === "zh-CN" ? `${c.name} · ${c.countryZh}` : `${c.countryEn}`;
  }

  function pickCity(c: MajorCity) {
    onSelectLocation({
      name: i18n.locale === "zh-CN" ? c.nameZh : c.name,
      lat: c.lat,
      lng: c.lng,
      timeZone: c.timeZone,
    });
  }

  function parseCoords(): { latNum: number; lngNum: number } | null {
    const latNum = Number(draftLat);
    const lngNum = Number(draftLng);
    if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90) {
      draftError = t("sun.loc.errLat");
      return null;
    }
    if (!Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
      draftError = t("sun.loc.errLng");
      return null;
    }
    draftError = "";
    return { latNum, lngNum };
  }

  function handleApplyCustom() {
    const parsed = parseCoords();
    if (!parsed) return;
    const tz = draftTz || estimateUtcZoneFromLng(parsed.lngNum);
    const name =
      draftName.trim() || `${formatLat(parsed.latNum)}, ${formatLng(parsed.lngNum)}`;
    onSelectLocation({
      name,
      lat: parsed.latNum,
      lng: parsed.lngNum,
      timeZone: tz,
    });
  }

  function handleSaveCustom() {
    const parsed = parseCoords();
    if (!parsed) return;
    const name = draftName.trim();
    if (!name) {
      draftError = t("sun.loc.errName");
      return;
    }
    const tz = draftTz || estimateUtcZoneFromLng(parsed.lngNum);
    onSaveLocation({
      name,
      lat: parsed.latNum,
      lng: parsed.lngNum,
      timeZone: tz,
    });
    saveFeedback = t("sun.loc.savedOk");
    setTimeout(() => {
      saveFeedback = "";
    }, 2000);
  }

  function autoEstimateTz() {
    const lngNum = Number(draftLng);
    if (Number.isFinite(lngNum) && lngNum >= -180 && lngNum <= 180) {
      draftTz = estimateUtcZoneFromLng(lngNum);
    }
  }

  function useGeolocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      geoError = t("sun.loc.geoUnsupported");
      return;
    }
    geoLoading = true;
    geoError = "";
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        geoLoading = false;
        const gLat = Number(pos.coords.latitude.toFixed(4));
        const gLng = Number(pos.coords.longitude.toFixed(4));
        const nearest = findClosestMajorCity(gLat, gLng);
        let localTz = nearest.isMatched ? nearest.city.timeZone : "UTC";
        try {
          const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          if (browserTz) localTz = browserTz;
        } catch {
          if (!nearest.isMatched) localTz = estimateUtcZoneFromLng(gLng);
        }
        const matchedName = nearest.isMatched
          ? i18n.locale === "zh-CN"
            ? nearest.city.nameZh
            : nearest.city.name
          : t("sun.loc.myLocation");
        draftLat = String(gLat);
        draftLng = String(gLng);
        draftTz = localTz;
        draftName = matchedName;
        onSelectLocation({
          name: matchedName,
          lat: gLat,
          lng: gLng,
          timeZone: localTz,
        });
      },
      (err) => {
        geoLoading = false;
        if (err.code === err.PERMISSION_DENIED) geoError = t("sun.loc.geoDenied");
        else if (err.code === err.TIMEOUT) geoError = t("sun.loc.geoTimeout");
        else geoError = t("sun.loc.geoUnavailable");
      },
      { enableHighAccuracy: false, timeout: 10000 },
    );
  }
</script>

<div class="loc-picker">
  <div class="loc-tabs-row">
    <div class="segmented">
      <button type="button" class:active={activeTab === "cities"} onclick={() => (activeTab = "cities")}>
        {t("sun.loc.tabCities")} ({CITY_COUNT})
      </button>
      <button type="button" class:active={activeTab === "saved"} onclick={() => (activeTab = "saved")}>
        {t("sun.loc.tabSaved")} ({savedLocations.length})
      </button>
      <button type="button" class:active={activeTab === "custom"} onclick={openCustomTab}>
        {t("sun.loc.tabCustom")}
      </button>
    </div>

    <button type="button" class="btn btn-sm" onclick={useGeolocation} disabled={geoLoading}>
      <Icon name="locate" size={14} />
      {geoLoading ? t("sun.loc.locating") : t("sun.loc.useMyLocation")}
    </button>
  </div>

  {#if geoError}
    <div class="alert alert-error" style="margin-top: 8px; margin-bottom: 0;">{geoError}</div>
  {/if}

  {#if activeTab === "cities"}
    <div class="cities-controls">
      <div class="search-box">
        <Icon name="search" size={14} class="search-icon" />
        <input
          type="text"
          class="input search-input"
          bind:value={searchQuery}
          placeholder={t("sun.loc.searchPlaceholder")}
        />
        {#if searchQuery}
          <button type="button" class="clear-btn" onclick={() => (searchQuery = "")} aria-label={t("nav.clearSearch")}>
            <Icon name="x" size={13} />
          </button>
        {/if}
      </div>

      <div class="region-pills">
        {#each REGIONS as reg}
          <button
            type="button"
            class="region-pill"
            class:active={selectedRegion === reg.id}
            onclick={() => (selectedRegion = reg.id)}
          >
            {t(reg.labelKey)}
          </button>
        {/each}
      </div>
    </div>

    <div class="city-list">
      {#if filteredCities.length === 0}
        <div class="empty-hint">{t("sun.loc.noMatch")}</div>
      {:else}
        {#each filteredCities.slice(0, 120) as city (city.id)}
          {@const isSelected =
            Math.abs(city.lat - lat) < 0.01 && Math.abs(city.lng - lng) < 0.01}
          <button
            type="button"
            class="city-item"
            class:selected={isSelected}
            onclick={() => pickCity(city)}
          >
            <span class="city-flag">{city.flag}</span>
            <span class="city-info">
              <span class="city-name">{cityDisplayName(city)}</span>
              <span class="city-sub">{citySubLabel(city)}</span>
            </span>
            <span class="city-meta">
              <span class="city-coords mono">{formatLat(city.lat)}, {formatLng(city.lng)}</span>
              <span class="city-pop">{city.popM.toFixed(1)}M</span>
            </span>
          </button>
        {/each}
        {#if filteredCities.length > 120}
          <div class="more-hint">
            {t("sun.loc.showingPartial", { shown: 120, total: filteredCities.length })}
          </div>
        {/if}
      {/if}
    </div>
  {:else if activeTab === "saved"}
    {#if savedLocations.length === 0}
      <div class="empty-saved">
        <p>{t("sun.loc.noSaved")}</p>
        <button type="button" class="btn btn-primary btn-sm" onclick={openCustomTab}>
          {t("sun.loc.addFirst")}
        </button>
      </div>
    {:else}
      <div class="city-list">
        {#each savedLocations as loc (loc.id)}
          {@const isSelected = Math.abs(loc.lat - lat) < 0.001 && Math.abs(loc.lng - lng) < 0.001}
          <div class="saved-row" class:selected={isSelected}>
            <button
              type="button"
              class="saved-select-btn"
              onclick={() =>
                onSelectLocation({
                  name: loc.name,
                  lat: loc.lat,
                  lng: loc.lng,
                  timeZone: loc.timeZone,
                })}
            >
              <span class="city-info">
                <span class="city-name">{loc.name}</span>
                <span class="city-sub mono">{formatLat(loc.lat)}, {formatLng(loc.lng)} · {loc.timeZone}</span>
              </span>
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-sm delete-loc-btn"
              onclick={() => onDeleteSaved(loc.id)}
              title={t("sun.loc.delete")}
            >
              <Icon name="trash" size={14} />
            </button>
          </div>
        {/each}
      </div>
    {/if}
  {:else}
    <div class="custom-form">
      <div class="custom-grid">
        <div class="field-group">
          <label class="field-label" for="sun-custom-name">{t("sun.loc.nameLabel")}</label>
          <input
            id="sun-custom-name"
            type="text"
            class="input"
            bind:value={draftName}
            placeholder={t("sun.loc.namePlaceholder")}
          />
        </div>
        <div class="field-group">
          <label class="field-label" for="sun-custom-tz">{t("sun.loc.tzLabel")}</label>
          <div class="tz-row">
            <select id="sun-custom-tz" class="select" bind:value={draftTz}>
              {#if !TIMEZONE_OPTIONS.includes(draftTz)}
                <option value={draftTz}>{draftTz}</option>
              {/if}
              {#each TIMEZONE_OPTIONS as tz}
                <option value={tz}>{tz}</option>
              {/each}
            </select>
            <button type="button" class="btn btn-sm" onclick={autoEstimateTz} title={t("sun.loc.autoTz")}>
              {t("sun.loc.autoTz")}
            </button>
          </div>
        </div>
        <div class="field-group">
          <label class="field-label" for="sun-custom-lat">{t("sun.loc.latLabel")} (-90 ~ 90)</label>
          <input
            id="sun-custom-lat"
            type="number"
            step="0.0001"
            min="-90"
            max="90"
            class="input mono"
            bind:value={draftLat}
          />
        </div>
        <div class="field-group">
          <label class="field-label" for="sun-custom-lng">{t("sun.loc.lngLabel")} (-180 ~ 180)</label>
          <input
            id="sun-custom-lng"
            type="number"
            step="0.0001"
            min="-180"
            max="180"
            class="input mono"
            bind:value={draftLng}
          />
        </div>
      </div>

      {#if draftError}
        <div class="alert alert-error">{draftError}</div>
      {/if}
      {#if saveFeedback}
        <div class="alert alert-success">{saveFeedback}</div>
      {/if}

      <div class="custom-actions">
        <button type="button" class="btn" onclick={handleApplyCustom}>
          {t("sun.loc.apply")}
        </button>
        <button type="button" class="btn btn-primary" onclick={handleSaveCustom}>
          <Icon name="star" size={14} />
          {t("sun.loc.saveAndApply")}
        </button>
      </div>
    </div>
  {/if}
</div>

<style>
  .loc-picker {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .loc-tabs-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .cities-controls {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .search-box {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search-box :global(.search-icon) {
    position: absolute;
    left: 10px;
    color: var(--text-muted);
    pointer-events: none;
  }

  .search-input {
    padding-left: 32px;
    padding-right: 30px;
  }

  .clear-btn {
    position: absolute;
    right: 6px;
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 4px;
  }

  .clear-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .region-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .region-pill {
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    border-radius: 999px;
    padding: 3px 10px;
    font-size: 12px;
    transition:
      background 0.15s,
      color 0.15s,
      border-color 0.15s;
  }

  .region-pill:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .region-pill.active {
    background: var(--primary-soft);
    border-color: color-mix(in srgb, var(--primary) 40%, transparent);
    color: var(--primary);
    font-weight: 600;
  }

  .city-list {
    max-height: 240px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    display: flex;
    flex-direction: column;
  }

  .city-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    text-align: left;
    border: none;
    border-bottom: 1px solid var(--border);
    background: transparent;
    padding: 8px 11px;
    transition: background 0.12s;
  }

  .city-item:last-child {
    border-bottom: none;
  }

  .city-item:hover {
    background: var(--bg-subtle);
  }

  .city-item.selected {
    background: var(--primary-soft);
  }

  .city-flag {
    font-size: 18px;
    line-height: 1;
    flex-shrink: 0;
  }

  .city-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }

  .city-name {
    font-weight: 600;
    font-size: 13px;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .city-sub {
    font-size: 11.5px;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .city-meta {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    flex-shrink: 0;
    gap: 1px;
  }

  .city-coords {
    font-size: 11.5px;
    color: var(--text-secondary);
  }

  .city-pop {
    font-size: 11px;
    color: var(--text-muted);
  }

  .empty-hint,
  .more-hint {
    padding: 14px;
    text-align: center;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .empty-saved {
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    padding: 20px;
    text-align: center;
    color: var(--text-muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }

  .empty-saved p {
    margin: 0;
    font-size: 13px;
  }

  .saved-row {
    display: flex;
    align-items: center;
    border-bottom: 1px solid var(--border);
  }

  .saved-row:last-child {
    border-bottom: none;
  }

  .saved-row.selected {
    background: var(--primary-soft);
  }

  .saved-select-btn {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    text-align: left;
    border: none;
    background: transparent;
    padding: 9px 11px;
  }

  .saved-select-btn:hover {
    background: var(--bg-subtle);
  }

  .delete-loc-btn {
    margin-right: 6px;
    color: var(--text-muted);
  }

  .delete-loc-btn:hover {
    color: var(--danger);
  }

  .custom-form {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .custom-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  @media (max-width: 640px) {
    .custom-grid {
      grid-template-columns: 1fr;
    }
  }

  .tz-row {
    display: flex;
    gap: 6px;
  }

  .custom-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
