<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    DEFAULT_WORLD_CLOCK_ZONES,
    POPULAR_CITIES,
    formatUtcOffset,
    getAllTimeZones,
    getCityMeta,
    getLocalTimeZone,
    getTimeZoneAbbreviation,
    getTimeZoneOffsetMinutes,
    getZonedTimeInfo,
  } from "./world-clock";

  const STORAGE_KEY = "pwautil:world-clocks";

  function loadSavedZones(): string[] {
    if (typeof window === "undefined") return [...DEFAULT_WORLD_CLOCK_ZONES];
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((x) => typeof x === "string")) {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return [...DEFAULT_WORLD_CLOCK_ZONES];
  }

  const localTz = getLocalTimeZone();
  const allTimeZones = getAllTimeZones();

  let zones = $state<string[]>(loadSavedZones());
  let use24Hour = $state(true);
  let now = $state(new Date());

  // Timezone converter / meeting planner mode
  let plannerEnabled = $state(false);
  let plannerMinutesOffset = $state(0); // minutes from start of local today (0..1439)
  let plannerDateStr = $state(formatLocalDateInput(new Date()));

  // City search dropdown
  let searchQuery = $state("");
  let showAddDropdown = $state(false);

  function formatLocalDateInput(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  $effect(() => {
    const id = setInterval(() => {
      now = new Date();
    }, 250);
    return () => clearInterval(id);
  });

  $effect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(zones));
    } catch {
      // ignore
    }
  });

  function enablePlanner() {
    const cur = new Date();
    plannerDateStr = formatLocalDateInput(cur);
    plannerMinutesOffset = cur.getHours() * 60 + cur.getMinutes();
    plannerEnabled = true;
  }

  let effectiveDate = $derived.by(() => {
    if (!plannerEnabled) return now;
    const [y, m, d] = plannerDateStr.split("-").map(Number);
    if (!y || !m || !d) return now;
    const hh = Math.floor(plannerMinutesOffset / 60);
    const mm = plannerMinutesOffset % 60;
    return new Date(y, m - 1, d, hh, mm, 0);
  });

  // Analog clock angles
  let analogAngles = $derived.by(() => {
    const d = effectiveDate;
    const sec = d.getSeconds() + (plannerEnabled ? 0 : d.getMilliseconds() / 1000);
    const min = d.getMinutes() + sec / 60;
    const hr = (d.getHours() % 12) + min / 60;
    return {
      hour: hr * 30,
      minute: min * 6,
      second: sec * 6,
    };
  });

  let localInfo = $derived(getZonedTimeInfo(effectiveDate, localTz, localTz, i18n.locale, use24Hour));
  let localFullDate = $derived(
    new Intl.DateTimeFormat(i18n.locale, {
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "long",
    }).format(effectiveDate)
  );
  let localOffsetLabel = $derived(formatUtcOffset(getTimeZoneOffsetMinutes(effectiveDate, localTz)));
  let localAbbr = $derived(getTimeZoneAbbreviation(effectiveDate, localTz, i18n.locale));

  let worldCards = $derived(
    zones.map((tz) => ({
      meta: getCityMeta(tz),
      info: getZonedTimeInfo(effectiveDate, tz, localTz, i18n.locale, use24Hour),
    }))
  );

  let filteredTimeZones = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    const existing = new Set(zones);
    const popularMatches = POPULAR_CITIES.filter((c) => {
      if (existing.has(c.timeZone)) return false;
      if (!q) return true;
      return (
        c.timeZone.toLowerCase().includes(q) ||
        c.cityZh.toLowerCase().includes(q) ||
        c.cityEn.toLowerCase().includes(q) ||
        c.countryZh.toLowerCase().includes(q) ||
        c.countryEn.toLowerCase().includes(q)
      );
    }).map((c) => c.timeZone);

    if (!q) return popularMatches.slice(0, 12);

    const popularSet = new Set(popularMatches);
    const extra = allTimeZones.filter(
      (tz) => !existing.has(tz) && !popularSet.has(tz) && tz.toLowerCase().includes(q)
    );
    return [...popularMatches, ...extra].slice(0, 20);
  });

  function addZone(tz: string) {
    if (!zones.includes(tz)) {
      zones = [...zones, tz];
    }
    searchQuery = "";
    showAddDropdown = false;
  }

  function removeZone(tz: string) {
    zones = zones.filter((z) => z !== tz);
  }

  function resetZones() {
    zones = [...DEFAULT_WORLD_CLOCK_ZONES];
  }

  function formatDiffHours(h: number): string {
    if (h === 0) return t("dt.clock.sameAsLocal");
    const sign = h > 0 ? "+" : "";
    const str = Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`;
    return `${sign}${str}`;
  }

  function formatDayDiff(d: number): string {
    if (d === 0) return t("dt.cal.today");
    if (d > 0) return t("dt.cal.tomorrow");
    return t("dt.cal.yesterday");
  }

  function formatSliderTime(totalMin: number): string {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
</script>

<div class="clock-root">
  <!-- Local Clock Hero -->
  <div class="panel local-hero">
    <div class="analog-wrap" aria-hidden="true">
      <svg viewBox="0 0 120 120" class="analog-svg">
        <circle cx="60" cy="60" r="56" class="clock-face" />
        {#each Array(12) as _, i (i)}
          <line
            x1="60"
            y1="10"
            x2="60"
            y2={i % 3 === 0 ? 18 : 14}
            class={i % 3 === 0 ? "tick-major" : "tick-minor"}
            transform="rotate({i * 30} 60 60)"
          />
        {/each}
        <line
          x1="60"
          y1="60"
          x2="60"
          y2="30"
          class="hand-hour"
          transform="rotate({analogAngles.hour} 60 60)"
        />
        <line
          x1="60"
          y1="60"
          x2="60"
          y2="19"
          class="hand-minute"
          transform="rotate({analogAngles.minute} 60 60)"
        />
        <line
          x1="60"
          y1="70"
          x2="60"
          y2="16"
          class="hand-second"
          transform="rotate({analogAngles.second} 60 60)"
        />
        <circle cx="60" cy="60" r="3.2" class="hand-center" />
      </svg>
    </div>

    <div class="local-details">
      <div class="local-top-row">
        <span class="badge badge-primary">
          {plannerEnabled ? t("dt.clock.simulatedTime") : t("dt.clock.localTime")}
        </span>
        <span class="mono tz-meta">{localTz} · {localOffsetLabel} {localAbbr}</span>
      </div>

      <div class="digital-big mono">
        <span>{localInfo.timeStr}</span><span class="digital-sec">:{localInfo.secondsStr}</span>
        {#if localInfo.periodStr}
          <span class="digital-period">{localInfo.periodStr}</span>
        {/if}
      </div>

      <div class="local-date-line">{localFullDate}</div>

      <div class="local-actions">
        <div class="segmented">
          <button type="button" class:active={use24Hour} onclick={() => (use24Hour = true)}>24h</button>
          <button type="button" class:active={!use24Hour} onclick={() => (use24Hour = false)}>12h</button>
        </div>

        <button
          type="button"
          class="btn btn-sm"
          class:btn-primary={plannerEnabled}
          onclick={() => (plannerEnabled ? (plannerEnabled = false) : enablePlanner())}
        >
          {plannerEnabled ? t("dt.clock.backToLive") : t("dt.clock.meetingPlanner")}
        </button>

        <CopyButton text={effectiveDate.toISOString()} label="ISO" />
        <CopyButton text={String(Math.floor(effectiveDate.getTime() / 1000))} label="Unix" />
      </div>
    </div>
  </div>

  <!-- Interactive Time Zone Converter / Meeting Planner -->
  {#if plannerEnabled}
    <div class="panel planner-panel">
      <div class="planner-header">
        <div>
          <div class="field-label">{t("dt.clock.plannerTitle")}</div>
          <div class="muted-sm">{t("dt.clock.plannerHint")}</div>
        </div>
        <div class="planner-inputs">
          <input type="date" class="input planner-date" bind:value={plannerDateStr} />
          <span class="badge badge-primary mono" style="font-size: 13px; padding: 5px 10px">
            {formatSliderTime(plannerMinutesOffset)}
          </span>
        </div>
      </div>

      <input
        type="range"
        min="0"
        max="1439"
        step="15"
        class="planner-slider"
        bind:value={plannerMinutesOffset}
      />
      <div class="slider-ticks mono">
        <span>00:00</span>
        <span>06:00</span>
        <span>12:00</span>
        <span>18:00</span>
        <span>23:45</span>
      </div>
    </div>
  {/if}

  <!-- World Clocks Section -->
  <div class="panel">
    <div class="world-toolbar">
      <h3 class="section-title">{t("dt.clock.worldClocks")} ({zones.length})</h3>
      <div class="add-zone-wrap">
        <input
          type="search"
          class="input add-zone-input"
          placeholder={t("dt.clock.searchCity")}
          bind:value={searchQuery}
          onfocus={() => (showAddDropdown = true)}
          onblur={() => setTimeout(() => (showAddDropdown = false), 180)}
        />
        {#if showAddDropdown && filteredTimeZones.length > 0}
          <div class="tz-dropdown">
            {#each filteredTimeZones as tz (tz)}
              {@const m = getCityMeta(tz)}
              <button type="button" class="tz-option" onmousedown={() => addZone(tz)}>
                <span class="tz-opt-main">
                  <span>{m.flag}</span>
                  <strong>{i18n.locale === "zh-CN" ? m.cityZh : m.cityEn}</strong>
                  <span class="muted-sm">{i18n.locale === "zh-CN" ? m.countryZh : m.countryEn}</span>
                </span>
                <span class="mono muted-sm">{tz}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>
      <button type="button" class="btn btn-sm btn-ghost" onclick={resetZones}>
        {t("dt.clock.resetDefault")}
      </button>
    </div>

    <div class="world-grid">
      {#each worldCards as card (card.meta.timeZone)}
        <div class="world-card" class:is-business={plannerEnabled && card.info.isBusinessHour}>
          <div class="wc-top">
            <div class="wc-city">
              <span class="wc-flag">{card.meta.flag}</span>
              <div class="wc-names">
                <div class="wc-title">{i18n.locale === "zh-CN" ? card.meta.cityZh : card.meta.cityEn}</div>
                <div class="wc-sub mono">{card.meta.timeZone}</div>
              </div>
            </div>
            <div class="wc-top-actions">
              <span class="day-icon" title={card.info.isDaytime ? t("dt.clock.daytime") : t("dt.clock.nighttime")}>
                {card.info.isDaytime ? "☀️" : "🌙"}
              </span>
              <button
                type="button"
                class="remove-btn"
                onclick={() => removeZone(card.meta.timeZone)}
                title={t("dt.clock.remove")}
                aria-label={t("dt.clock.remove")}
              >
                ×
              </button>
            </div>
          </div>

          <div class="wc-time mono">
            <span>{card.info.timeStr}</span><span class="wc-sec">:{card.info.secondsStr}</span>
            {#if card.info.periodStr}
              <span class="wc-period">{card.info.periodStr}</span>
            {/if}
          </div>

          <div class="wc-bottom">
            <div class="wc-meta">
              <span>{card.info.dateStr} {card.info.weekdayStr}</span>
              <span class="dot">·</span>
              <span>{formatDayDiff(card.info.dayDiff)}</span>
              <span class="dot">·</span>
              <span class="mono">{formatDiffHours(card.info.diffFromBaseHours)}</span>
            </div>
            <div class="wc-badges">
              <span class="badge mono">{card.info.offsetLabel}</span>
              {#if plannerEnabled}
                <span class="badge" class:badge-success={card.info.isBusinessHour}>
                  {card.info.isBusinessHour ? t("dt.clock.workHours") : t("dt.clock.offHours")}
                </span>
              {/if}
              <CopyButton text={`${card.info.dateStr} ${card.info.timeStr}:${card.info.secondsStr} (${card.info.offsetLabel})`} />
            </div>
          </div>
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .clock-root {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .local-hero {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 24px;
    padding: 20px 24px;
  }

  .analog-wrap {
    width: 124px;
    height: 124px;
    flex-shrink: 0;
  }

  .analog-svg {
    width: 100%;
    height: 100%;
  }

  .clock-face {
    fill: var(--bg);
    stroke: var(--border-strong);
    stroke-width: 2.5;
  }

  .tick-major {
    stroke: var(--text);
    stroke-width: 2.2;
    stroke-linecap: round;
  }

  .tick-minor {
    stroke: var(--text-muted);
    stroke-width: 1.2;
    stroke-linecap: round;
  }

  .hand-hour {
    stroke: var(--text);
    stroke-width: 3.4;
    stroke-linecap: round;
  }

  .hand-minute {
    stroke: var(--text-secondary);
    stroke-width: 2.4;
    stroke-linecap: round;
  }

  .hand-second {
    stroke: var(--primary);
    stroke-width: 1.5;
    stroke-linecap: round;
  }

  .hand-center {
    fill: var(--primary);
  }

  .local-details {
    flex: 1;
    min-width: 240px;
  }

  .local-top-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .tz-meta {
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .digital-big {
    font-size: 44px;
    font-weight: 700;
    line-height: 1.15;
    margin: 6px 0 2px;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }

  .digital-sec {
    font-size: 28px;
    color: var(--text-muted);
    font-weight: 600;
  }

  .digital-period {
    font-size: 18px;
    color: var(--primary);
    margin-left: 6px;
  }

  .local-date-line {
    font-size: 14.5px;
    color: var(--text-secondary);
    margin-bottom: 12px;
  }

  .local-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .planner-panel {
    border-color: var(--primary);
    background: color-mix(in srgb, var(--primary-soft) 35%, var(--bg-elevated));
  }

  .planner-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 10px;
  }

  .planner-inputs {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .planner-date {
    width: auto;
    padding: 5px 8px;
    font-size: 13px;
  }

  .planner-slider {
    width: 100%;
    accent-color: var(--primary);
    cursor: pointer;
  }

  .slider-ticks {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: var(--text-muted);
    margin-top: 2px;
  }

  .world-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-bottom: 14px;
  }

  .section-title {
    margin: 0;
    font-size: 14.5px;
    font-weight: 600;
    margin-right: auto;
  }

  .add-zone-wrap {
    position: relative;
    width: 260px;
    max-width: 100%;
  }

  .add-zone-input {
    padding: 6px 10px;
    font-size: 13px;
  }

  .tz-dropdown {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    z-index: 20;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    max-height: 280px;
    overflow-y: auto;
    padding: 4px;
  }

  .tz-option {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 9px;
    border: none;
    background: transparent;
    border-radius: var(--radius-sm);
    text-align: left;
    font-size: 12.5px;
  }

  .tz-option:hover {
    background: var(--bg-subtle);
  }

  .tz-opt-main {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
  }

  .muted-sm {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .world-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
    gap: 12px;
  }

  .world-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 13px 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
    transition: border-color 0.15s;
  }

  .world-card.is-business {
    border-color: var(--success);
    background: color-mix(in srgb, var(--success-soft) 35%, var(--bg));
  }

  .wc-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }

  .wc-city {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .wc-flag {
    font-size: 20px;
    line-height: 1;
  }

  .wc-names {
    min-width: 0;
  }

  .wc-title {
    font-size: 13.5px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .wc-sub {
    font-size: 11px;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .wc-top-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .day-icon {
    font-size: 14px;
  }

  .remove-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    font-size: 17px;
    line-height: 1;
    padding: 2px 5px;
    border-radius: 4px;
  }

  .remove-btn:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .wc-time {
    font-size: 28px;
    font-weight: 700;
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
  }

  .wc-sec {
    font-size: 18px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .wc-period {
    font-size: 13px;
    color: var(--primary);
    margin-left: 4px;
  }

  .wc-bottom {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: auto;
  }

  .wc-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .dot {
    color: var(--text-muted);
  }

  .wc-badges {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
</style>
