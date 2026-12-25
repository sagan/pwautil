<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import LazyThumb from "./LazyThumb.svelte";
  import type { ImageSourceManager } from "./image-loader";
  import type {
    FitMode,
    ImageItem,
    MangaDirection,
    MangaLayout,
  } from "./types";

  interface Props {
    items: ImageItem[];
    currentIndex: number;
    mode: "slideshow" | "manga";
    sourceManager: ImageSourceManager;
    mangaDirection: MangaDirection;
    mangaLayout: MangaLayout;
    mangaCoverOffset: boolean;
    slideshowIntervalSec: number;
    slideshowLoop: boolean;
    onIndexChange: (index: number) => void;
    onMangaDirectionChange: (dir: MangaDirection) => void;
    onMangaLayoutChange: (layout: MangaLayout) => void;
    onMangaCoverOffsetChange: (offset: boolean) => void;
    onSlideshowIntervalChange: (sec: number) => void;
    onSlideshowLoopChange: (loop: boolean) => void;
    onDownloadCurrent: () => void;
    onToggleMetadata: () => void;
    metadataOpen: boolean;
    colorPickerActive?: boolean;
    onBackToGrid?: () => void;
    isFullscreen?: boolean;
    fullscreenControlsVisible?: boolean;
    onToggleFullscreenControls?: () => void;
  }

  let {
    items,
    currentIndex,
    mode,
    sourceManager,
    mangaDirection,
    mangaLayout,
    mangaCoverOffset,
    slideshowIntervalSec,
    slideshowLoop,
    onIndexChange,
    onMangaDirectionChange,
    onMangaLayoutChange,
    onMangaCoverOffsetChange,
    onSlideshowIntervalChange,
    onSlideshowLoopChange,
    onDownloadCurrent,
    onToggleMetadata,
    metadataOpen,
    colorPickerActive = false,
    onBackToGrid,
    isFullscreen = false,
    fullscreenControlsVisible = false,
    onToggleFullscreenControls,
  }: Props = $props();

  // Transform state
  let scale = $state(1);
  let translateX = $state(0);
  let translateY = $state(0);
  let rotation = $state(0);
  let flipH = $state(false);
  let flipV = $state(false);
  let fitMode = $state<FitMode>("contain");

  // Slideshow playback
  let playing = $state(false);
  let playTimer: ReturnType<typeof setInterval> | null = null;

  // Image URLs for current display (1 image or 2 images in manga double spread)
  let primaryUrl = $state<string | null>(null);
  let secondaryUrl = $state<string | null>(null);
  let loadingPrimary = $state(false);
  let loadError = $state("");

  // Strip mode URLs map (loaded lazily as user scrolls)
  let stripUrls = $state<Record<string, string>>({});
  let stripContainerEl = $state<HTMLElement | null>(null);

  // Filmstrip ref
  let filmstripEl = $state<HTMLElement | null>(null);
  let stageEl = $state<HTMLElement | null>(null);

  // Pointer gesture tracking (pan, swipe, pinch-to-zoom, double-tap)
  const activePointers = new Map<number, { x: number; y: number }>();
  let gestureStartDist = 0;
  let gestureStartScale = 1;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartTx = 0;
  let dragStartTy = 0;
  let isDragging = $state(false);
  let dragMoved = false;
  let lastTapTime = 0;
  let singleTapTimer: ReturnType<typeof setTimeout> | null = null;

  let isDoubleSpread = $derived(mode === "manga" && mangaLayout === "double");
  let isStripMode = $derived(mode === "manga" && mangaLayout === "strip");
  let hideChrome = $derived(Boolean(isFullscreen && !fullscreenControlsVisible));

  // Compute spread pair indices for double-page manga mode
  let spreadIndices = $derived.by((): number[] => {
    if (items.length === 0) return [];
    const idx = Math.max(0, Math.min(currentIndex, items.length - 1));
    if (!isDoubleSpread) return [idx];
    if (mangaCoverOffset && idx === 0) return [0];
    // Align pair start
    let first = idx;
    if (mangaCoverOffset) {
      if (first % 2 === 0) first = Math.max(1, first - 1);
    } else {
      if (first % 2 === 1) first = first - 1;
    }
    const second = first + 1;
    if (second < items.length) {
      return [first, second];
    }
    return [first];
  });

  // Visual left-to-right order of spread pages (RTL reverses them!)
  let visualSpread = $derived.by((): Array<{ index: number; isPrimary: boolean }> => {
    if (spreadIndices.length <= 1) {
      return spreadIndices.map((idx) => ({ index: idx, isPrimary: true }));
    }
    const [a, b] = spreadIndices;
    if (mangaDirection === "rtl") {
      return [
        { index: b, isPrimary: false },
        { index: a, isPrimary: true },
      ];
    }
    return [
      { index: a, isPrimary: true },
      { index: b, isPrimary: false },
    ];
  });

  // Step size for prev/next navigation
  export function goNext() {
    if (items.length === 0) return;
    if (isDoubleSpread) {
      const lastInSpread = spreadIndices[spreadIndices.length - 1] ?? currentIndex;
      if (lastInSpread + 1 < items.length) {
        onIndexChange(lastInSpread + 1);
      } else if (slideshowLoop && mode === "slideshow") {
        onIndexChange(0);
      }
      return;
    }
    if (currentIndex + 1 < items.length) {
      onIndexChange(currentIndex + 1);
    } else if (slideshowLoop && mode === "slideshow") {
      onIndexChange(0);
    }
  }

  export function goPrev() {
    if (items.length === 0) return;
    if (isDoubleSpread) {
      const firstInSpread = spreadIndices[0] ?? currentIndex;
      if (firstInSpread <= 0) return;
      if (mangaCoverOffset && firstInSpread === 1) {
        onIndexChange(0);
      } else {
        onIndexChange(Math.max(0, firstInSpread - 2));
      }
      return;
    }
    if (currentIndex > 0) {
      onIndexChange(currentIndex - 1);
    } else if (slideshowLoop && mode === "slideshow") {
      onIndexChange(items.length - 1);
    }
  }

  export function zoomIn() {
    scale = Math.min(8, Number((scale * 1.25).toFixed(3)));
  }

  export function zoomOut() {
    const next = Number((scale / 1.25).toFixed(3));
    if (next <= 1.02) {
      resetTransform();
    } else {
      scale = next;
    }
  }

  export function rotateCw() {
    rotation = (rotation + 90) % 360;
  }

  export function rotateCcw() {
    rotation = (rotation + 270) % 360;
  }

  export function resetTransform() {
    scale = 1;
    translateX = 0;
    translateY = 0;
    rotation = 0;
    flipH = false;
    flipV = false;
  }

  export function getTransformState() {
    return { rotation, flipH, flipV };
  }

  // Reset pan/zoom when image changes
  $effect(() => {
    void currentIndex;
    scale = 1;
    translateX = 0;
    translateY = 0;
    rotation = 0;
    flipH = false;
    flipV = false;
  });

  // Load primary & secondary full URLs
  $effect(() => {
    const indices = spreadIndices;
    if (indices.length === 0 || isStripMode) {
      primaryUrl = null;
      secondaryUrl = null;
      return;
    }

    const firstItem = items[indices[0]];
    const secondItem = indices.length > 1 ? items[indices[1]] : null;
    if (!firstItem) return;

    let cancelled = false;
    loadingPrimary = true;
    loadError = "";

    const p1 = sourceManager.getFullUrl(firstItem);
    const p2 = secondItem ? sourceManager.getFullUrl(secondItem) : Promise.resolve(null);

    Promise.all([p1, p2])
      .then(([u1, u2]) => {
        if (!cancelled) {
          primaryUrl = u1;
          secondaryUrl = u2;
          loadingPrimary = false;
          sourceManager.preloadAround(items, indices[0], 2);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          loadError = err instanceof Error ? err.message : String(err);
          loadingPrimary = false;
        }
      });

    return () => {
      cancelled = true;
    };
  });

  // Auto-play timer for slideshow
  $effect(() => {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
    }
    if (mode !== "slideshow") {
      playing = false;
      return;
    }
    if (playing && items.length > 1) {
      playTimer = setInterval(() => {
        if (currentIndex + 1 < items.length) {
          onIndexChange(currentIndex + 1);
        } else if (slideshowLoop) {
          onIndexChange(0);
        } else {
          playing = false;
        }
      }, Math.max(1, slideshowIntervalSec) * 1000);
    }
    return () => {
      if (playTimer) {
        clearInterval(playTimer);
        playTimer = null;
      }
    };
  });

  // Auto-center active thumbnail in filmstrip
  $effect(() => {
    const idx = currentIndex;
    const strip = filmstripEl;
    if (!strip || mode !== "slideshow") return;
    const activeEl = strip.querySelector<HTMLElement>(`[data-film-idx="${idx}"]`);
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  });

  // Load visible strip images around currentIndex
  $effect(() => {
    if (!isStripMode || items.length === 0) return;
    const start = Math.max(0, currentIndex - 3);
    const end = Math.min(items.length - 1, currentIndex + 6);
    for (let i = start; i <= end; i++) {
      const it = items[i];
      if (it && !stripUrls[it.id]) {
        void sourceManager
          .getFullUrl(it)
          .then((url) => {
            stripUrls = { ...stripUrls, [it.id]: url };
          })
          .catch(() => {});
      }
    }
  });

  function handleStripScroll() {
    const container = stripContainerEl;
    if (!container) return;
    const children = container.querySelectorAll<HTMLElement>("[data-strip-idx]");
    const containerRect = container.getBoundingClientRect();
    const midY = containerRect.top + containerRect.height * 0.35;
    for (const el of children) {
      const r = el.getBoundingClientRect();
      if (r.top <= midY && r.bottom >= midY) {
        const idx = Number(el.dataset.stripIdx);
        if (Number.isFinite(idx) && idx !== currentIndex) {
          onIndexChange(idx);
        }
        break;
      }
    }
  }

  export function togglePlay() {
    if (mode === "slideshow") {
      playing = !playing;
    }
  }

  /* ===========================
   * Pointer & Wheel Gestures
   * =========================== */

  function handleWheel(e: WheelEvent) {
    if (isStripMode) return;
    e.preventDefault();
    if (e.ctrlKey || Math.abs(e.deltaY) > 0) {
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      const nextScale = Math.max(1, Math.min(8, scale * factor));
      if (nextScale <= 1.01) {
        scale = 1;
        translateX = 0;
        translateY = 0;
      } else {
        scale = Number(nextScale.toFixed(3));
      }
    }
  }

  function getPointerDistance(): number {
    const pts = Array.from(activePointers.values());
    if (pts.length < 2) return 0;
    const dx = pts[0].x - pts[1].x;
    const dy = pts[0].y - pts[1].y;
    return Math.hypot(dx, dy);
  }

  function handlePointerDown(e: PointerEvent) {
    if (isStripMode || colorPickerActive) return;
    if ((e.target as HTMLElement)?.closest("button, input, select")) return;

    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
      gestureStartDist = getPointerDistance();
      gestureStartScale = scale;
      isDragging = false;
      return;
    }

    if (activePointers.size === 1) {
      isDragging = true;
      dragMoved = false;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragStartTx = translateX;
      dragStartTy = translateY;
    }
  }

  function handlePointerMove(e: PointerEvent) {
    if (colorPickerActive) return;
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2 && gestureStartDist > 0) {
      const dist = getPointerDistance();
      const next = Math.max(1, Math.min(8, gestureStartScale * (dist / gestureStartDist)));
      scale = Number(next.toFixed(3));
      if (scale <= 1.01) {
        scale = 1;
        translateX = 0;
        translateY = 0;
      }
      dragMoved = true;
      return;
    }

    if (isDragging && activePointers.size === 1) {
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      if (Math.hypot(dx, dy) > 6) dragMoved = true;
      if (scale > 1.01) {
        translateX = dragStartTx + dx;
        translateY = dragStartTy + dy;
      }
    }
  }

  function handlePointerUp(e: PointerEvent) {
    if (colorPickerActive) return;
    const startX = dragStartX;
    const startY = dragStartY;
    const wasDragging = isDragging;
    const hadSingle = activePointers.size === 1;

    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) {
      gestureStartDist = 0;
    }
    if (activePointers.size === 0) {
      isDragging = false;
    }

    if (!wasDragging || !hadSingle || isStripMode) return;

    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    // Horizontal swipe navigation when not zoomed in
    if (scale <= 1.02 && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      const swipeLeft = dx < 0;
      if (mode === "manga" && mangaDirection === "rtl") {
        if (swipeLeft) goPrev();
        else goNext();
      } else {
        if (swipeLeft) goNext();
        else goPrev();
      }
      return;
    }

    // Tap / Click handling when not dragged
    if (!dragMoved) {
      const now = Date.now();
      if (now - lastTapTime < 260) {
        // Double-tap / double-click zoom toggle
        if (singleTapTimer) {
          clearTimeout(singleTapTimer);
          singleTapTimer = null;
        }
        lastTapTime = 0;
        if (scale > 1.1) {
          scale = 1;
          translateX = 0;
          translateY = 0;
        } else {
          scale = 2.2;
        }
        return;
      }
      lastTapTime = now;

      if (isFullscreen) {
        if (singleTapTimer) clearTimeout(singleTapTimer);
        singleTapTimer = setTimeout(() => {
          singleTapTimer = null;
          onToggleFullscreenControls?.();
        }, 210);
        return;
      }

      // In Manga mode (when not zoomed), clicking left/right 30% flips page!
      if (mode === "manga" && scale <= 1.02 && stageEl) {
        const rect = stageEl.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / rect.width;
        if (relX < 0.3) {
          if (mangaDirection === "rtl") goNext();
          else goPrev();
        } else if (relX > 0.7) {
          if (mangaDirection === "rtl") goPrev();
          else goNext();
        }
      }
    }
  }

  function handleStripClick(e: MouseEvent) {
    if (!isFullscreen || colorPickerActive) return;
    if ((e.target as HTMLElement)?.closest("button, input, select")) return;
    onToggleFullscreenControls?.();
  }

  let transformStyle = $derived(
    `translate(${translateX}px, ${translateY}px) scale(${scale}) rotate(${rotation}deg) scaleX(${flipH ? -1 : 1}) scaleY(${flipV ? -1 : 1})`,
  );

  onDestroy(() => {
    if (playTimer) clearInterval(playTimer);
    if (singleTapTimer) clearTimeout(singleTapTimer);
  });
