<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    daysInMonth,
    getDayDetails,
    getIsoWeek,
    getYearHolidays,
    toIsoDate,
    type DayDetails,
    type HolidayItem,
    type HolidayRegion,
    type MoonPhaseInfo,
  } from "./calendar-data";

  const today = new Date();
  const todayIso = toIsoDate(today.getFullYear(), today.getMonth() + 1, today.getDate());

  let viewYear = $state(today.getFullYear());
  let viewMonth = $state(today.getMonth() + 1); // 1..12
  let selectedIso = $state(todayIso);

  let weekStartsMonday = $state(true);
  let showWeekNumbers = $state(true);
  let showLunar = $state(true);
  let showMoonPhase = $state(true);
  let enabledRegions = $state<HolidayRegion[]>(["cn", "jp", "us"]);

  const REGION_META: Array<{ id: HolidayRegion; flag: string; labelKey: string }> = [
    { id: "cn", flag: "🇨🇳", labelKey: "dt.cal.regionCn" },
    { id: "jp", flag: "🇯🇵", labelKey: "dt.cal.regionJp" },
    { id: "us", flag: "🇺🇸", labelKey: "dt.cal.regionUs" },
    { id: "eu", flag: "🇪🇺", labelKey: "dt.cal.regionEu" },
  ];

  function toggleRegion(r: HolidayRegion) {
    if (enabledRegions.includes(r)) {
      enabledRegions = enabledRegions.filter((x) => x !== r);
    } else {
      enabledRegions = [...enabledRegions, r];
    }
  }

  function prevMonth() {
    if (viewMonth === 1) {
      viewYear -= 1;
      viewMonth = 12;
    } else {
      viewMonth -= 1;
    }
  }

  function nextMonth() {
    if (viewMonth === 12) {
      viewYear += 1;
      viewMonth = 1;
    } else {
      viewMonth += 1;
    }
  }

  function jumpToToday() {
    const now = new Date();
    viewYear = now.getFullYear();
    viewMonth = now.getMonth() + 1;
    selectedIso = toIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
  }

  function selectDate(y: number, m: number, d: number) {
    selectedIso = toIsoDate(y, m, d);
    if (y !== viewYear || m !== viewMonth) {
      viewYear = y;
      viewMonth = m;
    }
  }

  interface GridCell {
    year: number;
    month: number;
    day: number;
    isoDate: string;
    inCurrentMonth: boolean;
    isToday: boolean;
    isWeekend: boolean;
    details: DayDetails;
  }

  interface GridWeek {
    isoWeek: number;
    days: GridCell[];
  }

  let weekdayHeaders = $derived.by(() => {
    const isZh = i18n.locale === "zh-CN";
    const names = isZh
      ? ["日", "一", "二", "三", "四", "五", "六"]
      : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return weekStartsMonday ? [...names.slice(1), names[0]] : names;
  });

  let calendarWeeks = $derived.by((): GridWeek[] => {
    const firstWeekday = new Date(viewYear, viewMonth - 1, 1).getDay(); // 0=Sun..6=Sat
    const offset = weekStartsMonday ? (firstWeekday + 6) % 7 : firstWeekday;
    const curDays = daysInMonth(viewYear, viewMonth);

    const prevY = viewMonth === 1 ? viewYear - 1 : viewYear;
    const prevM = viewMonth === 1 ? 12 : viewMonth - 1;
    const prevDays = daysInMonth(prevY, prevM);

    const nextY = viewMonth === 12 ? viewYear + 1 : viewYear;
    const nextM = viewMonth === 12 ? 1 : viewMonth + 1;

    const totalCells = Math.ceil((offset + curDays) / 7) * 7;
    const cells: GridCell[] = [];

    for (let i = 0; i < totalCells; i++) {
      let y: number, m: number, d: number, inCurrentMonth: boolean;
      if (i < offset) {
        y = prevY;
        m = prevM;
        d = prevDays - offset + i + 1;
        inCurrentMonth = false;
      } else if (i < offset + curDays) {
        y = viewYear;
        m = viewMonth;
        d = i - offset + 1;
        inCurrentMonth = true;
      } else {
        y = nextY;
        m = nextM;
        d = i - offset - curDays + 1;
        inCurrentMonth = false;
      }
      const details = getDayDetails(y, m, d, enabledRegions);
      cells.push({
        year: y,
        month: m,
        day: d,
        isoDate: details.isoDate,
        inCurrentMonth,
        isToday: details.isoDate === todayIso,
        isWeekend: details.weekday === 0 || details.weekday === 6,
        details,
      });
    }

    const weeks: GridWeek[] = [];
    for (let i = 0; i < cells.length; i += 7) {
      const slice = cells.slice(i, i + 7);
      // Use Thursday (or middle cell) for ISO week number
      const ref = slice[3] ?? slice[0];
      weeks.push({
        isoWeek: getIsoWeek(ref.year, ref.month, ref.day).week,
        days: slice,
      });
    }
    return weeks;
  });

  let selectedDetails = $derived.by(() => {
    const [y, m, d] = selectedIso.split("-").map(Number);
    return getDayDetails(y, m, d, enabledRegions);
  });

  let relativeDaysLabel = $derived.by(() => {
    const [sy, sm, sd] = selectedIso.split("-").map(Number);
    const [ty, tm, td] = todayIso.split("-").map(Number);
    const diff = Math.round((Date.UTC(sy, sm - 1, sd) - Date.UTC(ty, tm - 1, td)) / 86400000);
    if (diff === 0) return t("dt.cal.today");
    if (diff === 1) return t("dt.cal.tomorrow");
    if (diff === -1) return t("dt.cal.yesterday");
    return diff > 0 ? t("dt.cal.inDays", { n: diff }) : t("dt.cal.daysAgo", { n: Math.abs(diff) });
  });

  let monthHolidays = $derived.by(() => {
    const prefix = `${String(viewYear).padStart(4, "0")}-${String(viewMonth).padStart(2, "0")}-`;
    const list: Array<{ iso: string; day: number; item: HolidayItem }> = [];
    for (const region of enabledRegions) {
      const map = getYearHolidays(viewYear, region);
      for (const [iso, items] of map.entries()) {
        if (iso.startsWith(prefix)) {
          const day = Number(iso.slice(8, 10));
          for (const item of items) {
            list.push({ iso, day, item });
          }
        }
      }
    }
    list.sort((a, b) => a.day - b.day || a.item.region.localeCompare(b.item.region));
    return list;
  });

  let selectedMidnightSec = $derived.by(() => {
    const [y, m, d] = selectedIso.split("-").map(Number);
    return Math.floor(new Date(y, m - 1, d, 0, 0, 0).getTime() / 1000);
  });

  let selectedWeekdayLabel = $derived.by(() => {
    const [y, m, d] = selectedIso.split("-").map(Number);
    return new Intl.DateTimeFormat(i18n.locale, { weekday: "long" }).format(new Date(y, m - 1, d));
  });

  const YEAR_OPTIONS = Array.from({ length: 151 }, (_, i) => 1950 + i);
  const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

  function holidayLabel(h: HolidayItem): string {
    return i18n.locale === "zh-CN" ? h.name : h.nameEn;
  }

  function moonPhaseLabel(m: MoonPhaseInfo): string {
    return i18n.locale === "zh-CN" ? m.zh : m.en;
  }

  function regionFlag(r: HolidayRegion): string {
    return REGION_META.find((m) => m.id === r)?.flag ?? "";
  }
