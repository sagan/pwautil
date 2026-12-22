<script lang="ts">
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    SYNODIC_MONTH_DAYS,
    type DailyMoonEvents,
    type MoonIllumination,
    type MoonPhaseKey,
    type MoonPosition,
  } from "./lunar-engine";
  import { formatTimeInZone, getCompassLabel } from "./solar-engine";

  interface Props {
    moonPos: MoonPosition;
    illumination: MoonIllumination;
    events: DailyMoonEvents;
    timeZone: string;
    lat: number;
    onJumpToTime: (date: Date | null) => void;
  }

  let { moonPos, illumination, events, timeZone, lat, onJumpToTime }: Props = $props();

  const PHASE_LABEL_KEYS: Record<MoonPhaseKey, string> = {
    new: "sun.moon.phase.new",
    waxing_crescent: "sun.moon.phase.waxingCrescent",
    first_quarter: "sun.moon.phase.firstQuarter",
    waxing_gibbous: "sun.moon.phase.waxingGibbous",
    full: "sun.moon.phase.full",
    waning_gibbous: "sun.moon.phase.waningGibbous",
    last_quarter: "sun.moon.phase.lastQuarter",
    waning_crescent: "sun.moon.phase.waningCrescent",
  };

  const CYCLE_PHASES: { key: MoonPhaseKey; frac: number; waxing: boolean }[] = [
    { key: "new", frac: 0, waxing: true },
    { key: "waxing_crescent", frac: 0.25, waxing: true },
    { key: "first_quarter", frac: 0.5, waxing: true },
    { key: "waxing_gibbous", frac: 0.75, waxing: true },
    { key: "full", frac: 1, waxing: true },
    { key: "waning_gibbous", frac: 0.75, waxing: false },
    { key: "last_quarter", frac: 0.5, waxing: false },
    { key: "waning_crescent", frac: 0.25, waxing: false },
  ];

  /**
   * Build the SVG path for the illuminated portion of a lunar disc of radius `r` centered at (cx, cy).
   * In the Southern Hemisphere, the waxing/waning lit side is visually mirrored (180° rotated).
   */
  function buildMoonLitPath(
    cx: number,
    cy: number,
    r: number,
    fraction: number,
    isWaxing: boolean,
    southernHemisphere: boolean,
  ): string {
    if (fraction <= 0.003) return "";
    if (fraction >= 0.997) {
      return `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx} ${cy + r} A ${r} ${r} 0 1 1 ${cx} ${cy - r} Z`;
    }

    const litRight = southernHemisphere ? !isWaxing : isWaxing;
    const rx = Math.abs(2 * fraction - 1) * r;
    const topY = cy - r;
    const botY = cy + r;

    if (litRight) {
      // Right outer semicircle (top -> bottom clockwise: sweep=1)
      // Terminator (bottom -> top): crescent bends right (sweep=0), gibbous bends left (sweep=1)
      const termSweep = fraction < 0.5 ? 0 : 1;
      return `M ${cx} ${topY} A ${r} ${r} 0 0 1 ${cx} ${botY} A ${rx.toFixed(2)} ${r} 0 0 ${termSweep} ${cx} ${topY} Z`;
    } else {
      // Left outer semicircle (top -> bottom counter-clockwise: sweep=0)
      // Terminator (bottom -> top): crescent bends left (sweep=1), gibbous bends right (sweep=0)
      const termSweep = fraction < 0.5 ? 1 : 0;
      return `M ${cx} ${topY} A ${r} ${r} 0 0 0 ${cx} ${botY} A ${rx.toFixed(2)} ${r} 0 0 ${termSweep} ${cx} ${topY} Z`;
    }
  }

  let isSouth = $derived(lat < 0);
  let mainLitPath = $derived(
    buildMoonLitPath(64, 64, 52, illumination.fraction, illumination.isWaxing, isSouth),
  );
  let moonCompass = $derived(getCompassLabel(moonPos.azimuth, i18n.locale));
  let illuminationPct = $derived((illumination.fraction * 100).toFixed(1));
  let phaseName = $derived(t(PHASE_LABEL_KEYS[illumination.phaseKey]));
</script>

