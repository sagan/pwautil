<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { findClosestMajorCity, findDefaultCityForTimeZone } from "../sun-calculator/cities-data";
  import {
    addOrUpdateLocation,
    loadLastLocation,
    loadSavedLocations,
    removeSavedLocation,
    saveLastLocation,
    type SavedLocation,
  } from "../sun-calculator/location-storage";
  import LocationPicker from "../sun-calculator/LocationPicker.svelte";
  import {
    estimateUtcZoneFromLng,
    formatLat,
    formatLng,
    formatUtcOffset,
    getCompassLabel,
    getLocalParts,
    getTimeZoneOffsetMinutes,
    localDateTimeToUtc,
  } from "../sun-calculator/solar-engine";
  import {
    bvToHex,
    equatorialToHorizontal,
    formatDec,
    formatRa,
    formatSiderealTime,
    getLstDeg,
    getSolarSystemBodies,
    parallaxToLightYears,
    type CelestialBody,
  } from "./astronomy-engine";
  import { BSC5_STAR_COUNT, getBsc5Catalog, type CatalogStar } from "./bsc5-data";
  import { CONSTELLATION_MAP, CONSTELLATIONS, type ConstellationData } from "./constellations-data";
  import {
    requestOrientationPermission,
    startOrientationTracker,
    type OrientationTrackerHandle,
  } from "./device-orientation";
  import StarMap3D, { type SelectedTarget, type ViewMode } from "./StarMap3D.svelte";

  const catalog: CatalogStar[] = getBsc5Catalog();

  function pad2(n: number): string {
    return String(n).padStart(2, "0");
  }

  function detectInitialLocation() {
    const last = loadLastLocation();
    if (last) {
      return { name: last.name, lat: last.lat, lng: last.lng, tz: last.timeZone };
    }
    let browserTz = "Asia/Shanghai";
    try {
      browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
    } catch {
      // ignore
    }
    const city = findDefaultCityForTimeZone(browserTz);
    return {
      name: i18n.locale === "zh-CN" ? city.nameZh : city.name,
      lat: city.lat,
      lng: city.lng,
      tz: city.timeZone,
    };
  }

  const initLoc = detectInitialLocation();
  const initNow = new Date();
  const initParts = getLocalParts(initNow, initLoc.tz);

  // Default to current date's evening time (21:00 local time)
  const params = createToolParams({
    lat: initLoc.lat,
    lng: initLoc.lng,
    tz: initLoc.tz,
    name: initLoc.name,
    date: `${initParts.year}-${pad2(initParts.month)}-${pad2(initParts.day)}`,
    time: "21:00",
  });

  if (!Number.isFinite(params.state.lat) || params.state.lat < -90 || params.state.lat > 90) {
    params.state.lat = initLoc.lat;
  }
  if (!Number.isFinite(params.state.lng) || params.state.lng < -180 || params.state.lng > 180) {
    params.state.lng = initLoc.lng;
  }

  // Location picker state
  let savedLocations = $state<SavedLocation[]>(loadSavedLocations());
  let showLocationPicker = $state(false);
  let geoLoading = $state(false);
  let geoMessage = $state<{ type: "success" | "error"; text: string } | null>(null);
  let geoTimer: ReturnType<typeof setTimeout> | null = null;

  // Display & layer options
  let viewMode = $state<ViewMode>("dome");
  let magLimit = $state(6.0);
  let showConstellations = $state(true);
  let showConstellationLabels = $state(true);
  let showStarLabels = $state(true);
  let showPlanets = $state(true);
  let showMilkyWay = $state(true);
  let showAltAzGrid = $state(false);
  let showEqGrid = $state(false);
  let showEcliptic = $state(true);
  let showGround = $state(true);

  // Selection & search
  let selected = $state<SelectedTarget>(null);
  let searchQuery = $state("");
  let searchFocused = $state(false);
  let cameraInfo = $state({ azimuth: 180, altitude: 32, fov: 68 });

  // Time-lapse animation
  let isPlaying = $state(false);
  let playSpeedMinPerSec = $state(20); // 20 simulated minutes per real second
  let playRaf: number | null = null;
  let lastPlayTs = 0;
  let playMinuteCarry = 0;

  // Component & fullscreen refs
  let mapRef: StarMap3D | undefined = $state();
  let stageEl: HTMLDivElement | undefined = $state();
  let isFullscreen = $state(false);

  // Gyroscope / Compass live sky tracking state
  let sensorActive = $state(false);
  let sensorAbsolute = $state(true);
  let sensorTracker: OrientationTrackerHandle | null = null;

  // Parse local date & time
  let parsedDate = $derived.by(() => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(params.state.date);
    if (m) {
      return {
        year: Math.max(1800, Math.min(2200, parseInt(m[1], 10))),
        month: Math.max(1, Math.min(12, parseInt(m[2], 10))),
        day: Math.max(1, Math.min(31, parseInt(m[3], 10))),
      };
    }
    const p = getLocalParts(new Date(), params.state.tz);
    return { year: p.year, month: p.month, day: p.day };
  });

  let parsedTime = $derived.by(() => {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(params.state.time);
    if (m) {
      return {
        hour: Math.max(0, Math.min(23, parseInt(m[1], 10))),
        minute: Math.max(0, Math.min(59, parseInt(m[2], 10))),
        second: m[3] ? Math.max(0, Math.min(59, parseInt(m[3], 10))) : 0,
      };
    }
    return { hour: 21, minute: 0, second: 0 };
  });

  let targetUtcDate = $derived(
    localDateTimeToUtc(
      parsedDate.year,
      parsedDate.month,
      parsedDate.day,
      parsedTime.hour,
      parsedTime.minute,
      parsedTime.second,
      params.state.tz,
    ),
  );

  let utcOffsetLabel = $derived(
    formatUtcOffset(getTimeZoneOffsetMinutes(targetUtcDate, params.state.tz)),
  );

  let lstDeg = $derived(getLstDeg(targetUtcDate, params.state.lng));
  let lstFormatted = $derived(formatSiderealTime(lstDeg));

  let bodies = $derived(getSolarSystemBodies(targetUtcDate, params.state.lat, params.state.lng));
  let sunBody = $derived(bodies[0]);
  let sunAltitude = $derived(sunBody?.altitude ?? -30);

  // Sky condition label based on solar altitude
  let skyConditionKey = $derived.by(() => {
    if (sunAltitude > 0) return "starmap.sky.daylight";
    if (sunAltitude > -6) return "starmap.sky.civilTwilight";
    if (sunAltitude > -12) return "starmap.sky.nauticalTwilight";
    if (sunAltitude > -18) return "starmap.sky.astroTwilight";
    return "starmap.sky.night";
  });

  // Compute visible star statistics & brightest currently visible stars
  let visibleStats = $derived.by(() => {
    const lat = params.state.lat;
    const lst = lstDeg;
    const limit = magLimit;
    let totalAbove = 0;
    let visibleWithinMag = 0;
    const brightest: { star: CatalogStar; altitude: number; azimuth: number }[] = [];

    for (let i = 0; i < catalog.length; i++) {
      const s = catalog[i];
      const h = equatorialToHorizontal(s.ra, s.dec, lat, lst);
      if (h.altitude > 0) {
        totalAbove++;
        if (s.mag <= limit) {
          visibleWithinMag++;
          if (brightest.length < 16) {
            brightest.push({ star: s, altitude: h.altitude, azimuth: h.azimuth });
          }
        }
      }
    }
    return { totalAbove, visibleWithinMag, brightest };
  });

  // Selected star live horizontal coordinates
  let selectedHoriz = $derived.by(() => {
    const sel = selected;
    if (!sel) return null;
    if (sel.kind === "star") {
      return equatorialToHorizontal(sel.star.ra, sel.star.dec, params.state.lat, lstDeg);
    }
    // Keep body coordinates synced with latest bodies calculation
    const live = bodies.find((b) => b.id === sel.body.id) ?? sel.body;
    return { altitude: live.altitude, azimuth: live.azimuth };
  });

  let selectedBodyLive = $derived.by(() => {
    const sel = selected;
    if (!sel || sel.kind !== "body") return null;
    return bodies.find((b) => b.id === sel.body.id) ?? sel.body;
  });

  // Search results (stars + constellations + solar system bodies)
  type SearchItem =
    | { kind: "body"; body: CelestialBody; label: string; sub: string; above: boolean }
    | { kind: "constellation"; con: ConstellationData; label: string; sub: string; above: boolean }
    | { kind: "star"; star: CatalogStar; label: string; sub: string; above: boolean };

  let searchResults = $derived.by<SearchItem[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const isZh = i18n.locale === "zh-CN";
    const results: SearchItem[] = [];

    // 1. Solar system bodies
    for (const b of bodies) {
      if (b.name.toLowerCase().includes(q) || b.nameZh.includes(q)) {
        results.push({
          kind: "body",
          body: b,
          label: `${b.symbol} ${isZh ? b.nameZh : b.name}`,
          sub: isZh ? b.name : b.nameZh,
          above: b.altitude > 0,
        });
      }
    }

    // 2. Constellations
    for (const c of CONSTELLATIONS) {
      if (
        c.en.toLowerCase().includes(q) ||
        c.zh.includes(q) ||
        c.id.toLowerCase() === q
      ) {
        const h = equatorialToHorizontal(c.ra, c.dec, params.state.lat, lstDeg);
        results.push({
          kind: "constellation",
          con: c,
          label: isZh ? `${c.zh} (${c.en})` : `${c.en} (${c.id})`,
          sub: t("starmap.constellation"),
          above: h.altitude > 0,
        });
        if (results.length >= 10) break;
      }
    }

    // 3. BSC5 Stars (catalog is sorted brightest first)
    const hrQuery = /^hr\s*(\d+)$/i.exec(q);
    const hdQuery = /^hd\s*(\d+)$/i.exec(q);
    for (let i = 0; i < catalog.length && results.length < 18; i++) {
      const s = catalog[i];
      let matched = false;
      if (hrQuery) {
        matched = s.hr === parseInt(hrQuery[1], 10);
      } else if (hdQuery) {
        matched = s.hd === parseInt(hdQuery[1], 10);
      } else {
        matched =
          (s.name !== "" && s.name.toLowerCase().includes(q)) ||
          (s.nameZh !== "" && s.nameZh.includes(q)) ||
          (s.desig !== "" && s.desig.toLowerCase().includes(q)) ||
          `hr ${s.hr}` === q;
      }
      if (matched) {
        const h = equatorialToHorizontal(s.ra, s.dec, params.state.lat, lstDeg);
        const primary = isZh && s.nameZh ? `${s.nameZh} · ${s.name}` : s.name || s.desig || `HR ${s.hr}`;
        const conObj = s.con ? CONSTELLATION_MAP[s.con] : null;
        const conLabel = conObj ? (isZh ? conObj.zh : conObj.en) : "";
        results.push({
          kind: "star",
          star: s,
          label: primary,
          sub: `${s.desig ? s.desig + " · " : ""}mag ${s.mag.toFixed(2)}${conLabel ? " · " + conLabel : ""}`,
          above: h.altitude > 0,
        });
      }
    }

    return results;
  });

  function selectSearchItem(item: SearchItem) {
    searchQuery = "";
    searchFocused = false;
    if (item.kind === "star") {
      selected = { kind: "star", star: item.star };
      if (item.star.mag > magLimit) magLimit = Math.min(8.0, Math.ceil(item.star.mag * 2) / 2);
      mapRef?.focusEquatorial(item.star.ra, item.star.dec);
    } else if (item.kind === "body") {
      selected = { kind: "body", body: item.body };
      mapRef?.focusHorizontal(item.body.altitude, item.body.azimuth);
    } else {
      selected = null;
      mapRef?.focusEquatorial(item.con.ra, item.con.dec);
    }
  }

  function handleSelectLocation(loc: { name: string; lat: number; lng: number; timeZone: string }) {
    params.state.name = loc.name;
    params.state.lat = Number(loc.lat.toFixed(4));
    params.state.lng = Number(loc.lng.toFixed(4));
    params.state.tz = loc.timeZone;
    saveLastLocation({
      name: loc.name,
      lat: params.state.lat,
      lng: params.state.lng,
      timeZone: loc.timeZone,
    });
    showLocationPicker = false;
  }

  function handleSaveLocation(loc: { name: string; lat: number; lng: number; timeZone: string }) {
    const res = addOrUpdateLocation(savedLocations, loc);
    savedLocations = res.list;
  }

  function handleDeleteSaved(id: string) {
    savedLocations = removeSavedLocation(savedLocations, id);
  }

  function showGeoMsg(type: "success" | "error", text: string) {
    geoMessage = { type, text };
    if (geoTimer) clearTimeout(geoTimer);
    geoTimer = setTimeout(() => {
      geoMessage = null;
    }, 3500);
  }

  function handleUseMyLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      showGeoMsg("error", t("sun.loc.geoUnsupported"));
      return;
    }
    geoLoading = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        geoLoading = false;
        const gLat = pos.coords.latitude;
        const gLng = pos.coords.longitude;
        let browserTz = estimateUtcZoneFromLng(gLng);
        try {
          browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || browserTz;
        } catch {
          // ignore
        }
        const nearest = findClosestMajorCity(gLat, gLng);
        const name =
          nearest && nearest.distanceKm < 80
            ? i18n.locale === "zh-CN"
              ? nearest.city.nameZh
              : nearest.city.name
            : `${formatLat(gLat)}, ${formatLng(gLng)}`;
        handleSelectLocation({ name, lat: gLat, lng: gLng, timeZone: browserTz });
        showGeoMsg("success", `${t("sun.loc.myLocation")}: ${name}`);
      },
      () => {
        geoLoading = false;
        showGeoMsg("error", t("sun.loc.geoDenied"));
      },
      { enableHighAccuracy: false, timeout: 10000 },
    );
  }

  // Time helpers
  function setTimePreset(kind: "tonight" | "now" | "midnight") {
    stopPlay();
    const now = new Date();
    const p = getLocalParts(now, params.state.tz);
    if (kind === "now") {
      params.state.date = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
      params.state.time = `${pad2(p.hour)}:${pad2(p.minute)}`;
    } else if (kind === "tonight") {
      params.state.date = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
      params.state.time = "21:00";
    } else {
      params.state.time = "00:00";
    }
  }

  function stepMinutes(deltaMin: number) {
    const nextUtc = new Date(targetUtcDate.getTime() + deltaMin * 60000);
    const p = getLocalParts(nextUtc, params.state.tz);
    params.state.date = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
    params.state.time = `${pad2(p.hour)}:${pad2(p.minute)}`;
  }

  function togglePlay() {
    if (isPlaying) {
      stopPlay();
      return;
    }
    isPlaying = true;
    lastPlayTs = performance.now();
    playMinuteCarry = 0;
    const tick = (now: number) => {
      if (!isPlaying) return;
      const dtSec = Math.min(0.1, (now - lastPlayTs) * 0.001);
      lastPlayTs = now;
      playMinuteCarry += dtSec * playSpeedMinPerSec;
      const wholeMin = Math.trunc(playMinuteCarry);
      if (wholeMin !== 0) {
        playMinuteCarry -= wholeMin;
        stepMinutes(wholeMin);
      }
      playRaf = requestAnimationFrame(tick);
    };
    playRaf = requestAnimationFrame(tick);
  }

  function stopPlay() {
    isPlaying = false;
    if (playRaf !== null) {
      cancelAnimationFrame(playRaf);
      playRaf = null;
    }
  }

  function toggleFullscreen() {
    if (!stageEl) return;
    if (!document.fullscreenElement) {
      stageEl.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  function handleFullscreenChange() {
    isFullscreen = Boolean(document.fullscreenElement && document.fullscreenElement === stageEl);
  }

  function starPrimaryName(s: CatalogStar): string {
    const isZh = i18n.locale === "zh-CN";
    if (isZh && s.nameZh) return s.nameZh;
    return s.name || s.desig || `HR ${s.hr}`;
  }

  function starSecondaryName(s: CatalogStar): string {
    const isZh = i18n.locale === "zh-CN";
    const parts: string[] = [];
    if (isZh && s.nameZh && s.name) parts.push(s.name);
    if (!isZh && s.name && s.nameZh) parts.push(s.nameZh);
    if (s.desig && s.desig !== starPrimaryName(s)) parts.push(s.desig);
    parts.push(`HR ${s.hr}`);
    return parts.join(" · ");
  }

  function constellationName(code: string): string {
    const c = CONSTELLATION_MAP[code];
    if (!c) return code || "—";
    return i18n.locale === "zh-CN" ? `${c.zh} (${c.en})` : `${c.en} (${c.id})`;
  }

  function spectralDescription(spec: string): string {
    const c = (spec || "").trim().toUpperCase().replace(/^[A-Z]*([OBAFGKM]).*/, "$1");
    switch (c) {
      case "O": return t("starmap.spec.O");
      case "B": return t("starmap.spec.B");
      case "A": return t("starmap.spec.A");
      case "F": return t("starmap.spec.F");
      case "G": return t("starmap.spec.G");
      case "K": return t("starmap.spec.K");
      case "M": return t("starmap.spec.M");
      default: return "";
    }
  }

  function stopSensorTracking() {
    sensorTracker?.stop();
    sensorTracker = null;
    sensorActive = false;
    mapRef?.clearSensorTarget();
  }

  async function toggleSensorTracking() {
    if (sensorActive) {
      stopSensorTracking();
      return;
    }

    const perm = await requestOrientationPermission();
    if (perm === "unsupported") {
      showGeoMsg("error", t("starmap.sensor.unsupported"));
      return;
    }
    if (perm === "denied") {
      showGeoMsg("error", t("starmap.sensor.denied"));
      return;
    }

    // Sensor sky-pointing works in Observer Dome mode
    if (viewMode !== "dome") {
      viewMode = "dome";
    }

    sensorActive = true;
    sensorAbsolute = true;
    sensorTracker = startOrientationTracker(
      (sky) => {
        sensorAbsolute = sky.isAbsolute;
        mapRef?.setSensorTarget(sky.azimuth, sky.altitude);
      },
      () => {
        stopSensorTracking();
        showGeoMsg("error", t("starmap.sensor.noData"));
      },
    );
  }

  onDestroy(() => {
    stopPlay();
    stopSensorTracking();
    if (geoTimer) clearTimeout(geoTimer);
  });
</script>

<svelte:document onfullscreenchange={handleFullscreenChange} />

<div class="starmap-tool">
  <!-- Top Controls Card -->
  <div class="controls-bar">
    <div class="control-group location-group">
      <button
        type="button"
        class="loc-btn"
        onclick={() => (showLocationPicker = !showLocationPicker)}
        title={t("starmap.pickLocation")}
      >
        <Icon name="globe" size={16} />
        <span class="loc-name">{params.state.name}</span>
        <span class="loc-coords">
          {formatLat(params.state.lat)}, {formatLng(params.state.lng)} · {utcOffsetLabel}
        </span>
      </button>
      <button
        type="button"
        class="icon-btn"
        onclick={handleUseMyLocation}
        disabled={geoLoading}
        title={t("sun.loc.useMyLocation")}
      >
        <Icon name="compass" size={16} />
      </button>
    </div>

    <div class="control-group datetime-group">
      <input
        type="date"
        class="dt-input"
        bind:value={params.state.date}
        aria-label={t("starmap.date")}
      />
      <input
        type="time"
        class="dt-input"
        bind:value={params.state.time}
        aria-label={t("starmap.time")}
      />
      <div class="time-presets">
        <button type="button" class="pill-btn" onclick={() => setTimePreset("tonight")}>
          {t("starmap.tonight")}
        </button>
        <button type="button" class="pill-btn" onclick={() => setTimePreset("now")}>
          {t("starmap.now")}
        </button>
        <button type="button" class="pill-btn" onclick={() => stepMinutes(-60)} title="-1h">
          -1h
        </button>
        <button type="button" class="pill-btn" onclick={() => stepMinutes(60)} title="+1h">
          +1h
        </button>
        <button
          type="button"
          class="pill-btn play-btn"
          class:active={isPlaying}
          onclick={togglePlay}
          title={isPlaying ? t("starmap.pause") : t("starmap.play")}
        >
          <Icon name={isPlaying ? "pause" : "play"} size={13} />
          <span>{isPlaying ? t("starmap.pause") : t("starmap.timelapse")}</span>
        </button>
      </div>
    </div>
  </div>

  {#if geoMessage}
    <div class="geo-toast" class:error={geoMessage.type === "error"}>
      {geoMessage.text}
    </div>
  {/if}

  {#if showLocationPicker}
    <div class="picker-drawer">
      <div class="picker-drawer-header">
        <span>{t("starmap.pickLocation")}</span>
        <button type="button" class="close-btn" onclick={() => (showLocationPicker = false)}>
          ✕
        </button>
      </div>
      <LocationPicker
        lat={params.state.lat}
        lng={params.state.lng}
        timeZone={params.state.tz}
        locationName={params.state.name}
        {savedLocations}
        onSelectLocation={handleSelectLocation}
        onSaveLocation={handleSaveLocation}
        onDeleteSaved={handleDeleteSaved}
      />
    </div>
  {/if}

  <!-- Main 3D Stage -->
  <div class="stage-container" class:fullscreen={isFullscreen} bind:this={stageEl}>
    <StarMap3D
      bind:this={mapRef}
      stars={catalog}
      {bodies}
      lat={params.state.lat}
      {lstDeg}
      {sunAltitude}
      {magLimit}
      {viewMode}
      {showConstellations}
      {showConstellationLabels}
      {showStarLabels}
      {showAltAzGrid}
      {showEqGrid}
      {showEcliptic}
      {showMilkyWay}
      {showGround}
      {showPlanets}
      {selected}
      onSelect={(target) => (selected = target)}
      onCameraChange={(info) => (cameraInfo = info)}
      onManualDrag={() => {
        if (sensorActive) stopSensorTracking();
      }}
    />

    <!-- Top-left Search HUD -->
    <div class="hud-search">
      <div class="search-box">
        <Icon name="search" size={14} />
        <input
          type="text"
          bind:value={searchQuery}
          placeholder={t("starmap.searchPlaceholder")}
          onfocus={() => (searchFocused = true)}
          onblur={() => setTimeout(() => (searchFocused = false), 180)}
        />
        {#if searchQuery}
          <button type="button" class="clear-search" onclick={() => (searchQuery = "")}>✕</button>
        {/if}
      </div>
      {#if searchFocused && searchResults.length > 0}
        <div class="search-dropdown">
          {#each searchResults as item}
            <button
              type="button"
              class="search-item"
              onmousedown={() => selectSearchItem(item)}
            >
              <div class="search-item-main">
                <span class="search-item-label">{item.label}</span>
                <span class="search-item-sub">{item.sub}</span>
              </div>
              <span class="vis-dot" class:above={item.above}>
                {item.above ? t("starmap.aboveHorizonShort") : t("starmap.belowHorizonShort")}
              </span>
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Top-right Camera & Mode Controls -->
    <div class="hud-actions">
      <button
        type="button"
        class="hud-sensor-btn"
        class:active={sensorActive}
        onclick={toggleSensorTracking}
        title={t("starmap.sensor.tooltip")}
      >
        <Icon name="compass" size={14} />
        <span>{sensorActive ? t("starmap.sensor.on") : t("starmap.sensor.off")}</span>
      </button>
      <div class="mode-switch">
        <button
          type="button"
          class:active={viewMode === "dome"}
          onclick={() => (viewMode = "dome")}
          title={t("starmap.modeDome")}
        >
          {t("starmap.modeDome")}
        </button>
        <button
          type="button"
          class:active={viewMode === "globe"}
          onclick={() => {
            if (sensorActive) stopSensorTracking();
            viewMode = "globe";
          }}
          title={t("starmap.modeGlobe")}
        >
          {t("starmap.modeGlobe")}
        </button>
      </div>
      <button type="button" class="hud-btn" onclick={() => mapRef?.zoomBy(-10)} title={t("starmap.zoomIn")}>
        +
      </button>
      <button type="button" class="hud-btn" onclick={() => mapRef?.zoomBy(10)} title={t("starmap.zoomOut")}>
        −
      </button>
      <button type="button" class="hud-btn" onclick={() => mapRef?.resetView()} title={t("starmap.resetView")}>
        <Icon name="compass" size={14} />
      </button>
      <button type="button" class="hud-btn" onclick={toggleFullscreen} title={t("starmap.fullscreen")}>
        {isFullscreen ? "⤡" : "⤢"}
      </button>
    </div>

    <!-- Bottom-left Live Sky Telemetry -->
    <div class="hud-telemetry">
      <span>
        {t("starmap.looking")}: {getCompassLabel(cameraInfo.azimuth, i18n.locale)} {cameraInfo.azimuth.toFixed(0)}° ·
        {t("starmap.altShort")} {cameraInfo.altitude.toFixed(0)}° · FOV {cameraInfo.fov.toFixed(0)}°
      </span>
      <span class="sep">|</span>
      <span>LST {lstFormatted}</span>
      <span class="sep">|</span>
      <span>{t(skyConditionKey)}</span>
      <span class="sep">|</span>
      <span>
        {t("starmap.visibleCount", {
          visible: visibleStats.visibleWithinMag,
          total: BSC5_STAR_COUNT,
        })}
      </span>
    </div>

    <!-- Selected Star / Celestial Body Inspector Card -->
    {#if selected && selectedHoriz}
      <div class="inspector-card">
        <div class="inspector-header">
          {#if selected.kind === "star"}
            <span
              class="star-swatch"
              style="background: {bvToHex(selected.star.bv)}; box-shadow: 0 0 10px {bvToHex(selected.star.bv)};"
            ></span>
            <div class="inspector-titles">
              <div class="inspector-title">{starPrimaryName(selected.star)}</div>
              <div class="inspector-sub">{starSecondaryName(selected.star)}</div>
            </div>
          {:else if selectedBodyLive}
            <span
              class="star-swatch body-swatch"
              style="background: {selectedBodyLive.color}; box-shadow: 0 0 10px {selectedBodyLive.color};"
            >
              {selectedBodyLive.symbol}
            </span>
            <div class="inspector-titles">
              <div class="inspector-title">
                {i18n.locale === "zh-CN" ? selectedBodyLive.nameZh : selectedBodyLive.name}
              </div>
              <div class="inspector-sub">
                {i18n.locale === "zh-CN" ? selectedBodyLive.name : selectedBodyLive.nameZh}
              </div>
            </div>
          {/if}
          <button
            type="button"
            class="inspector-close"
            onclick={() => (selected = null)}
            aria-label={t("common.close")}
          >
            ✕
          </button>
        </div>

        <div class="inspector-status" class:above={selectedHoriz.altitude > 0}>
          {selectedHoriz.altitude > 0 ? t("starmap.aboveHorizon") : t("starmap.belowHorizon")}
        </div>

        <div class="inspector-grid">
          <div class="info-row">
            <span class="info-k">{t("starmap.altitude")}</span>
            <span class="info-v">{selectedHoriz.altitude.toFixed(2)}°</span>
          </div>
          <div class="info-row">
            <span class="info-k">{t("starmap.azimuth")}</span>
            <span class="info-v">
              {selectedHoriz.azimuth.toFixed(2)}° ({getCompassLabel(selectedHoriz.azimuth, i18n.locale)})
            </span>
          </div>

          {#if selected.kind === "star"}
            {@const s = selected.star}
            {@const distLy = parallaxToLightYears(s.par)}
            <div class="info-row">
              <span class="info-k">{t("starmap.magnitude")}</span>
              <span class="info-v">{s.mag.toFixed(2)}</span>
            </div>
            <div class="info-row">
              <span class="info-k">{t("starmap.constellation")}</span>
              <span class="info-v">{constellationName(s.con)}</span>
            </div>
            <div class="info-row">
              <span class="info-k">{t("starmap.spectralType")}</span>
              <span class="info-v">
                {s.spec || "—"}
                {#if spectralDescription(s.spec)}
                  <small>({spectralDescription(s.spec)})</small>
                {/if}
              </span>
            </div>
            <div class="info-row">
              <span class="info-k">{t("starmap.colorIndex")}</span>
              <span class="info-v">{s.bv >= 0 ? `+${s.bv.toFixed(2)}` : s.bv.toFixed(2)}</span>
            </div>
            {#if distLy !== null}
              <div class="info-row">
                <span class="info-k">{t("starmap.distance")}</span>
                <span class="info-v">
                  ~{distLy < 100 ? distLy.toFixed(1) : Math.round(distLy).toLocaleString()} {t("starmap.lightYears")}
                </span>
              </div>
            {/if}
            <div class="info-row">
              <span class="info-k">{t("starmap.raDec")}</span>
              <span class="info-v mono">{formatRa(s.ra)} / {formatDec(s.dec)}</span>
            </div>
            <div class="info-row">
              <span class="info-k">{t("starmap.catalogIds")}</span>
              <span class="info-v mono">
                BSC5 HR {s.hr}{s.hd ? ` · HD ${s.hd}` : ""}
              </span>
            </div>
          {:else if selectedBodyLive}
            <div class="info-row">
              <span class="info-k">{t("starmap.magnitude")}</span>
              <span class="info-v">{selectedBodyLive.mag.toFixed(1)}</span>
            </div>
            {#if selectedBodyLive.illumination !== undefined}
              <div class="info-row">
                <span class="info-k">{t("starmap.illumination")}</span>
                <span class="info-v">{(selectedBodyLive.illumination * 100).toFixed(1)}%</span>
              </div>
            {/if}
            {#if selectedBodyLive.distanceAu !== undefined}
              <div class="info-row">
                <span class="info-k">{t("starmap.distance")}</span>
                <span class="info-v">{selectedBodyLive.distanceAu.toFixed(3)} AU</span>
              </div>
            {/if}
            <div class="info-row">
              <span class="info-k">{t("starmap.raDec")}</span>
              <span class="info-v mono">
                {formatRa(selectedBodyLive.ra)} / {formatDec(selectedBodyLive.dec)}
              </span>
            </div>
          {/if}
        </div>

        <button
          type="button"
          class="center-btn"
          onclick={() => {
            if (selected?.kind === "star") {
              mapRef?.focusEquatorial(selected.star.ra, selected.star.dec);
            } else if (selectedHoriz) {
              mapRef?.focusHorizontal(selectedHoriz.altitude, selectedHoriz.azimuth);
            }
          }}
        >
          <Icon name="compass" size={14} />
          <span>{t("starmap.centerInView")}</span>
        </button>
      </div>
    {/if}
  </div>

  <!-- Layer & Magnitude Controls Bar -->
  <div class="layers-panel">
    <div class="layer-toggles">
      <button
        type="button"
        class="toggle-chip"
        class:active={showConstellations}
        onclick={() => (showConstellations = !showConstellations)}
      >
        {t("starmap.layer.constellations")}
      </button>
      <button
        type="button"
        class="toggle-chip"
        class:active={showConstellationLabels}
        onclick={() => (showConstellationLabels = !showConstellationLabels)}
      >
        {t("starmap.layer.conLabels")}
      </button>
      <button
        type="button"
        class="toggle-chip"
        class:active={showStarLabels}
        onclick={() => (showStarLabels = !showStarLabels)}
      >
        {t("starmap.layer.starLabels")}
      </button>
      <button
        type="button"
        class="toggle-chip"
        class:active={showPlanets}
        onclick={() => (showPlanets = !showPlanets)}
      >
        {t("starmap.layer.planets")}
      </button>
      <button
        type="button"
        class="toggle-chip"
        class:active={showMilkyWay}
        onclick={() => (showMilkyWay = !showMilkyWay)}
      >
        {t("starmap.layer.milkyWay")}
      </button>
      <button
        type="button"
        class="toggle-chip"
        class:active={showEcliptic}
        onclick={() => (showEcliptic = !showEcliptic)}
      >
        {t("starmap.layer.ecliptic")}
      </button>
      <button
        type="button"
        class="toggle-chip"
        class:active={showAltAzGrid}
        onclick={() => (showAltAzGrid = !showAltAzGrid)}
      >
        {t("starmap.layer.altAzGrid")}
      </button>
      <button
        type="button"
        class="toggle-chip"
        class:active={showEqGrid}
        onclick={() => (showEqGrid = !showEqGrid)}
      >
        {t("starmap.layer.eqGrid")}
      </button>
      <button
        type="button"
        class="toggle-chip"
        class:active={showGround}
        onclick={() => (showGround = !showGround)}
      >
        {t("starmap.layer.ground")}
      </button>
    </div>

    <div class="mag-control">
      <label for="starmap-mag-slider">
        {t("starmap.magLimit")}: <strong>≤ {magLimit.toFixed(1)}</strong>
      </label>
      <input
        id="starmap-mag-slider"
        type="range"
        min="2.0"
        max="8.0"
        step="0.1"
        bind:value={magLimit}
      />
      <div class="mag-presets">
        <button type="button" onclick={() => (magLimit = 4.0)}>{t("starmap.skyCity")}</button>
        <button type="button" onclick={() => (magLimit = 6.0)}>{t("starmap.skyDark")}</button>
        <button type="button" onclick={() => (magLimit = 8.0)}>{t("starmap.skyAll")}</button>
      </div>
    </div>
  </div>

  <!-- Brightest Visible Stars Quick-Jump List -->
  <div class="bright-section">
    <div class="bright-header">
      <h3>{t("starmap.brightestVisible")}</h3>
      <span class="bright-hint">{t("starmap.clickToInspect")}</span>
    </div>
    <div class="bright-grid">
      {#each bodies.filter((b) => b.altitude > 0 && b.kind !== "sun") as body}
        <button
          type="button"
          class="bright-card"
          class:selected={selected?.kind === "body" && selected.body.id === body.id}
          onclick={() => {
            selected = { kind: "body", body };
            mapRef?.focusHorizontal(body.altitude, body.azimuth);
          }}
        >
          <span class="bright-dot" style="background: {body.color};"></span>
          <div class="bright-info">
            <span class="bright-name">
              {body.symbol} {i18n.locale === "zh-CN" ? body.nameZh : body.name}
            </span>
            <span class="bright-meta">
              {getCompassLabel(body.azimuth, i18n.locale)} · {body.altitude.toFixed(0)}°
            </span>
          </div>
          <span class="bright-mag">{body.mag.toFixed(1)}</span>
        </button>
      {/each}

      {#each visibleStats.brightest as item}
        <button
          type="button"
          class="bright-card"
          class:selected={selected?.kind === "star" && selected.star.hr === item.star.hr}
          onclick={() => {
            selected = { kind: "star", star: item.star };
            mapRef?.focusEquatorial(item.star.ra, item.star.dec);
          }}
        >
          <span class="bright-dot" style="background: {bvToHex(item.star.bv)};"></span>
          <div class="bright-info">
            <span class="bright-name">{starPrimaryName(item.star)}</span>
            <span class="bright-meta">
              {item.star.con} · {getCompassLabel(item.azimuth, i18n.locale)} {item.altitude.toFixed(0)}°
            </span>
          </div>
          <span class="bright-mag">{item.star.mag.toFixed(2)}</span>
        </button>
      {/each}
    </div>
  </div>
</div>

<style>
  .starmap-tool {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .controls-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md, 10px);
  }

  .control-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .loc-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    background: var(--bg-subtle, rgba(148, 163, 184, 0.08));
    border: 1px solid var(--border);
    border-radius: 8px;
    color: var(--text);
    cursor: pointer;
    font-size: 13px;
    transition: border-color 0.15s;
  }

  .loc-btn:hover {
    border-color: var(--accent);
  }

  .loc-name {
    font-weight: 600;
  }

  .loc-coords {
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono, monospace);
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg-subtle, transparent);
    color: var(--text);
    cursor: pointer;
  }

  .icon-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }

  .dt-input {
    padding: 5px 8px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--bg);
    color: var(--text);
    font-size: 13px;
    font-family: var(--font-mono, monospace);
  }

  .time-presets {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .pill-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 5px 9px;
    font-size: 12px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    cursor: pointer;
  }

  .pill-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }

  .play-btn.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }

  .geo-toast {
    padding: 8px 12px;
    border-radius: 8px;
    font-size: 12px;
    background: rgba(16, 185, 129, 0.12);
    border: 1px solid rgba(16, 185, 129, 0.35);
    color: var(--text);
  }

  .geo-toast.error {
    background: rgba(239, 68, 68, 0.12);
    border-color: rgba(239, 68, 68, 0.35);
  }

  .picker-drawer {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px;
  }

  .picker-drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
    font-weight: 600;
    font-size: 14px;
  }

  .close-btn {
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    font-size: 15px;
    padding: 4px 8px;
  }

  .stage-container {
    position: relative;
    width: 100%;
    height: min(68vh, 660px);
    min-height: 460px;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid var(--border);
    background: #030712;
  }

  .stage-container.fullscreen {
    height: 100vh;
    border-radius: 0;
    border: none;
  }

  /* Floating HUDs inside 3D stage */
  .hud-search {
    position: absolute;
    top: 12px;
    left: 12px;
    z-index: 10;
    width: min(280px, calc(100% - 210px));
  }

  .search-box {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    background: rgba(15, 23, 42, 0.78);
    backdrop-filter: blur(8px);
    border: 1px solid rgba(148, 163, 184, 0.28);
    border-radius: 8px;
    color: #e2e8f0;
  }

  .search-box input {
    flex: 1;
    min-width: 0;
    background: transparent;
    border: none;
    outline: none;
    color: #f8fafc;
    font-size: 12.5px;
  }

  .search-box input::placeholder {
    color: #94a3b8;
  }

  .clear-search {
    background: transparent;
    border: none;
    color: #94a3b8;
    cursor: pointer;
    font-size: 12px;
    padding: 0 2px;
  }

  .search-dropdown {
    margin-top: 4px;
    max-height: 280px;
    overflow-y: auto;
    background: rgba(15, 23, 42, 0.94);
    backdrop-filter: blur(10px);
    border: 1px solid rgba(148, 163, 184, 0.3);
    border-radius: 8px;
    padding: 4px;
  }

  .search-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    background: transparent;
    border: none;
    border-radius: 6px;
    color: #f1f5f9;
    text-align: left;
    cursor: pointer;
  }

  .search-item:hover {
    background: rgba(56, 189, 248, 0.16);
  }

  .search-item-main {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .search-item-label {
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .search-item-sub {
    font-size: 11px;
    color: #94a3b8;
  }

  .vis-dot {
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 99px;
    background: rgba(148, 163, 184, 0.2);
    color: #94a3b8;
    white-space: nowrap;
  }

  .vis-dot.above {
    background: rgba(34, 197, 94, 0.2);
    color: #86efac;
  }

  .hud-actions {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 10;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .mode-switch {
    display: inline-flex;
    background: rgba(15, 23, 42, 0.78);
    backdrop-filter: blur(8px);
    border: 1px solid rgba(148, 163, 184, 0.28);
    border-radius: 8px;
    padding: 2px;
  }

  .mode-switch button {
    padding: 4px 9px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: #cbd5e1;
    font-size: 11.5px;
    cursor: pointer;
  }

  .mode-switch button.active {
    background: rgba(56, 189, 248, 0.28);
    color: #e0f2fe;
    font-weight: 600;
  }

  .hud-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    background: rgba(15, 23, 42, 0.78);
    backdrop-filter: blur(8px);
    border: 1px solid rgba(148, 163, 184, 0.28);
    color: #e2e8f0;
    font-size: 15px;
    cursor: pointer;
  }

  .hud-btn:hover {
    border-color: #38bdf8;
    color: #7dd3fc;
  }

  .hud-sensor-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 30px;
    padding: 0 10px;
    border-radius: 8px;
    background: rgba(15, 23, 42, 0.78);
    backdrop-filter: blur(8px);
    border: 1px solid rgba(148, 163, 184, 0.28);
    color: #e2e8f0;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s;
  }

  .hud-sensor-btn:hover {
    border-color: #38bdf8;
    color: #7dd3fc;
  }

  .hud-sensor-btn.active {
    background: rgba(16, 185, 129, 0.28);
    border-color: #34d399;
    color: #a7f3d0;
    box-shadow: 0 0 12px rgba(16, 185, 129, 0.35);
  }

  .hud-telemetry {
    position: absolute;
    left: 12px;
    bottom: 10px;
    z-index: 8;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: 8px;
    background: rgba(15, 23, 42, 0.72);
    backdrop-filter: blur(6px);
    border: 1px solid rgba(148, 163, 184, 0.2);
    color: #cbd5e1;
    font-size: 11px;
    font-family: var(--font-mono, monospace);
    pointer-events: none;
  }

  .hud-telemetry .sep {
    opacity: 0.4;
  }

  /* Selected Star Inspector Card */
  .inspector-card {
    position: absolute;
    right: 12px;
    bottom: 12px;
    z-index: 12;
    width: min(310px, calc(100% - 24px));
    padding: 12px 14px;
    background: rgba(15, 23, 42, 0.9);
    backdrop-filter: blur(12px);
    border: 1px solid rgba(56, 189, 248, 0.45);
    border-radius: 12px;
    color: #f1f5f9;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  }

  .inspector-header {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
  }

  .star-swatch {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .body-swatch {
    width: 24px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    color: #0f172a;
    font-weight: 700;
  }

  .inspector-titles {
    flex: 1;
    min-width: 0;
  }

  .inspector-title {
    font-size: 15px;
    font-weight: 700;
    line-height: 1.2;
  }

  .inspector-sub {
    font-size: 11.5px;
    color: #94a3b8;
    margin-top: 2px;
  }

  .inspector-close {
    background: transparent;
    border: none;
    color: #94a3b8;
    cursor: pointer;
    font-size: 14px;
    padding: 2px 6px;
  }

  .inspector-close:hover {
    color: #f8fafc;
  }

  .inspector-status {
    display: inline-block;
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 99px;
    margin-bottom: 8px;
    background: rgba(148, 163, 184, 0.2);
    color: #cbd5e1;
  }

  .inspector-status.above {
    background: rgba(34, 197, 94, 0.2);
    color: #86efac;
  }

  .inspector-grid {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
  }

  .info-row {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.12);
    padding-bottom: 4px;
  }

  .info-k {
    color: #94a3b8;
    flex-shrink: 0;
  }

  .info-v {
    text-align: right;
    color: #f8fafc;
    font-weight: 500;
  }

  .info-v small {
    color: #94a3b8;
    font-weight: 400;
  }

  .info-v.mono {
    font-family: var(--font-mono, monospace);
    font-size: 11px;
  }

  .center-btn {
    margin-top: 10px;
    width: 100%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid rgba(56, 189, 248, 0.45);
    background: rgba(56, 189, 248, 0.15);
    color: #bae6fd;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .center-btn:hover {
    background: rgba(56, 189, 248, 0.28);
  }

  /* Layers & Limiting Magnitude Panel */
  .layers-panel {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 10px;
  }

  .layer-toggles {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .toggle-chip {
    padding: 5px 10px;
    font-size: 12px;
    border-radius: 99px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-muted);
    cursor: pointer;
    transition: all 0.15s;
  }

  .toggle-chip.active {
    background: rgba(56, 189, 248, 0.15);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }

  .mag-control {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .mag-control strong {
    color: var(--text);
    font-family: var(--font-mono, monospace);
  }

  .mag-control input[type="range"] {
    width: 110px;
    accent-color: var(--accent);
  }

  .mag-presets {
    display: inline-flex;
    gap: 4px;
  }

  .mag-presets button {
    padding: 3px 7px;
    font-size: 11px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-muted);
    cursor: pointer;
  }

  .mag-presets button:hover {
    border-color: var(--accent);
    color: var(--accent);
  }

  /* Brightest Visible Stars */
  .bright-section {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px;
  }

  .bright-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }

  .bright-header h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .bright-hint {
    font-size: 12px;
    color: var(--text-muted);
  }

  .bright-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
    gap: 8px;
  }

  .bright-card {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    text-align: left;
    cursor: pointer;
    transition: border-color 0.15s;
  }

  .bright-card:hover,
  .bright-card.selected {
    border-color: var(--accent);
  }

  .bright-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .bright-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .bright-name {
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .bright-meta {
    font-size: 11px;
    color: var(--text-muted);
  }

  .bright-mag {
    font-size: 11.5px;
    font-family: var(--font-mono, monospace);
    color: var(--text-muted);
  }

  @media (max-width: 720px) {
    .stage-container {
      height: 520px;
    }
    .hud-search {
      width: calc(100% - 24px);
    }
    .hud-actions {
      top: 52px;
      right: 12px;
    }
    .hud-telemetry {
      display: none;
    }
  }
</style>
