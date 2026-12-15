<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  type SubMode = "stopwatch" | "countdown" | "pomodoro";

  let subMode = $state<SubMode>("stopwatch");
  let soundEnabled = $state(true);

  // --- Sound Alert (Web Audio API, 100% offline) ---
  function playChime() {
    if (!soundEnabled || typeof window === "undefined") return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        const start = ctx.currentTime + i * 0.14;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.22, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.55);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.6);
      });
    } catch {
      // ignore audio errors
    }
  }

  function formatMsStopwatch(ms: number): { main: string; frac: string } {
    const totalMs = Math.max(0, Math.floor(ms));
    const hours = Math.floor(totalMs / 3600000);
    const minutes = Math.floor((totalMs % 3600000) / 60000);
    const seconds = Math.floor((totalMs % 60000) / 1000);
    const millis = totalMs % 1000;
    const hStr = hours > 0 ? `${String(hours).padStart(2, "0")}:` : "";
    return {
      main: `${hStr}${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`,
      frac: `.${String(millis).padStart(3, "0")}`,
    };
  }

  function formatMsClock(ms: number): string {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    if (hours > 0) {
      return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  // ==================== 1. STOPWATCH ====================
  interface LapRecord {
    index: number;
    lapMs: number;
    totalMs: number;
  }

  let swRunning = $state(false);
  let swElapsedMs = $state(0);
  let swStartPerf = 0;
  let swAccumMs = 0;
  let swRafId = 0;
  let laps = $state<LapRecord[]>([]);

  function swTick() {
    if (!swRunning) return;
    swElapsedMs = swAccumMs + (performance.now() - swStartPerf);
    swRafId = requestAnimationFrame(swTick);
  }

  function swStartPause() {
    if (swRunning) {
      swRunning = false;
      cancelAnimationFrame(swRafId);
      swAccumMs += performance.now() - swStartPerf;
      swElapsedMs = swAccumMs;
    } else {
      swRunning = true;
      swStartPerf = performance.now();
      swRafId = requestAnimationFrame(swTick);
    }
  }

  function swLap() {
    const currentTotal = swRunning ? swAccumMs + (performance.now() - swStartPerf) : swElapsedMs;
    const prevTotal = laps.length > 0 ? laps[0].totalMs : 0;
    const lapMs = Math.max(0, currentTotal - prevTotal);
    laps = [{ index: laps.length + 1, lapMs, totalMs: currentTotal }, ...laps];
  }

  function swReset() {
    swRunning = false;
    cancelAnimationFrame(swRafId);
    swAccumMs = 0;
    swElapsedMs = 0;
    laps = [];
  }

  let swFormatted = $derived(formatMsStopwatch(swElapsedMs));

  let lapExtremes = $derived.by(() => {
    if (laps.length < 2) return { minIdx: -1, maxIdx: -1 };
    let min = laps[0];
    let max = laps[0];
    for (const l of laps) {
      if (l.lapMs < min.lapMs) min = l;
      if (l.lapMs > max.lapMs) max = l;
    }
    return { minIdx: min.index, maxIdx: max.index };
  });

  let lapsCopyText = $derived.by(() => {
    if (laps.length === 0) return "";
    const rows = [...laps].reverse().map((l) => {
      const lf = formatMsStopwatch(l.lapMs);
      const tf = formatMsStopwatch(l.totalMs);
      return `#${l.index}\t${lf.main}${lf.frac}\t${tf.main}${tf.frac}`;
    });
    return `Lap\tSplit\tTotal\n${rows.join("\n")}`;
  });

  // ==================== 2. COUNTDOWN ====================
  let cdHours = $state(0);
  let cdMinutes = $state(5);
  let cdSeconds = $state(0);
  let cdTotalMs = $state(5 * 60 * 1000);
  let cdRemainingMs = $state(5 * 60 * 1000);
  let cdRunning = $state(false);
  let cdFinished = $state(false);
  let cdEndPerf = 0;
  let cdRafId = 0;

  const CD_PRESETS = [
    { label: "1m", sec: 60 },
    { label: "3m", sec: 180 },
    { label: "5m", sec: 300 },
    { label: "10m", sec: 600 },
    { label: "15m", sec: 900 },
    { label: "25m", sec: 1500 },
    { label: "30m", sec: 1800 },
    { label: "45m", sec: 2700 },
    { label: "1h", sec: 3600 },
  ];

  function applyCdInputs() {
    const h = Math.max(0, Math.min(99, Math.floor(Number(cdHours) || 0)));
    const m = Math.max(0, Math.min(59, Math.floor(Number(cdMinutes) || 0)));
    const s = Math.max(0, Math.min(59, Math.floor(Number(cdSeconds) || 0)));
    cdHours = h;
    cdMinutes = m;
    cdSeconds = s;
    const ms = (h * 3600 + m * 60 + s) * 1000;
    cdTotalMs = ms;
    cdRemainingMs = ms;
    cdFinished = false;
  }

  function setCdPreset(sec: number) {
    cdRunning = false;
    cancelAnimationFrame(cdRafId);
    cdHours = Math.floor(sec / 3600);
    cdMinutes = Math.floor((sec % 3600) / 60);
    cdSeconds = sec % 60;
    cdTotalMs = sec * 1000;
    cdRemainingMs = sec * 1000;
    cdFinished = false;
  }

  function cdTick() {
    if (!cdRunning) return;
    const rem = cdEndPerf - performance.now();
    if (rem <= 0) {
      cdRemainingMs = 0;
      cdRunning = false;
      cdFinished = true;
      playChime();
      return;
    }
    cdRemainingMs = rem;
    cdRafId = requestAnimationFrame(cdTick);
  }

  function cdStartPause() {
    if (cdRunning) {
      cdRunning = false;
      cancelAnimationFrame(cdRafId);
      cdRemainingMs = Math.max(0, cdEndPerf - performance.now());
    } else {
      if (cdRemainingMs <= 0) {
        applyCdInputs();
      }
      if (cdRemainingMs <= 0) return;
      cdFinished = false;
      cdRunning = true;
      cdEndPerf = performance.now() + cdRemainingMs;
      cdRafId = requestAnimationFrame(cdTick);
    }
  }

  function cdReset() {
    cdRunning = false;
    cancelAnimationFrame(cdRafId);
    applyCdInputs();
  }

  function cdAddMinute() {
    cdTotalMs += 60000;
    cdRemainingMs += 60000;
    if (cdRunning) cdEndPerf += 60000;
    cdFinished = false;
  }

  let cdProgress = $derived(cdTotalMs > 0 ? Math.max(0, Math.min(1, cdRemainingMs / cdTotalMs)) : 0);

  // ==================== 3. POMODORO ====================
  type PomoPhase = "focus" | "short" | "long";

  let pomoFocusMin = $state(25);
  let pomoShortMin = $state(5);
  let pomoLongMin = $state(15);
  let pomoPhase = $state<PomoPhase>("focus");
  let pomoTotalMs = $state(25 * 60 * 1000);
  let pomoRemainingMs = $state(25 * 60 * 1000);
  let pomoRunning = $state(false);
  let pomoCompleted = $state(0);
  let pomoEndPerf = 0;
  let pomoRafId = 0;

  function pomoDurationFor(phase: PomoPhase): number {
    if (phase === "focus") return Math.max(1, pomoFocusMin) * 60000;
    if (phase === "short") return Math.max(1, pomoShortMin) * 60000;
    return Math.max(1, pomoLongMin) * 60000;
  }

  function switchPomoPhase(next: PomoPhase) {
    pomoRunning = false;
    cancelAnimationFrame(pomoRafId);
    pomoPhase = next;
    const ms = pomoDurationFor(next);
    pomoTotalMs = ms;
    pomoRemainingMs = ms;
  }

  function pomoTick() {
    if (!pomoRunning) return;
    const rem = pomoEndPerf - performance.now();
    if (rem <= 0) {
      pomoRunning = false;
      pomoRemainingMs = 0;
      playChime();
      if (pomoPhase === "focus") {
        pomoCompleted += 1;
        switchPomoPhase(pomoCompleted % 4 === 0 ? "long" : "short");
      } else {
        switchPomoPhase("focus");
      }
      return;
    }
    pomoRemainingMs = rem;
    pomoRafId = requestAnimationFrame(pomoTick);
  }

  function pomoStartPause() {
    if (pomoRunning) {
      pomoRunning = false;
      cancelAnimationFrame(pomoRafId);
      pomoRemainingMs = Math.max(0, pomoEndPerf - performance.now());
    } else {
      if (pomoRemainingMs <= 0) {
        const ms = pomoDurationFor(pomoPhase);
        pomoTotalMs = ms;
        pomoRemainingMs = ms;
      }
      pomoRunning = true;
      pomoEndPerf = performance.now() + pomoRemainingMs;
      pomoRafId = requestAnimationFrame(pomoTick);
    }
  }

  let pomoProgress = $derived(pomoTotalMs > 0 ? Math.max(0, Math.min(1, pomoRemainingMs / pomoTotalMs)) : 0);

  // Cleanup all rAF on destroy
  $effect(() => {
    return () => {
      cancelAnimationFrame(swRafId);
      cancelAnimationFrame(cdRafId);
      cancelAnimationFrame(pomoRafId);
    };
  });

  const RING_RADIUS = 88;
  const RING_CIRC = 2 * Math.PI * RING_RADIUS;
</script>

<div class="timer-root">
  <div class="timer-topbar">
    <div class="segmented">
      <button type="button" class:active={subMode === "stopwatch"} onclick={() => (subMode = "stopwatch")}>
        ⏱️ {t("dt.timer.stopwatch")}
      </button>
      <button type="button" class:active={subMode === "countdown"} onclick={() => (subMode = "countdown")}>
        ⏳ {t("dt.timer.countdown")}
      </button>
      <button type="button" class:active={subMode === "pomodoro"} onclick={() => (subMode = "pomodoro")}>
        🍅 {t("dt.timer.pomodoro")}
      </button>
    </div>

    <label class="checkbox-label">
      <input type="checkbox" bind:checked={soundEnabled} />
      <span>🔔 {t("dt.timer.soundAlert")}</span>
    </label>
  </div>

  {#if subMode === "stopwatch"}
    <div class="panel timer-center-card">
      <div class="big-readout mono">
        <span>{swFormatted.main}</span><span class="readout-ms">{swFormatted.frac}</span>
      </div>

      <div class="timer-btn-row">
        <button type="button" class="btn btn-primary" onclick={swStartPause}>
          {swRunning ? t("dt.timer.pause") : swElapsedMs > 0 ? t("dt.timer.resume") : t("dt.timer.start")}
        </button>
        <button type="button" class="btn" disabled={!swRunning && swElapsedMs === 0} onclick={swLap}>
          {t("dt.timer.lap")}
        </button>
        <button type="button" class="btn btn-ghost" disabled={swElapsedMs === 0 && laps.length === 0} onclick={swReset}>
          {t("dt.timer.reset")}
        </button>
      </div>
    </div>

    {#if laps.length > 0}
      <div class="panel">
        <div class="field-header" style="margin-bottom: 10px">
          <span class="field-label">{t("dt.timer.laps")} ({laps.length})</span>
          <CopyButton text={lapsCopyText} label={t("dt.timer.copyLaps")} />
        </div>
        <table class="kv-table mono">
          <thead>
            <tr>
              <th>#</th>
              <th>{t("dt.timer.lapSplit")}</th>
              <th>{t("dt.timer.lapTotal")}</th>
            </tr>
          </thead>
          <tbody>
            {#each laps as lap (lap.index)}
              {@const lf = formatMsStopwatch(lap.lapMs)}
              {@const tf = formatMsStopwatch(lap.totalMs)}
              <tr>
                <td>
                  <span>#{lap.index}</span>
                  {#if lap.index === lapExtremes.minIdx}
                    <span class="badge badge-success" style="margin-left: 6px">{t("dt.timer.fastest")}</span>
                  {:else if lap.index === lapExtremes.maxIdx}
                    <span class="badge badge-danger" style="margin-left: 6px">{t("dt.timer.slowest")}</span>
                  {/if}
                </td>
                <td>{lf.main}<span class="muted">{lf.frac}</span></td>
                <td>{tf.main}<span class="muted">{tf.frac}</span></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {:else if subMode === "countdown"}
    <div class="panel timer-center-card">
      <div class="ring-container">
        <svg viewBox="0 0 200 200" class="progress-ring">
          <circle cx="100" cy="100" r={RING_RADIUS} class="ring-bg" />
          <circle
            cx="100"
            cy="100"
            r={RING_RADIUS}
            class="ring-fg"
            class:ring-done={cdFinished}
            stroke-dasharray={RING_CIRC}
            stroke-dashoffset={RING_CIRC * (1 - cdProgress)}
            transform="rotate(-90 100 100)"
          />
        </svg>
        <div class="ring-text mono">
          <div class="ring-time">{formatMsClock(cdRemainingMs)}</div>
          {#if cdFinished}
            <span class="badge badge-danger">{t("dt.timer.timeUp")}</span>
          {/if}
        </div>
      </div>

      <div class="timer-btn-row">
        <button type="button" class="btn btn-primary" onclick={cdStartPause}>
          {cdRunning ? t("dt.timer.pause") : t("dt.timer.start")}
        </button>
        <button type="button" class="btn" onclick={cdAddMinute}>+1m</button>
        <button type="button" class="btn btn-ghost" onclick={cdReset}>{t("dt.timer.reset")}</button>
      </div>

      <div class="cd-inputs">
        <label class="cd-field">
          <span class="field-label">{t("dt.timer.hours")}</span>
          <input
            type="number"
            min="0"
            max="99"
            class="input mono cd-num"
            bind:value={cdHours}
            disabled={cdRunning}
            onchange={applyCdInputs}
          />
        </label>
        <span class="cd-sep">:</span>
        <label class="cd-field">
          <span class="field-label">{t("dt.timer.minutes")}</span>
          <input
            type="number"
            min="0"
            max="59"
            class="input mono cd-num"
            bind:value={cdMinutes}
            disabled={cdRunning}
            onchange={applyCdInputs}
          />
        </label>
        <span class="cd-sep">:</span>
        <label class="cd-field">
          <span class="field-label">{t("dt.timer.seconds")}</span>
          <input
            type="number"
            min="0"
            max="59"
            class="input mono cd-num"
            bind:value={cdSeconds}
            disabled={cdRunning}
            onchange={applyCdInputs}
          />
        </label>
      </div>

      <div class="preset-row">
        {#each CD_PRESETS as p (p.sec)}
          <button type="button" class="btn btn-sm" onclick={() => setCdPreset(p.sec)}>{p.label}</button>
        {/each}
      </div>
    </div>
  {:else}
    <div class="panel timer-center-card">
      <div class="segmented" style="margin-bottom: 8px">
        <button type="button" class:active={pomoPhase === "focus"} onclick={() => switchPomoPhase("focus")}>
          {t("dt.timer.pomoFocus")}
        </button>
        <button type="button" class:active={pomoPhase === "short"} onclick={() => switchPomoPhase("short")}>
          {t("dt.timer.pomoShort")}
        </button>
        <button type="button" class:active={pomoPhase === "long"} onclick={() => switchPomoPhase("long")}>
          {t("dt.timer.pomoLong")}
        </button>
      </div>

      <div class="ring-container">
        <svg viewBox="0 0 200 200" class="progress-ring">
          <circle cx="100" cy="100" r={RING_RADIUS} class="ring-bg" />
          <circle
            cx="100"
            cy="100"
            r={RING_RADIUS}
            class="ring-fg"
            class:ring-break={pomoPhase !== "focus"}
            stroke-dasharray={RING_CIRC}
            stroke-dashoffset={RING_CIRC * (1 - pomoProgress)}
            transform="rotate(-90 100 100)"
          />
        </svg>
        <div class="ring-text mono">
          <div class="ring-time">{formatMsClock(pomoRemainingMs)}</div>
          <span class="badge" class:badge-primary={pomoPhase === "focus"} class:badge-success={pomoPhase !== "focus"}>
            {t("dt.timer.pomoCompleted", { n: pomoCompleted })}
          </span>
        </div>
      </div>

      <div class="timer-btn-row">
        <button type="button" class="btn btn-primary" onclick={pomoStartPause}>
          {pomoRunning ? t("dt.timer.pause") : t("dt.timer.start")}
        </button>
        <button type="button" class="btn" onclick={() => switchPomoPhase(pomoPhase)}>
          {t("dt.timer.reset")}
        </button>
        <button
          type="button"
          class="btn btn-ghost"
          onclick={() => switchPomoPhase(pomoPhase === "focus" ? "short" : "focus")}
        >
          {t("dt.timer.skip")}
        </button>
      </div>

      <div class="cd-inputs">
        <label class="cd-field">
          <span class="field-label">{t("dt.timer.pomoFocus")} (m)</span>
          <input
            type="number"
            min="1"
            max="120"
            class="input mono cd-num"
            bind:value={pomoFocusMin}
            disabled={pomoRunning}
            onchange={() => pomoPhase === "focus" && switchPomoPhase("focus")}
          />
        </label>
        <label class="cd-field">
          <span class="field-label">{t("dt.timer.pomoShort")} (m)</span>
          <input
            type="number"
            min="1"
            max="60"
            class="input mono cd-num"
            bind:value={pomoShortMin}
            disabled={pomoRunning}
            onchange={() => pomoPhase === "short" && switchPomoPhase("short")}
          />
        </label>
        <label class="cd-field">
          <span class="field-label">{t("dt.timer.pomoLong")} (m)</span>
          <input
            type="number"
            min="1"
            max="60"
            class="input mono cd-num"
            bind:value={pomoLongMin}
            disabled={pomoRunning}
            onchange={() => pomoPhase === "long" && switchPomoPhase("long")}
          />
        </label>
      </div>
    </div>
  {/if}
</div>

<style>
  .timer-root {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .timer-topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .timer-center-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
    padding: 28px 20px;
  }

  .big-readout {
    font-size: 56px;
    font-weight: 700;
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }

  .readout-ms {
    font-size: 32px;
    color: var(--primary);
    font-weight: 600;
  }

  @media (max-width: 560px) {
    .big-readout {
      font-size: 40px;
    }
    .readout-ms {
      font-size: 24px;
    }
  }

  .timer-btn-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 10px;
  }

  .ring-container {
    position: relative;
    width: 210px;
    height: 210px;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .progress-ring {
    width: 100%;
    height: 100%;
  }

  .ring-bg {
    fill: none;
    stroke: var(--bg-subtle);
    stroke-width: 8;
  }

  .ring-fg {
    fill: none;
    stroke: var(--primary);
    stroke-width: 8;
    stroke-linecap: round;
    transition: stroke-dashoffset 0.1s linear;
  }

  .ring-fg.ring-done {
    stroke: var(--danger);
  }

  .ring-fg.ring-break {
    stroke: var(--success);
  }

  .ring-text {
    position: absolute;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }

  .ring-time {
    font-size: 36px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }

  .cd-inputs {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: center;
    gap: 10px;
  }

  .cd-field {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }

  .cd-num {
    width: 74px;
    text-align: center;
    font-size: 16px;
    font-weight: 600;
    padding: 6px 8px;
  }

  .cd-sep {
    font-size: 20px;
    font-weight: 700;
    color: var(--text-muted);
    padding-bottom: 6px;
  }

  .preset-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
  }

  .muted {
    color: var(--text-muted);
  }
</style>