</script>

<div class="stage-shell" class:fs-mode={isFullscreen} class:fs-hide-chrome={hideChrome}>
  <!-- Sub-toolbar for stage controls -->
  <div class="stage-controls">
    <div class="ctrl-group">
      {#if onBackToGrid}
        <button type="button" class="btn btn-sm btn-ghost" onclick={onBackToGrid}>
          <Icon name="chevron-left" size={14} />
          <span>{t("iv.backToGrid")}</span>
        </button>
      {/if}

      {#if mode === "manga"}
        <button
          type="button"
          class="btn btn-sm"
          class:btn-primary={mangaDirection === "rtl"}
          title={t("iv.manga.directionHint")}
          onclick={() => onMangaDirectionChange(mangaDirection === "ltr" ? "rtl" : "ltr")}
        >
          <Icon name="arrow-left-right" size={14} />
          <span>{mangaDirection === "rtl" ? t("iv.manga.rtl") : t("iv.manga.ltr")}</span>
        </button>

        <div class="seg-mini">
          <button
            type="button"
            class:active={mangaLayout === "single"}
            onclick={() => onMangaLayoutChange("single")}
          >
            {t("iv.manga.single")}
          </button>
          <button
            type="button"
            class:active={mangaLayout === "double"}
            onclick={() => onMangaLayoutChange("double")}
          >
            {t("iv.manga.double")}
          </button>
          <button
            type="button"
            class:active={mangaLayout === "strip"}
            onclick={() => onMangaLayoutChange("strip")}
          >
            {t("iv.manga.strip")}
          </button>
        </div>

        {#if mangaLayout === "double"}
          <label class="cover-check">
            <input
              type="checkbox"
              checked={mangaCoverOffset}
              onchange={(e) => onMangaCoverOffsetChange(e.currentTarget.checked)}
            />
            <span>{t("iv.manga.coverOffset")}</span>
          </label>
        {/if}
      {:else}
        <button
          type="button"
          class="btn btn-sm"
          class:btn-primary={playing}
          onclick={togglePlay}
        >
          <Icon name={playing ? "pause" : "play"} size={14} />
          <span>{playing ? t("iv.slideshow.pause") : t("iv.slideshow.play")}</span>
        </button>

        <select
          class="mini-select"
          value={slideshowIntervalSec}
          aria-label={t("iv.slideshow.interval")}
          onchange={(e) => onSlideshowIntervalChange(Number(e.currentTarget.value))}
        >
          <option value={2}>2s</option>
          <option value={3}>3s</option>
          <option value={4}>4s</option>
          <option value={6}>6s</option>
          <option value={10}>10s</option>
        </select>

        <button
          type="button"
          class="btn btn-sm btn-ghost"
          class:active-toggle={slideshowLoop}
          title={t("iv.slideshow.loop")}
          onclick={() => onSlideshowLoopChange(!slideshowLoop)}
        >
          <Icon name="repeat" size={14} />
        </button>
      {/if}
    </div>

    <div class="ctrl-spacer"></div>

    {#if !isStripMode}
      <div class="ctrl-group">
        <button type="button" class="btn btn-sm btn-ghost" title={t("iv.zoomOut")} onclick={zoomOut}>
          <Icon name="zoom-out" size={14} />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost zoom-readout"
          title={t("iv.resetZoom")}
          onclick={resetTransform}
        >
          {Math.round(scale * 100)}%
        </button>
        <button type="button" class="btn btn-sm btn-ghost" title={t("iv.zoomIn")} onclick={zoomIn}>
          <Icon name="zoom-in" size={14} />
        </button>

        <select
          class="mini-select"
          value={fitMode}
          aria-label={t("iv.fitMode")}
          onchange={(e) => {
            fitMode = e.currentTarget.value as FitMode;
            resetTransform();
          }}
        >
          <option value="contain">{t("iv.fit.contain")}</option>
          <option value="width">{t("iv.fit.width")}</option>
          <option value="height">{t("iv.fit.height")}</option>
          <option value="original">1:1</option>
        </select>

        <button type="button" class="btn btn-sm btn-ghost" title={t("iv.rotateCcw")} onclick={rotateCcw}>
          <Icon name="rotate-ccw" size={14} />
        </button>
        <button type="button" class="btn btn-sm btn-ghost" title={t("iv.rotateCw")} onclick={rotateCw}>
          <Icon name="rotate-cw" size={14} />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          class:active-toggle={flipH}
          title={t("iv.flipH")}
          onclick={() => (flipH = !flipH)}
        >
          <Icon name="flip-h" size={14} />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          class:active-toggle={flipV}
          title={t("iv.flipV")}
          onclick={() => (flipV = !flipV)}
        >
          <Icon name="flip-v" size={14} />
        </button>
      </div>
    {/if}

    <div class="ctrl-group">
      <button type="button" class="btn btn-sm btn-ghost" title={t("common.download")} onclick={onDownloadCurrent}>
        <Icon name="download" size={14} />
      </button>
      <button
        type="button"
        class="btn btn-sm"
        class:btn-primary={metadataOpen}
        title={t("iv.meta.toggle")}
        onclick={onToggleMetadata}
      >
        <Icon name="info" size={14} />
        <span class="hide-sm">{t("iv.meta.short")}</span>
      </button>
    </div>
  </div>

  <!-- Main Viewport -->
  {#if isStripMode}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="strip-viewport"
      class:picking-color={colorPickerActive}
      bind:this={stripContainerEl}
      onscroll={handleStripScroll}
      onclick={handleStripClick}
    >
      {#each items as item, idx (item.id)}
        <div class="strip-page" data-strip-idx={idx}>
          {#if stripUrls[item.id]}
            <img src={stripUrls[item.id]} alt={item.name} decoding="async" />
          {:else}
            <LazyThumb {item} {sourceManager} mode="natural" maxEdge={1200} />
          {/if}
        </div>
      {/each}
    </div>
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="stage-viewport"
      class:grabbing={isDragging && scale > 1.01 && !colorPickerActive}
      class:grabbable={scale > 1.01 && !colorPickerActive}
      class:picking-color={colorPickerActive}
      bind:this={stageEl}
      onwheel={handleWheel}
      onpointerdown={handlePointerDown}
      onpointermove={handlePointerMove}
      onpointerup={handlePointerUp}
      onpointercancel={handlePointerUp}
    >
      {#if loadingPrimary && !primaryUrl}
        <div class="stage-status">{t("common.loading")}</div>
      {:else if loadError}
        <div class="stage-status error">{loadError}</div>
      {:else if primaryUrl}
        <div
          class="stage-canvas"
          class:fit-contain={fitMode === "contain"}
          class:fit-width={fitMode === "width"}
          class:fit-height={fitMode === "height"}
          class:fit-original={fitMode === "original"}
          class:double-spread={visualSpread.length === 2}
          style:transform={transformStyle}
        >
          {#each visualSpread as page (page.index)}
            {@const url = page.isPrimary ? primaryUrl : secondaryUrl}
            {#if url}
              <img
                src={url}
                alt={items[page.index]?.name ?? ""}
                draggable="false"
                class="stage-img"
              />
            {/if}
          {/each}
        </div>
      {/if}

      <!-- Floating Prev/Next navigation buttons -->
      {#if items.length > 1}
        <button
          type="button"
          class="nav-arrow nav-left"
          aria-label={mode === "manga" && mangaDirection === "rtl" ? t("iv.next") : t("iv.prev")}
          onclick={() => (mode === "manga" && mangaDirection === "rtl" ? goNext() : goPrev())}
        >
          <Icon name="chevron-left" size={24} />
        </button>
        <button
          type="button"
          class="nav-arrow nav-right"
          aria-label={mode === "manga" && mangaDirection === "rtl" ? t("iv.prev") : t("iv.next")}
          onclick={() => (mode === "manga" && mangaDirection === "rtl" ? goPrev() : goNext())}
        >
          <Icon name="chevron-right" size={24} />
        </button>
      {/if}

      <!-- Floating page badge -->
      {#if items[currentIndex]}
        <div class="stage-badge">
          <span class="mono">
            {#if spreadIndices.length === 2}
              {spreadIndices[0] + 1}-{spreadIndices[1] + 1} / {items.length}
            {:else}
              {currentIndex + 1} / {items.length}
            {/if}
          </span>
          <span class="badge-sep">·</span>
          <span class="badge-name">{items[currentIndex].name}</span>
        </div>
      {/if}
    </div>
  {/if}

  <!-- Bottom Bar: Manga Scrubber OR Slideshow Filmstrip -->
  {#if items.length > 1}
    {#if mode === "manga"}
      <div class="manga-scrubber">
        <span class="scrubber-label mono">{currentIndex + 1}</span>
        <input
          type="range"
          min={0}
          max={Math.max(0, items.length - 1)}
          value={currentIndex}
          class="scrubber-range"
          class:rtl-range={mangaDirection === "rtl"}
          aria-label={t("iv.manga.pageSlider")}
          oninput={(e) => onIndexChange(Number(e.currentTarget.value))}
        />
        <span class="scrubber-label mono">{items.length}</span>
      </div>
    {:else}
      <div class="filmstrip" bind:this={filmstripEl}>
        {#each items as item, idx (item.id)}
          <button
            type="button"
            class="film-item"
            class:active={idx === currentIndex}
            data-film-idx={idx}
            title={item.name}
            onclick={() => onIndexChange(idx)}
          >
            <LazyThumb {item} {sourceManager} mode="cover" maxEdge={160} />
          </button>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .stage-shell {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    overflow: hidden;
  }

  .stage-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    background: var(--bg-elevated);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .ctrl-group {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .ctrl-spacer {
    flex: 1;
    min-width: 8px;
  }

  .seg-mini {
    display: inline-flex;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 2px;
  }

  .seg-mini button {
    border: none;
    background: transparent;
    padding: 3px 8px;
    font-size: 12px;
    border-radius: 4px;
    color: var(--text-secondary);
  }

  .seg-mini button.active {
    background: var(--bg-elevated);
    color: var(--primary);
    font-weight: 600;
    box-shadow: var(--shadow-sm);
  }

  .cover-check {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--text-secondary);
    cursor: pointer;
    margin-left: 4px;
  }

  .mini-select {
    height: 28px;
    padding: 0 6px;
    font-size: 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text);
  }

  .zoom-readout {
    min-width: 48px;
    font-family: var(--font-mono);
    font-size: 12px;
    justify-content: center;
  }

  .active-toggle {
    color: var(--primary);
    background: var(--primary-soft);
  }

  .stage-viewport {
    flex: 1;
    min-height: 0;
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    background: color-mix(in srgb, var(--bg) 70%, #000 30%);
    touch-action: none;
    user-select: none;
  }

  .stage-viewport.grabbable {
    cursor: grab;
  }

  .stage-viewport.grabbing {
    cursor: grabbing;
  }

  .stage-viewport.picking-color,
  .strip-viewport.picking-color {
    cursor: crosshair;
  }

  .stage-canvas {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    transform-origin: center center;
    will-change: transform;
    max-width: 100%;
    max-height: 100%;
  }

  .stage-canvas.fit-contain .stage-img {
    max-width: 100%;
    max-height: calc(100vh - 240px);
    object-fit: contain;
  }

  .stage-canvas.fit-contain.double-spread .stage-img {
    max-width: 50%;
  }

  .stage-canvas.fit-width {
    width: 100%;
  }

  .stage-canvas.fit-width .stage-img {
    width: 100%;
    height: auto;
  }

  .stage-canvas.fit-width.double-spread .stage-img {
    width: 50%;
  }

  .stage-canvas.fit-height {
    height: 100%;
  }

  .stage-canvas.fit-height .stage-img {
    height: 100%;
    width: auto;
  }

  .stage-canvas.fit-original .stage-img {
    max-width: none;
    max-height: none;
  }

  .stage-img {
    display: block;
    user-select: none;
    pointer-events: none;
    box-shadow: var(--shadow-lg);
  }

  .stage-status {
    color: var(--text-muted);
    font-size: 13px;
    padding: 16px;
  }

  .stage-status.error {
    color: var(--danger);
  }

  .nav-arrow {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    width: 40px;
    height: 56px;
    border-radius: var(--radius-md);
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(15, 23, 42, 0.45);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0.72;
    transition: opacity 0.15s, background 0.15s;
    backdrop-filter: blur(6px);
  }

  .nav-arrow:hover {
    opacity: 1;
    background: rgba(15, 23, 42, 0.78);
  }

  .nav-left {
    left: 12px;
  }

  .nav-right {
    right: 12px;
  }

  .stage-badge {
    position: absolute;
    bottom: 12px;
    left: 50%;
    transform: translateX(-50%);
    max-width: min(85%, 520px);
    padding: 4px 12px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.68);
    color: #f8fafc;
    font-size: 12px;
    display: flex;
    align-items: center;
    gap: 6px;
    backdrop-filter: blur(6px);
    pointer-events: none;
  }

  .badge-sep {
    opacity: 0.5;
  }

  .badge-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Strip mode */
  .strip-viewport {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    background: color-mix(in srgb, var(--bg) 75%, #000 25%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 10px 8px;
  }

  .strip-page {
    width: min(920px, 100%);
  }

  .strip-page img {
    width: 100%;
    height: auto;
    display: block;
    box-shadow: var(--shadow-md);
  }

  /* Manga scrubber */
  .manga-scrubber {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 14px;
    background: var(--bg-elevated);
    border-top: 1px solid var(--border);
    flex-shrink: 0;
  }

  .scrubber-label {
    font-size: 12px;
    color: var(--text-secondary);
    min-width: 36px;
    text-align: center;
  }

  .scrubber-range {
    flex: 1;
    accent-color: var(--primary);
  }

  .scrubber-range.rtl-range {
    direction: rtl;
  }

  /* Filmstrip */
  .filmstrip {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    background: var(--bg-elevated);
    border-top: 1px solid var(--border);
    overflow-x: auto;
    flex-shrink: 0;
  }

  .film-item {
    width: 64px;
    height: 48px;
    padding: 0;
    border-radius: var(--radius-sm);
    border: 2px solid transparent;
    overflow: hidden;
    flex-shrink: 0;
    background: var(--bg-subtle);
    opacity: 0.65;
    transition: opacity 0.15s, border-color 0.15s, transform 0.15s;
  }

  .film-item:hover {
    opacity: 0.95;
  }

  .film-item.active {
    opacity: 1;
    border-color: var(--primary);
    transform: translateY(-1px);
  }

  .mono {
    font-family: var(--font-mono);
  }

  /* Fullscreen overlay mode */
  .stage-shell.fs-mode {
    position: relative;
  }

  .stage-shell.fs-mode .stage-canvas.fit-contain .stage-img {
    max-height: 100vh;
  }

  .stage-shell.fs-mode .stage-controls {
    position: absolute;
    top: 48px;
    left: 0;
    right: 0;
    z-index: 30;
    background: color-mix(in srgb, var(--bg-elevated) 84%, transparent);
    backdrop-filter: blur(10px);
    transition: opacity 0.2s ease, transform 0.2s ease;
  }

  .stage-shell.fs-mode .manga-scrubber,
  .stage-shell.fs-mode .filmstrip {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    z-index: 30;
    background: color-mix(in srgb, var(--bg-elevated) 84%, transparent);
    backdrop-filter: blur(10px);
    transition: opacity 0.2s ease, transform 0.2s ease;
  }

  .stage-shell.fs-mode .stage-badge {
    bottom: 72px;
    transition: opacity 0.2s ease;
  }

  .stage-shell.fs-mode .nav-arrow {
    transition: opacity 0.2s ease, background 0.15s;
  }

  .stage-shell.fs-hide-chrome .stage-controls {
    opacity: 0;
    pointer-events: none;
    transform: translateY(-10px);
  }

  .stage-shell.fs-hide-chrome .manga-scrubber,
  .stage-shell.fs-hide-chrome .filmstrip {
    opacity: 0;
    pointer-events: none;
    transform: translateY(100%);
  }

  .stage-shell.fs-hide-chrome .nav-arrow,
  .stage-shell.fs-hide-chrome .stage-badge {
    opacity: 0;
    pointer-events: none;
  }

  @media (max-width: 640px) {
    .hide-sm {
      display: none;
    }
    .nav-arrow {
      width: 34px;
      height: 46px;
    }
  }
</style>
