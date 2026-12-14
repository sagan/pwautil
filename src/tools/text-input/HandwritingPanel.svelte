<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    checkHwCacheStatus,
    clearHwCache,
    getLoadedHwCjkData,
    hydrateCachedHwCjkData,
    loadHwCjkData,
    type HwCacheStatus,
    type HwDownloadProgress,
  } from "./handwriting-data";
  import {
    recognizeHandwriting,
    type HwCandidate,
    type HwFilterMode,
    type HwPoint,
    type HwStroke,
  } from "./handwriting-engine";

  interface Props {
    scriptFilter: HwFilterMode;
    autoCommit: boolean;
    onchangescript: (mode: HwFilterMode) => void;
    onchangeautocommit: (val: boolean) => void;
    oncommit: (text: string) => void;
    onbackspace: () => void;
  }

  let {
    scriptFilter,
    autoCommit,
    onchangescript,
    onchangeautocommit,
    oncommit,
    onbackspace,
  }: Props = $props();

  const FILTER_OPTIONS: { id: HwFilterMode; labelKey: string }[] = [
    { id: "auto", labelKey: "textInput.hw.filterAuto" },
    { id: "cjk", labelKey: "textInput.hw.filterCjk" },
    { id: "kana", labelKey: "textInput.hw.filterKana" },
    { id: "latin", labelKey: "textInput.hw.filterLatin" },
  ];

  const QUICK_PUNCT_CJK = ["，", "。", "、", "？", "！", "：", "；", "（", "）", "「", "」"];
  const QUICK_PUNCT_LATIN = [",", ".", "?", "!", ":", ";", "-", "'", "\"", "(", ")"];

  const AUTO_COMMIT_MS = 1150;

  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let canvasWrapEl = $state<HTMLDivElement | null>(null);

  let strokes = $state<HwStroke[]>([]);
  let candidates = $state<HwCandidate[]>([]);
  let isDrawing = $state(false);
  let activePointerId: number | null = null;
  let currentStroke: HwStroke = [];

  // CJK stroke database status
  let cjkDataVersion = $state(0);
  let hwCache = $state<HwCacheStatus>({ supported: false, cjkCached: false, cjkBytes: 0 });
  let downloadProgress = $state<HwDownloadProgress | null>(null);
  let downloadError = $state("");

  // Auto-commit timer state
  let autoCommitTimer: ReturnType<typeof setTimeout> | null = null;
  let autoCommitPending = $state(false);

  let cjkLoaded = $derived.by(() => {
    void cjkDataVersion;
    return getLoadedHwCjkData();
  });

  let quickPuncts = $derived(scriptFilter === "latin" ? QUICK_PUNCT_LATIN : QUICK_PUNCT_CJK);

  // Re-run recognition whenever filter or CJK data changes while strokes exist
  $effect(() => {
    void scriptFilter;
    void cjkDataVersion;
    if (strokes.length > 0 && !isDrawing) {
      candidates = recognizeHandwriting(strokes, scriptFilter, 12);
    }
  });

  function cancelAutoCommit() {
    if (autoCommitTimer !== null) {
      clearTimeout(autoCommitTimer);
      autoCommitTimer = null;
    }
    autoCommitPending = false;
  }

  function scheduleAutoCommit() {
    cancelAutoCommit();
    if (!autoCommit || candidates.length === 0) return;
    autoCommitPending = true;
    autoCommitTimer = setTimeout(() => {
      autoCommitTimer = null;
      autoCommitPending = false;
      if (!isDrawing && candidates.length > 0) {
        pickCandidate(candidates[0].char);
      }
    }, AUTO_COMMIT_MS);
  }

  function runRecognition() {
    if (strokes.length === 0) {
      candidates = [];
      cancelAutoCommit();
      return;
    }
    candidates = recognizeHandwriting(strokes, scriptFilter, 12);
    if (autoCommit && candidates.length > 0) {
      scheduleAutoCommit();
    }
  }

  function pickCandidate(ch: string) {
    cancelAutoCommit();
    oncommit(ch);
    clearCanvas();
  }

  function clearCanvas() {
    cancelAutoCommit();
    strokes = [];
    currentStroke = [];
    candidates = [];
    isDrawing = false;
    activePointerId = null;
    redrawCanvas();
  }

  function undoStroke() {
    cancelAutoCommit();
    if (strokes.length === 0) return;
    strokes = strokes.slice(0, -1);
    redrawCanvas();
    runRecognition();
  }

  function getCanvasCssColor(varName: string, fallback: string): string {
    if (typeof window === "undefined" || !canvasEl) return fallback;
    const val = getComputedStyle(canvasEl).getPropertyValue(varName).trim();
    return val || fallback;
  }

  function syncCanvasSize() {
    if (!canvasEl || !canvasWrapEl) return;
    const rect = canvasWrapEl.getBoundingClientRect();
    const cssW = Math.max(180, Math.floor(rect.width));
    const cssH = Math.max(180, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
      canvasEl.width = targetW;
      canvasEl.height = targetH;
      redrawCanvas();
    }
  }

  function drawStrokePath(ctx: CanvasRenderingContext2D, stroke: HwStroke) {
    if (stroke.length === 0) return;
    ctx.beginPath();
    if (stroke.length === 1) {
      ctx.arc(stroke[0][0], stroke[0][1], ctx.lineWidth * 0.5, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.moveTo(stroke[0][0], stroke[0][1]);
    for (let i = 1; i < stroke.length - 1; i++) {
      const midX = (stroke[i][0] + stroke[i + 1][0]) / 2;
      const midY = (stroke[i][1] + stroke[i + 1][1]) / 2;
      ctx.quadraticCurveTo(stroke[i][0], stroke[i][1], midX, midY);
    }
    const last = stroke[stroke.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
  }

  function redrawCanvas() {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = canvasEl.width / dpr;
    const h = canvasEl.height / dpr;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Draw subtle 米字格 guide grid
    const borderColor = getCanvasCssColor("--border", "rgba(148, 163, 184, 0.35)");
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 5]);
    ctx.globalAlpha = 0.55;

    ctx.beginPath();
    // Center cross
    ctx.moveTo(w / 2, 8);
    ctx.lineTo(w / 2, h - 8);
    ctx.moveTo(8, h / 2);
    ctx.lineTo(w - 8, h / 2);
    ctx.stroke();

    // Subtle diagonals
    ctx.globalAlpha = 0.28;
    ctx.beginPath();
    ctx.moveTo(12, 12);
    ctx.lineTo(w - 12, h - 12);
    ctx.moveTo(w - 12, 12);
    ctx.lineTo(12, h - 12);
    ctx.stroke();

    // Draw ink strokes
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    const inkColor = getCanvasCssColor("--text", "#0f172a");
    ctx.strokeStyle = inkColor;
    ctx.fillStyle = inkColor;
    ctx.lineWidth = Math.max(4, Math.min(6.5, Math.min(w, h) * 0.02));
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const s of strokes) {
      drawStrokePath(ctx, s);
    }
    if (isDrawing && currentStroke.length > 0) {
      drawStrokePath(ctx, currentStroke);
    }

    ctx.restore();
  }

  function getPointerPos(e: PointerEvent): HwPoint {
    if (!canvasEl) return [0, 0];
    const rect = canvasEl.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  function handlePointerDown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (activePointerId !== null) return;
    e.preventDefault();
    cancelAutoCommit();

    activePointerId = e.pointerId;
    isDrawing = true;
    canvasEl?.setPointerCapture(e.pointerId);

    const pt = getPointerPos(e);
    currentStroke = [pt];
    redrawCanvas();
  }

  function handlePointerMove(e: PointerEvent) {
    if (!isDrawing || e.pointerId !== activePointerId) return;
    e.preventDefault();

    const pt = getPointerPos(e);
    const prev = currentStroke[currentStroke.length - 1];
    if (prev && Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 2) {
      return;
    }
    currentStroke.push(pt);
    redrawCanvas();
  }

  function finishStroke(e: PointerEvent) {
    if (!isDrawing || e.pointerId !== activePointerId) return;
    e.preventDefault();
    if (canvasEl?.hasPointerCapture(e.pointerId)) {
      canvasEl.releasePointerCapture(e.pointerId);
    }

    const finished = currentStroke;
    currentStroke = [];
    isDrawing = false;
    activePointerId = null;

    if (finished.length > 0) {
      strokes = [...strokes, finished];
      redrawCanvas();
      runRecognition();
    }
  }

  async function handleDownloadCjkData() {
    downloadError = "";
    try {
      await loadHwCjkData((prog) => {
        downloadProgress = prog;
      });
      cjkDataVersion += 1;
      hwCache = await checkHwCacheStatus();
      downloadProgress = null;
    } catch (err) {
      downloadProgress = null;
      downloadError = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleClearCjkCache() {
    await clearHwCache();
    cjkDataVersion += 1;
    hwCache = await checkHwCacheStatus();
  }

  let resizeObserver: ResizeObserver | null = null;
  let themeObserver: MutationObserver | null = null;

  onMount(async () => {
    syncCanvasSize();
    if (canvasWrapEl && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => syncCanvasSize());
      resizeObserver.observe(canvasWrapEl);
    }
    if (typeof MutationObserver !== "undefined") {
      themeObserver = new MutationObserver(() => redrawCanvas());
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme", "class"],
      });
    }

    hwCache = await checkHwCacheStatus();
    const hydrated = await hydrateCachedHwCjkData();
    if (hydrated) {
      cjkDataVersion += 1;
    } else if (typeof navigator === "undefined" || navigator.onLine !== false) {
      // Auto-load compact ~260KB gzipped CJK stroke dataset seamlessly on first use
      void handleDownloadCjkData();
    }
  });

  onDestroy(() => {
    cancelAutoCommit();
    resizeObserver?.disconnect();
    themeObserver?.disconnect();
  });
