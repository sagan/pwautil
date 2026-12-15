<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import ePub, { type Book, type NavItem, type Rendition } from "epubjs";
  import {
    FONT_FAMILY_CSS,
    READER_THEMES,
    type ReaderSettings,
    type ReadingProgress,
    type SearchResultItem,
    type TocItem,
  } from "./types";

  interface Props {
    buffer: ArrayBuffer;
    settings: ReaderSettings;
    initialCfi?: string;
    onProgress: (progress: ReadingProgress) => void;
    onTocLoaded: (toc: TocItem[]) => void;
    onMetaLoaded: (meta: { title?: string; author?: string }) => void;
    onToggleHud: () => void;
    onOpenSearch?: () => void;
    onEscape?: () => void;
    onReady: () => void;
    onError: (msg: string) => void;
  }

  let {
    buffer,
    settings,
    initialCfi,
    onProgress,
    onTocLoaded,
    onMetaLoaded,
    onToggleHud,
    onOpenSearch,
    onEscape,
    onReady,
    onError,
  }: Props = $props();

  let hostEl: HTMLDivElement | undefined = $state();
  let book: Book | null = null;
  let rendition: Rendition | null = null;
  let currentFlow: ReaderSettings["flow"] = "paginated";
  let lastKnownCfi: string | undefined = undefined;
  let locationsReady = false;
  let destroyed = false;
  let tocFlat: Array<{ href: string; label: string }> = [];
  let activeHighlightCfi: string | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;

  // Touch tracking inside epub iframe
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;
  let lastTouchHandledAt = 0;
  let lastWheelTurnAt = 0;
  let turnAnimClass = $state("");
  let turnAnimTimer: ReturnType<typeof setTimeout> | null = null;

  function flattenToc(items: NavItem[], level = 0): TocItem[] {
    return items.map((item, idx) => {
      const label = item.label?.trim() || `Section ${idx + 1}`;
      if (item.href) {
        tocFlat.push({ href: item.href.split("#")[0], label });
      }
      return {
        id: item.id || `epub-toc-${level}-${idx}`,
        label,
        href: item.href,
        level,
        subitems: item.subitems?.length ? flattenToc(item.subitems, level + 1) : undefined,
      };
    });
  }

  function findChapterTitle(href?: string): string | undefined {
    if (!href) return undefined;
    const clean = href.split("#")[0];
    const exact = tocFlat.find((t) => t.href === clean || clean.endsWith(t.href) || t.href.endsWith(clean));
    return exact?.label;
  }

  function applyThemeToRendition(r: Rendition, s: ReaderSettings) {
    const palette = READER_THEMES[s.theme];
    const fontCss = FONT_FAMILY_CSS[s.fontFamily];
    r.themes.default({
      html: {
        background: `${palette.bg} !important`,
        color: `${palette.text} !important`,
      },
      body: {
        background: `${palette.bg} !important`,
        color: `${palette.text} !important`,
        "font-family": `${fontCss} !important`,
        "line-height": `${s.lineHeight} !important`,
        "padding-left": `${s.marginLeft}px !important`,
        "padding-right": `${s.marginRight}px !important`,
        "padding-top": `${s.marginTop}px !important`,
        "padding-bottom": `${s.marginBottom}px !important`,
        "box-sizing": "border-box !important",
        "word-break": "break-word !important",
      },
      p: {
        "margin-top": "0 !important",
        "margin-bottom": `${s.paragraphSpacing}em !important`,
      },
      "p, div, span, li, blockquote, dd, dt": {
        color: `${palette.text} !important`,
        "line-height": `${s.lineHeight} !important`,
      },
      "h1, h2, h3, h4, h5, h6": {
        color: `${palette.text} !important`,
      },
      a: {
        color: `${palette.accent} !important`,
      },
      img: {
        "max-width": "100% !important",
        height: "auto !important",
      },
    });
    r.themes.fontSize(`${s.fontSize}px`);
  }

  function emitLocationProgress(location: {
    start?: {
      cfi?: string;
      href?: string;
      percentage?: number;
      displayed?: { page?: number; total?: number };
    };
  }) {
    if (!location?.start) return;
    const cfi = location.start.cfi;
    if (cfi) lastKnownCfi = cfi;

    let pct = 0;
    if (book && locationsReady && cfi) {
      const fromLoc = book.locations.percentageFromCfi(cfi);
      if (typeof fromLoc === "number" && Number.isFinite(fromLoc)) {
        pct = Math.max(0, Math.min(100, fromLoc * 100));
      }
    } else if (typeof location.start.percentage === "number" && Number.isFinite(location.start.percentage)) {
      pct = Math.max(0, Math.min(100, location.start.percentage * 100));
    }

    const displayed = location.start.displayed;
    const chapterTitle = findChapterTitle(location.start.href);
    const pagePart =
      displayed?.page && displayed?.total
        ? `${displayed.page}/${displayed.total}`
        : `${pct.toFixed(1)}%`;

    onProgress({
      percentage: Number(pct.toFixed(2)),
      label: chapterTitle ? `${chapterTitle} · ${pagePart}` : pagePart,
      chapterTitle,
      epubCfi: cfi,
      pageIndex: displayed?.page ? displayed.page - 1 : undefined,
      totalPages: displayed?.total,
      updatedAt: Date.now(),
    });
  }

  function bindRenditionInteractions(r: Rendition) {
    r.on("touchstart", (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchStartTime = Date.now();
    });

    r.on("touchend", (e: TouchEvent) => {
      if (e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      const dt = Date.now() - touchStartTime;

      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      // Horizontal swipe -> page turn
      if (settings.flow === "paginated" && absX > 42 && absX > absY * 1.25 && dt < 700) {
        lastTouchHandledAt = Date.now();
        if (dx < 0) {
          void nextPage();
        } else {
          void prevPage();
        }
        return;
      }

      // Tap gesture
      if (absX < 12 && absY < 12 && dt < 350) {
        const target = e.target as HTMLElement | null;
        if (target?.closest("a, button, input, select, textarea")) return;
        const win = target?.ownerDocument?.defaultView;
        if (win?.getSelection()?.toString().trim()) return;

        lastTouchHandledAt = Date.now();
        const width = win?.innerWidth || hostEl?.clientWidth || window.innerWidth;
        const ratio = e.changedTouches[0].clientX / Math.max(1, width);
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
    });

    r.on("keydown", (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        onOpenSearch?.();
        return;
      }
      if (e.key === "Escape") {
        onEscape?.();
        return;
      }
      if (settings.flow === "paginated") {
        if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp") {
          e.preventDefault();
          void prevPage();
        } else if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "PageDown" || e.key === " ") {
          e.preventDefault();
          void nextPage();
        }
      } else {
        if (e.key === "ArrowLeft" || e.key === "PageUp") {
          e.preventDefault();
          void prevPage();
        } else if (e.key === "ArrowRight" || e.key === "PageDown") {
          e.preventDefault();
          void nextPage();
        }
      }
    });

    r.hooks.content.register((contents: { document?: Document }) => {
      const doc = contents?.document;
      if (!doc) return;
      doc.addEventListener(
        "wheel",
        (e: WheelEvent) => {
          if (settings.flow !== "paginated" || e.ctrlKey) return;
          const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
          if (Math.abs(delta) < 10) return;
          e.preventDefault();
          const now = Date.now();
          if (now - lastWheelTurnAt < 260) return;
          lastWheelTurnAt = now;
          if (delta > 0) {
            void nextPage();
          } else {
            void prevPage();
          }
        },
        { passive: false },
      );
    });

    r.on("click", (e: MouseEvent) => {
      // Avoid double handling right after touchend
      if (Date.now() - lastTouchHandledAt < 450) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("a, button, input, select, textarea")) return;
      const win = target?.ownerDocument?.defaultView;
      if (win?.getSelection()?.toString().trim()) return;

      const width = win?.innerWidth || hostEl?.clientWidth || window.innerWidth;
      const ratio = e.clientX / Math.max(1, width);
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
    });
  }

  async function mountRendition(flow: ReaderSettings["flow"], targetCfi?: string) {
    if (!book || !hostEl || destroyed) return;
    if (rendition) {
      try {
        rendition.destroy();
      } catch {
        // ignore
      }
      rendition = null;
    }
    hostEl.innerHTML = "";

    const r = book.renderTo(hostEl, {
      width: "100%",
      height: "100%",
      flow: flow === "paginated" ? "paginated" : "scrolled-doc",
      manager: flow === "paginated" ? "default" : "continuous",
      spread: "none",
      allowScriptedContent: false,
    });

    rendition = r;
    applyThemeToRendition(r, settings);
    bindRenditionInteractions(r);

    r.on("relocated", (location: Parameters<typeof emitLocationProgress>[0]) => {
      emitLocationProgress(location);
    });

    await r.display(targetCfi || undefined);
  }

  onMount(async () => {
    try {
      const cloned = buffer.slice(0);
      book = ePub(cloned);
      await book.ready;
      if (destroyed) return;

      const meta = await book.loaded.metadata;
      if (!destroyed) {
        onMetaLoaded({
          title: meta?.title?.trim() || undefined,
          author: meta?.creator?.trim() || undefined,
        });
      }

      const nav = await book.loaded.navigation;
      if (!destroyed) {
        tocFlat = [];
        onTocLoaded(flattenToc(nav?.toc || []));
      }

      currentFlow = settings.flow;
      lastKnownCfi = initialCfi;
      await mountRendition(settings.flow, initialCfi);
      if (destroyed) return;
      onReady();

      // Generate locations in background for accurate percentage scrubbing
      book.locations
        .generate(1024)
        .then(() => {
          if (destroyed) return;
          locationsReady = true;
          const loc = rendition?.currentLocation() as unknown as Parameters<typeof emitLocationProgress>[0];
          if (loc) emitLocationProgress(loc);
        })
        .catch(() => {
          // Non-fatal
        });

      if (hostEl && typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => {
          if (resizeTimer) clearTimeout(resizeTimer);
          resizeTimer = setTimeout(() => {
            if (!rendition || !hostEl || destroyed) return;
            try {
              rendition.resize(hostEl.clientWidth, hostEl.clientHeight);
            } catch {
              // ignore
            }
          }, 180);
        });
        resizeObserver.observe(hostEl);
      }
    } catch (err) {
      if (!destroyed) {
        onError(err instanceof Error ? err.message : String(err));
      }
    }
  });

  $effect(() => {
    const s = settings;
    if (!rendition) return;
    if (s.flow !== currentFlow) {
      currentFlow = s.flow;
      void mountRendition(s.flow, lastKnownCfi);
      return;
    }
    applyThemeToRendition(rendition, s);
  });

  onDestroy(() => {
    destroyed = true;
    if (resizeTimer) clearTimeout(resizeTimer);
    if (turnAnimTimer) clearTimeout(turnAnimTimer);
    resizeObserver?.disconnect();
    try {
      rendition?.destroy();
    } catch {
      // ignore
    }
    try {
      book?.destroy();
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
    if (!rendition) return;
    try {
      await rendition.prev();
      triggerPageTurnAnim("prev");
    } catch {
      // ignore boundary
    }
  }

  export async function nextPage() {
    if (!rendition) return;
    try {
      await rendition.next();
      triggerPageTurnAnim("next");
    } catch {
      // ignore boundary
    }
  }

  export async function goToHref(href: string) {
    if (!rendition) return;
    try {
      await rendition.display(href);
    } catch {
      // ignore
    }
  }

  export async function goToCfi(cfi: string, highlight = false) {
    if (!rendition) return;
    try {
      clearSearch();
      await rendition.display(cfi);
      if (highlight) {
        try {
          rendition.annotations.highlight(
            cfi,
            {},
            undefined,
            "reader-search-hl",
            { fill: "#facc15", "fill-opacity": "0.42", "mix-blend-mode": "multiply" },
          );
          activeHighlightCfi = cfi;
        } catch {
          // Ignore annotation errors on unsupported ranges
        }
      }
    } catch {
      // ignore
    }
  }

  export function clearSearch() {
    if (rendition && activeHighlightCfi) {
      try {
        rendition.annotations.remove(activeHighlightCfi, "highlight");
      } catch {
        // ignore
      }
      activeHighlightCfi = null;
    }
  }

  export async function search(
    query: string,
    signal?: AbortSignal,
  ): Promise<SearchResultItem[]> {
    const q = query.trim();
    if (!q || !book) return [];

    const results: SearchResultItem[] = [];
    const maxResults = 200;
    const spineItems = (
      book.spine as unknown as {
        spineItems?: Array<{
          href: string;
          load: (loader: unknown) => Promise<unknown>;
          find: (q: string) => Array<{ cfi: string; excerpt: string }>;
          unload: () => void;
        }>;
      }
    )?.spineItems;

    if (!spineItems || spineItems.length === 0) return [];

    const lowerQ = q.toLowerCase();
    for (let sIdx = 0; sIdx < spineItems.length; sIdx++) {
      if (signal?.aborted || destroyed || results.length >= maxResults) break;
      const section = spineItems[sIdx];
      try {
        await section.load(book.load.bind(book));
        if (signal?.aborted || destroyed) {
          section.unload();
          break;
        }
        const matches = section.find(q) || [];
        const chapterLabel = findChapterTitle(section.href) || `#${sIdx + 1}`;
        for (let mIdx = 0; mIdx < matches.length && results.length < maxResults; mIdx++) {
          const m = matches[mIdx];
          const excerpt = (m.excerpt || "").replace(/\s+/g, " ").trim();
          const pos = excerpt.toLowerCase().indexOf(lowerQ);
          results.push({
            id: `epub-hit-${sIdx}-${mIdx}`,
            excerpt,
            matchStart: pos >= 0 ? pos : 0,
            matchLength: pos >= 0 ? q.length : 0,
            locationLabel: chapterLabel,
            epubCfi: m.cfi,
          });
        }
      } catch {
        // Skip unreadable section
      } finally {
        try {
          section.unload();
        } catch {
          // ignore
        }
      }
    }

    return results;
  }

  export async function goToPercentage(pct: number) {
    if (!book || !rendition) return;
    const clamped = Math.max(0, Math.min(1, pct / 100));
    if (locationsReady) {
      const cfi = book.locations.cfiFromPercentage(clamped);
      if (cfi) {
        await rendition.display(cfi);
        return;
      }
    }
    const spineItems = (book.spine as unknown as { spineItems?: Array<{ href: string }> })?.spineItems;
    if (spineItems && spineItems.length > 0) {
      const idx = Math.min(spineItems.length - 1, Math.floor(clamped * spineItems.length));
      await rendition.display(spineItems[idx].href);
    }
  }
  function handleHostWheel(e: WheelEvent) {
    if (settings.flow !== "paginated" || e.ctrlKey) return;
    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(delta) < 10) return;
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
</script>

<div
  class="epub-stage {turnAnimClass}"
  style:--turn-duration="{settings.pageTurnDuration}ms"
  bind:this={hostEl}
  onwheel={handleHostWheel}
></div>

<style>
  .epub-stage {
    width: 100%;
    height: 100%;
    overflow: hidden;
    position: relative;
  }

  .epub-stage.anim-slide-next {
    animation: epubSlideNext var(--turn-duration, 220ms) cubic-bezier(0.22, 1, 0.36, 1);
  }

  .epub-stage.anim-slide-prev {
    animation: epubSlidePrev var(--turn-duration, 220ms) cubic-bezier(0.22, 1, 0.36, 1);
  }

  .epub-stage.anim-fade {
    animation: epubFade var(--turn-duration, 220ms) ease-out;
  }

  @keyframes epubSlideNext {
    from {
      transform: translateX(28px);
      opacity: 0.72;
    }
    to {
      transform: translateX(0);
      opacity: 1;
    }
  }

  @keyframes epubSlidePrev {
    from {
      transform: translateX(-28px);
      opacity: 0.72;
    }
    to {
      transform: translateX(0);
      opacity: 1;
    }
  }

  @keyframes epubFade {
    from {
      opacity: 0.25;
    }
    to {
      opacity: 1;
    }
  }
</style>
