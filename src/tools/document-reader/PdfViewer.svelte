<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import * as pdfjsLib from "pdfjs-dist";
  import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
  import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist/types/src/display/api";
  import {
    READER_THEMES,
    type ReaderSettings,
    type ReadingProgress,
    type SearchResultItem,
    type TocItem,
  } from "./types";

  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  interface Props {
    buffer: ArrayBuffer;
    settings: ReaderSettings;
    initialPage?: number;
    onProgress: (progress: ReadingProgress) => void;
    onTocLoaded: (toc: TocItem[]) => void;
    onMetaLoaded: (meta: { title?: string; author?: string }) => void;
    onToggleHud: () => void;
    onReady: () => void;
    onError: (msg: string) => void;
  }

  let {
    buffer,
    settings,
    initialPage = 1,
    onProgress,
    onTocLoaded,
    onMetaLoaded,
    onToggleHud,
    onReady,
    onError,
  }: Props = $props();

  let containerEl: HTMLDivElement | undefined = $state();
  let singleCanvasEl: HTMLCanvasElement | undefined = $state();
  let pdfDoc: PDFDocumentProxy | null = null;
  let pdfLoadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
  let totalPages = $state(0);
  let currentPage = $state(1);
  let rendering = $state(false);
  let destroyed = false;
  let activeRenderTask: RenderTask | null = null;
  let renderSeq = 0;

  // Continuous scroll state
  let pageDimensions = $state<Array<{ width: number; height: number }>>([]);
  let scrollCanvases = new Map<number, HTMLCanvasElement>();
  let renderedScrollPages = new Set<number>();
  let pageTextCache = new Map<number, string>();
  let scrollObserver: IntersectionObserver | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  let scrollTimer: ReturnType<typeof setTimeout> | null = null;

  // Touch gesture tracking
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;
  let lastTouchHandledAt = 0;
  let lastWheelTurnAt = 0;
  let turnAnimClass = $state("");
  let turnAnimTimer: ReturnType<typeof setTimeout> | null = null;

  let palette = $derived(READER_THEMES[settings.theme]);
  let canvasFilter = $derived.by(() => {
    if (!settings.pdfNightFilter) return "none";
    if (settings.theme === "dark" || settings.theme === "oled") {
      return "invert(0.88) hue-rotate(180deg) contrast(0.95)";
    }
    if (settings.theme === "sepia") {
      return "sepia(0.24) brightness(0.97)";
    }
    if (settings.theme === "green") {
      return "sepia(0.14) hue-rotate(65deg) brightness(0.95)";
    }
    return "none";
  });

  function emitProgress(page: number) {
    if (totalPages <= 0) return;
    const clamped = Math.max(1, Math.min(totalPages, page));
    const pct = totalPages === 1 ? 100 : ((clamped - 1) / (totalPages - 1)) * 100;
    onProgress({
      percentage: Number(pct.toFixed(2)),
      label: `${clamped} / ${totalPages}`,
      pdfPage: clamped,
      pdfTotalPages: totalPages,
      pageIndex: clamped - 1,
      totalPages,
      updatedAt: Date.now(),
    });
  }

  async function resolveOutlineItems(
    doc: PDFDocumentProxy,
    items: Array<{ title: string; dest: unknown; items?: unknown[] }>,
    level = 0,
  ): Promise<TocItem[]> {
    const result: TocItem[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      let pageNum: number | undefined;
      try {
        let dest = item.dest;
        if (typeof dest === "string") {
          dest = await doc.getDestination(dest);
        }
        if (Array.isArray(dest) && dest[0]) {
          const pageIndex = await doc.getPageIndex(dest[0] as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
          pageNum = pageIndex + 1;
        }
      } catch {
        // Ignore unresolvable outline destination
      }
      const subitems =
        item.items && item.items.length > 0
          ? await resolveOutlineItems(
              doc,
              item.items as Array<{ title: string; dest: unknown; items?: unknown[] }>,
              level + 1,
            )
          : undefined;
      result.push({
        id: `pdf-toc-${level}-${i}-${pageNum ?? 0}`,
        label: item.title?.trim() || `Page ${pageNum ?? i + 1}`,
        pdfPage: pageNum,
        level,
        subitems,
      });
    }
    return result;
  }

  function computeScale(pageWidth: number, pageHeight: number): number {
    const padX = settings.marginLeft + settings.marginRight;
    const padY = settings.marginTop + settings.marginBottom;
    const cw = Math.max(200, (containerEl?.clientWidth || window.innerWidth) - padX);
    const ch = Math.max(200, (containerEl?.clientHeight || window.innerHeight) - padY);

    if (settings.pdfFit === "fit-page") {
      return Math.min(cw / pageWidth, ch / pageHeight);
    }
    if (settings.pdfFit === "custom") {
      return Math.max(0.4, Math.min(3.5, settings.pdfScale));
    }
    // fit-width
    return cw / pageWidth;
  }

  async function renderSinglePage(pageNum: number) {
    if (!pdfDoc || !singleCanvasEl || destroyed) return;
    const seq = ++renderSeq;
    rendering = true;

    if (activeRenderTask) {
      try {
        activeRenderTask.cancel();
      } catch {
        // ignore
      }
      activeRenderTask = null;
    }

    try {
      const page = await pdfDoc.getPage(pageNum);
      if (destroyed || seq !== renderSeq) return;

      const baseViewport = page.getViewport({ scale: 1 });
      const scale = computeScale(baseViewport.width, baseViewport.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const viewport = page.getViewport({ scale: scale * dpr });

      const canvas = singleCanvasEl;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${Math.floor(baseViewport.width * scale)}px`;
      canvas.style.height = `${Math.floor(baseViewport.height * scale)}px`;

      const task = page.render({
        canvasContext: ctx,
        viewport,
        canvas,
      });
      activeRenderTask = task;
      await task.promise;
      if (destroyed || seq !== renderSeq) return;
      activeRenderTask = null;
      emitProgress(pageNum);
    } catch (err) {
      if ((err as { name?: string })?.name === "RenderingCancelledException") return;
      if (!destroyed) {
        onError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === renderSeq) {
        rendering = false;
      }
    }
  }

  async function prepareScrollDimensions() {
    if (!pdfDoc || destroyed) return;
    const firstPage = await pdfDoc.getPage(1);
    const firstVp = firstPage.getViewport({ scale: 1 });
    const scale = computeScale(firstVp.width, firstVp.height);
    const defaultDim = {
      width: Math.floor(firstVp.width * scale),
      height: Math.floor(firstVp.height * scale),
    };
    pageDimensions = Array.from({ length: totalPages }, () => ({ ...defaultDim }));
    renderedScrollPages.clear();
  }

  async function renderScrollPage(pageNum: number) {
    if (!pdfDoc || destroyed || renderedScrollPages.has(pageNum)) return;
    const canvas = scrollCanvases.get(pageNum);
    if (!canvas) return;
    renderedScrollPages.add(pageNum);

    try {
      const page = await pdfDoc.getPage(pageNum);
      if (destroyed) return;
      const baseVp = page.getViewport({ scale: 1 });
      const scale = computeScale(baseVp.width, baseVp.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: scale * dpr });

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${Math.floor(baseVp.width * scale)}px`;
      canvas.style.height = `${Math.floor(baseVp.height * scale)}px`;

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    } catch {
      renderedScrollPages.delete(pageNum);
    }
  }

  function setupScrollObserver() {
    scrollObserver?.disconnect();
    if (!containerEl || settings.flow !== "scroll") return;

    scrollObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const pageNum = Number((entry.target as HTMLElement).dataset.page);
            if (pageNum > 0) {
              void renderScrollPage(pageNum);
            }
          }
        }
      },
      {
        root: containerEl,
        rootMargin: "600px 0px",
      },
    );

    containerEl.querySelectorAll<HTMLElement>(".pdf-scroll-page").forEach((el) => {
      scrollObserver?.observe(el);
    });
  }

  function registerScrollCanvas(node: HTMLCanvasElement, pageNum: number) {
    scrollCanvases.set(pageNum, node);
    return {
      destroy() {
        scrollCanvases.delete(pageNum);
        renderedScrollPages.delete(pageNum);
      },
    };
  }

  function handleScrollContainer() {
    if (settings.flow !== "scroll" || !containerEl) return;
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      if (!containerEl || destroyed) return;
      const containerRect = containerEl.getBoundingClientRect();
      const midY = containerRect.top + containerRect.height * 0.35;
      let bestPage = currentPage;
      let bestDist = Infinity;
      containerEl.querySelectorAll<HTMLElement>(".pdf-scroll-page").forEach((el) => {
        const rect = el.getBoundingClientRect();
        const center = (rect.top + rect.bottom) / 2;
        const dist = Math.abs(center - midY);
        if (dist < bestDist) {
          bestDist = dist;
          bestPage = Number(el.dataset.page) || bestPage;
        }
      });
      if (bestPage !== currentPage) {
        currentPage = bestPage;
        emitProgress(bestPage);
      }
    }, 100);
  }

  function handleTouchStart(e: TouchEvent) {
    if (e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
    touchStartTime = Date.now();
  }

  function handleTouchEnd(e: TouchEvent) {
    if (e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    const dt = Date.now() - touchStartTime;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (settings.flow === "paginated" && absX > 42 && absX > absY * 1.25 && dt < 700) {
      lastTouchHandledAt = Date.now();
      if (dx < 0) {
        void nextPage();
      } else {
        void prevPage();
      }
      return;
    }

    if (absX < 12 && absY < 12 && dt < 350) {
      lastTouchHandledAt = Date.now();
      const rect = containerEl?.getBoundingClientRect();
      const width = rect?.width || window.innerWidth;
      const relX = e.changedTouches[0].clientX - (rect?.left || 0);
      const ratio = relX / Math.max(1, width);
      if (settings.flow === "paginated") {
        if (ratio < 0.28) {
          void prevPage();
        } else if (ratio > 0.72) {
          void nextPage();
        } else {
          onToggleHud();
        }
      } else {
        onToggleHud();
      }
    }
  }

  function handleWheel(e: WheelEvent) {
    if (settings.flow !== "paginated" || e.ctrlKey || !containerEl) return;
    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(delta) < 10) return;

    // If page is zoomed taller than viewport, let user scroll vertically inside the page first,
    // and flip page once reaching the top/bottom edge.
    const canScrollY = containerEl.scrollHeight > containerEl.clientHeight + 4;
    if (canScrollY && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
      const atTop = containerEl.scrollTop <= 2;
      const atBottom =
        containerEl.scrollTop + containerEl.clientHeight >= containerEl.scrollHeight - 2;
      if ((delta > 0 && !atBottom) || (delta < 0 && !atTop)) {
        return;
      }
    }

    e.preventDefault();
    const now = Date.now();
    if (now - lastWheelTurnAt < 260) return;
    lastWheelTurnAt = now;
    if (delta > 0) {
      void nextPage();
    } else {
      void prevPage();
    }
  }

  function handleClick(e: MouseEvent) {
    if (Date.now() - lastTouchHandledAt < 450) return;
    const rect = containerEl?.getBoundingClientRect();
    const width = rect?.width || window.innerWidth;
    const relX = e.clientX - (rect?.left || 0);
    const ratio = relX / Math.max(1, width);
    if (settings.flow === "paginated") {
      if (ratio < 0.24) {
        void prevPage();
      } else if (ratio > 0.76) {
        void nextPage();
      } else {
        onToggleHud();
      }
    } else {
      onToggleHud();
    }
  }

  onMount(async () => {
    try {
      const data = new Uint8Array(buffer.slice(0));
      pdfLoadingTask = pdfjsLib.getDocument({ data });
      pdfDoc = await pdfLoadingTask.promise;
      if (destroyed) return;

      totalPages = pdfDoc.numPages;
      currentPage = Math.max(1, Math.min(totalPages, initialPage || 1));

      try {
        const meta = await pdfDoc.getMetadata();
        const info = meta?.info as { Title?: string; Author?: string } | undefined;
        if (!destroyed) {
          onMetaLoaded({
            title: info?.Title?.trim() || undefined,
            author: info?.Author?.trim() || undefined,
          });
        }
      } catch {
        // Ignore metadata errors
      }

      try {
        const outline = await pdfDoc.getOutline();
        if (!destroyed && outline && outline.length > 0) {
          const toc = await resolveOutlineItems(
            pdfDoc,
            outline as Array<{ title: string; dest: unknown; items?: unknown[] }>,
          );
          if (!destroyed) onTocLoaded(toc);
        } else if (!destroyed) {
          onTocLoaded([]);
        }
      } catch {
        if (!destroyed) onTocLoaded([]);
      }

      if (settings.flow === "scroll") {
        await prepareScrollDimensions();
        await tick();
        setupScrollObserver();
        scrollToPageElement(currentPage);
      } else {
        await tick();
        await renderSinglePage(currentPage);
      }

      if (!destroyed) {
        emitProgress(currentPage);
        onReady();
      }

      if (containerEl && typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => {
          if (resizeTimer) clearTimeout(resizeTimer);
          resizeTimer = setTimeout(async () => {
            if (!pdfDoc || destroyed) return;
            if (settings.flow === "scroll") {
              await prepareScrollDimensions();
              await tick();
              setupScrollObserver();
            } else {
              void renderSinglePage(currentPage);
            }
          }, 180);
        });
        resizeObserver.observe(containerEl);
      }
    } catch (err) {
      if (!destroyed) {
        onError(err instanceof Error ? err.message : String(err));
      }
    }
  });

  function scrollToPageElement(pageNum: number) {
    const target = containerEl?.querySelector<HTMLElement>(`.pdf-scroll-page[data-page="${pageNum}"]`);
    if (target) {
      target.scrollIntoView({ behavior: "instant", block: "start" });
      void renderScrollPage(pageNum);
    }
  }

  $effect(() => {
    const flow = settings.flow;
    const fit = settings.pdfFit;
    const scale = settings.pdfScale;
    const mt = settings.marginTop;
    const mb = settings.marginBottom;
    const ml = settings.marginLeft;
    const mr = settings.marginRight;
    void fit;
    void scale;
    void mt;
    void mb;
    void ml;
    void mr;
    if (!pdfDoc || totalPages === 0) return;

    if (flow === "scroll") {
      void (async () => {
        await prepareScrollDimensions();
        await tick();
        setupScrollObserver();
        scrollToPageElement(currentPage);
      })();
    } else {
      scrollObserver?.disconnect();
      void (async () => {
        await tick();
        await renderSinglePage(currentPage);
      })();
    }
  });

  onDestroy(() => {
    destroyed = true;
    if (resizeTimer) clearTimeout(resizeTimer);
    if (scrollTimer) clearTimeout(scrollTimer);
    if (turnAnimTimer) clearTimeout(turnAnimTimer);
    scrollObserver?.disconnect();
    resizeObserver?.disconnect();
    try {
      activeRenderTask?.cancel();
    } catch {
      // ignore
    }
    try {
      void pdfLoadingTask?.destroy();
    } catch {
      // ignore
    }
  });

  function triggerPageTurnAnim(dir: "prev" | "next") {
    if (settings.pageTurnAnimation === "none" || settings.pageTurnDuration <= 0) return;
    if (turnAnimTimer) clearTimeout(turnAnimTimer);
    turnAnimClass = "";
    requestAnimationFrame(() => {
      turnAnimClass =
        settings.pageTurnAnimation === "fade"
          ? "anim-fade"
          : dir === "next"
            ? "anim-slide-next"
            : "anim-slide-prev";
      turnAnimTimer = setTimeout(() => {
        turnAnimClass = "";
      }, settings.pageTurnDuration + 30);
    });
  }

  export async function prevPage() {
    if (currentPage <= 1) return;
    await goToPage(currentPage - 1, "prev");
  }

  export async function nextPage() {
    if (currentPage >= totalPages) return;
    await goToPage(currentPage + 1, "next");
  }

  export async function goToPage(pageNum: number, animDir?: "prev" | "next") {
    if (!pdfDoc || totalPages === 0) return;
    const target = Math.max(1, Math.min(totalPages, Math.round(pageNum)));
    currentPage = target;
    if (settings.flow === "scroll") {
      scrollToPageElement(target);
      emitProgress(target);
    } else {
      containerEl?.scrollTo({ top: 0, behavior: "instant" });
      await renderSinglePage(target);
      if (animDir) triggerPageTurnAnim(animDir);
    }
  }

  export async function goToPercentage(pct: number) {
    if (totalPages <= 0) return;
    const page = Math.max(1, Math.min(totalPages, Math.round((pct / 100) * (totalPages - 1)) + 1));
    await goToPage(page);
  }

  async function getPagePlainText(pageNum: number): Promise<string> {
    const cached = pageTextCache.get(pageNum);
    if (cached !== undefined) return cached;
    if (!pdfDoc) return "";
    try {
      const page = await pdfDoc.getPage(pageNum);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      pageTextCache.set(pageNum, text);
      return text;
    } catch {
      return "";
    }
  }

  export async function search(
    query: string,
    signal?: AbortSignal,
  ): Promise<SearchResultItem[]> {
    const q = query.trim();
    if (!q || !pdfDoc || totalPages <= 0) return [];

    const results: SearchResultItem[] = [];
    const maxResults = 200;
    const lowerQ = q.toLowerCase();
    const ctxRadius = 32;

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      if (signal?.aborted || destroyed || results.length >= maxResults) break;
      const text = await getPagePlainText(pageNum);
      if (!text) continue;

      const lowerText = text.toLowerCase();
      let fromIdx = 0;
      let hitOnPage = 0;
      while (results.length < maxResults) {
        const found = lowerText.indexOf(lowerQ, fromIdx);
        if (found === -1) break;

        const start = Math.max(0, found - ctxRadius);
        const end = Math.min(text.length, found + q.length + ctxRadius);
        const prefix = start > 0 ? "…" : "";
        const suffix = end < text.length ? "…" : "";
        const excerpt = prefix + text.slice(start, end) + suffix;
        const matchStart = prefix.length + (found - start);

        results.push({
          id: `pdf-hit-${pageNum}-${hitOnPage++}`,
          excerpt,
          matchStart,
          matchLength: q.length,
          locationLabel: `P.${pageNum}`,
          pdfPage: pageNum,
        });

        fromIdx = found + Math.max(1, q.length);
      }
    }

    return results;
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="pdf-stage"
  class:is-scroll={settings.flow === "scroll"}
  style:background={palette.bg}
  style:padding-top="{settings.marginTop}px"
  style:padding-bottom="{settings.marginBottom}px"
  style:padding-left="{settings.marginLeft}px"
  style:padding-right="{settings.marginRight}px"
  bind:this={containerEl}
  onscroll={handleScrollContainer}
  onwheel={handleWheel}
  ontouchstart={handleTouchStart}
  ontouchend={handleTouchEnd}
  onclick={handleClick}
