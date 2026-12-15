<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import {
    EXACT_SIZE_PRESETS,
    applyExactSize,
    buildScreenshotFilename,
    captureFrameFromStream,
    centerRect,
    clampRect,
    getNumericRatio,
    isDisplayMediaSupported,
    renderOutputBlob,
    requestDisplayStream,
    stopMediaStream,
    type CropRatioKey,
    type CursorPreference,
    type DisplaySurfacePreference,
    type OutputFormat,
    type Rect,
  } from "./capture";

  type HandleDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "move";
  type CaptureStatus = "idle" | "selecting" | "countdown" | "capturing";

  interface CaptureItem {
    id: string;
    canvas: HTMLCanvasElement;
    previewUrl: string;
    width: number;
    height: number;
    capturedAt: number;
    surface: string;
    label: string;
    crop: Rect;
  }

  const MAX_SESSION_CAPTURES = 12;
  const DELAY_OPTIONS = [0, 3, 5, 10] as const;
  const RATIO_OPTIONS: CropRatioKey[] = ["free", "original", "16:9", "4:3", "1:1", "3:2", "9:16"];
  const HANDLES: HandleDir[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

  const params = createToolParams<{
    delay: number;
    surface: DisplaySurfacePreference;
    cursor: CursorPreference;
    excludeSelf: boolean;
    format: OutputFormat;
    quality: number;
  }>({
    delay: 0,
    surface: "auto",
    cursor: "always",
    excludeSelf: false,
    format: "image/png",
    quality: 92,
  });

  const supported = isDisplayMediaSupported();

  // Capture session state
  let captures = $state<CaptureItem[]>([]);
  let activeId = $state<string>("");
  let status = $state<CaptureStatus>("idle");
  let countdownRemaining = $state(0);
  let error = $state("");

  // Active stream & abort controller for cleanup
  let activeStream: MediaStream | null = null;
  let activeAbort: AbortController | null = null;

  // Output rendering state
  let outputCanvas: HTMLCanvasElement | null = null;
  let outputBlob = $state<Blob | null>(null);
  let outputUrl = $state("");
  let outputSize = $state(0);
  let rendering = $state(false);
  let renderSeq = 0;

  // Clipboard feedback
  let imageCopied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  // Crop state
  let cropMode = $state(false);
  let draftCrop = $state<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  let cropRatio = $state<CropRatioKey>("free");
  let lockExactSize = $state(false);
  let cropStageEl = $state<HTMLDivElement | null>(null);

  let activeDrag = $state<
    | {
        kind: "handle";
        dir: HandleDir;
        startX: number;
        startY: number;
        startRect: Rect;
      }
    | {
        kind: "draw";
        anchorX: number;
        anchorY: number;
      }
    | null
  >(null);

  let activeItem = $derived(captures.find((c) => c.id === activeId) ?? null);

  let isCropped = $derived(
    activeItem !== null &&
      (activeItem.crop.x !== 0 ||
        activeItem.crop.y !== 0 ||
        activeItem.crop.w !== activeItem.width ||
        activeItem.crop.h !== activeItem.height),
  );

  let outDims = $derived(
    activeItem ? { w: activeItem.crop.w, h: activeItem.crop.h } : { w: 0, h: 0 },
  );

  let suggestedFilename = $derived(
    activeItem
      ? buildScreenshotFilename(activeItem.capturedAt, outDims, isCropped, params.state.format)
      : "",
  );

  let isBusy = $derived(status !== "idle");

  function revokeUrl(url: string) {
    if (url && url.startsWith("blob:")) URL.revokeObjectURL(url);
  }

  onDestroy(() => {
    cancelCapture();
    for (const item of captures) {
      revokeUrl(item.previewUrl);
    }
    revokeUrl(outputUrl);
    if (copyTimer) clearTimeout(copyTimer);
  });

  // Sync URL params & re-render output when format/quality/activeItem/crop changes
  $effect(() => {
    void params.state.delay;
    void params.state.surface;
    void params.state.cursor;
    void params.state.excludeSelf;
    const fmt = params.state.format;
    const qual = params.state.quality;
    params.syncToUrl();

    const item = activeItem;
    if (!item) {
      revokeUrl(outputUrl);
      outputUrl = "";
      outputBlob = null;
      outputCanvas = null;
      outputSize = 0;
      return;
    }

    const cropRect = { ...item.crop };
    void refreshOutput(item, cropRect, fmt, qual);
  });

  async function refreshOutput(
    item: CaptureItem,
    cropRect: Rect,
    format: OutputFormat,
    quality: number,
  ) {
    const seq = ++renderSeq;
    rendering = true;
    try {
      const { canvas, blob } = await renderOutputBlob(item.canvas, cropRect, format, quality);
      if (seq !== renderSeq) return;
      revokeUrl(outputUrl);
      outputCanvas = canvas;
      outputBlob = blob;
      outputUrl = URL.createObjectURL(blob);
      outputSize = blob.size;
    } catch (e) {
      if (seq !== renderSeq) return;
      error = e instanceof Error ? e.message : String(e);
    } finally {
      if (seq === renderSeq) rendering = false;
    }
  }

  function cancelCapture() {
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    if (activeStream) {
      stopMediaStream(activeStream);
      activeStream = null;
    }
    status = "idle";
    countdownRemaining = 0;
  }

  async function startCapture() {
    if (!supported || isBusy) return;
    error = "";
    cropMode = false;
    status = "selecting";

    const delay = Math.max(0, Number(params.state.delay) || 0);
    const controller = new AbortController();
    activeAbort = controller;

    try {
      const stream = await requestDisplayStream({
        displaySurface: params.state.surface,
        cursor: params.state.cursor,
        excludeSelfTab: params.state.excludeSelf,
        delaySeconds: delay,
      });

      if (controller.signal.aborted) {
        stopMediaStream(stream);
        return;
      }

      activeStream = stream;
      status = delay > 0 ? "countdown" : "capturing";
      countdownRemaining = delay;

      const frame = await captureFrameFromStream(
        stream,
        delay,
        (remaining) => {
          countdownRemaining = remaining;
          if (remaining <= 0) status = "capturing";
        },
        controller.signal,
      );

      const previewBlob = await new Promise<Blob | null>((resolve) =>
        frame.canvas.toBlob(resolve, "image/png"),
      );
      if (!previewBlob) throw new Error(t("ss.errEncode"));

      const newItem: CaptureItem = {
        id: `${frame.capturedAt}-${Math.random().toString(36).slice(2, 7)}`,
        canvas: frame.canvas,
        previewUrl: URL.createObjectURL(previewBlob),
        width: frame.width,
        height: frame.height,
        capturedAt: frame.capturedAt,
        surface: frame.surface,
        label: frame.label,
        crop: { x: 0, y: 0, w: frame.width, h: frame.height },
      };

      const nextList = [newItem, ...captures];
      if (nextList.length > MAX_SESSION_CAPTURES) {
        const removed = nextList.splice(MAX_SESSION_CAPTURES);
        for (const r of removed) revokeUrl(r.previewUrl);
      }
      captures = nextList;
      activeId = newItem.id;

      void historyStore.add("screenshot", {
        summary: `${frame.width}×${frame.height} (${formatSurfaceLabel(frame.surface)})`,
        inputPreview: frame.label || formatSurfaceLabel(frame.surface),
        outputPreview: `${frame.width}×${frame.height}`,
        params: { ...params.state },
      });
    } catch (e) {
      if (e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError")) {
        // User cancelled the screen picker or aborted countdown — do not show an alarming error
        error = "";
      } else if (e instanceof Error && e.message === "UNSUPPORTED") {
        error = t("ss.unsupported");
      } else {
        error = e instanceof Error ? e.message : String(e);
      }
    } finally {
      activeStream = null;
      activeAbort = null;
      status = "idle";
      countdownRemaining = 0;
    }
  }

  function formatSurfaceLabel(surface: string): string {
    if (surface === "monitor") return t("ss.surfaceMonitor");
    if (surface === "window") return t("ss.surfaceWindow");
    if (surface === "browser") return t("ss.surfaceBrowser");
    return t("ss.surfaceUnknown");
  }

  function formatTime(ts: number): string {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  function selectCapture(id: string) {
    if (activeId === id) return;
    cropMode = false;
    activeId = id;
    error = "";
  }

  function deleteCapture(id: string) {
    const idx = captures.findIndex((c) => c.id === id);
    if (idx === -1) return;
    revokeUrl(captures[idx].previewUrl);
    const next = captures.filter((c) => c.id !== id);
    captures = next;
    if (activeId === id) {
      cropMode = false;
      activeId = next[Math.min(idx, next.length - 1)]?.id ?? "";
    }
  }

  function clearAllCaptures() {
    for (const c of captures) revokeUrl(c.previewUrl);
    captures = [];
    activeId = "";
    cropMode = false;
    error = "";
  }

  // ---- Crop Logic ----

  function enterCropMode() {
    if (!activeItem) return;
    draftCrop = { ...activeItem.crop };
    cropRatio = "free";
    lockExactSize = false;
    cropMode = true;
  }

  function cancelCropMode() {
    cropMode = false;
    activeDrag = null;
  }

  function applyCrop() {
    if (!activeItem) return;
    const clamped = clampRect(draftCrop, activeItem.width, activeItem.height, 1);
    captures = captures.map((c) => (c.id === activeItem.id ? { ...c, crop: clamped } : c));
    cropMode = false;
    activeDrag = null;
  }

  function resetActiveCrop() {
    if (!activeItem) return;
    const full: Rect = { x: 0, y: 0, w: activeItem.width, h: activeItem.height };
    captures = captures.map((c) => (c.id === activeItem.id ? { ...c, crop: full } : c));
    if (cropMode) {
      draftCrop = { ...full };
      cropRatio = "free";
      lockExactSize = false;
    }
  }

  function resetDraftToFull() {
    if (!activeItem) return;
    draftCrop = { x: 0, y: 0, w: activeItem.width, h: activeItem.height };
    cropRatio = "free";
    lockExactSize = false;
  }

  function centerDraftCrop() {
    if (!activeItem) return;
    draftCrop = centerRect(draftCrop, activeItem.width, activeItem.height);
  }

  function setDraftRatio(key: CropRatioKey) {
    if (!activeItem) return;
    cropRatio = key;
    if (key !== "free") lockExactSize = false;
    const ratio = getNumericRatio(key, activeItem.width, activeItem.height);
    if (!ratio) return;

    const tw = activeItem.width;
    const th = activeItem.height;
    let w = draftCrop.w;
    let h = Math.round(w / ratio);
    if (h > th) {
      h = th;
      w = Math.round(h * ratio);
    }
    if (w > tw) {
      w = tw;
      h = Math.round(w / ratio);
    }
    w = Math.max(1, Math.min(tw, w));
    h = Math.max(1, Math.min(th, h));
    const x = Math.max(0, Math.min(tw - w, Math.round(draftCrop.x + (draftCrop.w - w) / 2)));
    const y = Math.max(0, Math.min(th - h, Math.round(draftCrop.y + (draftCrop.h - h) / 2)));
    draftCrop = { x, y, w, h };
  }

  function applyExactPreset(w: number, h: number) {
    if (!activeItem) return;
    cropRatio = "free";
    draftCrop = applyExactSize(draftCrop, w, h, activeItem.width, activeItem.height);
    lockExactSize = true;
  }

  function onExactInput(field: "x" | "y" | "w" | "h", rawValue: string) {
    if (!activeItem) return;
    const parsed = Number.parseInt(rawValue, 10);
    if (Number.isNaN(parsed)) return;

    const tw = activeItem.width;
    const th = activeItem.height;

    if (field === "x") {
      const x = Math.max(0, Math.min(tw - draftCrop.w, parsed));
      draftCrop = { ...draftCrop, x };
    } else if (field === "y") {
      const y = Math.max(0, Math.min(th - draftCrop.h, parsed));
      draftCrop = { ...draftCrop, y };
    } else if (field === "w") {
      cropRatio = "free";
      const w = Math.max(1, Math.min(tw, parsed));
      const x = Math.min(draftCrop.x, tw - w);
      draftCrop = { ...draftCrop, x: Math.max(0, x), w };
    } else if (field === "h") {
      cropRatio = "free";
      const h = Math.max(1, Math.min(th, parsed));
      const y = Math.min(draftCrop.y, th - h);
      draftCrop = { ...draftCrop, y: Math.max(0, y), h };
    }
  }

  function startCropHandleDrag(e: PointerEvent, dir: HandleDir) {
    if (lockExactSize && dir !== "move") return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    activeDrag = {
      kind: "handle",
      dir,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...draftCrop },
    };
  }

  function onStagePointerDown(e: PointerEvent) {
    if (!activeItem || !cropStageEl) return;
    const rect = cropStageEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const px = Math.round(((e.clientX - rect.left) / rect.width) * activeItem.width);
    const py = Math.round(((e.clientY - rect.top) / rect.height) * activeItem.height);

    if (lockExactSize) {
      // Center locked-size crop box on click point and allow immediate dragging
      const w = draftCrop.w;
      const h = draftCrop.h;
      const x = Math.max(0, Math.min(activeItem.width - w, Math.round(px - w / 2)));
      const y = Math.max(0, Math.min(activeItem.height - h, Math.round(py - h / 2)));
      draftCrop = { x, y, w, h };
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      activeDrag = {
        kind: "handle",
        dir: "move",
        startX: e.clientX,
        startY: e.clientY,
        startRect: { x, y, w, h },
      };
      return;
    }

    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const anchorX = Math.max(0, Math.min(activeItem.width, px));
    const anchorY = Math.max(0, Math.min(activeItem.height, py));
    activeDrag = {
      kind: "draw",
      anchorX,
      anchorY,
    };
  }

  function onCropPointerMove(e: PointerEvent) {
    if (!activeDrag || !cropStageEl || !activeItem) return;
    const rect = cropStageEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const tw = activeItem.width;
    const th = activeItem.height;
    const scaleX = tw / rect.width;
    const scaleY = th / rect.height;

    if (activeDrag.kind === "draw") {
      const curX = Math.max(0, Math.min(tw, Math.round((e.clientX - rect.left) * scaleX)));
      const curY = Math.max(0, Math.min(th, Math.round((e.clientY - rect.top) * scaleY)));
      let x1 = Math.min(activeDrag.anchorX, curX);
      let y1 = Math.min(activeDrag.anchorY, curY);
      let w = Math.max(8, Math.abs(curX - activeDrag.anchorX));
      let h = Math.max(8, Math.abs(curY - activeDrag.anchorY));

      const ratio = getNumericRatio(cropRatio, tw, th);
      if (ratio) {
        h = Math.max(8, Math.round(w / ratio));
        if (curY < activeDrag.anchorY) {
          y1 = Math.max(0, activeDrag.anchorY - h);
          h = activeDrag.anchorY - y1;
          w = Math.round(h * ratio);
        }
        if (y1 + h > th) {
          h = th - y1;
          w = Math.round(h * ratio);
        }
        if (curX < activeDrag.anchorX) {
          x1 = Math.max(0, activeDrag.anchorX - w);
        }
      }

      draftCrop = clampRect({ x: x1, y: y1, w, h }, tw, th, 8);
      return;
    }

    const dx = Math.round((e.clientX - activeDrag.startX) * scaleX);
    const dy = Math.round((e.clientY - activeDrag.startY) * scaleY);
    const s = activeDrag.startRect;

    if (activeDrag.dir === "move") {
      draftCrop = {
        x: Math.max(0, Math.min(tw - s.w, s.x + dx)),
        y: Math.max(0, Math.min(th - s.h, s.y + dy)),
        w: s.w,
        h: s.h,
      };
      return;
    }

    const minSize = 8;
    const ratio = getNumericRatio(cropRatio, tw, th);

    let left = s.x;
    let top = s.y;
    let right = s.x + s.w;
    let bottom = s.y + s.h;

    if (activeDrag.dir.includes("w")) left = Math.max(0, Math.min(right - minSize, s.x + dx));
    if (activeDrag.dir.includes("e")) right = Math.min(tw, Math.max(left + minSize, s.x + s.w + dx));
    if (activeDrag.dir.includes("n")) top = Math.max(0, Math.min(bottom - minSize, s.y + dy));
    if (activeDrag.dir.includes("s")) bottom = Math.min(th, Math.max(top + minSize, s.y + s.h + dy));

    let w = right - left;
    let h = bottom - top;

    if (ratio) {
      if (activeDrag.dir === "n" || activeDrag.dir === "s") {
        w = Math.round(h * ratio);
        if (left + w > tw) {
          w = tw - left;
          h = Math.round(w / ratio);
        }
      } else {
        h = Math.round(w / ratio);
        if (top + h > th) {
          h = th - top;
          w = Math.round(h * ratio);
        }
      }
      if (activeDrag.dir.includes("w")) left = Math.max(0, right - w);
      if (activeDrag.dir.includes("n")) top = Math.max(0, bottom - h);
    }

    draftCrop = {
      x: Math.max(0, left),
      y: Math.max(0, top),
      w: Math.max(minSize, Math.min(tw - left, w)),
      h: Math.max(minSize, Math.min(th - top, h)),
    };
  }

  function stopCropDrag() {
    activeDrag = null;
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (!cropMode || !activeItem) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      if (e.key === "Enter") {
        e.preventDefault();
        applyCrop();
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      cancelCropMode();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      applyCrop();
      return;
    }

    const step = e.shiftKey ? 10 : 1;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      draftCrop = { ...draftCrop, x: Math.max(0, draftCrop.x - step) };
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      draftCrop = { ...draftCrop, x: Math.min(activeItem.width - draftCrop.w, draftCrop.x + step) };
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      draftCrop = { ...draftCrop, y: Math.max(0, draftCrop.y - step) };
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      draftCrop = { ...draftCrop, y: Math.min(activeItem.height - draftCrop.h, draftCrop.y + step) };
    }
  }

  // ---- Export & Clipboard ----

  function downloadScreenshot() {
    if (!outputUrl || !activeItem) return;
    const a = document.createElement("a");
    a.href = outputUrl;
    a.download = suggestedFilename;
    a.click();
  }

  async function copyScreenshot() {
    if (!outputCanvas || !outputBlob) return;
    error = "";
    try {
      let blobToCopy = outputBlob;
      if (blobToCopy.type !== "image/png") {
        const pngBlob = await new Promise<Blob | null>((r) => outputCanvas!.toBlob(r, "image/png"));
        if (pngBlob) blobToCopy = pngBlob;
      }
      await navigator.clipboard.write([new ClipboardItem({ [blobToCopy.type]: blobToCopy })]);
      imageCopied = true;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        imageCopied = false;
      }, 1800);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if !supported}
  <div class="panel">
    <div class="unsupported-box">
      <div class="hero-icon hero-icon-warn">
        <Icon name="monitor" size={28} />
      </div>
      <h2>{t("ss.unsupportedTitle")}</h2>
      <p>{t("ss.unsupported")}</p>
    </div>
  </div>
{:else}
  <!-- Countdown Overlay Banner -->
  {#if status === "countdown"}
    <div class="panel countdown-banner">
      <div class="countdown-number">{countdownRemaining}</div>
      <div class="countdown-info">
        <div class="countdown-title">{t("ss.countdownTitle", { seconds: String(countdownRemaining) })}</div>
        <div class="countdown-hint">{t("ss.countdownHint")}</div>
      </div>
      <button type="button" class="btn btn-danger" onclick={cancelCapture}>
        <Icon name="x" size={15} />
        {t("common.cancel")}
      </button>
    </div>
  {/if}

  {#if !activeItem}
    <!-- Empty / Hero State -->
    <div class="panel">
      <div class="capture-hero">
        <div class="hero-icon">
          <Icon name="camera" size={30} />
        </div>
        <div class="hero-title">{t("ss.heroTitle")}</div>
        <div class="hero-hint">{t("ss.heroHint")}</div>

        <button
          type="button"
          class="btn btn-primary hero-cta"
          disabled={isBusy}
          onclick={startCapture}
        >
          <Icon name="camera" size={18} />
          {#if status === "selecting"}
            {t("ss.selecting")}
          {:else if status === "countdown"}
            {t("ss.countdownBtn", { seconds: String(countdownRemaining) })}
          {:else if status === "capturing"}
            {t("ss.capturing")}
          {:else}
            {t("ss.captureBtn")}
          {/if}
        </button>

        <div class="hero-badges">
          <span class="badge">getDisplayMedia</span>
          <span class="badge">{t("ss.badgeExactCrop")}</span>
          <span class="badge">{t("ss.badgeLocal")}</span>
        </div>
      </div>

      <!-- Capture Options Bar -->
      <div class="options-grid">
        <div class="opt-item">
          <span class="field-label">{t("ss.delay")}</span>
          <div class="segmented">
            {#each DELAY_OPTIONS as sec}
              <button
                type="button"
                class:active={params.state.delay === sec}
                onclick={() => (params.state.delay = sec)}
              >
                {sec === 0 ? t("ss.delayNone") : `${sec}s`}
              </button>
            {/each}
          </div>
        </div>

        <div class="opt-item">
          <label class="field-label" for="ss-surface-hero">{t("ss.surface")}</label>
          <select id="ss-surface-hero" class="select" bind:value={params.state.surface}>
            <option value="auto">{t("ss.surfaceAuto")}</option>
            <option value="monitor">{t("ss.surfaceMonitor")}</option>
            <option value="window">{t("ss.surfaceWindow")}</option>
            <option value="browser">{t("ss.surfaceBrowser")}</option>
          </select>
        </div>

        <div class="opt-item">
          <label class="field-label" for="ss-cursor-hero">{t("ss.cursor")}</label>
          <select id="ss-cursor-hero" class="select" bind:value={params.state.cursor}>
            <option value="always">{t("ss.cursorAlways")}</option>
            <option value="motion">{t("ss.cursorMotion")}</option>
            <option value="never">{t("ss.cursorNever")}</option>
          </select>
        </div>

        <div class="opt-item opt-checkbox">
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={params.state.excludeSelf} />
            {t("ss.excludeSelf")}
          </label>
        </div>
      </div>

      {#if error}
        <div class="alert alert-error">{error}</div>
      {/if}
    </div>
  {:else}
    <!-- Main Workspace with Captured Screenshot -->
    <div class="panel workspace-panel">
      <!-- Primary Toolbar -->
      <div class="toolbar">
        <button type="button" class="btn btn-primary" disabled={isBusy} onclick={startCapture}>
          <Icon name="camera" size={15} />
          {#if status === "selecting"}
            {t("ss.selecting")}
          {:else if status === "capturing"}
            {t("ss.capturing")}
          {:else}
            {t("ss.newCapture")}
          {/if}
        </button>

        {#if !cropMode}
          <button type="button" class="btn" onclick={enterCropMode}>
            <Icon name="crop" size={15} />
            {t("ss.crop")}
          </button>

          {#if isCropped}
            <button type="button" class="btn btn-ghost" onclick={resetActiveCrop}>
              <Icon name="refresh" size={14} />
              {t("ss.resetCrop")}
            </button>
          {/if}
        {:else}
          <button type="button" class="btn btn-primary" onclick={applyCrop}>
            <Icon name="check" size={15} />
            {t("ss.applyCrop")}
          </button>
          <button type="button" class="btn" onclick={resetDraftToFull}>
            <Icon name="maximize" size={14} />
            {t("ss.selectFull")}
          </button>
          <button type="button" class="btn btn-ghost" onclick={cancelCropMode}>
            {t("common.cancel")}
          </button>
        {/if}

        <div class="toolbar-spacer"></div>

        {#if !cropMode}
          <button
            type="button"
            class="btn"
            disabled={!outputBlob || rendering}
            onclick={copyScreenshot}
          >
            <Icon name={imageCopied ? "check" : "copy"} size={15} />
            {imageCopied ? t("common.copied") : t("ss.copyImage")}
          </button>

          <button
            type="button"
            class="btn btn-primary"
            disabled={!outputUrl || rendering}
            onclick={downloadScreenshot}
          >
            <Icon name="download" size={15} />
            {t("common.download")}
          </button>
        {/if}
      </div>

      <!-- Crop Controls Bar (Exact Dimensions + Presets + Ratio) -->
      {#if cropMode}
        <div class="crop-controls">
          <div class="crop-row">
            <div class="exact-inputs">
              <label class="num-field">
                <span>X</span>
                <input
                  type="number"
                  class="input mono num-input"
                  min={0}
                  max={Math.max(0, activeItem.width - draftCrop.w)}
                  value={draftCrop.x}
                  oninput={(e) => onExactInput("x", (e.currentTarget as HTMLInputElement).value)}
                />
              </label>
              <label class="num-field">
                <span>Y</span>
                <input
                  type="number"
                  class="input mono num-input"
                  min={0}
                  max={Math.max(0, activeItem.height - draftCrop.h)}
                  value={draftCrop.y}
                  oninput={(e) => onExactInput("y", (e.currentTarget as HTMLInputElement).value)}
                />
              </label>
              <label class="num-field">
                <span>{t("ss.cropW")}</span>
                <input
                  type="number"
                  class="input mono num-input"
                  min={1}
                  max={activeItem.width}
                  value={draftCrop.w}
                  oninput={(e) => onExactInput("w", (e.currentTarget as HTMLInputElement).value)}
                />
              </label>
              <label class="num-field">
                <span>{t("ss.cropH")}</span>
                <input
                  type="number"
                  class="input mono num-input"
                  min={1}
                  max={activeItem.height}
                  value={draftCrop.h}
                  oninput={(e) => onExactInput("h", (e.currentTarget as HTMLInputElement).value)}
                />
              </label>
              <span class="unit-px">px</span>
            </div>

            <label class="checkbox-label lock-toggle">
              <input type="checkbox" bind:checked={lockExactSize} />
              <Icon name={lockExactSize ? "lock" : "unlock"} size={14} />
              {t("ss.lockExactSize")}
            </label>

            <button type="button" class="btn btn-sm" onclick={centerDraftCrop}>
              {t("ss.center")}
            </button>
          </div>

          <div class="crop-row crop-row-chips">
            <span class="chip-group-label">{t("ss.exactPresets")}:</span>
            {#each EXACT_SIZE_PRESETS as preset}
              {@const fits = preset.w <= activeItem.width && preset.h <= activeItem.height}
              <button
                type="button"
                class="btn btn-sm chip-btn"
                class:chip-active={draftCrop.w === Math.min(preset.w, activeItem.width) &&
                  draftCrop.h === Math.min(preset.h, activeItem.height) &&
                  lockExactSize}
                title={fits ? preset.label : t("ss.presetClamped")}
                onclick={() => applyExactPreset(preset.w, preset.h)}
              >
                {preset.w}×{preset.h}
              </button>
            {/each}
          </div>

          <div class="crop-row crop-row-chips">
            <span class="chip-group-label">{t("ss.aspectRatio")}:</span>
            {#each RATIO_OPTIONS as rk}
              <button
                type="button"
                class="btn btn-sm chip-btn"
                class:chip-active={cropRatio === rk && !lockExactSize}
                onclick={() => setDraftRatio(rk)}
              >
                {rk === "free" ? t("ss.ratioFree") : rk === "original" ? t("ss.ratioOriginal") : rk}
              </button>
            {/each}
            <span class="crop-kbd-hint">{t("ss.cropKbdHint")}</span>
          </div>
        </div>
      {/if}

      <!-- Stage: Preview or Interactive Crop -->
      <div class="stage-wrap">
        {#if cropMode}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="crop-stage"
            class:locked-cursor={lockExactSize}
            bind:this={cropStageEl}
            onpointerdown={onStagePointerDown}
            onpointermove={onCropPointerMove}
            onpointerup={stopCropDrag}
            onpointercancel={stopCropDrag}
          >
            <img
              src={activeItem.previewUrl}
              alt="Screenshot crop source"
              class="stage-img"
              draggable="false"
            />
            {#if activeItem.width > 0 && activeItem.height > 0}
              {@const leftPct = (draftCrop.x / activeItem.width) * 100}
              {@const topPct = (draftCrop.y / activeItem.height) * 100}
              {@const widthPct = (draftCrop.w / activeItem.width) * 100}
              {@const heightPct = (draftCrop.h / activeItem.height) * 100}
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                class="crop-box"
                class:crop-box-locked={lockExactSize}
                style="left:{leftPct}%;top:{topPct}%;width:{widthPct}%;height:{heightPct}%;"
                onpointerdown={(e) => startCropHandleDrag(e, "move")}
              >
                <div class="crop-grid">
                  <span></span><span></span><span></span><span></span>
                </div>
                <div class="crop-dim-pill mono">
                  {draftCrop.w} × {draftCrop.h} px
                </div>
                {#if !lockExactSize}
                  {#each HANDLES as dir}
                    <!-- svelte-ignore a11y_no_static_element_interactions -->
                    <div
                      class="crop-handle handle-{dir}"
                      onpointerdown={(e) => startCropHandleDrag(e, dir)}
                    ></div>
                  {/each}
                {/if}
              </div>
            {/if}
          </div>
        {:else}
          <div class="preview-stage">
            {#if outputUrl}
              <img src={outputUrl} alt="Captured screenshot" class="stage-img" />
            {/if}
          </div>
        {/if}
      </div>

      <!-- Metadata & Export Settings Strip -->
      <div class="meta-export-bar">
        <div class="meta-pills">
          <span class="badge badge-primary mono">
            {outDims.w} × {outDims.h} px
          </span>
          {#if isCropped}
            <span class="badge mono">
              {t("ss.originalSize", { size: `${activeItem.width}×${activeItem.height}` })}
            </span>
          {/if}
          {#if outputSize > 0}
            <span class="badge mono">{formatBytes(outputSize)}</span>
          {/if}
          {#if activeItem.surface}
            <span class="badge">{formatSurfaceLabel(activeItem.surface)}</span>
          {/if}
          <span class="badge">{formatTime(activeItem.capturedAt)}</span>
        </div>

        <div class="export-controls">
          <div class="segmented">
            <button
              type="button"
              class:active={params.state.format === "image/png"}
              onclick={() => (params.state.format = "image/png")}
            >
              PNG
            </button>
            <button
              type="button"
              class:active={params.state.format === "image/webp"}
              onclick={() => (params.state.format = "image/webp")}
            >
              WebP
            </button>
            <button
              type="button"
              class:active={params.state.format === "image/jpeg"}
              onclick={() => (params.state.format = "image/jpeg")}
            >
              JPEG
            </button>
          </div>

          {#if params.state.format !== "image/png"}
            <label class="quality-inline">
              <span>{t("ss.quality")} {params.state.quality}%</span>
              <input
                type="range"
                min={10}
                max={100}
                step={1}
                bind:value={params.state.quality}
              />
            </label>
          {/if}
        </div>
      </div>

      <!-- Compact Capture Options for Next Capture -->
      <div class="next-capture-opts">
        <span class="opt-inline-label">{t("ss.captureOptions")}:</span>
        <label class="opt-inline">
          <span>{t("ss.delay")}</span>
          <select class="select select-sm" bind:value={params.state.delay}>
            {#each DELAY_OPTIONS as sec}
              <option value={sec}>{sec === 0 ? t("ss.delayNone") : `${sec}s`}</option>
            {/each}
          </select>
        </label>
        <label class="opt-inline">
          <span>{t("ss.surface")}</span>
          <select class="select select-sm" bind:value={params.state.surface}>
            <option value="auto">{t("ss.surfaceAuto")}</option>
            <option value="monitor">{t("ss.surfaceMonitor")}</option>
            <option value="window">{t("ss.surfaceWindow")}</option>
            <option value="browser">{t("ss.surfaceBrowser")}</option>
          </select>
        </label>
        <label class="opt-inline">
          <span>{t("ss.cursor")}</span>
          <select class="select select-sm" bind:value={params.state.cursor}>
            <option value="always">{t("ss.cursorAlways")}</option>
            <option value="motion">{t("ss.cursorMotion")}</option>
            <option value="never">{t("ss.cursorNever")}</option>
          </select>
        </label>
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={params.state.excludeSelf} />
          {t("ss.excludeSelf")}
        </label>
      </div>

      {#if error}
        <div class="alert alert-error">{error}</div>
      {/if}
    </div>

    <!-- Session Captures Strip -->
    {#if captures.length > 0}
      <div class="panel session-panel">
        <div class="session-header">
          <span class="field-label">
            {t("ss.sessionCaptures")} ({captures.length})
          </span>
          <button type="button" class="btn btn-ghost btn-sm" onclick={clearAllCaptures}>
            <Icon name="trash" size={13} />
            {t("common.clear")}
          </button>
        </div>

        <div class="session-strip">
          {#each captures as item (item.id)}
            <div class="thumb-card" class:thumb-active={item.id === activeId}>
              <button
                type="button"
                class="thumb-btn"
                onclick={() => selectCapture(item.id)}
                title={`${item.crop.w}×${item.crop.h} · ${formatTime(item.capturedAt)}`}
              >
                <img src={item.previewUrl} alt="Screenshot thumbnail" class="thumb-img" />
                <div class="thumb-meta mono">
                  {item.crop.w}×{item.crop.h}
                </div>
              </button>
              <button
                type="button"
                class="thumb-del"
                aria-label={t("ss.deleteCapture")}
                onclick={() => deleteCapture(item.id)}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  {/if}
{/if}

<style>
  .unsupported-box {
    text-align: center;
    padding: 40px 20px;
    max-width: 520px;
    margin: 0 auto;
  }

  .unsupported-box h2 {
    margin: 12px 0 8px;
    font-size: 18px;
  }

  .unsupported-box p {
    margin: 0;
    color: var(--text-secondary);
  }

  .countdown-banner {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 14px;
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .countdown-number {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    background: var(--primary);
    color: var(--primary-text);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 24px;
    font-weight: 700;
    font-family: var(--font-mono);
    flex-shrink: 0;
  }

  .countdown-info {
    flex: 1;
    min-width: 0;
  }

  .countdown-title {
    font-weight: 600;
    font-size: 15px;
    color: var(--text);
  }

  .countdown-hint {
    font-size: 13px;
    color: var(--text-secondary);
  }

  .capture-hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 36px 20px 28px;
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg);
  }

  .hero-icon {
    width: 60px;
    height: 60px;
    border-radius: 16px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 14px;
  }

  .hero-icon-warn {
    background: var(--warning-soft);
    color: var(--warning);
    margin-left: auto;
    margin-right: auto;
  }

  .hero-title {
    font-size: 18px;
    font-weight: 600;
    color: var(--text);
    margin-bottom: 6px;
  }

  .hero-hint {
    font-size: 13px;
    color: var(--text-secondary);
    max-width: 520px;
    margin-bottom: 20px;
  }

  .hero-cta {
    padding: 10px 22px;
    font-size: 14px;
    font-weight: 600;
    border-radius: var(--radius-md);
  }

  .hero-badges {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin-top: 18px;
  }

  .options-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 14px;
    margin-top: 18px;
    padding-top: 16px;
    border-top: 1px solid var(--border);
    align-items: end;
  }

  .opt-item {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .opt-checkbox {
    justify-content: center;
    min-height: 36px;
  }

  .workspace-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .workspace-panel .toolbar {
    margin-bottom: 0;
  }

  /* Crop Controls */
  .crop-controls {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .crop-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .crop-row-chips {
    gap: 6px;
  }

  .exact-inputs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .num-field {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .num-input {
    width: 82px;
    padding: 5px 8px;
    text-align: right;
  }

  .unit-px {
    font-size: 12px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .lock-toggle {
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
  }

  .chip-group-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    margin-right: 2px;
  }

  .chip-btn {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 3px 8px;
  }

  .chip-active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .chip-active:hover:not(:disabled) {
    background: var(--primary-hover);
  }

  .crop-kbd-hint {
    margin-left: auto;
    font-size: 11px;
    color: var(--text-muted);
  }

  /* Stage */
  .stage-wrap {
    display: flex;
    align-items: center;
    justify-content: center;
    background:
      repeating-conic-gradient(var(--bg-subtle) 0% 25%, var(--bg) 0% 50%) 50% / 16px 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 14px;
    min-height: 280px;
    overflow: hidden;
  }

  .preview-stage {
    display: flex;
    align-items: center;
    justify-content: center;
    max-width: 100%;
  }

  .crop-stage {
    position: relative;
    display: inline-block;
    line-height: 0;
    user-select: none;
    touch-action: none;
    overflow: hidden;
    cursor: crosshair;
    max-width: 100%;
  }

  .crop-stage.locked-cursor {
    cursor: move;
  }

  .stage-img {
    display: block;
    max-width: 100%;
    max-height: 62vh;
    width: auto;
    height: auto;
    object-fit: contain;
    box-shadow: var(--shadow-md);
  }

  .crop-box {
    position: absolute;
    border: 2px solid #ffffff;
    box-shadow:
      0 0 0 1px rgba(0, 0, 0, 0.5),
      0 0 0 9999px rgba(0, 0, 0, 0.55);
    cursor: move;
    touch-action: none;
  }

  .crop-box-locked {
    border-color: var(--primary);
  }

  .crop-grid {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .crop-grid span {
    position: absolute;
    background: rgba(255, 255, 255, 0.35);
  }

  .crop-grid span:nth-child(1) {
    left: 33.333%;
    top: 0;
    bottom: 0;
    width: 1px;
  }

  .crop-grid span:nth-child(2) {
    left: 66.666%;
    top: 0;
    bottom: 0;
    width: 1px;
  }

  .crop-grid span:nth-child(3) {
    top: 33.333%;
    left: 0;
    right: 0;
    height: 1px;
  }

  .crop-grid span:nth-child(4) {
    top: 66.666%;
    left: 0;
    right: 0;
    height: 1px;
  }

  .crop-dim-pill {
    position: absolute;
    top: 6px;
    left: 6px;
    padding: 2px 7px;
    border-radius: 4px;
    background: rgba(15, 23, 42, 0.8);
    color: #ffffff;
    font-size: 11px;
    line-height: 1.4;
    pointer-events: none;
    white-space: nowrap;
  }

  .crop-handle {
    position: absolute;
    width: 12px;
    height: 12px;
    background: #ffffff;
    border: 2px solid var(--primary);
    border-radius: 2px;
    transform: translate(-50%, -50%);
    touch-action: none;
  }

  .handle-nw {
    left: 0%;
    top: 0%;
    cursor: nwse-resize;
  }
  .handle-n {
    left: 50%;
    top: 0%;
    cursor: ns-resize;
  }
  .handle-ne {
    left: 100%;
    top: 0%;
    cursor: nesw-resize;
  }
  .handle-e {
    left: 100%;
    top: 50%;
    cursor: ew-resize;
  }
  .handle-se {
    left: 100%;
    top: 100%;
    cursor: nwse-resize;
  }
  .handle-s {
    left: 50%;
    top: 100%;
    cursor: ns-resize;
  }
  .handle-sw {
    left: 0%;
    top: 100%;
    cursor: nesw-resize;
  }
  .handle-w {
    left: 0%;
    top: 50%;
    cursor: ew-resize;
  }

  /* Meta & Export Bar */
  .meta-export-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-top: 4px;
  }

  .meta-pills {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .export-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }

  .quality-inline {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-secondary);
    font-family: var(--font-mono);
  }

  .quality-inline input[type="range"] {
    width: 100px;
    accent-color: var(--primary);
  }

  /* Compact Next Capture Options */
  .next-capture-opts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-secondary);
  }

  .opt-inline-label {
    font-weight: 600;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .opt-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .select-sm {
    width: auto;
    padding: 4px 8px;
    font-size: 12px;
  }

  /* Session Captures Strip */
  .session-panel {
    margin-top: 14px;
  }

  .session-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
  }

  .session-strip {
    display: flex;
    gap: 10px;
    overflow-x: auto;
    padding-bottom: 4px;
  }

  .thumb-card {
    position: relative;
    flex-shrink: 0;
    width: 132px;
    border-radius: var(--radius-sm);
    border: 2px solid var(--border);
    background: var(--bg);
    overflow: hidden;
    transition: border-color 0.15s;
  }

  .thumb-card.thumb-active {
    border-color: var(--primary);
  }

  .thumb-btn {
    display: flex;
    flex-direction: column;
    width: 100%;
    padding: 0;
    border: none;
    background: transparent;
    text-align: left;
  }

  .thumb-img {
    width: 100%;
    height: 76px;
    object-fit: cover;
    display: block;
    background: var(--bg-subtle);
  }

  .thumb-meta {
    padding: 4px 6px;
    font-size: 11px;
    color: var(--text-secondary);
    text-align: center;
    border-top: 1px solid var(--border);
  }

  .thumb-del {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: none;
    background: rgba(15, 23, 42, 0.72);
    color: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    opacity: 0;
    transition: opacity 0.15s;
  }

  .thumb-card:hover .thumb-del,
  .thumb-del:focus-visible {
    opacity: 1;
  }
</style>
