<script lang="ts">
  import { onDestroy } from "svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { findClosestMajorCity, findDefaultCityForTimeZone } from "./cities-data";
  import DaylightCurveChart from "./DaylightCurveChart.svelte";
  import EarthViewChart from "./EarthViewChart.svelte";
  import {
    addOrUpdateLocation,
    loadLastLocation,
    loadSavedLocations,
    removeSavedLocation,
    saveLastLocation,
    type SavedLocation,
  } from "./location-storage";
  import LocationPicker from "./LocationPicker.svelte";
  import {
    getDailyMoonEvents,
    getDailyMoonPath,
    getMoonIllumination,
    getMoonPosition,
    getSublunarPoint,
  } from "./lunar-engine";
  import MoonPhaseCard from "./MoonPhaseCard.svelte";
  import SkyDomeChart from "./SkyDomeChart.svelte";
  import {
    dateToDayOfYear,
    dayOfYearToDate,
    daysInYear,
    estimateUtcZoneFromLng,
    formatDuration,
    formatLat,
    formatLng,
    formatTimeInZone,
    formatUtcOffset,
    getCompassLabel,
    getDailySolarPath,
    getDailySunEvents,
    getLocalParts,
    getSolarPosition,
    getSubsolarPoint,
    getTimeZoneOffsetMinutes,
    localDateTimeToUtc,
  } from "./solar-engine";

  // Determine default location: last used location first, otherwise city matching browser timezone
  function detectInitialLocation() {
    const last = loadLastLocation();
    if (last) {
      return {
        name: last.name,
        lat: last.lat,
        lng: last.lng,
        tz: last.timeZone,
      };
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

  function pad2(n: number): string {
    return String(n).padStart(2, "0");
  }

  const params = createToolParams({
    lat: initLoc.lat,
    lng: initLoc.lng,
    tz: initLoc.tz,
    name: initLoc.name,
    date: `${initParts.year}-${pad2(initParts.month)}-${pad2(initParts.day)}`,
    time: `${pad2(initParts.hour)}:${pad2(initParts.minute)}`,
    view: "sky",
  });

  if (params.state.view !== "sky" && params.state.view !== "earth") {
    params.state.view = "sky";
  }

  // Validate numeric params
  if (!Number.isFinite(params.state.lat) || params.state.lat < -90 || params.state.lat > 90) {
    params.state.lat = initLoc.lat;
  }
  if (!Number.isFinite(params.state.lng) || params.state.lng < -180 || params.state.lng > 180) {
    params.state.lng = initLoc.lng;
  }

  let savedLocations = $state<SavedLocation[]>(loadSavedLocations());
  let showLocationPicker = $state(false);
  let geoLoading = $state(false);
  let geoStatus = $state<{ type: "success" | "error"; text: string } | null>(null);
  let geoStatusTimer: ReturnType<typeof setTimeout> | null = null;
  let isPlaying = $state(false);
  let animRaf: number | null = null;
  let lastFrameTs = 0;
  let fractionalMinutes = 0;

  // Parse date & time strings reactively
  let parsedDate = $derived.by(() => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(params.state.date);
    if (m) {
      return {
        year: Math.max(1900, Math.min(2100, parseInt(m[1], 10))),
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
    return { hour: 12, minute: 0, second: 0 };
  });

  let currentMinuteOfDay = $derived(parsedTime.hour * 60 + parsedTime.minute);
  let maxDayOfYear = $derived(daysInYear(parsedDate.year));
  let dayOfYear = $derived(dateToDayOfYear(parsedDate.year, parsedDate.month, parsedDate.day));

  // Compute UTC Date for selected local date/time in selected timezone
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

  let utcOffsetMinutes = $derived(getTimeZoneOffsetMinutes(targetUtcDate, params.state.tz));
  let utcOffsetLabel = $derived(formatUtcOffset(utcOffsetMinutes));

  // Core solar calculations
  let currentPos = $derived(getSolarPosition(targetUtcDate, params.state.lat, params.state.lng));

  let dailyEvents = $derived(
    getDailySunEvents(
      parsedDate.year,
      parsedDate.month,
      parsedDate.day,
      params.state.lat,
      params.state.lng,
      params.state.tz,
    ),
  );

  // 24-hour paths for Selected Date + Solstices & Equinox
  let selectedPath = $derived(
    getDailySolarPath(
      parsedDate.year,
      parsedDate.month,
      parsedDate.day,
      params.state.lat,
      params.state.lng,
      params.state.tz,
      96,
    ),
  );

  let summerSolsticePath = $derived(
    getDailySolarPath(parsedDate.year, 6, 21, params.state.lat, params.state.lng, params.state.tz, 96),
  );

  let equinoxPath = $derived(
    getDailySolarPath(parsedDate.year, 3, 20, params.state.lat, params.state.lng, params.state.tz, 96),
  );

  let winterSolsticePath = $derived(
    getDailySolarPath(parsedDate.year, 12, 21, params.state.lat, params.state.lng, params.state.tz, 96),
  );

  // Core lunar & 3D Earth space calculations
  let moonPos = $derived(getMoonPosition(targetUtcDate, params.state.lat, params.state.lng));
  let moonIllumination = $derived(getMoonIllumination(targetUtcDate));
  let subsolar = $derived(getSubsolarPoint(targetUtcDate));
  let sublunar = $derived(getSublunarPoint(targetUtcDate));
  let moonEvents = $derived(
    getDailyMoonEvents(
      parsedDate.year,
      parsedDate.month,
      parsedDate.day,
      params.state.lat,
      params.state.lng,
      params.state.tz,
    ),
  );
  let moonPath = $derived(
    getDailyMoonPath(
      parsedDate.year,
      parsedDate.month,
      parsedDate.day,
      params.state.lat,
      params.state.lng,
      params.state.tz,
      96,
    ),
  );

  let daylightFormatted = $derived(formatDuration(dailyEvents.daylightMinutes));
  let nightFormatted = $derived(formatDuration(dailyEvents.nightMinutes));
  let compassDir = $derived(getCompassLabel(currentPos.azimuth, i18n.locale));
  let shadowDir = $derived(getCompassLabel(currentPos.shadowAzimuth, i18n.locale));

  // Short human-friendly date label for the Time of Year slider (e.g. "Jun 21" / "6月21日")
  let shortDateLabel = $derived.by(() => {
    const d = new Date(Date.UTC(parsedDate.year, parsedDate.month - 1, parsedDate.day));
    if (i18n.locale === "zh-CN") {
      return `${parsedDate.month}月${parsedDate.day}日`;
    }
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(d);
  });

  // Sync URL params, persist last used location & record history
  $effect(() => {
    const lat = params.state.lat;
    const lng = params.state.lng;
    const tz = params.state.tz;
    const name = params.state.name;
    const date = params.state.date;
    const time = params.state.time;
    const view = params.state.view;
    params.syncToUrl();
    saveLastLocation({ name, lat, lng, timeZone: tz });

    if (!isPlaying) {
      historyStore.recordDebounced("sun-calculator", {
        summary: `${name} · ${date} ${time} (${currentPos.altitude >= 0 ? "+" : ""}${currentPos.altitude.toFixed(1)}° / ${currentPos.azimuth.toFixed(1)}°)`,
        inputPreview: `${name} (${lat.toFixed(2)}, ${lng.toFixed(2)}) ${date} ${time}`,
        outputPreview: `Alt ${currentPos.altitude.toFixed(1)}°, Az ${currentPos.azimuth.toFixed(1)}°`,
        params: { lat, lng, tz, name, date, time, view },
      });
    }
  });

  // Animation loop for Play/Pause
  function stopAnimation() {
    isPlaying = false;
    if (animRaf !== null) {
      cancelAnimationFrame(animRaf);
      animRaf = null;
    }
  }

  function startAnimation() {
    if (isPlaying) return;
    isPlaying = true;
    fractionalMinutes = currentMinuteOfDay;
    lastFrameTs = performance.now();

    const tick = (now: number) => {
      if (!isPlaying) return;
      const dtSec = Math.min(0.1, (now - lastFrameTs) / 1000);
      lastFrameTs = now;
      // 1 full day (1440 min) in ~12 seconds => 120 min/sec
      fractionalMinutes = (fractionalMinutes + dtSec * 120) % 1440;
      const totalMin = Math.floor(fractionalMinutes);
      const hh = Math.floor(totalMin / 60);
      const mm = totalMin % 60;
      params.state.time = `${pad2(hh)}:${pad2(mm)}`;
      animRaf = requestAnimationFrame(tick);
    };
    animRaf = requestAnimationFrame(tick);
  }

  function togglePlay() {
    if (isPlaying) stopAnimation();
    else startAnimation();
  }

  onDestroy(() => {
    stopAnimation();
    if (geoStatusTimer) clearTimeout(geoStatusTimer);
  });

  function showGeoStatus(type: "success" | "error", text: string) {
    geoStatus = { type, text };
    if (geoStatusTimer) clearTimeout(geoStatusTimer);
    geoStatusTimer = setTimeout(() => {
      geoStatus = null;
    }, 6000);
  }

  function useCurrentLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      showGeoStatus("error", t("sun.loc.geoUnsupported"));
      return;
    }
    geoLoading = true;
    geoStatus = null;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        geoLoading = false;
        const gLat = Number(pos.coords.latitude.toFixed(4));
        const gLng = Number(pos.coords.longitude.toFixed(4));
        const nearest = findClosestMajorCity(gLat, gLng);
        const cityLabel =
          i18n.locale === "zh-CN" ? nearest.city.nameZh : nearest.city.name;

        let localTz = nearest.isMatched ? nearest.city.timeZone : estimateUtcZoneFromLng(gLng);
        try {
          const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          if (browserTz) localTz = browserTz;
        } catch {
          // keep fallback tz
        }

        const displayName = nearest.isMatched ? cityLabel : t("sun.loc.myLocation");
        params.state.name = displayName;
        params.state.lat = gLat;
        params.state.lng = gLng;
        params.state.tz = localTz;
        showLocationPicker = false;

        const distText =
          nearest.distanceKm < 1
            ? "< 1"
            : nearest.distanceKm < 10
              ? nearest.distanceKm.toFixed(1)
              : String(Math.round(nearest.distanceKm));

        if (nearest.isMatched) {
          showGeoStatus(
            "success",
            t("sun.loc.matchedCity", {
              city: `${nearest.city.flag} ${cityLabel}`,
              dist: distText,
            }),
          );
        } else {
          showGeoStatus(
            "success",
            t("sun.loc.locatedNearCity", {
              city: `${nearest.city.flag} ${cityLabel}`,
              dist: distText,
            }),
          );
        }
      },
      (err) => {
        geoLoading = false;
        if (err.code === err.PERMISSION_DENIED) {
          showGeoStatus("error", t("sun.loc.geoDenied"));
        } else if (err.code === err.TIMEOUT) {
          showGeoStatus("error", t("sun.loc.geoTimeout"));
        } else {
          showGeoStatus("error", t("sun.loc.geoUnavailable"));
        }
      },
      { enableHighAccuracy: false, timeout: 10000 },
    );
  }

  // Interactive handlers
  function setNow() {
    stopAnimation();
    const now = new Date();
    const p = getLocalParts(now, params.state.tz);
    params.state.date = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
    params.state.time = `${pad2(p.hour)}:${pad2(p.minute)}`;
  }

  function setDatePreset(month: number, day: number) {
    params.state.date = `${parsedDate.year}-${pad2(month)}-${pad2(day)}`;
  }

  function setMinuteOfDay(m: number) {
    const clamped = Math.max(0, Math.min(1439, Math.round(m)));
    const hh = Math.floor(clamped / 60);
    const mm = clamped % 60;
    params.state.time = `${pad2(hh)}:${pad2(mm)}`;
  }

  function jumpToDateTime(d: Date | null) {
    if (!d) return;
    stopAnimation();
    const p = getLocalParts(d, params.state.tz);
    params.state.time = `${pad2(p.hour)}:${pad2(p.minute)}`;
  }

  function handleDayOfYearInput(e: Event) {
    const val = Number((e.currentTarget as HTMLInputElement).value);
    const { month, day } = dayOfYearToDate(parsedDate.year, val);
    params.state.date = `${parsedDate.year}-${pad2(month)}-${pad2(day)}`;
  }

  function handleLatitudeSlider(e: Event) {
    const val = Number((e.currentTarget as HTMLInputElement).value);
    params.state.lat = val;
    params.state.name = `${formatLat(val)}, ${formatLng(params.state.lng)}`;
  }

  function handleSelectLocation(loc: { name: string; lat: number; lng: number; timeZone: string }) {
    params.state.name = loc.name;
    params.state.lat = loc.lat;
    params.state.lng = loc.lng;
    params.state.tz = loc.timeZone;
    showLocationPicker = false;
  }

  function handleSaveLocation(loc: { name: string; lat: number; lng: number; timeZone: string }) {
    const { list, saved } = addOrUpdateLocation(savedLocations, loc);
    savedLocations = list;
    params.state.name = saved.name;
    params.state.lat = saved.lat;
    params.state.lng = saved.lng;
    params.state.tz = saved.timeZone;
  }

  function handleDeleteSaved(id: string) {
    savedLocations = removeSavedLocation(savedLocations, id);
  }

  // Copyable plain-text summary
  let summaryCopyText = $derived.by(() => {
    const lines = [
      `${t("tool.sun-calculator.name")} — ${params.state.name}`,
      `${t("sun.loc.coordinates")}: ${formatLat(params.state.lat)}, ${formatLng(params.state.lng)} (${params.state.tz}, ${utcOffsetLabel})`,
      `${t("sun.ctrl.dateTime")}: ${params.state.date} ${params.state.time}`,
      `${t("sun.metric.altitude")}: ${currentPos.altitude >= 0 ? "+" : ""}${currentPos.altitude.toFixed(2)}°`,
      `${t("sun.metric.azimuth")}: ${currentPos.azimuth.toFixed(2)}° (${compassDir})`,
      `${t("sun.metric.daylight")}: ${daylightFormatted.text}`,
      `${t("sun.event.sunrise")}: ${formatTimeInZone(dailyEvents.sunrise.date, params.state.tz)}`,
      `${t("sun.metric.solarNoon")}: ${formatTimeInZone(dailyEvents.solarNoon, params.state.tz)} (${dailyEvents.solarNoonAltitude.toFixed(1)}°)`,
      `${t("sun.event.sunset")}: ${formatTimeInZone(dailyEvents.sunset.date, params.state.tz)}`,
      `${t("sun.moon.altitude")}: ${moonPos.altitude >= 0 ? "+" : ""}${moonPos.altitude.toFixed(2)}° | ${t("sun.moon.azimuth")}: ${moonPos.azimuth.toFixed(2)}° (${getCompassLabel(moonPos.azimuth, i18n.locale)})`,
      `${t("sun.moon.illumination")}: ${(moonIllumination.fraction * 100).toFixed(1)}% | ${t("sun.moon.moonrise")}: ${formatTimeInZone(moonEvents.moonrise.date, params.state.tz)} | ${t("sun.moon.moonset")}: ${formatTimeInZone(moonEvents.moonset.date, params.state.tz)}`,
    ];
    return lines.join("\n");
  });

  // Daily event rows for table
  let eventRows = $derived([
    { key: "sun.event.astroDawn", angle: "-18°", date: dailyEvents.astronomicalDawn, extra: "" },
    { key: "sun.event.nauticalDawn", angle: "-12°", date: dailyEvents.nauticalDawn, extra: "" },
    { key: "sun.event.civilDawn", angle: "-6°", date: dailyEvents.civilDawn, extra: "" },
    {
      key: "sun.event.sunrise",
      angle: "-0.83°",
      date: dailyEvents.sunrise.date,
      extra:
        dailyEvents.sunrise.azimuth !== null
          ? `${dailyEvents.sunrise.azimuth.toFixed(1)}° ${getCompassLabel(dailyEvents.sunrise.azimuth, i18n.locale)}`
          : "",
      highlight: true,
    },
    { key: "sun.event.goldenMorning", angle: "+6°", date: dailyEvents.goldenHourMorningEnd, extra: "" },
    {
      key: "sun.event.solarNoon",
      angle: `${dailyEvents.solarNoonAltitude >= 0 ? "+" : ""}${dailyEvents.solarNoonAltitude.toFixed(1)}°`,
      date: dailyEvents.solarNoon,
      extra: `${dailyEvents.solarNoonAzimuth.toFixed(1)}° ${getCompassLabel(dailyEvents.solarNoonAzimuth, i18n.locale)}`,
      highlight: true,
    },
    { key: "sun.event.goldenEvening", angle: "+6°", date: dailyEvents.goldenHourEveningStart, extra: "" },
    {
      key: "sun.event.sunset",
      angle: "-0.83°",
      date: dailyEvents.sunset.date,
      extra:
        dailyEvents.sunset.azimuth !== null
          ? `${dailyEvents.sunset.azimuth.toFixed(1)}° ${getCompassLabel(dailyEvents.sunset.azimuth, i18n.locale)}`
          : "",
      highlight: true,
    },
    { key: "sun.event.civilDusk", angle: "-6°", date: dailyEvents.civilDusk, extra: "" },
    { key: "sun.event.nauticalDusk", angle: "-12°", date: dailyEvents.nauticalDusk, extra: "" },
    { key: "sun.event.astroDusk", angle: "-18°", date: dailyEvents.astronomicalDusk, extra: "" },
    {
      key: "sun.event.solarMidnight",
      angle: `${dailyEvents.solarMidnightAltitude.toFixed(1)}°`,
      date: dailyEvents.solarMidnight,
      extra: "",
    },
  ]);