>
  {#if settings.flow === "paginated"}
    <div
      class="pdf-single-wrap {turnAnimClass}"
      style:--turn-duration="{settings.pageTurnDuration}ms"
    >
      <canvas
        bind:this={singleCanvasEl}
        class="pdf-canvas"
        style:filter={canvasFilter}
      ></canvas>
      {#if rendering}
        <div class="pdf-rendering-dot"></div>
      {/if}
    </div>
  {:else}
    <div class="pdf-scroll-list">
      {#each pageDimensions as dim, idx (idx)}
        <div
          class="pdf-scroll-page"
          data-page={idx + 1}
          style:min-height="{dim.height}px"
        >
          <canvas
            use:registerScrollCanvas={idx + 1}
            class="pdf-canvas"
            style:filter={canvasFilter}
          ></canvas>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .pdf-stage {
    width: 100%;
    height: 100%;
    overflow: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    align-items: center;
    -webkit-overflow-scrolling: touch;
  }

  .pdf-single-wrap {
    margin: auto;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .pdf-single-wrap.anim-slide-next {
    animation: pdfSlideNext var(--turn-duration, 220ms) cubic-bezier(0.22, 1, 0.36, 1);
  }

  .pdf-single-wrap.anim-slide-prev {
    animation: pdfSlidePrev var(--turn-duration, 220ms) cubic-bezier(0.22, 1, 0.36, 1);
  }

  .pdf-single-wrap.anim-fade {
    animation: pdfFade var(--turn-duration, 220ms) ease-out;
  }

  @keyframes pdfSlideNext {
    from {
      transform: translateX(32px);
      opacity: 0.7;
    }
    to {
      transform: translateX(0);
      opacity: 1;
    }
  }

  @keyframes pdfSlidePrev {
    from {
      transform: translateX(-32px);
      opacity: 0.7;
    }
    to {
      transform: translateX(0);
      opacity: 1;
    }
  }

  @keyframes pdfFade {
    from {
      opacity: 0.25;
    }
    to {
      opacity: 1;
    }
  }

  .pdf-scroll-list {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    padding-bottom: 40px;
    width: 100%;
  }

  .pdf-scroll-page {
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
  }

  .pdf-canvas {
    display: block;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.14);
    border-radius: 2px;
    background: #ffffff;
    max-width: none;
  }

  .pdf-rendering-dot {
    position: fixed;
    top: 16px;
    right: 16px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--primary);
    opacity: 0.7;
    pointer-events: none;
  }
</style>