</script>

<div class="cal-layout">
  <div class="panel cal-main">
    <div class="cal-header">
      <div class="cal-nav">
        <button type="button" class="btn btn-sm" onclick={() => (viewYear -= 1)} title={t("dt.cal.prevYear")}>«</button>
        <button type="button" class="btn btn-sm" onclick={prevMonth} title={t("dt.cal.prevMonth")}>‹</button>
        <select class="select cal-select" bind:value={viewYear} aria-label="Year">
          {#each YEAR_OPTIONS as y (y)}
            <option value={y}>{y}</option>
          {/each}
        </select>
        <select class="select cal-select" bind:value={viewMonth} aria-label="Month">
          {#each MONTH_OPTIONS as m (m)}
            <option value={m}>
              {i18n.locale === "zh-CN"
                ? `${m}月`
                : new Intl.DateTimeFormat("en", { month: "short" }).format(new Date(2026, m - 1, 1))}
            </option>
          {/each}
        </select>
        <button type="button" class="btn btn-sm" onclick={nextMonth} title={t("dt.cal.nextMonth")}>›</button>
        <button type="button" class="btn btn-sm" onclick={() => (viewYear += 1)} title={t("dt.cal.nextYear")}>»</button>
        <button type="button" class="btn btn-primary btn-sm" onclick={jumpToToday}>{t("dt.cal.today")}</button>
      </div>

      <div class="cal-controls">
        <div class="segmented">
          <button type="button" class:active={weekStartsMonday} onclick={() => (weekStartsMonday = true)}>
            {t("dt.cal.monStart")}
          </button>
          <button type="button" class:active={!weekStartsMonday} onclick={() => (weekStartsMonday = false)}>
            {t("dt.cal.sunStart")}
          </button>
        </div>
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={showWeekNumbers} />
          <span>{t("dt.cal.weekNum")}</span>
        </label>
      </div>
    </div>

    <div class="overlay-bar">
      <span class="field-label" style="margin-right: 4px">{t("dt.cal.overlays")}:</span>
      <button
        type="button"
        class="overlay-chip"
        class:active={showLunar}
        onclick={() => (showLunar = !showLunar)}
      >
        🌙 {t("dt.cal.lunar")}
      </button>
      <button
        type="button"
        class="overlay-chip"
        class:active={showMoonPhase}
        onclick={() => (showMoonPhase = !showMoonPhase)}
      >
        🌓 {t("dt.cal.moonPhase")}
      </button>
      {#each REGION_META as r (r.id)}
        <button
          type="button"
          class="overlay-chip region-{r.id}"
          class:active={enabledRegions.includes(r.id)}
          onclick={() => toggleRegion(r.id)}
        >
          {r.flag} {t(r.labelKey)}
        </button>
      {/each}
    </div>

    <div class="cal-grid-wrap">
      <div class="cal-weekdays" class:with-wk={showWeekNumbers}>
        {#if showWeekNumbers}
          <div class="wk-head">W</div>
        {/if}
        {#each weekdayHeaders as wd (wd)}
          <div class="wd-head">{wd}</div>
        {/each}
      </div>

      <div class="cal-body">
        {#each calendarWeeks as week (week.days[0].isoDate)}
          <div class="cal-week-row" class:with-wk={showWeekNumbers}>
            {#if showWeekNumbers}
              <div class="wk-cell mono">{week.isoWeek}</div>
            {/if}
            {#each week.days as cell (cell.isoDate)}
              {@const isSelected = cell.isoDate === selectedIso}
              {@const primaryHoliday = cell.details.holidays[0]}
              <button
                type="button"
                class="day-cell"
                class:other-month={!cell.inCurrentMonth}
                class:is-today={cell.isToday}
                class:is-selected={isSelected}
                class:is-weekend={cell.isWeekend}
                class:has-public-holiday={cell.details.holidays.some((h) => h.isPublicHoliday)}
                onclick={() => selectDate(cell.year, cell.month, cell.day)}
              >
                <div class="day-top">
                  <span class="day-num">{cell.day}</span>
                  {#if cell.details.solarTerm && showLunar}
                    <span class="solar-tag">
                      {i18n.locale === "zh-CN" ? cell.details.solarTerm.zh : cell.details.solarTerm.en}
                    </span>
                  {/if}
                </div>
                {#if showLunar && cell.details.lunar.displayShort}
                  <div class="lunar-sub">{cell.details.lunar.displayShort}</div>
                {/if}
                {#if showMoonPhase}
                  <div
                    class="moon-sub"
                    class:is-major={cell.details.moonPhase.isMajor}
                    title={`${cell.details.moonPhase.emoji} ${moonPhaseLabel(cell.details.moonPhase)} (${t("dt.cal.moonIllumination", { p: cell.details.moonPhase.illumination })})`}
                  >
                    <span class="moon-icon">{cell.details.moonPhase.emoji}</span>
                    <span class="moon-name">{moonPhaseLabel(cell.details.moonPhase)}</span>
                  </div>
                {/if}
                {#if primaryHoliday}
                  <div
                    class="holiday-pill region-{primaryHoliday.region}"
                    title={cell.details.holidays.map((h) => `${regionFlag(h.region)} ${holidayLabel(h)}`).join(" / ")}
                  >
                    <span class="holiday-text">{holidayLabel(primaryHoliday)}</span>
                    {#if cell.details.holidays.length > 1}
                      <span class="holiday-more">+{cell.details.holidays.length - 1}</span>
                    {/if}
                  </div>
                {/if}
              </button>
            {/each}
          </div>
        {/each}
      </div>
    </div>
  </div>

  <div class="cal-sidebar">
    <div class="panel">
      <div class="selected-hero">
        <div class="selected-day-big mono">{selectedDetails.day}</div>
        <div class="selected-meta">
          <div class="selected-date-str mono">{selectedDetails.isoDate}</div>
          <div class="selected-weekday">{selectedWeekdayLabel}</div>
          <span class="badge badge-primary" style="margin-top: 4px">{relativeDaysLabel}</span>
        </div>
      </div>

      <div class="chip-stats">
        <span class="badge">{t("dt.cal.dayOfYear", { d: selectedDetails.dayOfYear, total: selectedDetails.daysInYear })}</span>
        <span class="badge">ISO W{selectedDetails.isoWeek}</span>
        <span class="badge">Q{selectedDetails.quarter}</span>
      </div>

      {#if selectedDetails.holidays.length > 0 || selectedDetails.solarTerm}
        <div class="detail-section">
          <div class="field-label">{t("dt.cal.holidaysAndTerms")}</div>
          <div class="holiday-list">
            {#if selectedDetails.solarTerm}
              <div class="holiday-item-row">
                <span class="badge badge-success">🌿 {t("dt.cal.solarTerm")}</span>
                <strong>
                  {selectedDetails.solarTerm.zh}
                  <span class="muted">({selectedDetails.solarTerm.en})</span>
                </strong>
              </div>
            {/if}
            {#each selectedDetails.holidays as h (`${h.region}-${h.nameEn}`)}
              <div class="holiday-item-row">
                <span class="badge region-badge-{h.region}">{regionFlag(h.region)} {h.region.toUpperCase()}</span>
                <span>
                  <strong>{holidayLabel(h)}</strong>
                  {#if i18n.locale === "zh-CN" && h.name !== h.nameEn}
                    <span class="muted">({h.nameEn})</span>
                  {/if}
                </span>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <div class="detail-section">
        <div class="field-label">{t("dt.cal.altCalendars")}</div>
        <table class="kv-table" style="margin-top: 6px">
          <tbody>
            {#if selectedDetails.lunar.fullText}
              <tr>
                <th>{t("dt.cal.chineseLunar")}</th>
                <td>
                  {selectedDetails.lunar.fullText}
                  {#if i18n.locale !== "zh-CN" && selectedDetails.lunar.zodiacEn}
                    <span class="muted">({selectedDetails.lunar.zodiacEn})</span>
                  {/if}
                </td>
              </tr>
            {/if}
            <tr>
              <th>{t("dt.cal.moonPhase")}</th>
              <td>
                <span>{selectedDetails.moonPhase.emoji} {moonPhaseLabel(selectedDetails.moonPhase)}</span>
                <span class="muted">
                  ({t("dt.cal.moonIllumination", { p: selectedDetails.moonPhase.illumination })},
                  {t("dt.cal.moonAge", { d: selectedDetails.moonPhase.age })})
                </span>
              </td>
            </tr>
            {#if selectedDetails.japaneseEra}
              <tr>
                <th>{t("dt.cal.japaneseEra")}</th>
                <td>{selectedDetails.japaneseEra}</td>
              </tr>
            {/if}
            {#if selectedDetails.islamicDate}
              <tr>
                <th>{t("dt.cal.islamic")}</th>
                <td>{selectedDetails.islamicDate}</td>
              </tr>
            {/if}
            {#if selectedDetails.hebrewDate}
              <tr>
                <th>{t("dt.cal.hebrew")}</th>
                <td>{selectedDetails.hebrewDate}</td>
              </tr>
            {/if}
            <tr>
              <th>Unix (00:00)</th>
              <td class="cell-copy mono">
                <span>{selectedMidnightSec}</span>
                <CopyButton text={String(selectedMidnightSec)} />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel">
      <div class="field-label" style="margin-bottom: 8px">
        {t("dt.cal.monthHolidays")} ({monthHolidays.length})
      </div>
      {#if monthHolidays.length === 0}
        <div class="muted" style="font-size: 13px">{t("dt.cal.noHolidays")}</div>
      {:else}
        <div class="month-holiday-list">
          {#each monthHolidays as entry (`${entry.iso}-${entry.item.region}-${entry.item.nameEn}`)}
            <button
              type="button"
              class="month-holiday-btn"
              class:active={entry.iso === selectedIso}
              onclick={() => selectDate(viewYear, viewMonth, entry.day)}
            >
              <span class="mh-date mono">{String(viewMonth).padStart(2, "0")}-{String(entry.day).padStart(2, "0")}</span>
              <span class="mh-flag">{regionFlag(entry.item.region)}</span>
              <span class="mh-name">{holidayLabel(entry.item)}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .cal-layout {
    display: grid;
    grid-template-columns: minmax(0, 1.85fr) minmax(270px, 1fr);
    gap: 14px;
    align-items: start;
  }

  @media (max-width: 960px) {
    .cal-layout {
      grid-template-columns: 1fr;
    }
  }

  .cal-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
  }

  .cal-nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .cal-select {
    width: auto;
    padding: 5px 8px;
    font-size: 13px;
    font-weight: 600;
  }

  .cal-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .overlay-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 12px;
    padding: 8px 10px;
    background: var(--bg-subtle);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
  }

  .overlay-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 9px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    transition: all 0.15s;
  }

  .overlay-chip:hover {
    border-color: var(--primary);
  }

  .overlay-chip.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 600;
  }

  .cal-weekdays,
  .cal-week-row {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 4px;
  }

  .cal-weekdays.with-wk,
  .cal-week-row.with-wk {
    grid-template-columns: 30px repeat(7, minmax(0, 1fr));
  }

  .cal-weekdays {
    margin-bottom: 6px;
  }

  .wk-head,
  .wd-head {
    text-align: center;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    padding: 4px 0;
  }

  .cal-body {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .wk-cell {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border-radius: var(--radius-sm);
  }

  .day-cell {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    min-height: 76px;
    padding: 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    text-align: left;
    gap: 2px;
    transition: border-color 0.12s, background 0.12s, box-shadow 0.12s;
    overflow: hidden;
  }

  .day-cell:hover {
    border-color: var(--border-strong);
    background: var(--bg-subtle);
  }

  .day-cell.is-weekend {
    background: color-mix(in srgb, var(--bg-subtle) 55%, var(--bg));
  }

  .day-cell.other-month {
    opacity: 0.42;
  }

  .day-cell.is-today {
    border-color: var(--primary);
    box-shadow: inset 0 0 0 1px var(--primary);
  }

  .day-cell.is-today .day-num {
    color: var(--primary);
    font-weight: 700;
  }

  .day-cell.is-selected {
    background: var(--primary-soft);
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  .day-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 3px;
  }

  .day-num {
    font-size: 14px;
    font-weight: 600;
    line-height: 1.2;
  }

  .day-cell.has-public-holiday .day-num {
    color: var(--danger);
  }

  .solar-tag {
    font-size: 10px;
    font-weight: 600;
    color: var(--success);
    background: var(--success-soft);
    padding: 0 4px;
    border-radius: 3px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 58px;
  }

  .lunar-sub {
    font-size: 11px;
    color: var(--text-muted);
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .moon-sub {
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: 10.5px;
    color: var(--text-muted);
    line-height: 1.2;
    overflow: hidden;
  }

  .moon-sub.is-major {
    color: var(--text-primary);
    font-weight: 600;
  }

  .moon-icon {
    flex-shrink: 0;
    font-size: 11px;
    line-height: 1;
  }

  .moon-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .holiday-pill {
    margin-top: auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px;
    font-size: 10.5px;
    line-height: 1.25;
    padding: 1px 4px;
    border-radius: 3px;
    font-weight: 500;
    overflow: hidden;
  }

  .holiday-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .holiday-more {
    flex-shrink: 0;
    font-size: 9.5px;
    opacity: 0.85;
  }

  .holiday-pill.region-cn,
  .region-badge-cn {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .holiday-pill.region-jp,
  .region-badge-jp {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .holiday-pill.region-us,
  .region-badge-us {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .holiday-pill.region-eu,
  .region-badge-eu {
    background: rgba(147, 51, 234, 0.14);
    color: #9333ea;
  }

  :global([data-theme="dark"]) .holiday-pill.region-eu,
  :global([data-theme="dark"]) .region-badge-eu {
    background: rgba(192, 132, 252, 0.18);
    color: #c084fc;
  }

  .cal-sidebar {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .selected-hero {
    display: flex;
    align-items: center;
    gap: 14px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }

  .selected-day-big {
    font-size: 42px;
    font-weight: 700;
    line-height: 1;
    color: var(--primary);
    min-width: 54px;
    text-align: center;
  }

  .selected-date-str {
    font-size: 14px;
    font-weight: 600;
  }

  .selected-weekday {
    font-size: 13px;
    color: var(--text-secondary);
  }

  .chip-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }

  .detail-section {
    margin-top: 14px;
  }

  .holiday-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 6px;
  }

  .holiday-item-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }

  .muted {
    color: var(--text-muted);
    font-weight: 400;
  }

  .cell-copy {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .month-holiday-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 240px;
    overflow-y: auto;
  }

  .month-holiday-btn {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: var(--bg);
    text-align: left;
    font-size: 12.5px;
    transition: background 0.12s, border-color 0.12s;
  }

  .month-holiday-btn:hover {
    background: var(--bg-subtle);
  }

  .month-holiday-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
  }

  .mh-date {
    color: var(--text-muted);
    font-size: 12px;
  }

  .mh-name {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