</script>

<div class="sun-tool">
  <!-- Top Controls Panel: Location + Date/Time -->
  <div class="panel top-bar-panel">
    <div class="top-controls">
      <!-- Location Summary Button + Use Current Location -->
      <div class="location-group">
        <button
          type="button"
          class="location-trigger"
          class:open={showLocationPicker}
          onclick={() => (showLocationPicker = !showLocationPicker)}
        >
          <span class="loc-icon">
            <Icon name="globe" size={16} />
          </span>
          <span class="loc-text">
            <span class="loc-name">{params.state.name}</span>
            <span class="loc-coords mono">
              {formatLat(params.state.lat)}, {formatLng(params.state.lng)} · {params.state.tz} ({utcOffsetLabel})
            </span>
          </span>
          <span class="loc-caret">
            {showLocationPicker ? t("sun.loc.closePicker") : t("sun.loc.change")}
          </span>
        </button>

        <button
          type="button"
          class="btn locate-btn"
          onclick={useCurrentLocation}
          disabled={geoLoading}
          title={t("sun.loc.useMyLocationHint")}
        >
          <Icon name="locate" size={15} />
          {geoLoading ? t("sun.loc.locating") : t("sun.loc.useMyLocation")}
        </button>
      </div>

      <!-- Date & Time Manual Inputs -->
      <div class="datetime-controls">
        <label class="dt-input-wrap">
          <span class="dt-label">{t("sun.ctrl.date")}</span>
          <input
            type="date"
            class="input mono dt-input"
            bind:value={params.state.date}
            oninput={() => stopAnimation()}
          />
        </label>
        <label class="dt-input-wrap">
          <span class="dt-label">{t("sun.ctrl.time")}</span>
          <input
            type="time"
            class="input mono dt-input"
            bind:value={params.state.time}
            oninput={() => stopAnimation()}
          />
        </label>
        <button type="button" class="btn btn-primary" onclick={setNow}>
          <Icon name="clock" size={14} />
          {t("sun.ctrl.now")}
        </button>
      </div>
    </div>

    {#if geoStatus}
      <div class="alert {geoStatus.type === 'error' ? 'alert-error' : 'alert-success'} geo-banner">
        <span>{geoStatus.text}</span>
        <button
          type="button"
          class="geo-dismiss"
          onclick={() => (geoStatus = null)}
          aria-label={t("nav.close")}
        >
          <Icon name="x" size={13} />
        </button>
      </div>
    {/if}

    {#if showLocationPicker}
      <div class="picker-drawer">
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
  </div>

  <!-- Main Interactive Showcase Card (Sky Dome / 3D Earth View Switcher) -->
  <div class="panel showcase-panel">
    <div class="view-switcher-bar">
      <div class="segmented">
        <button
          type="button"
          class:active={params.state.view === "sky"}
          onclick={() => (params.state.view = "sky")}
        >
          <Icon name="sun" size={14} />
          {t("sun.view.skyDome")}
        </button>
        <button
          type="button"
          class:active={params.state.view === "earth"}
          onclick={() => (params.state.view = "earth")}
        >
          <Icon name="globe" size={14} />
          {t("sun.view.earth3d")}
        </button>
      </div>
      <span class="view-mode-hint">
        {params.state.view === "sky" ? t("sun.view.skyHint") : t("sun.view.earthHint")}
      </span>
    </div>

    {#if params.state.view === "sky"}
      <SkyDomeChart
        {selectedPath}
        {summerSolsticePath}
        {equinoxPath}
        {winterSolsticePath}
        {currentPos}
        events={dailyEvents}
        {moonPath}
        {moonPos}
        {moonIllumination}
        {moonEvents}
        lat={params.state.lat}
        timeZone={params.state.tz}
        {isPlaying}
        onTogglePlay={togglePlay}
      />
    {:else}
      <EarthViewChart
        lat={params.state.lat}
        lng={params.state.lng}
        locationName={params.state.name}
        {subsolar}
        {sublunar}
        moonFraction={moonIllumination.fraction}
        {isPlaying}
        onTogglePlay={togglePlay}
      />
    {/if}

    <!-- 4-Column Key Metrics Strip -->
    <div class="metrics-strip">
      <div class="metric-cell">
        <div class="metric-label">{t("sun.metric.daylight")}</div>
        <div class="metric-val mono">{daylightFormatted.text}</div>
        {#if dailyEvents.condition === "polar_day"}
          <div class="metric-sub badge badge-warning">{t("sun.cond.polarDay")}</div>
        {:else if dailyEvents.condition === "polar_night"}
          <div class="metric-sub badge badge-primary">{t("sun.cond.polarNight")}</div>
        {:else}
          <div class="metric-sub mono">
            {formatTimeInZone(dailyEvents.sunrise.date, params.state.tz)} – {formatTimeInZone(dailyEvents.sunset.date, params.state.tz)}
          </div>
        {/if}
      </div>

      <div class="metric-cell">
        <div class="metric-label">{t("sun.metric.solarNoon")}</div>
        <div class="metric-val mono">{dailyEvents.solarNoonAltitude.toFixed(1)}°</div>
        <div class="metric-sub mono">{formatTimeInZone(dailyEvents.solarNoon, params.state.tz)}</div>
      </div>

      <div class="metric-cell">
        <div class="metric-label">{t("sun.metric.altitude")}</div>
        <div class="metric-val mono">
          {currentPos.altitude >= 0 ? "+" : ""}{currentPos.altitude.toFixed(1)}°
        </div>
        <div class="metric-sub">
          {currentPos.altitude >= 0 ? t("sun.state.aboveHorizon") : t("sun.state.belowHorizon")}
        </div>
      </div>

      <div class="metric-cell">
        <div class="metric-label">{t("sun.metric.azimuth")}</div>
        <div class="metric-val mono">{currentPos.azimuth.toFixed(1)}°</div>
        <div class="metric-sub">{compassDir}</div>
      </div>
    </div>

    <!-- Interactive Sliders Section -->
    <div class="sliders-section">
      <div class="sliders-row-2">
        <!-- Latitude Slider -->
        <div class="slider-group">
          <div class="slider-header">
            <label for="sun-lat-slider">{t("sun.slider.latitude")}</label>
            <span class="slider-readout mono">{formatLat(params.state.lat)}</span>
          </div>
          <input
            id="sun-lat-slider"
            type="range"
            min="-90"
            max="90"
            step="0.1"
            value={params.state.lat}
            oninput={handleLatitudeSlider}
            class="sun-range"
          />
        </div>

        <!-- Time of Year Slider -->
        <div class="slider-group">
          <div class="slider-header">
            <label for="sun-doy-slider">{t("sun.slider.timeOfYear")}</label>
            <span class="slider-readout mono">{shortDateLabel}</span>
          </div>
          <input
            id="sun-doy-slider"
            type="range"
            min="1"
            max={maxDayOfYear}
            step="1"
            value={dayOfYear}
            oninput={handleDayOfYearInput}
            class="sun-range"
          />
          <div class="preset-chips">
            <button type="button" class="chip" onclick={() => setDatePreset(3, 20)}>
              {t("sun.preset.vernalEquinox")}
            </button>
            <button type="button" class="chip" onclick={() => setDatePreset(6, 21)}>
              {t("sun.preset.summerSolstice")}
            </button>
            <button type="button" class="chip" onclick={() => setDatePreset(9, 22)}>
              {t("sun.preset.autumnEquinox")}
            </button>
            <button type="button" class="chip" onclick={() => setDatePreset(12, 21)}>
              {t("sun.preset.winterSolstice")}
            </button>
          </div>
        </div>
      </div>

      <!-- Time of Day Slider (Full Width) -->
      <div class="slider-group">
        <div class="slider-header">
          <label for="sun-tod-slider">{t("sun.slider.timeOfDay")}</label>
          <span class="slider-readout mono">{params.state.time}</span>
        </div>
        <input
          id="sun-tod-slider"
          type="range"
          min="0"
          max="1439"
          step="1"
          value={currentMinuteOfDay}
          oninput={(e) => {
            stopAnimation();
            setMinuteOfDay(Number((e.currentTarget as HTMLInputElement).value));
          }}
          class="sun-range"
        />
      </div>
    </div>
  </div>

  <!-- Moon Position & Phase Card -->
  <MoonPhaseCard
    {moonPos}
    illumination={moonIllumination}
    events={moonEvents}
    timeZone={params.state.tz}
    lat={params.state.lat}
    onJumpToTime={jumpToDateTime}
  />

  <!-- Detailed Calculations & 24h Curve Grid -->
  <div class="split-grid">
    <!-- Left: Daily Events & Twilight Schedule -->
    <div class="panel">
      <div class="section-header">
        <div>
          <h3 class="section-title">{t("sun.events.title")}</h3>
          <p class="section-desc">{t("sun.events.clickToJump")}</p>
        </div>
        <CopyButton text={summaryCopyText} label={t("sun.action.copySummary")} />
      </div>

      <table class="kv-table events-table">
        <thead>
          <tr>
            <th>{t("sun.events.colEvent")}</th>
            <th>{t("sun.events.colAngle")}</th>
            <th>{t("sun.events.colTime")}</th>
            <th>{t("sun.events.colAzimuth")}</th>
          </tr>
        </thead>
        <tbody>
          {#each eventRows as row}
            <tr class:highlight-row={row.highlight}>
              <td>{t(row.key)}</td>
              <td class="mono muted-cell">{row.angle}</td>
              <td class="mono">
                {#if row.date}
                  <button
                    type="button"
                    class="time-jump-btn mono"
                    onclick={() => jumpToDateTime(row.date)}
                    title={t("sun.events.jumpTooltip")}
                  >
                    {formatTimeInZone(row.date, params.state.tz, true)}
                  </button>
                {:else}
                  <span class="muted-cell">--:--:--</span>
                {/if}
              </td>
              <td class="mono muted-cell">{row.extra || "—"}</td>
            </tr>
          {/each}
        </tbody>
      </table>

      <div class="duration-footer">
        <span>{t("sun.metric.daylight")}: <strong class="mono">{daylightFormatted.text}</strong></span>
        <span>{t("sun.metric.night")}: <strong class="mono">{nightFormatted.text}</strong></span>
      </div>
    </div>

    <!-- Right: 24h Curve + Astronomical Details -->
    <div class="right-col">
      <div class="panel">
        <div class="section-header">
          <div>
            <h3 class="section-title">{t("sun.curve.title")}</h3>
            <p class="section-desc">{t("sun.curve.hint")}</p>
          </div>
          <span class="badge mono">{params.state.date}</span>
        </div>
        <DaylightCurveChart
          {selectedPath}
          {moonPath}
          {currentMinuteOfDay}
          {currentPos}
          {moonPos}
          onSelectMinute={(m) => {
            stopAnimation();
            setMinuteOfDay(m);
          }}
        />
      </div>

      <div class="panel">
        <div class="section-header">
          <div>
            <h3 class="section-title">{t("sun.astro.title")}</h3>
            <p class="section-desc">{t("sun.astro.subtitle")}</p>
          </div>
        </div>

        <table class="kv-table">
          <tbody>
            <tr>
              <th>{t("sun.astro.apparentAlt")}</th>
              <td class="mono">
                {currentPos.altitude >= 0 ? "+" : ""}{currentPos.altitude.toFixed(3)}°
              </td>
            </tr>
            <tr>
              <th>{t("sun.astro.geometricAlt")}</th>
              <td class="mono">
                {currentPos.geometricAltitude >= 0 ? "+" : ""}{currentPos.geometricAltitude.toFixed(3)}°
                <span class="muted-inline">({t("sun.astro.refraction")}: +{currentPos.refraction.toFixed(3)}°)</span>
              </td>
            </tr>
            <tr>
              <th>{t("sun.astro.azimuth")}</th>
              <td class="mono">{currentPos.azimuth.toFixed(3)}° ({compassDir})</td>
            </tr>
            <tr>
              <th>{t("sun.astro.zenith")}</th>
              <td class="mono">{currentPos.zenith.toFixed(3)}°</td>
            </tr>
            <tr>
              <th>{t("sun.astro.declination")}</th>
              <td class="mono">
                {currentPos.declination >= 0 ? "+" : ""}{currentPos.declination.toFixed(3)}°
              </td>
            </tr>
            <tr>
              <th>{t("sun.astro.rightAscension")}</th>
              <td class="mono">{currentPos.rightAscension.toFixed(3)}°</td>
            </tr>
            <tr>
              <th>{t("sun.astro.hourAngle")}</th>
              <td class="mono">
                {currentPos.hourAngle >= 0 ? "+" : ""}{currentPos.hourAngle.toFixed(3)}°
              </td>
            </tr>
            <tr>
              <th>{t("sun.astro.equationOfTime")}</th>
              <td class="mono">
                {currentPos.equationOfTime >= 0 ? "+" : ""}{currentPos.equationOfTime.toFixed(2)} {t("sun.unit.min")}
              </td>
            </tr>
            <tr>
              <th>{t("sun.astro.distance")}</th>
              <td class="mono">
                {currentPos.distanceAU.toFixed(6)} AU ({currentPos.distanceMillionKm.toFixed(2)} {t("sun.unit.millionKm")})
              </td>
            </tr>
            <tr>
              <th>{t("sun.astro.shadowRatio")}</th>
              <td class="mono">
                {#if currentPos.shadowRatio !== null}
                  {currentPos.shadowRatio.toFixed(2)}× ({t("sun.astro.shadowDir")}: {currentPos.shadowAzimuth.toFixed(1)}° {shadowDir})
                {:else}
                  {t("sun.astro.noShadow")}
                {/if}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</div>

<style>
  .sun-tool {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .top-bar-panel {
    padding: 12px 14px;
  }

  .top-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .location-group {
    flex: 1;
    min-width: 260px;
    display: flex;
    flex-wrap: wrap;
    align-items: stretch;
    gap: 8px;
  }

  .location-trigger {
    flex: 1;
    min-width: 220px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    text-align: left;
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .locate-btn {
    border-radius: var(--radius-md);
    padding: 8px 12px;
  }

  .geo-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 10px;
    margin-bottom: 0;
  }

  .geo-dismiss {
    border: none;
    background: transparent;
    color: inherit;
    opacity: 0.7;
    padding: 2px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 4px;
  }

  .geo-dismiss:hover {
    opacity: 1;
  }

  .location-trigger:hover,
  .location-trigger.open {
    border-color: var(--primary);
    background: var(--bg-subtle);
  }

  .loc-icon {
    color: var(--primary);
    display: inline-flex;
    flex-shrink: 0;
  }

  .loc-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }

  .loc-name {
    font-weight: 600;
    font-size: 14px;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .loc-coords {
    font-size: 11.5px;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .loc-caret {
    font-size: 12px;
    font-weight: 500;
    color: var(--primary);
    flex-shrink: 0;
  }

  .datetime-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 8px;
  }

  .dt-input-wrap {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .dt-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .dt-input {
    width: auto;
    padding: 6px 9px;
    height: 34px;
  }

  .picker-drawer {
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  /* Main Showcase Panel */
  .showcase-panel {
    padding: 0;
    overflow: hidden;
  }

  .view-switcher-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--border);
    background: color-mix(in srgb, var(--bg-subtle) 45%, var(--bg-elevated));
  }

  .view-switcher-bar .segmented button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .view-mode-hint {
    font-size: 12px;
    color: var(--text-muted);
  }

  .metrics-strip {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  @media (max-width: 680px) {
    .metrics-strip {
      grid-template-columns: repeat(2, 1fr);
    }
  }

  .metric-cell {
    padding: 14px 12px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    border-right: 1px solid var(--border);
  }

  .metric-cell:last-child {
    border-right: none;
  }

  @media (max-width: 680px) {
    .metric-cell:nth-child(2) {
      border-right: none;
    }
    .metric-cell:nth-child(1),
    .metric-cell:nth-child(2) {
      border-bottom: 1px solid var(--border);
    }
  }

  .metric-label {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .metric-val {
    font-size: 19px;
    font-weight: 700;
    color: var(--text);
    line-height: 1.25;
  }

  .metric-sub {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  /* Sliders Section */
  .sliders-section {
    padding: 16px 20px 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    background: var(--bg-elevated);
  }

  .sliders-row-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 20px;
  }

  @media (max-width: 720px) {
    .sliders-row-2 {
      grid-template-columns: 1fr;
      gap: 14px;
    }
  }

  .slider-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .slider-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13px;
    color: var(--text-secondary);
    font-weight: 500;
  }

  .slider-readout {
    font-weight: 600;
    color: var(--text);
    font-size: 13px;
  }

  .sun-range {
    width: 100%;
    accent-color: var(--primary);
    cursor: pointer;
    height: 6px;
  }

  .preset-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 2px;
  }

  .chip {
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    border-radius: 999px;
    padding: 2px 8px;
    font-size: 11.5px;
    transition:
      background 0.12s,
      color 0.12s,
      border-color 0.12s;
  }

  .chip:hover {
    background: var(--primary-soft);
    border-color: color-mix(in srgb, var(--primary) 40%, transparent);
    color: var(--primary);
  }

  /* Details Sections */
  .right-col {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .section-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
  }

  .section-title {
    margin: 0;
    font-size: 14.5px;
    font-weight: 600;
    color: var(--text);
  }

  .section-desc {
    margin: 2px 0 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .events-table .highlight-row {
    background: color-mix(in srgb, var(--warning) 8%, transparent);
    font-weight: 600;
  }

  .muted-cell {
    color: var(--text-muted);
  }

  .muted-inline {
    color: var(--text-muted);
    font-size: 12px;
    margin-left: 4px;
  }

  .time-jump-btn {
    border: none;
    background: transparent;
    padding: 2px 5px;
    margin: -2px -5px;
    border-radius: 4px;
    color: var(--primary);
    font-weight: 600;
  }

  .time-jump-btn:hover {
    background: var(--primary-soft);
    text-decoration: underline;
  }

  .duration-footer {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text-secondary);
  }
</style>