<div class="panel moon-panel">
  <div class="moon-header">
    <div>
      <h3 class="section-title">{t("sun.moon.title")}</h3>
      <p class="section-desc">{t("sun.moon.subtitle")}</p>
    </div>
    <span class="badge {moonPos.altitude >= 0 ? 'badge-primary' : ''}">
      {moonPos.altitude >= 0 ? t("sun.state.aboveHorizon") : t("sun.state.belowHorizon")}
    </span>
  </div>

  <div class="moon-body">
    <!-- Left: Moon Phase Visual Disc -->
    <div class="moon-disc-box">
      <svg viewBox="0 0 128 128" class="moon-svg" role="img" aria-label={phaseName}>
        <defs>
          <radialGradient id="moonDarkGrad" cx="42%" cy="38%" r="68%">
            <stop offset="0%" stop-color="#334155" />
            <stop offset="100%" stop-color="#0f172a" />
          </radialGradient>
          <radialGradient id="moonLitGrad" cx="38%" cy="34%" r="68%">
            <stop offset="0%" stop-color="#fefce8" />
            <stop offset="55%" stop-color="#f1f5f9" />
            <stop offset="100%" stop-color="#cbd5e1" />
          </radialGradient>
          <radialGradient id="moonHaloGrad" cx="50%" cy="50%" r="50%">
            <stop offset="72%" stop-color="#818cf8" stop-opacity="0.22" />
            <stop offset="100%" stop-color="#818cf8" stop-opacity="0" />
          </radialGradient>
          <clipPath id="moonLitClip">
            {#if mainLitPath}
              <path d={mainLitPath} />
            {/if}
          </clipPath>
        </defs>

        <!-- Soft lunar glow -->
        <circle cx="64" cy="64" r="62" fill="url(#moonHaloGrad)" />

        <!-- Unlit dark side (earthshine) -->
        <circle cx="64" cy="64" r="52" fill="url(#moonDarkGrad)" stroke="#475569" stroke-width="1.2" />

        <!-- Subtle craters on dark side -->
        <g opacity="0.16" fill="#020617">
          <circle cx="48" cy="46" r="11" />
          <circle cx="76" cy="52" r="14" />
          <circle cx="58" cy="76" r="9" />
          <circle cx="82" cy="78" r="7" />
        </g>

        <!-- Illuminated portion -->
        {#if mainLitPath}
          <path d={mainLitPath} fill="url(#moonLitGrad)" />
          <!-- Subtle lunar maria / craters clipped to lit side -->
          <g clip-path="url(#moonLitClip)" opacity="0.22" fill="#94a3b8">
            <circle cx="46" cy="48" r="13" />
            <circle cx="73" cy="47" r="11" />
            <circle cx="83" cy="66" r="9" />
            <circle cx="57" cy="72" r="10" />
            <circle cx="40" cy="68" r="7" />
            <circle cx="68" cy="88" r="6" />
          </g>
        {/if}

        <!-- Crisp outer limb ring -->
        <circle cx="64" cy="64" r="52" fill="none" stroke="rgba(148,163,184,0.35)" stroke-width="1" />
      </svg>

      <div class="phase-title">{phaseName}</div>
      <div class="phase-sub mono">
        {t("sun.moon.illumination")} {illuminationPct}% · {t("sun.moon.age", {
          days: illumination.ageDays.toFixed(1),
        })}
      </div>
    </div>

    <!-- Right: Lunar Position & Daily Events Grid -->
    <div class="moon-stats">
      <div class="moon-metric-grid">
        <div class="stat-card">
          <div class="stat-label">{t("sun.moon.altitude")}</div>
          <div class="stat-value moon-stat-val">
            {moonPos.altitude >= 0 ? "+" : ""}{moonPos.altitude.toFixed(1)}°
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-label">{t("sun.moon.azimuth")}</div>
          <div class="stat-value moon-stat-val">
            {moonPos.azimuth.toFixed(1)}° <span class="compass-tag">{moonCompass}</span>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-label">{t("sun.moon.moonrise")}</div>
          <div class="stat-value moon-stat-val">
            {#if events.moonrise.date}
              <button
                type="button"
                class="time-jump-btn mono"
                onclick={() => onJumpToTime(events.moonrise.date)}
                title={t("sun.events.jumpTooltip")}
              >
                {formatTimeInZone(events.moonrise.date, timeZone)}
              </button>
            {:else}
              <span class="muted">--:--</span>
            {/if}
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-label">{t("sun.moon.moonset")}</div>
          <div class="stat-value moon-stat-val">
            {#if events.moonset.date}
              <button
                type="button"
                class="time-jump-btn mono"
                onclick={() => onJumpToTime(events.moonset.date)}
                title={t("sun.events.jumpTooltip")}
              >
                {formatTimeInZone(events.moonset.date, timeZone)}
              </button>
            {:else}
              <span class="muted">--:--</span>
            {/if}
          </div>
        </div>
      </div>

      <table class="kv-table moon-kv">
        <tbody>
          <tr>
            <th>{t("sun.moon.transit")}</th>
            <td class="mono">
              <button
                type="button"
                class="time-jump-btn mono"
                onclick={() => onJumpToTime(events.transit)}
                title={t("sun.events.jumpTooltip")}
              >
                {formatTimeInZone(events.transit, timeZone)}
              </button>
              <span class="muted-inline">
                ({events.transitAltitude >= 0 ? "+" : ""}{events.transitAltitude.toFixed(1)}°)
              </span>
            </td>
          </tr>
          <tr>
            <th>{t("sun.moon.distance")}</th>
            <td class="mono">{Math.round(moonPos.distanceKm).toLocaleString()} km</td>
          </tr>
          <tr>
            <th>{t("sun.moon.raDec")}</th>
            <td class="mono">
              α {moonPos.rightAscension.toFixed(2)}° · δ {moonPos.declination >= 0 ? "+" : ""}{moonPos.declination.toFixed(2)}°
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <!-- 8-Phase Lunar Cycle Strip -->
  <div class="cycle-strip" aria-label={t("sun.moon.cycleLabel")}>
    {#each CYCLE_PHASES as item}
      {@const miniLit = buildMoonLitPath(14, 14, 11, item.frac, item.waxing, isSouth)}
      {@const active = illumination.phaseKey === item.key}
      <div class="cycle-item" class:active title={t(PHASE_LABEL_KEYS[item.key])}>
        <svg viewBox="0 0 28 28" class="mini-moon-svg" aria-hidden="true">
          <circle cx="14" cy="14" r="11" fill="#1e293b" stroke="#64748b" stroke-width="0.8" />
          {#if miniLit}
            <path d={miniLit} fill="#f1f5f9" />
          {/if}
        </svg>
        <span class="cycle-label">{t(PHASE_LABEL_KEYS[item.key])}</span>
      </div>
    {/each}
  </div>

  <div class="cycle-progress">
    <div class="cycle-progress-track">
      <div
        class="cycle-progress-fill"
        style="width: {(illumination.phase * 100).toFixed(1)}%;"
      ></div>
    </div>
    <span class="cycle-progress-text mono">
      {illumination.ageDays.toFixed(1)} / {SYNODIC_MONTH_DAYS.toFixed(1)} d
    </span>
  </div>
</div>

<style>
  .moon-panel {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .moon-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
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

  .moon-body {
    display: grid;
    grid-template-columns: 185px 1fr;
    gap: 16px;
    align-items: center;
  }

  @media (max-width: 680px) {
    .moon-body {
      grid-template-columns: 1fr;
    }
  }

  .moon-disc-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 12px 10px;
    border-radius: var(--radius-md);
    background: radial-gradient(
      circle at 50% 42%,
      rgba(99, 102, 241, 0.12) 0%,
      color-mix(in srgb, var(--bg-subtle) 65%, transparent) 72%
    );
    border: 1px solid var(--border);
  }

  .moon-svg {
    width: 112px;
    height: 112px;
    display: block;
  }

  .phase-title {
    margin-top: 8px;
    font-size: 14px;
    font-weight: 700;
    color: var(--text);
  }

  .phase-sub {
    margin-top: 2px;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .moon-stats {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }

  .moon-metric-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
  }

  @media (max-width: 960px) {
    .moon-metric-grid {
      grid-template-columns: repeat(2, 1fr);
    }
  }

  .moon-stat-val {
    font-size: 16px;
    margin-top: 2px;
  }

  .compass-tag {
    font-size: 12px;
    font-weight: 500;
    color: var(--text-muted);
  }

  .muted {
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
    padding: 0;
    color: var(--primary);
    font-weight: 600;
    font-size: inherit;
  }

  .time-jump-btn:hover {
    text-decoration: underline;
  }

  .moon-kv th {
    width: 34%;
  }

  .cycle-strip {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    gap: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  @media (max-width: 680px) {
    .cycle-strip {
      grid-template-columns: repeat(4, 1fr);
    }
  }

  .cycle-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 6px 4px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    opacity: 0.65;
    transition:
      opacity 0.15s,
      background 0.15s,
      border-color 0.15s;
  }

  .cycle-item.active {
    opacity: 1;
    background: var(--primary-soft);
    border-color: color-mix(in srgb, var(--primary) 40%, transparent);
  }

  .mini-moon-svg {
    width: 24px;
    height: 24px;
  }

  .cycle-label {
    font-size: 11px;
    color: var(--text-secondary);
    text-align: center;
    line-height: 1.2;
  }

  .cycle-item.active .cycle-label {
    color: var(--primary);
    font-weight: 600;
  }

  .cycle-progress {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .cycle-progress-track {
    flex: 1;
    height: 5px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .cycle-progress-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, #6366f1, #a78bfa);
  }

  .cycle-progress-text {
    font-size: 11.5px;
    color: var(--text-muted);
    flex-shrink: 0;
  }
</style>
