<script lang="ts">
  import { t } from "../../lib/i18n/i18n.svelte";
  import { type MoonPathPoint, type MoonPosition } from "./lunar-engine";
  import { type SolarPathPoint, type SolarPosition } from "./solar-engine";

  interface Props {
    selectedPath: SolarPathPoint[];
    moonPath?: MoonPathPoint[];
    currentMinuteOfDay: number;
    currentPos: SolarPosition;
    moonPos?: MoonPosition;
    onSelectMinute: (minute: number) => void;
  }

  let { selectedPath, moonPath = [], currentMinuteOfDay, currentPos, moonPos, onSelectMinute }: Props =
    $props();

  const W = 640;
  const H = 195;
  const PAD_L = 42;
  const PAD_R = 16;
  const PAD_T = 14;
  const PAD_B = 26;
  const PLOT_W = W - PAD_L - PAD_R;
  const PLOT_H = H - PAD_T - PAD_B;

  let isScrubbing = $state(false);
  let svgEl = $state<SVGSVGElement | null>(null);

  function xForMin(m: number): number {
    return PAD_L + (Math.max(0, Math.min(1440, m)) / 1440) * PLOT_W;
  }

  function yForAlt(alt: number): number {
    // Map -90..+90 to bottom..top
    const clamped = Math.max(-90, Math.min(90, alt));
    return PAD_T + ((90 - clamped) / 180) * PLOT_H;
  }

  let yHorizon = $derived(yForAlt(0));
  let yCivil = $derived(yForAlt(-6));
  let yNautical = $derived(yForAlt(-12));
  let yAstro = $derived(yForAlt(-18));

  let curvePath = $derived.by(() => {
    if (selectedPath.length === 0) return "";
    return (
      "M " +
      selectedPath
        .map((p) => `${xForMin(p.minuteOfDay).toFixed(1)} ${yForAlt(p.altitude).toFixed(1)}`)
        .join(" L ")
    );
  });

  let moonCurvePath = $derived.by(() => {
    if (moonPath.length === 0) return "";
    return (
      "M " +
      moonPath
        .map((p) => `${xForMin(p.minuteOfDay).toFixed(1)} ${yForAlt(p.altitude).toFixed(1)}`)
        .join(" L ")
    );
  });

  // Filled area above horizon
  let dayAreaPath = $derived.by(() => {
    if (selectedPath.length === 0) return "";
    const pts = selectedPath.map(
      (p) => `${xForMin(p.minuteOfDay).toFixed(1)} ${Math.min(yHorizon, yForAlt(p.altitude)).toFixed(1)}`,
    );
    return `M ${xForMin(0).toFixed(1)} ${yHorizon.toFixed(1)} L ${pts.join(" L ")} L ${xForMin(1440).toFixed(1)} ${yHorizon.toFixed(1)} Z`;
  });

  let curX = $derived(xForMin(currentMinuteOfDay));
  let curY = $derived(yForAlt(currentPos.altitude));
  let curMoonY = $derived(moonPos ? yForAlt(moonPos.altitude) : null);

  function updateFromPointer(e: PointerEvent) {
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const frac = Math.max(0, Math.min(1, (relX - PAD_L) / PLOT_W));
    onSelectMinute(Math.round(frac * 1439));
  }

  function handlePointerDown(e: PointerEvent) {
    isScrubbing = true;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    updateFromPointer(e);
  }

  function handlePointerMove(e: PointerEvent) {
    if (!isScrubbing) return;
    updateFromPointer(e);
  }

  function handlePointerUp(e: PointerEvent) {
    if (!isScrubbing) return;
    isScrubbing = false;
    try {
      (e.currentTarget as Element).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }

  const HOURS = [0, 3, 6, 9, 12, 15, 18, 21, 24];
  const ALTS = [90, 60, 30, 0, -30, -60, -90];
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="curve-wrap"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerUp}
  onpointercancel={handlePointerUp}