</script>

<div class="panel hw-panel">
  <!-- Top Controls: Script Filter + Auto-Commit + CJK Data Status -->
  <div class="hw-header">
    <div class="hw-filters" role="group" aria-label={t("textInput.hw.filterLabel")}>
      {#each FILTER_OPTIONS as opt}
        <button
          type="button"
          class="hw-filter-btn"
          class:active={scriptFilter === opt.id}
          onclick={() => onchangescript(opt.id)}
        >
          {t(opt.labelKey)}
        </button>
      {/each}
    </div>

    <div class="hw-header-right">
      <label class="hw-auto-toggle" title={t("textInput.hw.autoCommitHint")}>
        <input
          type="checkbox"
          checked={autoCommit}
          onchange={(e) => {
            const checked = (e.currentTarget as HTMLInputElement).checked;
            onchangeautocommit(checked);
            if (!checked) cancelAutoCommit();
          }}
        />
        <span>{t("textInput.hw.autoCommit")}</span>
      </label>

      {#if cjkLoaded}
        <span class="hw-data-pill" title={t("textInput.hw.cjkReadyHint")}>
          <Icon name="check" size={13} />
          <span>{t("textInput.hw.cjkReady", { count: cjkLoaded.charCount.toLocaleString() })}</span>
          {#if hwCache.cjkCached}
            <button
              type="button"
              class="hw-cache-clear"
              onclick={handleClearCjkCache}
              title={t("textInput.dict.clearCache")}
              aria-label={t("textInput.dict.clearCache")}
            >
              ×
            </button>
          {/if}
        </span>
      {:else if downloadProgress}
        <span class="hw-data-pill loading">
          {downloadProgress.phase === "parsing"
            ? t("textInput.dict.parsing")
            : `${t("textInput.hw.loadingCjk")} ${downloadProgress.percent}%`}
        </span>
      {:else}
        <button type="button" class="btn btn-sm" onclick={handleDownloadCjkData}>
          <Icon name="download" size={13} />
          <span>{t("textInput.hw.downloadCjk")}</span>
        </button>
      {/if}
    </div>
  </div>

  {#if downloadError}
    <div class="alert alert-warning hw-warn">
      <span>{t("textInput.hw.cjkFallbackHint")} ({downloadError})</span>
      <button type="button" class="btn btn-sm" onclick={handleDownloadCjkData}>
        {t("textInput.hw.retry")}
      </button>
    </div>
  {/if}

  <!-- Candidate Strip (big 44px+ touch targets positioned ABOVE canvas so fingers never obscure it) -->
  <div class="hw-cand-bar" class:has-cands={candidates.length > 0}>
    {#if candidates.length > 0}
      <div class="hw-cand-list">
        {#each candidates as cand, idx (cand.char + idx)}
          <button
            type="button"
            class="hw-cand-btn"
            class:primary={idx === 0}
            class:auto-pending={idx === 0 && autoCommitPending}
            onclick={() => pickCandidate(cand.char)}
          >
            <span class="hw-cand-char">{cand.char}</span>
          </button>
        {/each}
      </div>
    {:else}
      <div class="hw-cand-placeholder">
        {t("textInput.hw.drawPrompt")}
      </div>
    {/if}
  </div>

  <!-- Main Writing Area: Canvas + Side Touch Action Pad -->
  <div class="hw-workspace">
    <div class="hw-canvas-wrap" bind:this={canvasWrapEl}>
      <canvas
        bind:this={canvasEl}
        class="hw-canvas"
        onpointerdown={handlePointerDown}
        onpointermove={handlePointerMove}
        onpointerup={finishStroke}
        onpointercancel={finishStroke}
      ></canvas>
      {#if strokes.length === 0 && !isDrawing}
        <div class="hw-canvas-watermark" aria-hidden="true">
          {t("textInput.hw.watermark")}
        </div>
      {/if}
      {#if strokes.length > 0}
        <span class="hw-stroke-badge">{strokes.length}</span>
      {/if}
    </div>

    <!-- Touch-friendly Action Controls -->
    <div class="hw-actions">
      <button
        type="button"
        class="hw-action-btn"
        onclick={undoStroke}
        disabled={strokes.length === 0}
        title={t("textInput.hw.undoStroke")}
      >
        <Icon name="undo" size={18} />
        <span>{t("textInput.hw.undoStroke")}</span>
      </button>

      <button
        type="button"
        class="hw-action-btn"
        onclick={clearCanvas}
        disabled={strokes.length === 0}
        title={t("textInput.hw.rewrite")}
      >
        <Icon name="eraser" size={18} />
        <span>{t("textInput.hw.rewrite")}</span>
      </button>

      <button
        type="button"
        class="hw-action-btn"
        onclick={onbackspace}
        title={t("textInput.hw.backspace")}
      >
        <span class="hw-key-glyph">⌫</span>
        <span>{t("textInput.hw.backspace")}</span>
      </button>

      <button
        type="button"
        class="hw-action-btn"
        onclick={() => oncommit(" ")}
        title={t("textInput.hw.space")}
      >
        <span class="hw-key-glyph">␣</span>
        <span>{t("textInput.hw.space")}</span>
      </button>

      <button
        type="button"
        class="hw-action-btn"
        onclick={() => oncommit("\n")}
        title={t("textInput.hw.newline")}
      >
        <span class="hw-key-glyph">↵</span>
        <span>{t("textInput.hw.newline")}</span>
      </button>
    </div>
  </div>

  <!-- Quick Punctuation Strip for Touch Convenience -->
  <div class="hw-punct-strip" aria-label={t("textInput.hw.quickPunct")}>
    {#each quickPuncts as p}
      <button type="button" class="hw-punct-btn" onclick={() => oncommit(p)}>
        {p}
      </button>
    {/each}
  </div>
</div>

<style>
  .hw-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
    user-select: none;
    -webkit-user-select: none;
  }

  .hw-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .hw-filters {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .hw-filter-btn {
    padding: 6px 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s;
  }

  .hw-filter-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .hw-filter-btn.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .hw-header-right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .hw-auto-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .hw-data-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border-radius: 999px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
  }

  .hw-data-pill.loading {
    color: var(--primary);
  }

  .hw-cache-clear {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 14px;
    line-height: 1;
    padding: 0 2px;
    cursor: pointer;
  }

  .hw-cache-clear:hover {
    color: var(--danger);
  }

  .hw-warn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 13px;
  }

  /* Candidate strip */
  .hw-cand-bar {
    min-height: 56px;
    display: flex;
    align-items: center;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }

  .hw-cand-list {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
  }

  .hw-cand-btn {
    position: relative;
    flex: 0 0 auto;
    min-width: 48px;
    height: 46px;
    padding: 0 10px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    font-size: 24px;
    line-height: 1;
    cursor: pointer;
    transition: transform 0.08s, background 0.12s, border-color 0.12s;
    overflow: hidden;
  }

  .hw-cand-btn:hover {
    border-color: var(--primary);
    background: var(--bg-hover, var(--bg));
  }

  .hw-cand-btn:active {
    transform: scale(0.94);
  }

  .hw-cand-btn.primary {
    border-color: var(--primary);
    background: color-mix(in srgb, var(--primary) 12%, var(--bg));
    font-weight: 600;
  }

  .hw-cand-btn.auto-pending::after {
    content: "";
    position: absolute;
    left: 0;
    bottom: 0;
    height: 3px;
    width: 100%;
    background: var(--primary);
    transform-origin: left;
    animation: hwAutoShrink 1.15s linear forwards;
  }

  @keyframes hwAutoShrink {
    from {
      transform: scaleX(1);
    }
    to {
      transform: scaleX(0);
    }
  }

  .hw-cand-placeholder {
    width: 100%;
    text-align: center;
    font-size: 13px;
    color: var(--text-muted, var(--text-secondary));
  }

  /* Workspace: Canvas + Side Touch Actions */
  .hw-workspace {
    display: grid;
    grid-template-columns: minmax(220px, 1fr) 112px;
    gap: 10px;
    align-items: stretch;
  }

  .hw-canvas-wrap {
    position: relative;
    width: 100%;
    height: 290px;
    max-width: 420px;
    justify-self: center;
    border-radius: var(--radius-md, 10px);
    border: 2px solid var(--border);
    background: var(--bg);
    overflow: hidden;
    touch-action: none;
    box-shadow: inset 0 1px 4px rgba(0, 0, 0, 0.04);
  }

  .hw-canvas {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
    cursor: crosshair;
  }

  .hw-canvas-watermark {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    font-size: 15px;
    color: var(--text-muted, var(--text-secondary));
    opacity: 0.45;
    letter-spacing: 0.04em;
  }

  .hw-stroke-badge {
    position: absolute;
    right: 8px;
    bottom: 6px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    font-size: 11px;
    font-weight: 600;
    color: var(--text-secondary);
    pointer-events: none;
  }

  .hw-actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .hw-action-btn {
    flex: 1;
    min-height: 46px;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.12s, transform 0.08s;
  }

  .hw-action-btn:hover:not(:disabled) {
    background: var(--bg-subtle);
    border-color: var(--primary);
  }

  .hw-action-btn:active:not(:disabled) {
    transform: scale(0.96);
  }

  .hw-action-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .hw-key-glyph {
    font-size: 17px;
    line-height: 1;
  }

  .hw-punct-strip {
    display: flex;
    flex-wrap: nowrap;
    gap: 6px;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    padding-bottom: 2px;
  }

  .hw-punct-btn {
    flex: 0 0 auto;
    min-width: 38px;
    height: 36px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    font-size: 15px;
    cursor: pointer;
    transition: background 0.12s;
  }

  .hw-punct-btn:hover {
    background: var(--bg-subtle);
    border-color: var(--primary);
  }

  @media (max-width: 600px) {
    .hw-panel {
      padding: 10px;
    }

    .hw-workspace {
      grid-template-columns: 1fr;
    }

    .hw-canvas-wrap {
      height: 260px;
      max-width: 100%;
    }

    .hw-actions {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 6px;
    }

    .hw-action-btn {
      min-height: 48px;
      font-size: 11px;
      padding: 4px;
    }

    .hw-cand-btn {
      min-width: 50px;
      height: 48px;
      font-size: 26px;
    }
  }
</style>
