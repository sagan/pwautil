<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    type DailyMoonEvents,
    type MoonIllumination,
    type MoonPathPoint,
    type MoonPosition,
  } from "./lunar-engine";
  import {
    formatTimeInZone,
    type DailySunEvents,
    type SolarPathPoint,
    type SolarPosition,
  } from "./solar-engine";

  interface Props {
    selectedPath: SolarPathPoint[];
    summerSolsticePath: SolarPathPoint[];
    equinoxPath: SolarPathPoint[];
    winterSolsticePath: SolarPathPoint[];
    currentPos: SolarPosition;
    events: DailySunEvents;
    moonPath: MoonPathPoint[];
    moonPos: MoonPosition;
    moonIllumination: MoonIllumination;
    moonEvents: DailyMoonEvents;
    lat: number;
    timeZone: string;
    isPlaying: boolean;
    onTogglePlay: () => void;
  }

  let {
    selectedPath,
    summerSolsticePath,
    equinoxPath,
    winterSolsticePath,
    currentPos,
    events,
    moonPath,
    moonPos,
    moonIllumination,
    moonEvents,
    lat,
    timeZone,
    isPlaying,
    onTogglePlay,
  }: Props = $props();

  let showMoon = $state(true);

  // Interactive 3D camera state (degrees)
  // Default matches the reference view: camera at NNW looking SSE, pitch ~22°
  const DEFAULT_CAM_AZ = -16;
  const DEFAULT_CAM_PITCH = 22;

  let camAz = $state(DEFAULT_CAM_AZ);
  let camPitch = $state(DEFAULT_CAM_PITCH);
  let isDragging = $state(false);
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartAz = DEFAULT_CAM_AZ;
  let dragStartPitch = DEFAULT_CAM_PITCH;

  const DEG2RAD = Math.PI / 180;
  const W = 640;
  const H = 370;
  const CX = W / 2;
  const CY = 202;
  const RADIUS = 150;

  let isCustomView = $derived(
    Math.abs(camAz - DEFAULT_CAM_AZ) > 0.5 || Math.abs(camPitch - DEFAULT_CAM_PITCH) > 0.5,
  );

  function resetCamera() {
    camAz = DEFAULT_CAM_AZ;
    camPitch = DEFAULT_CAM_PITCH;
  }

  function handlePointerDown(e: PointerEvent) {
    if ((e.target as HTMLElement)?.closest("button")) return;
    isDragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartAz = camAz;
    dragStartPitch = camPitch;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: PointerEvent) {
    if (!isDragging) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    camAz = dragStartAz + dx * 0.45;
    camPitch = Math.max(6, Math.min(78, dragStartPitch + dy * 0.35));
  }

  function handlePointerUp(e: PointerEvent) {
    if (!isDragging) return;
    isDragging = false;
    try {
      (e.currentTarget as Element).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }

  // 3D orthographic projection from celestial unit sphere (x=East, y=North, z=Up)
  let basis = $derived.by(() => {
    const az = camAz * DEG2RAD;
    const p = camPitch * DEG2RAD;
    // Camera position unit vector
    const cx = Math.sin(az) * Math.cos(p);
    const cy = Math.cos(az) * Math.cos(p);
    const cz = Math.sin(p);
    // Forward = -C
    const fx = -cx;
    const fy = -cy;
    const fz = -cz;
    // Right = normalize(F x (0, 0, 1)) = normalize((fy, -fx, 0))
    const rLen = Math.hypot(fy, -fx) || 1;
    const rx = fy / rLen;
    const ry = -fx / rLen;
    const rz = 0;
    // Up = R x F
    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;
    return { rx, ry, rz, ux, uy, uz, cx, cy, cz };
  });

  function project3D(x: number, y: number, z: number): { sx: number; sy: number; depth: number } {
    const b = basis;
    const sx = CX + (x * b.rx + y * b.ry + z * b.rz) * RADIUS;
    const sy = CY - (x * b.ux + y * b.uy + z * b.uz) * RADIUS;
    const depth = x * b.cx + y * b.cy + z * b.cz;
    return { sx, sy, depth };
  }

  function altAzTo3D(altDeg: number, azDeg: number, r = 1): [number, number, number] {
    const a = altDeg * DEG2RAD;
    const z = azDeg * DEG2RAD;
    const cosA = Math.cos(a);
    return [r * cosA * Math.sin(z), r * cosA * Math.cos(z), r * Math.sin(a)];
  }

  function projectAltAz(altDeg: number, azDeg: number, r = 1) {
    const [x, y, z] = altAzTo3D(altDeg, azDeg, r);
    return project3D(x, y, z);
  }

  /**
   * Build two SVG path strings for a solar path: one for above-horizon (alt >= 0) and one for below-horizon (alt < 0).
   * Interpolates exact horizon crossings (alt = 0) so the solid and dashed segments meet cleanly.
   */
  function buildSplitPath(points: { altitude: number; azimuth: number }[]): {
    above: string;
    below: string;
  } {
    const aboveSegs: string[] = [];
    const belowSegs: string[] = [];
    let curAbove: string[] = [];
    let curBelow: string[] = [];

    const flushAbove = () => {
      if (curAbove.length >= 2) aboveSegs.push("M " + curAbove.join(" L "));
      curAbove = [];
    };
    const flushBelow = () => {
      if (curBelow.length >= 2) belowSegs.push("M " + curBelow.join(" L "));
      curBelow = [];
    };

    const fmt = (p: { sx: number; sy: number }) => `${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`;

    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      const [x, y, z] = altAzTo3D(pt.altitude, pt.azimuth);
      const proj = project3D(x, y, z);

      if (i > 0) {
        const prev = points[i - 1];
        if ((prev.altitude >= 0) !== (pt.altitude >= 0)) {
          // Interpolate horizon crossing in 3D
          const [px, py, pz] = altAzTo3D(prev.altitude, prev.azimuth);
          const frac = (0 - pz) / (z - pz || 1e-6);
          const ix = px + (x - px) * frac;
          const iy = py + (y - py) * frac;
          const len = Math.hypot(ix, iy) || 1;
          const crossProj = project3D(ix / len, iy / len, 0);
          const crossStr = fmt(crossProj);

          if (prev.altitude >= 0) {
            curAbove.push(crossStr);
            flushAbove();
            curBelow.push(crossStr);
          } else {
            curBelow.push(crossStr);
            flushBelow();
            curAbove.push(crossStr);
          }
        }
      }

      if (pt.altitude >= 0) {
        curAbove.push(fmt(proj));
      } else {
        curBelow.push(fmt(proj));
      }
    }

    flushAbove();
    flushBelow();
    return {
      above: aboveSegs.join(" "),
      below: belowSegs.join(" "),
    };
  }

  function buildCirclePath(r: number, z = 0, segments = 72): string {
    const pts: string[] = [];
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * Math.PI * 2;
      const p = project3D(r * Math.sin(theta), r * Math.cos(theta), z);
      pts.push(`${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`);
    }
    return "M " + pts.join(" L ") + " Z";
  }

  function buildDomeArc(azStartDeg: number, segments = 36): string {
    const pts: string[] = [];
    for (let i = 0; i <= segments; i++) {
      const t = (i / segments) * Math.PI;
      const alt = Math.sin(t) >= 0 ? (t <= Math.PI / 2 ? t : Math.PI - t) / DEG2RAD : 0;
      const az = t <= Math.PI / 2 ? azStartDeg : azStartDeg + 180;
      const p = projectAltAz(alt, az, 1);
      pts.push(`${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`);
    }
    return "M " + pts.join(" L ");
  }

  // Horizon & dome geometry
  let horizonOuter = $derived(buildCirclePath(1, 0, 96));
  let horizonInner = $derived(buildCirclePath(0.5, 0, 64));
  let meridianArc = $derived(buildDomeArc(0, 40));
  let primeVerticalArc = $derived(buildDomeArc(90, 40));

  let axisN = $derived(project3D(0, 1, 0));
  let axisS = $derived(project3D(0, -1, 0));
  let axisE = $derived(project3D(1, 0, 0));
  let axisW = $derived(project3D(-1, 0, 0));
  let labelN = $derived(project3D(0, 1.15, 0));
  let labelS = $derived(project3D(0, -1.15, 0));
  let labelE = $derived(project3D(1.15, 0, 0));
  let labelW = $derived(project3D(-1.15, 0, 0));
  let zenithPt = $derived(project3D(0, 0, 1));
  let centerPt = $derived(project3D(0, 0, 0));
  let gnomonTop = $derived(project3D(0, 0, 0.14));

  // Solar & Lunar paths
  let winterSvg = $derived(buildSplitPath(winterSolsticePath));
  let equinoxSvg = $derived(buildSplitPath(equinoxPath));
  let summerSvg = $derived(buildSplitPath(summerSolsticePath));
  let selectedSvg = $derived(buildSplitPath(selectedPath));
  let moonSvg = $derived(buildSplitPath(moonPath));

  // Current Moon projection
  let moon3D = $derived(altAzTo3D(moonPos.altitude, moonPos.azimuth, 1));
  let moonProj = $derived(project3D(moon3D[0], moon3D[1], moon3D[2]));
  let moonGroundProj = $derived(project3D(moon3D[0], moon3D[1], 0));
  let moonAbove = $derived(moonPos.altitude >= 0);
  let moonRiseProj = $derived(
    moonEvents.moonrise.azimuth !== null ? projectAltAz(0, moonEvents.moonrise.azimuth, 1) : null,
  );
  let moonSetProj = $derived(
    moonEvents.moonset.azimuth !== null ? projectAltAz(0, moonEvents.moonset.azimuth, 1) : null,
  );
  let moonAltText = $derived(
    `☽ ${moonPos.altitude >= 0 ? "+" : ""}${moonPos.altitude.toFixed(1)}°`,
  );
  let moonBadgeX = $derived(clampX(moonProj.sx, 38));
  let moonBadgeY = $derived(clampY(moonProj.sy + (moonProj.sy < 85 ? 23 : -21), 13));

  // Mini moon lit-disc path centered at (0,0) with radius 6.5
  let miniMoonLitPath = $derived.by(() => {
    const r = 6.5;
    const f = moonIllumination.fraction;
    if (f <= 0.01) return "";
    if (f >= 0.99) return `M 0 ${-r} A ${r} ${r} 0 1 1 0 ${r} A ${r} ${r} 0 1 1 0 ${-r} Z`;
    const litRight = lat < 0 ? !moonIllumination.isWaxing : moonIllumination.isWaxing;
    const rx = Math.abs(2 * f - 1) * r;
    if (litRight) {
      const s = f < 0.5 ? 0 : 1;
      return `M 0 ${-r} A ${r} ${r} 0 0 1 0 ${r} A ${rx.toFixed(2)} ${r} 0 0 ${s} 0 ${-r} Z`;
    } else {
      const s = f < 0.5 ? 1 : 0;
      return `M 0 ${-r} A ${r} ${r} 0 0 0 0 ${r} A ${rx.toFixed(2)} ${r} 0 0 ${s} 0 ${-r} Z`;
    }
  });

  // Current sun & ground projection
  let sun3D = $derived(altAzTo3D(currentPos.altitude, currentPos.azimuth, 1));
  let sunProj = $derived(project3D(sun3D[0], sun3D[1], sun3D[2]));
  let sunGroundProj = $derived(project3D(sun3D[0], sun3D[1], 0));
  let sunAbove = $derived(currentPos.altitude >= 0);

  // Gnomon shadow on ground plane
  let shadowTipProj = $derived.by(() => {
    if (!sunAbove || currentPos.shadowRatio === null) return null;
    const len = Math.min(currentPos.shadowRatio * 0.14, 0.88);
    const sRad = currentPos.shadowAzimuth * DEG2RAD;
    return project3D(len * Math.sin(sRad), len * Math.cos(sRad), 0);
  });

  // Sunrise & Sunset points on horizon
  let riseProj = $derived(
    events.sunrise.azimuth !== null ? projectAltAz(0, events.sunrise.azimuth, 1) : null,
  );
  let setProj = $derived(
    events.sunset.azimuth !== null ? projectAltAz(0, events.sunset.azimuth, 1) : null,
  );

  let riseLabel = $derived(
    events.sunrise.date
      ? `${t("sun.chart.rise")} ${formatTimeInZone(events.sunrise.date, timeZone)}`
      : "",
  );
  let setLabel = $derived(
    events.sunset.date
      ? `${t("sun.chart.set")} ${formatTimeInZone(events.sunset.date, timeZone)}`
      : "",
  );

  let altBadgeText = $derived(
    `${currentPos.altitude >= 0 ? "+" : ""}${currentPos.altitude.toFixed(1)}°`,
  );

  // Keep pill badges inside viewBox
  function clampX(x: number, halfW: number): number {
    return Math.max(halfW + 8, Math.min(W - halfW - 8, x));
  }
  function clampY(y: number, halfH: number): number {
    return Math.max(halfH + 8, Math.min(H - halfH - 8, y));
  }

  let altBadgeX = $derived(clampX(sunProj.sx, 34));
  let altBadgeY = $derived(clampY(sunProj.sy + (sunProj.sy < 85 ? 24 : -22), 13));

  let compassLabels = $derived(
    i18n.locale === "zh-CN"
      ? { N: "北 N", S: "南 S", E: "东 E", W: "西 W" }
      : { N: "N", S: "S", E: "E", W: "W" },
  );