>
  <svg bind:this={svgEl} viewBox="0 0 {W} {H}" class="curve-svg" role="img" aria-label={t("sun.curve.title")}>
    <defs>
      <linearGradient id="dayAreaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.34" />
        <stop offset="100%" stop-color="#f59e0b" stop-opacity="0.03" />
      </linearGradient>
    </defs>

    <!-- Twilight & night background bands -->
    <rect x={PAD_L} y={yHorizon} width={PLOT_W} height={yCivil - yHorizon} fill="#3b82f6" opacity="0.09" />
    <rect x={PAD_L} y={yCivil} width={PLOT_W} height={yNautical - yCivil} fill="#1d4ed8" opacity="0.14" />
    <rect x={PAD_L} y={yNautical} width={PLOT_W} height={yAstro - yNautical} fill="#1e3a8a" opacity="0.18" />
    <rect x={PAD_L} y={yAstro} width={PLOT_W} height={PAD_T + PLOT_H - yAstro} fill="#0f172a" opacity="0.22" />

    <!-- Horizontal altitude gridlines -->
    {#each ALTS as a}
      {@const y = yForAlt(a)}
      <line
        x1={PAD_L}
        y1={y}
        x2={W - PAD_R}
        y2={y}
        class={a === 0 ? "horizon-line" : "grid-line"}
        stroke-width={a === 0 ? 1.4 : 1}
        stroke-dasharray={a === 0 ? undefined : "3 3"}
      />
      <text x={PAD_L - 6} y={y} text-anchor="end" dominant-baseline="central" class="axis-label">
        {a}°
      </text>
    {/each}

    <!-- Vertical hour gridlines -->
    {#each HOURS as h}
      {@const x = xForMin(h * 60)}
      <line x1={x} y1={PAD_T} x2={x} y2={PAD_T + PLOT_H} class="grid-line" stroke-width="1" stroke-dasharray="3 3" />
      <text x={x} y={H - 8} text-anchor="middle" class="axis-label">
        {String(h).padStart(2, "0")}:00
      </text>
    {/each}

    <!-- Daylight shaded area & altitude curves -->
    {#if dayAreaPath}
      <path d={dayAreaPath} fill="url(#dayAreaGrad)" />
    {/if}
    {#if moonCurvePath}
      <path
        d={moonCurvePath}
        fill="none"
        stroke="#818cf8"
        stroke-width="1.9"
        stroke-dasharray="5 3"
        stroke-linecap="round"
        opacity="0.9"
      />
    {/if}
    {#if curvePath}
      <path d={curvePath} fill="none" stroke="#eab308" stroke-width="2.4" stroke-linecap="round" />
    {/if}

    <!-- Current time vertical scrubber line & Sun/Moon dots -->
    <line x1={curX} y1={PAD_T} x2={curX} y2={PAD_T + PLOT_H} stroke="var(--primary)" stroke-width="1.3" stroke-dasharray="3 2" />
    {#if curMoonY !== null && moonPos}
      <circle
        cx={curX}
        cy={curMoonY}
        r="4.5"
        fill={moonPos.altitude >= 0 ? "#818cf8" : "#64748b"}
        stroke="var(--bg-elevated)"
        stroke-width="1.8"
      />
    {/if}
    <circle
      cx={curX}
      cy={curY}
      r="5.5"
      fill={currentPos.altitude >= 0 ? "#f59e0b" : "#64748b"}
      stroke="var(--bg-elevated)"
      stroke-width="2"
    />
  </svg>
</div>

<style>
  .curve-wrap {
    width: 100%;
    cursor: ew-resize;
    user-select: none;
    touch-action: none;
  }

  .curve-svg {
    display: block;
    width: 100%;
    height: auto;
  }

  .grid-line {
    stroke: var(--border);
    opacity: 0.7;
  }

  .horizon-line {
    stroke: var(--border-strong);
  }

  .axis-label {
    font-size: 10.5px;
    font-family: var(--font-mono);
    fill: var(--text-muted);
  }
</style>
