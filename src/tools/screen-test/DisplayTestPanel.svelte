<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  type PatternGroup = "solid" | "grayscale" | "color" | "sharpness" | "motion";

  interface TestPattern {
    id: string;
    group: PatternGroup;
    nameKey: string;
    descKey: string;
    solidColor?: string;
  }

  const PATTERNS: TestPattern[] = [
    // Solid colors (dead pixels, backlight bleed, uniformity)
    { id: "solid-black", group: "solid", nameKey: "screen.pat.black", descKey: "screen.pat.blackDesc", solidColor: "#000000" },
    { id: "solid-white", group: "solid", nameKey: "screen.pat.white", descKey: "screen.pat.whiteDesc", solidColor: "#ffffff" },
    { id: "solid-red", group: "solid", nameKey: "screen.pat.red", descKey: "screen.pat.redDesc", solidColor: "#ff0000" },
    { id: "solid-green", group: "solid", nameKey: "screen.pat.green", descKey: "screen.pat.greenDesc", solidColor: "#00ff00" },
    { id: "solid-blue", group: "solid", nameKey: "screen.pat.blue", descKey: "screen.pat.blueDesc", solidColor: "#0000ff" },
    { id: "solid-cyan", group: "solid", nameKey: "screen.pat.cyan", descKey: "screen.pat.cyanDesc", solidColor: "#00ffff" },
    { id: "solid-magenta", group: "solid", nameKey: "screen.pat.magenta", descKey: "screen.pat.magentaDesc", solidColor: "#ff00ff" },
    { id: "solid-yellow", group: "solid", nameKey: "screen.pat.yellow", descKey: "screen.pat.yellowDesc", solidColor: "#ffff00" },
    { id: "solid-gray50", group: "solid", nameKey: "screen.pat.gray50", descKey: "screen.pat.gray50Desc", solidColor: "#808080" },
    { id: "solid-custom", group: "solid", nameKey: "screen.pat.custom", descKey: "screen.pat.customDesc" },

    // Grayscale & Contrast
    { id: "gray-256", group: "grayscale", nameKey: "screen.pat.gray256", descKey: "screen.pat.gray256Desc" },
    { id: "gray-32", group: "grayscale", nameKey: "screen.pat.gray32", descKey: "screen.pat.gray32Desc" },
    { id: "contrast-bw", group: "grayscale", nameKey: "screen.pat.contrast", descKey: "screen.pat.contrastDesc" },
    { id: "gamma-cal", group: "grayscale", nameKey: "screen.pat.gamma", descKey: "screen.pat.gammaDesc" },

    // Color Gamut & Gradients
    { id: "gradients", group: "color", nameKey: "screen.pat.gradients", descKey: "screen.pat.gradientsDesc" },
    { id: "gamut-p3", group: "color", nameKey: "screen.pat.gamutP3", descKey: "screen.pat.gamutP3Desc" },
    { id: "color-checker", group: "color", nameKey: "screen.pat.colorChecker", descKey: "screen.pat.colorCheckerDesc" },

    // Sharpness, Geometry & Inversion
    { id: "sharpness", group: "sharpness", nameKey: "screen.pat.sharpness", descKey: "screen.pat.sharpnessDesc" },
    { id: "geometry", group: "sharpness", nameKey: "screen.pat.geometry", descKey: "screen.pat.geometryDesc" },
    { id: "inversion", group: "sharpness", nameKey: "screen.pat.inversion", descKey: "screen.pat.inversionDesc" },

    // Motion & Ghosting
    { id: "motion-ghosting", group: "motion", nameKey: "screen.pat.motion", descKey: "screen.pat.motionDesc" },
  ];

  const GROUP_ORDER: { id: PatternGroup; titleKey: string; badgeKey: string }[] = [
    { id: "solid", titleKey: "screen.group.solid", badgeKey: "screen.group.solidBadge" },
    { id: "grayscale", titleKey: "screen.group.grayscale", badgeKey: "screen.group.grayscaleBadge" },
    { id: "color", titleKey: "screen.group.color", badgeKey: "screen.group.colorBadge" },
    { id: "sharpness", titleKey: "screen.group.sharpness", badgeKey: "screen.group.sharpnessBadge" },
    { id: "motion", titleKey: "screen.group.motion", badgeKey: "screen.group.motionBadge" },
  ];

  // Classic 24-patch ColorChecker (sRGB approximations)
  const COLOR_CHECKER_PATCHES: { name: string; hex: string }[] = [
    { name: "Dark Skin", hex: "#735244" },
    { name: "Light Skin", hex: "#c29682" },
    { name: "Blue Sky", hex: "#627a9d" },
    { name: "Foliage", hex: "#576c43" },
    { name: "Blue Flower", hex: "#8580b1" },
    { name: "Bluish Green", hex: "#67bdaa" },
    { name: "Orange", hex: "#d67e2c" },
    { name: "Purplish Blue", hex: "#505ba6" },
    { name: "Moderate Red", hex: "#c15a63" },
    { name: "Purple", hex: "#5e3c6c" },
    { name: "Yellow Green", hex: "#9dbc40" },
    { name: "Orange Yellow", hex: "#e0a32e" },
    { name: "Blue", hex: "#383d96" },
    { name: "Green", hex: "#469449" },
    { name: "Red", hex: "#af363c" },
    { name: "Yellow", hex: "#e7c71f" },
    { name: "Magenta", hex: "#bb5695" },
    { name: "Cyan", hex: "#0885a1" },
    { name: "White 9.5", hex: "#f3f3f2" },
    { name: "Neutral 8", hex: "#c8c8c8" },
    { name: "Neutral 6.5", hex: "#a0a0a0" },
    { name: "Neutral 5", hex: "#7a7a79" },
    { name: "Neutral 3.5", hex: "#555555" },
    { name: "Black 2", hex: "#343434" },
  ];

  const P3_SWATCHES: { label: string; srgb: string; p3: string }[] = [
    { label: "Red", srgb: "#ff0000", p3: "color(display-p3 1 0 0)" },
    { label: "Green", srgb: "#00ff00", p3: "color(display-p3 0 1 0)" },
    { label: "Blue", srgb: "#0000ff", p3: "color(display-p3 0 0 1)" },
    { label: "Cyan", srgb: "#00ffff", p3: "color(display-p3 0 1 1)" },
    { label: "Magenta", srgb: "#ff00ff", p3: "color(display-p3 1 0 1)" },
    { label: "Yellow", srgb: "#ffff00", p3: "color(display-p3 1 1 0)" },
  ];

  const NEAR_BLACK_LEVELS = [0, 1, 2, 3, 4, 6, 8, 10, 12, 16, 20, 28];
  const NEAR_WHITE_LEVELS = [255, 254, 253, 252, 251, 249, 247, 245, 243, 239, 235, 227];
  const GRAY_256 = Array.from({ length: 256 }, (_, i) => i);
  const GRAY_32 = Array.from({ length: 32 }, (_, i) => Math.round((i / 31) * 255));
  const GAMMA_VALUES = [1.8, 2.0, 2.2, 2.4];

  // Live detected display info
  let screenWidth = $state(0);
  let screenHeight = $state(0);
  let viewportWidth = $state(0);
  let viewportHeight = $state(0);
  let dpr = $state(1);
  let colorDepth = $state(24);
  let detectedGamut = $state("sRGB");
  let hdrSupported = $state(false);
  let measuredHz = $state<number | null>(null);

  // Fullscreen test stage state
  let activeIndex = $state<number | null>(null);
  let customColor = $state("#00a8ff");
  let showHud = $state(true);
  let cursorHidden = $state(false);
  let isNativeFullscreen = $state(false);
  let autoCycle = $state(false);
  let showGrayLabels = $state(true);
  let inversionMode = $state<"checker" | "vstripe" | "hstripe">("checker");
  let motionBg = $state("#1f2937");
  let liveFps = $state(0);
  let liveFrameMs = $state(0);

  let stageEl: HTMLDivElement | undefined = $state();
  let hudEl: HTMLDivElement | undefined = $state();
  let inversionCanvas: HTMLCanvasElement | undefined = $state();
  let motionCanvas: HTMLCanvasElement | undefined = $state();

  // Draggable HUD position (null = default bottom-center)
  let hudPos = $state<{ x: number; y: number } | null>(null);
  let hudDragging = $state(false);
  let hudDragPointerId: number | null = null;
  let hudDragOffset = { x: 0, y: 0 };

  let cursorTimer: ReturnType<typeof setTimeout> | null = null;
  let cycleTimer: ReturnType<typeof setInterval> | null = null;
  let motionRaf: number | null = null;
  let hzRaf: number | null = null;

  let activePattern = $derived(activeIndex !== null ? PATTERNS[activeIndex] : null);

  function updateDisplayInfo() {
    if (typeof window === "undefined") return;
    screenWidth = window.screen?.width || 0;
    screenHeight = window.screen?.height || 0;
    viewportWidth = window.innerWidth || 0;
    viewportHeight = window.innerHeight || 0;
    dpr = window.devicePixelRatio || 1;
    colorDepth = window.screen?.colorDepth || 24;

    if (window.matchMedia?.("(color-gamut: rec2020)").matches) {
      detectedGamut = "Rec.2020";
    } else if (window.matchMedia?.("(color-gamut: p3)").matches) {
      detectedGamut = "Display-P3";
    } else {
      detectedGamut = "sRGB";
    }
    hdrSupported = Boolean(window.matchMedia?.("(dynamic-range: high)").matches);
  }

  function measureRefreshRate() {
    if (typeof window === "undefined") return;
    const samples: number[] = [];
    let last = 0;
    let count = 0;

    function tick(now: number) {
      if (last > 0) {
        const dt = now - last;
        if (dt > 2 && dt < 100) samples.push(dt);
      }
      last = now;
      count += 1;
      if (count < 45) {
        hzRaf = requestAnimationFrame(tick);
      } else if (samples.length > 5) {
        samples.sort((a, b) => a - b);
        const median = samples[Math.floor(samples.length / 2)];
        const rawHz = 1000 / median;
        const standardRates = [30, 48, 50, 60, 75, 90, 100, 120, 144, 165, 180, 240, 300, 360];
        const closest = standardRates.find((r) => Math.abs(r - rawHz) / r < 0.06);
        measuredHz = closest ?? Math.round(rawHz);
      }
    }
    hzRaf = requestAnimationFrame(tick);
  }

  async function openPattern(idx: number) {
    activeIndex = idx;
    showHud = true;
    cursorHidden = false;
    resetCursorTimer();

    // Wait a tick for stageEl to mount, then request fullscreen
    await Promise.resolve();
    requestAnimationFrame(() => {
      if (stageEl && document.fullscreenEnabled && !document.fullscreenElement) {
        stageEl.requestFullscreen?.().catch(() => {
          // Fallback overlay works even if browser denies fullscreen
        });
      }
    });
  }

  function closeStage() {
    stopAutoCycle();
    activeIndex = null;
    cursorHidden = false;
    if (cursorTimer) {
      clearTimeout(cursorTimer);
      cursorTimer = null;
    }
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  function nextPattern() {
    if (activeIndex === null) return;
    activeIndex = (activeIndex + 1) % PATTERNS.length;
  }

  function prevPattern() {
    if (activeIndex === null) return;
    activeIndex = (activeIndex - 1 + PATTERNS.length) % PATTERNS.length;
  }

  function toggleFullscreen() {
    if (!stageEl) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else if (document.fullscreenEnabled) {
      stageEl.requestFullscreen?.().catch(() => {});
    }
  }

  function toggleAutoCycle() {
    if (autoCycle) {
      stopAutoCycle();
    } else {
      autoCycle = true;
      cycleTimer = setInterval(() => {
        nextPattern();
      }, 2800);
    }
  }

  function stopAutoCycle() {
    autoCycle = false;
    if (cycleTimer) {
      clearInterval(cycleTimer);
      cycleTimer = null;
    }
  }

  function resetCursorTimer() {
    cursorHidden = false;
    if (cursorTimer) clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => {
      if (activeIndex !== null) {
        cursorHidden = true;
      }
    }, 2600);
  }

  function handleStageKeydown(e: KeyboardEvent) {
    if (activeIndex === null) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeStage();
    } else if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === " ") {
      e.preventDefault();
      nextPattern();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "Backspace") {
      e.preventDefault();
      prevPattern();
    } else if (e.key === "h" || e.key === "H") {
      e.preventDefault();
      showHud = !showHud;
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      toggleFullscreen();
    }
  }

  function handleFullscreenChange() {
    isNativeFullscreen = Boolean(document.fullscreenElement);
    clampHudPosition();
  }

  function clampHudPosition() {
    if (!hudPos || !hudEl || typeof window === "undefined") return;
    const rect = hudEl.getBoundingClientRect();
    const maxX = Math.max(8, window.innerWidth - rect.width - 8);
    const maxY = Math.max(8, window.innerHeight - rect.height - 8);
    hudPos = {
      x: Math.max(8, Math.min(maxX, hudPos.x)),
      y: Math.max(8, Math.min(maxY, hudPos.y)),
    };
  }

  function handleHudPointerDown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, select, a")) return;
    if (!hudEl) return;

    e.stopPropagation();
    const rect = hudEl.getBoundingClientRect();
    hudDragPointerId = e.pointerId;
    hudDragOffset = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
    hudPos = { x: rect.left, y: rect.top };
    hudDragging = true;
    hudEl.setPointerCapture(e.pointerId);
    resetCursorTimer();
  }

  function handleHudPointerMove(e: PointerEvent) {
    if (!hudDragging || hudDragPointerId !== e.pointerId || !hudEl) return;
    const rect = hudEl.getBoundingClientRect();
    const maxX = Math.max(8, window.innerWidth - rect.width - 8);
    const maxY = Math.max(8, window.innerHeight - rect.height - 8);
    hudPos = {
      x: Math.max(8, Math.min(maxX, e.clientX - hudDragOffset.x)),
      y: Math.max(8, Math.min(maxY, e.clientY - hudDragOffset.y)),
    };
  }

  function handleHudPointerUp(e: PointerEvent) {
    if (hudDragPointerId !== e.pointerId) return;
    hudDragging = false;
    hudDragPointerId = null;
    if (hudEl?.hasPointerCapture(e.pointerId)) {
      hudEl.releasePointerCapture(e.pointerId);
    }
  }

  function resetHudPosition() {
    hudPos = null;
  }

  // Draw pixel-accurate inversion pattern
  function drawInversionPattern() {
    if (!inversionCanvas) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const ratio = window.devicePixelRatio || 1;
    const pw = Math.max(1, Math.round(w * ratio));
    const ph = Math.max(1, Math.round(h * ratio));
    inversionCanvas.width = pw;
    inversionCanvas.height = ph;
    const ctx = inversionCanvas.getContext("2d");
    if (!ctx) return;

    const img = ctx.createImageData(pw, ph);
    const data = img.data;
    const mode = inversionMode;
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        let on = false;
        if (mode === "checker") on = ((x + y) & 1) === 0;
        else if (mode === "vstripe") on = (x & 1) === 0;
        else on = (y & 1) === 0;
        const v = on ? 255 : 0;
        const idx = (y * pw + x) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  // Motion / Ghosting animation loop
  function startMotionLoop() {
    if (motionRaf) cancelAnimationFrame(motionRaf);
    let lastTime = performance.now();
    let fpsAccum = 0;
    let fpsFrames = 0;
    const speeds = [360, 720, 1200]; // px per second
    const offsets = [0, 0, 0];

    function render(now: number) {
      if (!motionCanvas || activePattern?.id !== "motion-ghosting") return;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      const rawDtMs = now - lastTime;
      lastTime = now;

      fpsAccum += rawDtMs;
      fpsFrames += 1;
      if (fpsAccum >= 400) {
        liveFrameMs = fpsAccum / fpsFrames;
        liveFps = Math.round(1000 / liveFrameMs);
        fpsAccum = 0;
        fpsFrames = 0;
      }

      const w = window.innerWidth;
      const h = window.innerHeight;
      const ratio = window.devicePixelRatio || 1;
      const pw = Math.round(w * ratio);
      const ph = Math.round(h * ratio);
      if (motionCanvas.width !== pw || motionCanvas.height !== ph) {
        motionCanvas.width = pw;
        motionCanvas.height = ph;
      }

      const ctx = motionCanvas.getContext("2d");
      if (!ctx) return;

      ctx.save();
      ctx.scale(ratio, ratio);
      ctx.fillStyle = motionBg;
      ctx.fillRect(0, 0, w, h);

      const bandHeight = Math.min(130, (h - 160) / 3);
      const startY = (h - bandHeight * 3) / 2;

      for (let i = 0; i < 3; i++) {
        const y = startY + i * bandHeight;
        // Track separator
        ctx.strokeStyle = "rgba(255,255,255,0.14)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();

        // Speed label
        ctx.fillStyle = "rgba(255,255,255,0.75)";
        ctx.font = "600 13px ui-monospace, monospace";
        ctx.fillText(`${speeds[i]} px/s`, 16, y + 22);

        // Advance block
        const spacing = 220;
        offsets[i] = (offsets[i] + speeds[i] * dt) % spacing;

        const blockW = 46;
        const blockH = Math.min(54, bandHeight - 36);
        const blockY = y + (bandHeight - blockH) / 2 + 6;

        for (let bx = offsets[i] - spacing; bx < w + spacing; bx += spacing) {
          // Outer high-contrast block + inner stripes (UFO-style motion target)
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(bx, blockY, blockW, blockH);
          ctx.fillStyle = "#0ea5e9";
          ctx.fillRect(bx + 6, blockY + 6, blockW - 12, blockH - 12);
          ctx.fillStyle = "#000000";
          ctx.fillRect(bx + blockW / 2 - 2, blockY, 4, blockH);
          // Leading bright edge for overshoot/ghosting visibility
          ctx.fillStyle = "#facc15";
          ctx.fillRect(bx + blockW - 4, blockY, 4, blockH);
        }
      }

      // Live FPS readout in top-right
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillRect(w - 190, 16, 174, 46);
      ctx.fillStyle = "#4ade80";
      ctx.font = "700 16px ui-monospace, monospace";
      ctx.fillText(`${liveFps || "--"} FPS`, w - 176, 38);
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      ctx.font = "12px ui-monospace, monospace";
      ctx.fillText(`${liveFrameMs ? liveFrameMs.toFixed(2) : "--"} ms/frame`, w - 176, 55);

      ctx.restore();
      motionRaf = requestAnimationFrame(render);
    }

    motionRaf = requestAnimationFrame(render);
  }

  $effect(() => {
    if (activePattern?.id === "inversion" && inversionCanvas) {
      void inversionMode;
      drawInversionPattern();
    }
  });

  $effect(() => {
    if (activePattern?.id === "motion-ghosting" && motionCanvas) {
      void motionBg;
      startMotionLoop();
      return () => {
        if (motionRaf) {
          cancelAnimationFrame(motionRaf);
          motionRaf = null;
        }
      };
    }
  });

  function gammaPatchGray(gamma: number): number {
    // 50% linear luminance encoded at given gamma: 0.5^(1/gamma) * 255
    return Math.round(Math.pow(0.5, 1 / gamma) * 255);
  }

  function handleWindowResize() {
    updateDisplayInfo();
    clampHudPosition();
  }

  onMount(() => {
    updateDisplayInfo();
    measureRefreshRate();
    window.addEventListener("resize", handleWindowResize);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
  });

  onDestroy(() => {
    stopAutoCycle();
    if (cursorTimer) clearTimeout(cursorTimer);
    if (motionRaf) cancelAnimationFrame(motionRaf);
    if (hzRaf) cancelAnimationFrame(hzRaf);
    window.removeEventListener("resize", handleWindowResize);
    document.removeEventListener("fullscreenchange", handleFullscreenChange);
  });
</script>

<svelte:window onkeydown={handleStageKeydown} />

<div class="display-test">
  <!-- Current Display Info Bar -->
  <div class="panel info-panel">
    <div class="info-header">
      <div class="info-title-row">
        <Icon name="monitor" size={18} />
        <h2>{t("screen.test.currentDisplay")}</h2>
      </div>
      <div class="info-actions">
        <button type="button" class="btn btn-primary" onclick={() => openPattern(0)}>
          <Icon name="maximize" size={15} />
          <span>{t("screen.test.startSuite")}</span>
        </button>
      </div>
    </div>

    <div class="stat-grid info-stats">
      <div class="stat-card">
        <div class="stat-value mono">{screenWidth} × {screenHeight}</div>
        <div class="stat-label">{t("screen.test.logicalRes")} (CSS px)</div>
      </div>
      <div class="stat-card">
        <div class="stat-value mono">{Math.round(screenWidth * dpr)} × {Math.round(screenHeight * dpr)}</div>
        <div class="stat-label">{t("screen.test.physicalApprox")} (DPR {dpr.toFixed(2).replace(/\.00$/, "")}×)</div>
      </div>
      <div class="stat-card">
        <div class="stat-value mono">{measuredHz ? `${measuredHz} Hz` : "..."}</div>
        <div class="stat-label">{t("screen.test.refreshRate")}</div>
      </div>
      <div class="stat-card">
        <div class="stat-value mono">{detectedGamut}</div>
        <div class="stat-label">{t("screen.test.colorGamut")} ({colorDepth}-bit{hdrSupported ? " · HDR" : ""})</div>
      </div>
      <div class="stat-card">
        <div class="stat-value mono">{viewportWidth} × {viewportHeight}</div>
        <div class="stat-label">{t("screen.test.viewport")}</div>
      </div>
    </div>

    <p class="hint-line">
      <Icon name="info" size={14} />
      <span>{t("screen.test.shortcutHint")}</span>
    </p>
  </div>

  <!-- Pattern Categories -->
  {#each GROUP_ORDER as group}
    {@const groupPatterns = PATTERNS.filter((p) => p.group === group.id)}
    <section class="panel group-panel">
      <div class="group-header">
        <h3>{t(group.titleKey)}</h3>
        <span class="badge">{t(group.badgeKey)}</span>
      </div>

      <div class="pattern-grid">
        {#each groupPatterns as pat}
          {@const patIdx = PATTERNS.indexOf(pat)}
          <div
            class="pattern-card"
            role="button"
            tabindex="0"
            onclick={() => openPattern(patIdx)}
            onkeydown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openPattern(patIdx);
              }
            }}
          >
            <div class="pattern-thumb">
              {#if pat.solidColor}
                <div class="thumb-solid" style:background={pat.solidColor}></div>
              {:else if pat.id === "solid-custom"}
                <div class="thumb-solid thumb-custom" style:background={customColor}>
                  <input
                    type="color"
                    bind:value={customColor}
                    aria-label={t("screen.pat.custom")}
                    onclick={(e) => e.stopPropagation()}
                  />
                </div>
              {:else if pat.id === "gray-256"}
                <div class="thumb-gray256">
                  {#each [0, 32, 64, 96, 128, 160, 192, 224, 255] as v}
                    <span style:background={`rgb(${v},${v},${v})`}></span>
                  {/each}
                </div>
              {:else if pat.id === "gray-32"}
                <div class="thumb-gray32">
                  {#each [0, 36, 73, 109, 146, 182, 219, 255] as v}
                    <span style:background={`rgb(${v},${v},${v})`}></span>
                  {/each}
                </div>
              {:else if pat.id === "contrast-bw"}
                <div class="thumb-contrast">
                  <div class="tc-dark"><span></span><span></span><span></span></div>
                  <div class="tc-light"><span></span><span></span><span></span></div>
                </div>
              {:else if pat.id === "gamma-cal"}
                <div class="thumb-gamma">
                  <span>2.2</span>
                </div>
              {:else if pat.id === "gradients"}
                <div class="thumb-gradients">
                  <span style="background: linear-gradient(90deg, #000, #f00)"></span>
                  <span style="background: linear-gradient(90deg, #000, #0f0)"></span>
                  <span style="background: linear-gradient(90deg, #000, #00f)"></span>
                  <span style="background: linear-gradient(90deg, #000, #fff)"></span>
                </div>
              {:else if pat.id === "gamut-p3"}
                <div class="thumb-p3">
                  <span class="p3-outer" style="background: #ff0000"><i style="background: color(display-p3 1 0 0)"></i></span>
                  <span class="p3-outer" style="background: #00ff00"><i style="background: color(display-p3 0 1 0)"></i></span>
                  <span class="p3-outer" style="background: #0000ff"><i style="background: color(display-p3 0 0 1)"></i></span>
                </div>
              {:else if pat.id === "color-checker"}
                <div class="thumb-checker">
                  {#each COLOR_CHECKER_PATCHES.slice(0, 12) as c}
                    <span style:background={c.hex}></span>
                  {/each}
                </div>
              {:else if pat.id === "sharpness"}
                <div class="thumb-sharpness">Aa 锐度 1px</div>
              {:else if pat.id === "geometry"}
                <div class="thumb-geometry"></div>
              {:else if pat.id === "inversion"}
                <div class="thumb-inversion"></div>
              {:else if pat.id === "motion-ghosting"}
                <div class="thumb-motion">
                  <span class="m-bar"></span>
                  <span class="m-bar m-bar-2"></span>
                </div>
              {/if}
            </div>
            <div class="pattern-meta">
              <div class="pattern-name">{t(pat.nameKey)}</div>
              <div class="pattern-desc">{t(pat.descKey)}</div>
            </div>
          </div>
        {/each}
      </div>
    </section>
  {/each}
</div>

<!-- Fullscreen Diagnostic Stage -->
{#if activePattern !== null && activeIndex !== null}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="test-stage"
    class:cursor-hidden={cursorHidden}
    bind:this={stageEl}
    onmousemove={resetCursorTimer}
    onclick={nextPattern}
  >
    <!-- Pattern Content -->
    {#if activePattern.solidColor}
      <div class="stage-solid" style:background={activePattern.solidColor}></div>
    {:else if activePattern.id === "solid-custom"}
      <div class="stage-solid" style:background={customColor}></div>
    {:else if activePattern.id === "gray-256"}
      <div class="stage-gray256">
        {#each GRAY_256 as v}
          <div
            class="g256-cell"
            style:background={`rgb(${v},${v},${v})`}
            style:color={v < 128 ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.45)"}
          >
            {#if showGrayLabels}<span>{v}</span>{/if}
          </div>
        {/each}
      </div>
    {:else if activePattern.id === "gray-32"}
      <div class="stage-gray32">
        {#each GRAY_32 as v, idx}
          <div
            class="g32-bar"
            style:background={`rgb(${v},${v},${v})`}
            style:color={v < 128 ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.6)"}
          >
            {#if showGrayLabels}<span>{idx + 1}</span>{/if}
          </div>
        {/each}
      </div>
    {:else if activePattern.id === "contrast-bw"}
      <div class="stage-contrast">
        <div class="contrast-half contrast-dark">
          <div class="contrast-heading">{t("screen.stage.blackLevel")} (0 – 28 / 255)</div>
          <div class="contrast-boxes">
            {#each NEAR_BLACK_LEVELS as v}
              <div class="contrast-box" style:background={`rgb(${v},${v},${v})`}>
                <span>{v}</span>
              </div>
            {/each}
          </div>
        </div>
        <div class="contrast-half contrast-light">
          <div class="contrast-heading">{t("screen.stage.whiteLevel")} (255 – 227 / 255)</div>
          <div class="contrast-boxes">
            {#each NEAR_WHITE_LEVELS as v}
              <div class="contrast-box contrast-box-light" style:background={`rgb(${v},${v},${v})`}>
                <span>{v}</span>
              </div>
            {/each}
          </div>
        </div>
      </div>
    {:else if activePattern.id === "gamma-cal"}
      <div class="stage-gamma">
        <div class="gamma-info">{t("screen.stage.gammaHint")}</div>
        <div class="gamma-grid">
          {#each GAMMA_VALUES as g}
            {@const gv = gammaPatchGray(g)}
            <div class="gamma-col">
              <div class="gamma-label">Gamma {g.toFixed(1)}</div>
              <div class="gamma-stripe-bg">
                <div class="gamma-patch" style:background={`rgb(${gv},${gv},${gv})`}></div>
              </div>
              <div class="gamma-stripe-bg gamma-stripe-r">
                <div class="gamma-patch" style:background={`rgb(${gv},0,0)`}></div>
              </div>
              <div class="gamma-stripe-bg gamma-stripe-g">
                <div class="gamma-patch" style:background={`rgb(0,${gv},0)`}></div>
              </div>
              <div class="gamma-stripe-bg gamma-stripe-b">
                <div class="gamma-patch" style:background={`rgb(0,0,${gv})`}></div>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {:else if activePattern.id === "gradients"}
      <div class="stage-gradients">
        <div class="grad-band" style="background: linear-gradient(90deg, #000000, #ffffff)"><span>Grayscale</span></div>
        <div class="grad-band" style="background: linear-gradient(90deg, #000000, #ff0000)"><span>Red</span></div>
        <div class="grad-band" style="background: linear-gradient(90deg, #000000, #00ff00)"><span>Green</span></div>
        <div class="grad-band" style="background: linear-gradient(90deg, #000000, #0000ff)"><span>Blue</span></div>
        <div class="grad-band" style="background: linear-gradient(90deg, #000000, #00ffff)"><span>Cyan</span></div>
        <div class="grad-band" style="background: linear-gradient(90deg, #000000, #ff00ff)"><span>Magenta</span></div>
        <div class="grad-band" style="background: linear-gradient(90deg, #000000, #ffff00)"><span>Yellow</span></div>
      </div>
    {:else if activePattern.id === "gamut-p3"}
      <div class="stage-p3">
        <div class="p3-banner">
          {t("screen.stage.p3Hint")} ({t("screen.test.colorGamut")}: <strong>{detectedGamut}</strong>)
        </div>
        <div class="p3-grid">
          {#each P3_SWATCHES as sw}
            <div class="p3-card" style:background={sw.srgb}>
              <div class="p3-inner" style:background={sw.p3}>
                <span>P3</span>
              </div>
              <div class="p3-caption">{sw.label} (sRGB vs Display-P3)</div>
            </div>
          {/each}
        </div>
      </div>
    {:else if activePattern.id === "color-checker"}
      <div class="stage-checker">
        <div class="checker-grid">
          {#each COLOR_CHECKER_PATCHES as patch}
            <div class="checker-patch" style:background={patch.hex}>
              <span class="checker-name">{patch.name}</span>
            </div>
          {/each}
        </div>
      </div>
    {:else if activePattern.id === "sharpness"}
      <div class="stage-sharpness">
        <div class="sharp-half sharp-light">
          <div class="sharp-lines">
            <div class="line-v-1px"></div>
            <div class="line-h-1px"></div>
          </div>
          <div class="sharp-texts">
            <p style="font-size: 10px">10px — 清晰度测试 The quick brown fox jumps over the lazy dog 0123456789</p>
            <p style="font-size: 12px">12px — 清晰度测试 The quick brown fox jumps over the lazy dog 0123456789</p>
            <p style="font-size: 14px">14px — 清晰度测试 The quick brown fox jumps over the lazy dog 0123456789</p>
            <p style="font-size: 18px">18px — 清晰度测试 The quick brown fox jumps over the lazy dog 0123456789</p>
            <p style="font-size: 24px">24px — 清晰度与字体边缘锐度检查 0123456789</p>
          </div>
        </div>
        <div class="sharp-half sharp-dark">
          <div class="sharp-lines">
            <div class="line-v-1px"></div>
            <div class="line-h-1px"></div>
          </div>
          <div class="sharp-texts">
            <p style="font-size: 10px">10px — 清晰度测试 The quick brown fox jumps over the lazy dog 0123456789</p>
            <p style="font-size: 12px">12px — 清晰度测试 The quick brown fox jumps over the lazy dog 0123456789</p>
            <p style="font-size: 14px">14px — 清晰度测试 The quick brown fox jumps over the lazy dog 0123456789</p>
            <p style="font-size: 18px">18px — 清晰度测试 The quick brown fox jumps over the lazy dog 0123456789</p>
            <p style="font-size: 24px">24px — 清晰度与字体边缘锐度检查 0123456789</p>
          </div>
        </div>
      </div>
    {:else if activePattern.id === "geometry"}
      <div class="stage-geometry">
        <svg class="geo-svg" viewBox="0 0 1920 1080" preserveAspectRatio="none">
          <defs>
            <pattern id="geoGrid" width="60" height="60" patternUnits="userSpaceOnUse">
              <path d="M 60 0 L 0 0 0 60" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="1" />
            </pattern>
          </defs>
          <rect width="1920" height="1080" fill="#000000" />
          <rect width="1920" height="1080" fill="url(#geoGrid)" />
          <rect x="1" y="1" width="1918" height="1078" fill="none" stroke="#ffffff" stroke-width="2" />
          <line x1="960" y1="0" x2="960" y2="1080" stroke="#38bdf8" stroke-width="1.5" />
          <line x1="0" y1="540" x2="1920" y2="540" stroke="#38bdf8" stroke-width="1.5" />
          <line x1="0" y1="0" x2="1920" y2="1080" stroke="rgba(255,255,255,0.2)" stroke-width="1" />
          <line x1="1920" y1="0" x2="0" y2="1080" stroke="rgba(255,255,255,0.2)" stroke-width="1" />
        </svg>
        <svg class="geo-circles" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid meet">
          <circle cx="500" cy="500" r="460" fill="none" stroke="#ffffff" stroke-width="2" />
          <circle cx="500" cy="500" r="300" fill="none" stroke="#38bdf8" stroke-width="1.5" />
          <circle cx="500" cy="500" r="140" fill="none" stroke="#facc15" stroke-width="1.5" />
          <circle cx="500" cy="500" r="10" fill="#ef4444" />
        </svg>
      </div>
    {:else if activePattern.id === "inversion"}
      <canvas class="stage-canvas" bind:this={inversionCanvas}></canvas>
    {:else if activePattern.id === "motion-ghosting"}
      <canvas class="stage-canvas" bind:this={motionCanvas}></canvas>
    {/if}

    <!-- Floating HUD -->
    {#if showHud}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="stage-hud"
        class:hud-custom-pos={hudPos !== null}
        class:hud-dragging={hudDragging}
        style={hudPos ? `left: ${hudPos.x}px; top: ${hudPos.y}px;` : undefined}
        bind:this={hudEl}
        onclick={(e) => e.stopPropagation()}
        onpointerdown={handleHudPointerDown}
        onpointermove={handleHudPointerMove}
        onpointerup={handleHudPointerUp}
        onpointercancel={handleHudPointerUp}
        ondblclick={(e) => {
          const target = e.target as HTMLElement | null;
          if (!target?.closest("button, input")) resetHudPosition();
        }}
      >
        <div class="hud-left" title={t("screen.stage.dragHint")}>
          <span class="hud-grip" aria-hidden="true">
            <Icon name="grip-vertical" size={14} />
          </span>
          <span class="hud-index mono">{activeIndex + 1} / {PATTERNS.length}</span>
          <span class="hud-title">{t(activePattern.nameKey)}</span>
        </div>

        <div class="hud-controls">
          {#if activePattern.id === "solid-custom"}
            <input type="color" class="hud-color" bind:value={customColor} aria-label="Color" />
          {:else if activePattern.id === "gray-256" || activePattern.id === "gray-32"}
            <button type="button" class="hud-btn" onclick={() => (showGrayLabels = !showGrayLabels)}>
              {showGrayLabels ? t("screen.stage.hideLabels") : t("screen.stage.showLabels")}
            </button>
          {:else if activePattern.id === "inversion"}
            <button
              type="button"
              class="hud-btn"
              onclick={() =>
                (inversionMode =
                  inversionMode === "checker" ? "vstripe" : inversionMode === "vstripe" ? "hstripe" : "checker")}
            >
              {inversionMode === "checker" ? "1px 棋盘格" : inversionMode === "vstripe" ? "1px 竖条纹" : "1px 横条纹"}
            </button>
          {:else if activePattern.id === "motion-ghosting"}
            <button
              type="button"
              class="hud-btn"
              onclick={() => (motionBg = motionBg === "#1f2937" ? "#000000" : motionBg === "#000000" ? "#475569" : "#1f2937")}
            >
              {t("screen.stage.switchBg")}
            </button>
          {/if}

          <button type="button" class="hud-btn" onclick={prevPattern} title="←">
            <Icon name="chevron-left" size={15} />
          </button>
          <button type="button" class="hud-btn" onclick={nextPattern} title="→ / Space">
            <Icon name="chevron-right" size={15} />
          </button>
          <button
            type="button"
            class="hud-btn"
            class:hud-btn-active={autoCycle}
            onclick={toggleAutoCycle}
            title={t("screen.stage.autoCycle")}
          >
            <Icon name={autoCycle ? "pause" : "play"} size={14} />
          </button>
          <button type="button" class="hud-btn" onclick={() => (showHud = false)} title="H">
            <Icon name="eye-off" size={14} />
          </button>
          <button type="button" class="hud-btn" onclick={toggleFullscreen} title="F">
            <Icon name={isNativeFullscreen ? "minimize" : "maximize"} size={14} />
          </button>
          <button type="button" class="hud-btn hud-btn-exit" onclick={closeStage} title="Esc">
            <Icon name="x" size={15} />
            <span>{t("screen.stage.exit")}</span>
          </button>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .display-test {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .info-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .info-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .info-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .info-title-row h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }

  .info-stats .stat-value {
    font-size: 17px;
  }

  .hint-line {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .group-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .group-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .group-header h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .pattern-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
    gap: 10px;
  }

  .pattern-card {
    display: flex;
    flex-direction: column;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
    cursor: pointer;
    transition:
      border-color 0.15s,
      transform 0.12s,
      box-shadow 0.15s;
  }

  .pattern-card:hover {
    border-color: var(--primary);
    box-shadow: var(--shadow-sm);
    transform: translateY(-1px);
  }

  .pattern-thumb {
    height: 76px;
    border-bottom: 1px solid var(--border);
    overflow: hidden;
    position: relative;
  }

  .thumb-solid {
    width: 100%;
    height: 100%;
  }

  .thumb-custom {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .thumb-custom input[type="color"] {
    width: 34px;
    height: 34px;
    border: 2px solid #ffffff;
    border-radius: 6px;
    background: transparent;
    cursor: pointer;
    padding: 0;
  }

  .thumb-gray256 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    grid-template-rows: repeat(3, 1fr);
    width: 100%;
    height: 100%;
  }

  .thumb-gray32 {
    display: flex;
    width: 100%;
    height: 100%;
  }

  .thumb-gray32 span {
    flex: 1;
  }

  .thumb-contrast {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
  }

  .tc-dark,
  .tc-light {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
  }

  .tc-dark {
    background: #000000;
  }

  .tc-dark span {
    width: 22px;
    height: 18px;
    background: #1a1a1a;
    border: 1px solid #262626;
  }

  .tc-light {
    background: #ffffff;
  }

  .tc-light span {
    width: 22px;
    height: 18px;
    background: #ececec;
    border: 1px solid #d4d4d4;
  }

  .thumb-gamma {
    width: 100%;
    height: 100%;
    background: repeating-linear-gradient(0deg, #000 0 2px, #fff 2px 4px);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .thumb-gamma span {
    background: #bababa;
    color: #111;
    padding: 6px 14px;
    font-weight: 700;
    font-family: var(--font-mono);
    font-size: 13px;
  }

  .thumb-gradients {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
  }

  .thumb-gradients span {
    flex: 1;
  }

  .thumb-p3 {
    display: flex;
    width: 100%;
    height: 100%;
  }

  .p3-outer {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .p3-outer i {
    display: block;
    width: 22px;
    height: 22px;
    border-radius: 50%;
  }

  .thumb-checker {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    grid-template-rows: repeat(3, 1fr);
    width: 100%;
    height: 100%;
  }

  .thumb-sharpness {
    width: 100%;
    height: 100%;
    background: linear-gradient(90deg, #ffffff 50%, #0f172a 50%);
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    font-size: 14px;
    color: #3b82f6;
  }

  .thumb-geometry {
    width: 100%;
    height: 100%;
    background-color: #000;
    background-image:
      linear-gradient(rgba(255, 255, 255, 0.25) 1px, transparent 1px),
      linear-gradient(90deg, rgba(255, 255, 255, 0.25) 1px, transparent 1px);
    background-size: 16px 16px;
    position: relative;
  }

  .thumb-geometry::after {
    content: "";
    position: absolute;
    inset: 14px calc(50% - 24px);
    border: 1.5px solid #38bdf8;
    border-radius: 50%;
  }

  .thumb-inversion {
    width: 100%;
    height: 100%;
    background-image: conic-gradient(#000 90deg, #fff 90deg 180deg, #000 180deg 270deg, #fff 270deg);
    background-size: 8px 8px;
  }

  .thumb-motion {
    width: 100%;
    height: 100%;
    background: #1f2937;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 10px;
    padding: 0 16px;
  }

  .m-bar {
    height: 14px;
    width: 44%;
    background: linear-gradient(90deg, rgba(56, 189, 248, 0.15), #ffffff 80%, #facc15);
    border-radius: 2px;
  }

  .m-bar-2 {
    margin-left: 34%;
  }

  .pattern-meta {
    padding: 9px 10px;
  }

  .pattern-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .pattern-desc {
    font-size: 11px;
    color: var(--text-muted);
    margin-top: 2px;
    line-height: 1.35;
  }

  /* Fullscreen Stage */
  .test-stage {
    position: fixed;
    inset: 0;
    z-index: 9999;
    background: #000000;
    user-select: none;
    overflow: hidden;
  }

  .test-stage.cursor-hidden {
    cursor: none;
  }

  .stage-solid,
  .stage-canvas {
    width: 100%;
    height: 100%;
    display: block;
  }

  .stage-gray256 {
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-columns: repeat(16, 1fr);
    grid-template-rows: repeat(16, 1fr);
  }

  .g256-cell {
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-mono);
    font-size: 11px;
  }

  .stage-gray32 {
    width: 100%;
    height: 100%;
    display: flex;
  }

  .g32-bar {
    flex: 1;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding-bottom: 64px;
    font-family: var(--font-mono);
    font-size: 11px;
  }

  .stage-contrast {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  .contrast-half {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 18px;
    padding: 24px;
  }

  .contrast-dark {
    background: #000000;
    color: #94a3b8;
  }

  .contrast-light {
    background: #ffffff;
    color: #475569;
  }

  .contrast-heading {
    font-size: 14px;
    font-weight: 600;
    font-family: var(--font-mono);
  }

  .contrast-boxes {
    display: grid;
    grid-template-columns: repeat(6, minmax(64px, 110px));
    gap: 14px;
  }

  .contrast-box {
    aspect-ratio: 1;
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    padding: 6px;
    font-family: var(--font-mono);
    font-size: 11px;
    color: rgba(255, 255, 255, 0.35);
    border: 1px solid rgba(255, 255, 255, 0.06);
  }

  .contrast-box-light {
    color: rgba(0, 0, 0, 0.35);
    border: 1px solid rgba(0, 0, 0, 0.06);
  }

  .stage-gamma {
    width: 100%;
    height: 100%;
    background: #111111;
    color: #e2e8f0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 20px;
    padding: 24px;
  }

  .gamma-info {
    font-size: 13px;
    color: #cbd5e1;
    text-align: center;
    max-width: 680px;
  }

  .gamma-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(120px, 180px));
    gap: 18px;
  }

  .gamma-col {
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: center;
  }

  .gamma-label {
    font-family: var(--font-mono);
    font-size: 14px;
    font-weight: 700;
  }

  .gamma-stripe-bg {
    width: 100%;
    height: 84px;
    background: repeating-linear-gradient(0deg, #000000 0 1px, #ffffff 1px 2px);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .gamma-stripe-r {
    background: repeating-linear-gradient(0deg, #000000 0 1px, #ff0000 1px 2px);
  }

  .gamma-stripe-g {
    background: repeating-linear-gradient(0deg, #000000 0 1px, #00ff00 1px 2px);
  }

  .gamma-stripe-b {
    background: repeating-linear-gradient(0deg, #000000 0 1px, #0000ff 1px 2px);
  }

  .gamma-patch {
    width: 52%;
    height: 56%;
  }

  .stage-gradients {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  .grad-band {
    flex: 1;
    display: flex;
    align-items: center;
    padding-left: 18px;
    font-family: var(--font-mono);
    font-size: 13px;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.78);
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8);
  }

  .stage-p3 {
    width: 100%;
    height: 100%;
    background: #111827;
    display: flex;
    flex-direction: column;
    padding: 20px;
    gap: 16px;
  }

  .p3-banner {
    text-align: center;
    color: #e2e8f0;
    font-size: 14px;
  }

  .p3-grid {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    grid-template-rows: repeat(2, 1fr);
    gap: 16px;
    padding-bottom: 48px;
  }

  .p3-card {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 10px;
    overflow: hidden;
  }

  .p3-inner {
    width: 48%;
    height: 54%;
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 24px;
    font-weight: 800;
    color: rgba(0, 0, 0, 0.25);
  }

  .p3-caption {
    position: absolute;
    bottom: 8px;
    left: 10px;
    font-size: 12px;
    font-family: var(--font-mono);
    color: rgba(255, 255, 255, 0.9);
    background: rgba(0, 0, 0, 0.45);
    padding: 2px 8px;
    border-radius: 4px;
  }

  .stage-checker {
    width: 100%;
    height: 100%;
    background: #1e1e1e;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 36px 36px 76px;
  }

  .checker-grid {
    width: 100%;
    max-width: 1200px;
    height: 100%;
    max-height: 780px;
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    grid-template-rows: repeat(4, 1fr);
    gap: 14px;
  }

  .checker-patch {
    border-radius: 6px;
    display: flex;
    align-items: flex-end;
    padding: 8px;
  }

  .checker-name {
    font-size: 11px;
    font-family: var(--font-mono);
    background: rgba(0, 0, 0, 0.4);
    color: #ffffff;
    padding: 2px 6px;
    border-radius: 4px;
  }

  .stage-sharpness {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  .sharp-half {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 40px;
    padding: 24px 40px;
  }

  .sharp-light {
    background: #ffffff;
    color: #000000;
  }

  .sharp-dark {
    background: #000000;
    color: #ffffff;
  }

  .sharp-lines {
    display: flex;
    gap: 18px;
    flex-shrink: 0;
  }

  .line-v-1px {
    width: 120px;
    height: 120px;
    background: repeating-linear-gradient(90deg, currentColor 0 1px, transparent 1px 2px);
    border: 1px solid currentColor;
  }

  .line-h-1px {
    width: 120px;
    height: 120px;
    background: repeating-linear-gradient(0deg, currentColor 0 1px, transparent 1px 2px);
    border: 1px solid currentColor;
  }

  .sharp-texts p {
    margin: 6px 0;
    line-height: 1.4;
  }

  .stage-geometry {
    width: 100%;
    height: 100%;
    position: relative;
    background: #000000;
  }

  .geo-svg,
  .geo-circles {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  /* Floating HUD */
  .stage-hud {
    position: fixed;
    left: 50%;
    bottom: 18px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 8px 14px;
    background: rgba(15, 23, 42, 0.82);
    backdrop-filter: blur(10px);
    color: #f8fafc;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 999px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
    z-index: 10000;
    max-width: calc(100vw - 24px);
    flex-wrap: wrap;
    justify-content: center;
    cursor: grab;
    touch-action: none;
  }

  .stage-hud.hud-custom-pos {
    bottom: auto;
    transform: none;
  }

  .stage-hud.hud-dragging {
    cursor: grabbing;
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.6);
  }

  .hud-grip {
    display: inline-flex;
    align-items: center;
    color: rgba(248, 250, 252, 0.55);
    margin-right: -2px;
  }

  .hud-left {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }

  .hud-index {
    background: rgba(255, 255, 255, 0.14);
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 12px;
  }

  .hud-title {
    font-weight: 600;
  }

  .hud-controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .hud-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 5px 9px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    background: rgba(255, 255, 255, 0.08);
    color: #f8fafc;
    font-size: 12px;
    transition: background 0.15s;
  }

  .hud-btn:hover {
    background: rgba(255, 255, 255, 0.2);
  }

  .hud-btn-active {
    background: #2563eb;
    border-color: #3b82f6;
  }

  .hud-btn-exit {
    background: rgba(220, 38, 38, 0.8);
    border-color: rgba(248, 113, 113, 0.5);
  }

  .hud-btn-exit:hover {
    background: rgba(220, 38, 38, 0.95);
  }

  .hud-color {
    width: 28px;
    height: 28px;
    border: 1px solid rgba(255, 255, 255, 0.4);
    border-radius: 50%;
    background: transparent;
    cursor: pointer;
    padding: 0;
  }
</style>