</script>

<div class="sky-card">
  <div class="sky-legend-bar">
    <div class="sky-legend">
      <span class="legend-item">
        <span class="legend-dot" style="background: #f97316;"></span>
        {t("sun.legend.summerSolstice")}
      </span>
      <span class="legend-item">
        <span class="legend-dot" style="background: #10b981;"></span>
        {t("sun.legend.equinox")}
      </span>
      <span class="legend-item">
        <span class="legend-dot" style="background: #3b82f6;"></span>
        {t("sun.legend.winterSolstice")}
      </span>
      <span class="legend-item">
        <span class="legend-dot" style="background: #eab308;"></span>
        {t("sun.legend.selectedDate")}
      </span>
      <button
        type="button"
        class="legend-toggle"
        class:active={showMoon}
        onclick={() => (showMoon = !showMoon)}
        title={t("sun.legend.toggleMoon")}
      >
        <span class="legend-dot" style="background: #818cf8;"></span>
        {t("sun.legend.moonPath")}
      </button>
    </div>

    <div class="sky-legend-actions">
      {#if isCustomView}
        <button type="button" class="btn btn-ghost btn-sm" onclick={resetCamera}>
          <Icon name="refresh" size={13} />
          {t("sun.chart.resetView")}
        </button>
      {/if}
    </div>
  </div>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="sky-stage"
    class:dragging={isDragging}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerUp}
  >
    <svg viewBox="0 0 {W} {H}" class="sky-svg" role="img" aria-label={t("sun.chart.ariaLabel")}>
      <defs>
        <radialGradient id="sunGlowGrad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#fde047" stop-opacity="0.9" />
          <stop offset="45%" stop-color="#f59e0b" stop-opacity="0.45" />
          <stop offset="100%" stop-color="#f59e0b" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="sunCoreGrad" cx="35%" cy="35%" r="65%">
          <stop offset="0%" stop-color="#fef08a" />
          <stop offset="55%" stop-color="#f59e0b" />
          <stop offset="100%" stop-color="#ea580c" />
        </radialGradient>
        <radialGradient id="moonOrbGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#a5b4fc" stop-opacity="0.7" />
          <stop offset="55%" stop-color="#818cf8" stop-opacity="0.25" />
          <stop offset="100%" stop-color="#818cf8" stop-opacity="0" />
        </radialGradient>
        <filter id="pillShadow" x="-15%" y="-15%" width="130%" height="140%">
          <feDropShadow dx="0" dy="1.5" stdDeviation="2" flood-opacity="0.12" />
        </filter>
      </defs>

      <!-- 1. Below-horizon dashed solar arcs -->
      {#if winterSvg.below}
        <path d={winterSvg.below} fill="none" stroke="#3b82f6" stroke-width="1.25" stroke-dasharray="3 3" opacity="0.35" />
      {/if}
      {#if equinoxSvg.below}
        <path d={equinoxSvg.below} fill="none" stroke="#10b981" stroke-width="1.25" stroke-dasharray="3 3" opacity="0.35" />
      {/if}
      {#if summerSvg.below}
        <path d={summerSvg.below} fill="none" stroke="#f97316" stroke-width="1.25" stroke-dasharray="3 3" opacity="0.35" />
      {/if}
      {#if selectedSvg.below}
        <path d={selectedSvg.below} fill="none" stroke="#eab308" stroke-width="1.8" stroke-dasharray="4 3" opacity="0.55" />
      {/if}
      {#if showMoon && moonSvg.below}
        <path d={moonSvg.below} fill="none" stroke="#818cf8" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.4" />
      {/if}

      <!-- 2. Celestial dome wireframe guides -->
      <path d={meridianArc} fill="none" class="dome-guide" stroke-width="1" stroke-dasharray="3 4" />
      <path d={primeVerticalArc} fill="none" class="dome-guide" stroke-width="1" stroke-dasharray="3 4" />

      <!-- 3. Horizon plane -->
      <path d={horizonOuter} class="horizon-fill" stroke-width="1.4" />
      <path d={horizonInner} fill="none" class="horizon-ring" stroke-width="1" stroke-dasharray="4 4" />
      <line x1={axisN.sx} y1={axisN.sy} x2={axisS.sx} y2={axisS.sy} class="horizon-axis" stroke-width="1" stroke-dasharray="4 4" />
      <line x1={axisE.sx} y1={axisE.sy} x2={axisW.sx} y2={axisW.sy} class="horizon-axis" stroke-width="1" stroke-dasharray="4 4" />

      <!-- Cardinal labels -->
      <text x={labelN.sx} y={labelN.sy} text-anchor="middle" dominant-baseline="central" class="cardinal-text">
        {compassLabels.N}
      </text>
      <text x={labelS.sx} y={labelS.sy} text-anchor="middle" dominant-baseline="central" class="cardinal-text">
        {compassLabels.S}
      </text>
      <text x={labelE.sx} y={labelE.sy} text-anchor="middle" dominant-baseline="central" class="cardinal-text">
        {compassLabels.E}
      </text>
      <text x={labelW.sx} y={labelW.sy} text-anchor="middle" dominant-baseline="central" class="cardinal-text">
        {compassLabels.W}
      </text>

      <!-- Zenith marker -->
      <circle cx={zenithPt.sx} cy={zenithPt.sy} r="2.2" class="zenith-dot" />
      <text x={zenithPt.sx} y={zenithPt.sy - 11} text-anchor="middle" class="zenith-label">
        {t("sun.chart.zenith")} (90°)
      </text>

      <!-- 4. Gnomon & ground shadow -->
      {#if shadowTipProj}
        <line
          x1={centerPt.sx}
          y1={centerPt.sy}
          x2={shadowTipProj.sx}
          y2={shadowTipProj.sy}
          class="shadow-line"
          stroke-width="2.5"
          stroke-linecap="round"
        />
        <circle cx={shadowTipProj.sx} cy={shadowTipProj.sy} r="3" class="shadow-dot" />
      {/if}
      <line
        x1={centerPt.sx}
        y1={centerPt.sy}
        x2={gnomonTop.sx}
        y2={gnomonTop.sy}
        class="gnomon-stick"
        stroke-width="2.5"
        stroke-linecap="round"
      />
      <circle cx={centerPt.sx} cy={centerPt.sy} r="3.2" class="gnomon-base" />

      <!-- 5. Above-horizon solid solar arcs -->
      {#if winterSvg.above}
        <path d={winterSvg.above} fill="none" stroke="#3b82f6" stroke-width="1.5" opacity="0.82" />
      {/if}
      {#if equinoxSvg.above}
        <path d={equinoxSvg.above} fill="none" stroke="#10b981" stroke-width="1.5" opacity="0.85" />
      {/if}
      {#if summerSvg.above}
        <path d={summerSvg.above} fill="none" stroke="#f97316" stroke-width="1.5" opacity="0.85" />
      {/if}
      {#if selectedSvg.above}
        <path
          d={selectedSvg.above}
          fill="none"
          stroke="#eab308"
          stroke-width="3.2"
          stroke-linecap="round"
        />
      {/if}
      {#if showMoon && moonSvg.above}
        <path
          d={moonSvg.above}
          fill="none"
          stroke="#818cf8"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-dasharray="6 3"
          opacity="0.9"
        />
      {/if}

      <!-- 6. Sun drop-line to horizon & azimuth line -->
      <line
        x1={centerPt.sx}
        y1={centerPt.sy}
        x2={sunProj.sx}
        y2={sunProj.sy}
        stroke={sunAbove ? "#f59e0b" : "#64748b"}
        stroke-width="1.35"
        stroke-dasharray="4 3"
        opacity="0.78"
      />
      {#if sunAbove}
        <line
          x1={sunProj.sx}
          y1={sunProj.sy}
          x2={sunGroundProj.sx}
          y2={sunGroundProj.sy}
          stroke="#f59e0b"
          stroke-width="1.15"
          stroke-dasharray="3 3"
          opacity="0.5"
        />
        <circle cx={sunGroundProj.sx} cy={sunGroundProj.sy} r="2.6" fill="#f59e0b" opacity="0.6" />
      {/if}

      <!-- 7. Sunrise & Sunset markers + pills -->
      {#if riseProj && riseLabel}
        {@const rx = clampX(riseProj.sx, 48)}
        {@const ry = clampY(riseProj.sy + 21, 13)}
        <circle cx={riseProj.sx} cy={riseProj.sy} r="4.2" fill="#eab308" stroke="var(--bg-elevated)" stroke-width="1.5" />
        <g filter="url(#pillShadow)">
          <rect x={rx - 44} y={ry - 11} width="88" height="22" rx="6" class="pill-bg" />
          <text x={rx} y={ry} text-anchor="middle" dominant-baseline="central" class="pill-text">
            {riseLabel}
          </text>
        </g>
      {/if}

      {#if setProj && setLabel}
        {@const sx = clampX(setProj.sx, 48)}
        {@const sy = clampY(setProj.sy + 21, 13)}
        <circle cx={setProj.sx} cy={setProj.sy} r="4.2" fill="#f97316" stroke="var(--bg-elevated)" stroke-width="1.5" />
        <g filter="url(#pillShadow)">
          <rect x={sx - 44} y={sy - 11} width="88" height="22" rx="6" class="pill-bg" />
          <text x={sx} y={sy} text-anchor="middle" dominant-baseline="central" class="pill-text">
            {setLabel}
          </text>
        </g>
      {/if}

      <!-- 8b. Moon orb, drop-line, rise/set dots & altitude badge -->
      {#if showMoon}
        {#if moonRiseProj}
          <circle cx={moonRiseProj.sx} cy={moonRiseProj.sy} r="3.2" fill="#818cf8" stroke="var(--bg-elevated)" stroke-width="1.2" />
        {/if}
        {#if moonSetProj}
          <circle cx={moonSetProj.sx} cy={moonSetProj.sy} r="3.2" fill="#6366f1" stroke="var(--bg-elevated)" stroke-width="1.2" />
        {/if}
        <line
          x1={centerPt.sx}
          y1={centerPt.sy}
          x2={moonProj.sx}
          y2={moonProj.sy}
          stroke="#818cf8"
          stroke-width="1.1"
          stroke-dasharray="3 3"
          opacity={moonAbove ? 0.65 : 0.35}
        />
        {#if moonAbove}
          <line
            x1={moonProj.sx}
            y1={moonProj.sy}
            x2={moonGroundProj.sx}
            y2={moonGroundProj.sy}
            stroke="#818cf8"
            stroke-width="1"
            stroke-dasharray="2 3"
            opacity="0.45"
          />
          <circle cx={moonProj.sx} cy={moonProj.sy} r="16" fill="url(#moonOrbGlow)" />
        {/if}
        <g transform="translate({moonProj.sx.toFixed(1)}, {moonProj.sy.toFixed(1)})" opacity={moonAbove ? 1 : 0.65}>
          <circle cx="0" cy="0" r="6.8" fill="#1e293b" stroke="#c7d2fe" stroke-width="1.4" />
          {#if miniMoonLitPath}
            <path d={miniMoonLitPath} fill="#f8fafc" />
          {/if}
        </g>
        <g filter="url(#pillShadow)" opacity={moonAbove ? 0.96 : 0.78}>
          <rect x={moonBadgeX - 34} y={moonBadgeY - 10} width="68" height="20" rx="6" class="pill-bg pill-moon-bg" />
          <text x={moonBadgeX} y={moonBadgeY} text-anchor="middle" dominant-baseline="central" class="pill-text pill-moon-text">
            {moonAltText}
          </text>
        </g>
      {/if}

      <!-- 8. Sun orb & floating altitude badge -->
      {#if sunAbove}
        <circle cx={sunProj.sx} cy={sunProj.sy} r="22" fill="url(#sunGlowGrad)" />
        <circle cx={sunProj.sx} cy={sunProj.sy} r="8.5" fill="url(#sunCoreGrad)" stroke="#ffffff" stroke-width="2" />
      {:else}
        <circle cx={sunProj.sx} cy={sunProj.sy} r="6.5" fill="#64748b" stroke="#cbd5e1" stroke-width="1.8" opacity="0.9" />
      {/if}

      <g filter="url(#pillShadow)">
        <rect x={altBadgeX - 30} y={altBadgeY - 11} width="60" height="22" rx="6" class="pill-bg" />
        <text x={altBadgeX} y={altBadgeY} text-anchor="middle" dominant-baseline="central" class="pill-text pill-alt">
          {altBadgeText}
        </text>
      </g>
    </svg>

    <!-- Play/Pause floating button (matches screenshot top-right) -->
    <button
      type="button"
      class="play-fab"
      class:playing={isPlaying}
      onclick={onTogglePlay}
      title={isPlaying ? t("sun.chart.pause") : t("sun.chart.play")}
      aria-label={isPlaying ? t("sun.chart.pause") : t("sun.chart.play")}
    >
      {#if isPlaying}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <rect x="6" y="4" width="4.5" height="16" rx="1" />
          <rect x="13.5" y="4" width="4.5" height="16" rx="1" />
        </svg>
      {:else}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <polygon points="7 4 20 12 7 20 7 4" />
        </svg>
      {/if}
    </button>

    <div class="drag-hint">{t("sun.chart.dragHint")}</div>
  </div>
</div>

<style>
  .sky-card {
    display: flex;
    flex-direction: column;
  }

  .sky-legend-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
  }

  .sky-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .legend-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .legend-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-muted);
    border-radius: 999px;
    padding: 2px 9px;
    font-size: 12px;
    opacity: 0.65;
    transition:
      opacity 0.15s,
      border-color 0.15s,
      background 0.15s,
      color 0.15s;
  }

  .legend-toggle:hover {
    opacity: 0.9;
  }

  .legend-toggle.active {
    opacity: 1;
    color: var(--text);
    border-color: rgba(129, 140, 248, 0.5);
    background: rgba(129, 140, 248, 0.1);
  }

  .pill-moon-bg {
    stroke: rgba(129, 140, 248, 0.45);
  }

  .pill-moon-text {
    fill: #6366f1;
    font-size: 10.5px;
  }

  :global([data-theme="dark"]) .pill-moon-text {
    fill: #a5b4fc;
  }

  .sky-legend-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .sky-stage {
    position: relative;
    width: 100%;
    cursor: grab;
    user-select: none;
    touch-action: none;
    background: radial-gradient(
      ellipse at 50% 42%,
      color-mix(in srgb, var(--primary) 4%, var(--bg-elevated)) 0%,
      var(--bg-elevated) 72%
    );
  }

  .sky-stage.dragging {
    cursor: grabbing;
  }

  .sky-svg {
    display: block;
    width: 100%;
    max-width: 720px;
    height: auto;
    margin: 0 auto;
  }

  .horizon-fill {
    fill: color-mix(in srgb, var(--bg-subtle) 72%, transparent);
    stroke: var(--border-strong);
  }

  .horizon-ring,
  .horizon-axis {
    stroke: var(--border-strong);
    opacity: 0.55;
  }

  .dome-guide {
    stroke: var(--border-strong);
    opacity: 0.35;
  }

  .cardinal-text {
    font-size: 12px;
    font-weight: 600;
    fill: var(--text-secondary);
  }

  .zenith-dot {
    fill: var(--text-muted);
  }

  .zenith-label {
    font-size: 11.5px;
    font-weight: 500;
    fill: var(--text-muted);
  }

  .gnomon-stick {
    stroke: var(--text);
  }

  .gnomon-base {
    fill: var(--text);
  }

  .shadow-line {
    stroke: var(--text-muted);
    opacity: 0.45;
  }

  .shadow-dot {
    fill: var(--text-muted);
    opacity: 0.7;
  }

  .pill-bg {
    fill: var(--bg-elevated);
    stroke: var(--border);
    stroke-width: 1;
  }

  .pill-text {
    font-size: 11px;
    font-weight: 600;
    font-family: var(--font-mono);
    fill: var(--text);
  }

  .pill-alt {
    font-weight: 700;
  }

  .play-fab {
    position: absolute;
    top: 14px;
    right: 16px;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-shadow: var(--shadow-sm);
    transition:
      background 0.15s,
      color 0.15s,
      border-color 0.15s,
      transform 0.1s;
  }

  .play-fab:hover {
    background: var(--bg-hover);
  }

  .play-fab.playing {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .drag-hint {
    position: absolute;
    bottom: 8px;
    right: 14px;
    font-size: 11px;
    color: var(--text-muted);
    pointer-events: none;
    opacity: 0.75;
  }
</style>
