<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import {
    FONT_FAMILY_CSS,
    READER_THEMES,
    type ReaderSettings,
    type ReadingProgress,
    type SearchResultItem,
    type TocItem,
  } from "./types";

  interface Props {
    html: string;
    toc: TocItem[];
    settings: ReaderSettings;
    initialPageIndex?: number;
    initialScrollRatio?: number;
    onProgress: (progress: ReadingProgress) => void;
    onToggleHud: () => void;
    onReady: () => void;
  }

  let {
    html,
    toc,
    settings,
    initialPageIndex = 0,
    initialScrollRatio = 0,
    onProgress,
    onToggleHud,
    onReady,
  }: Props = $props();

  let viewportEl: HTMLDivElement | undefined = $state();
  let pagedContentEl: HTMLDivElement | undefined = $state();
  let scrollContainerEl: HTMLDivElement | undefined = $state();

  let pageWidth = $state(320);
  let columnGap = $derived(Math.max(24, settings.marginLeft + settings.marginRight));
  let stride = $derived(Math.max(1, pageWidth + columnGap));
  let pageIndex = $state(0);
  let totalPages = $state(1);
  let lastRatio = 0;
  let initialized = false;
  let disableTransition = $state(true);
  let fadeAnimKey = $state(0);
  let fadeActive = $state(false);
  let fadeTimer: ReturnType<typeof setTimeout> | null = null;

  let resizeObserver: ResizeObserver | null = null;
  let recalcTimer: ReturnType<typeof setTimeout> | null = null;
  let scrollTimer: ReturnType<typeof setTimeout> | null = null;

  // Touch gesture tracking
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;
  let lastTouchHandledAt = 0;
  let lastWheelTurnAt = 0;

  let palette = $derived(READER_THEMES[settings.theme]);
  let fontCss = $derived(FONT_FAMILY_CSS[settings.fontFamily]);

  function findCurrentChapterPaged(): string | undefined {
    if (!pagedContentEl || toc.length === 0) return undefined;
    const currentOffset = pageIndex * stride + pageWidth * 0.5;
    let active: string | undefined;
    for (const item of toc) {
      if (!item.anchorId) continue;
      const el = pagedContentEl.querySelector<HTMLElement>(`#${CSS.escape(item.anchorId)}`);
      if (!el) continue;
      if (el.offsetLeft <= currentOffset) {
        active = item.label;
      } else {
        break;
      }
    }
    return active;
  }

  function findCurrentChapterScroll(): string | undefined {
    if (!scrollContainerEl || toc.length === 0) return undefined;
    const scrollTop = scrollContainerEl.scrollTop + 64;
    let active: string | undefined;
    for (const item of toc) {
      if (!item.anchorId) continue;
      const el = scrollContainerEl.querySelector<HTMLElement>(`#${CSS.escape(item.anchorId)}`);
      if (!el) continue;
      if (el.offsetTop <= scrollTop) {
        active = item.label;
      } else {
        break;
      }
    }
    return active;
  }

  function emitPagedProgress() {
    const clampedIdx = Math.max(0, Math.min(totalPages - 1, pageIndex));
    const ratio = totalPages <= 1 ? 1 : clampedIdx / (totalPages - 1);
    lastRatio = ratio;
    const pct = Number((ratio * 100).toFixed(2));
    const chapterTitle = findCurrentChapterPaged();
    const pagePart = `${clampedIdx + 1} / ${totalPages}`;
    onProgress({
      percentage: pct,
      label: chapterTitle ? `${chapterTitle} · ${pagePart}` : pagePart,
      chapterTitle,
      pageIndex: clampedIdx,
      totalPages,
      scrollRatio: ratio,
      updatedAt: Date.now(),
    });
  }

  function emitScrollProgress() {
    if (!scrollContainerEl) return;
    const maxScroll = Math.max(0, scrollContainerEl.scrollHeight - scrollContainerEl.clientHeight);
    const ratio = maxScroll <= 0 ? 1 : Math.max(0, Math.min(1, scrollContainerEl.scrollTop / maxScroll));
    lastRatio = ratio;
    const pct = Number((ratio * 100).toFixed(2));
    const chapterTitle = findCurrentChapterScroll();
    onProgress({
      percentage: pct,
      label: chapterTitle ? `${chapterTitle} · ${pct.toFixed(1)}%` : `${pct.toFixed(1)}%`,
      chapterTitle,
      scrollRatio: ratio,
      updatedAt: Date.now(),
    });
  }

  async function measurePagination(restoreFromRatio = false) {
    if (settings.flow !== "paginated" || !viewportEl || !pagedContentEl) return;
    disableTransition = true;
    const innerWidth = Math.max(200, viewportEl.clientWidth - settings.marginLeft - settings.marginRight);
    pageWidth = innerWidth;
    await tick();

    // Wait a frame for CSS multi-column layout to settle
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (!pagedContentEl) return;

    const currentStride = Math.max(1, pageWidth + columnGap);
    const scrollW = pagedContentEl.scrollWidth;
    const computedPages = Math.max(1, Math.round((scrollW + columnGap) / currentStride));
    totalPages = computedPages;

    if (!initialized) {
      initialized = true;
      if (initialPageIndex > 0 && initialPageIndex < totalPages) {
        pageIndex = initialPageIndex;
      } else if (initialScrollRatio > 0) {
        pageIndex = Math.max(0, Math.min(totalPages - 1, Math.round(initialScrollRatio * (totalPages - 1))));
      } else {
        pageIndex = 0;
      }
      onReady();
    } else if (restoreFromRatio) {
      pageIndex = Math.max(0, Math.min(totalPages - 1, Math.round(lastRatio * (totalPages - 1))));
    } else {
      pageIndex = Math.max(0, Math.min(totalPages - 1, pageIndex));
    }

    emitPagedProgress();
    requestAnimationFrame(() => {
      disableTransition = false;
    });
  }

  async function restoreScrollPosition() {
    if (settings.flow !== "scroll" || !scrollContainerEl) return;
    await tick();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (!scrollContainerEl) return;
    const maxScroll = Math.max(0, scrollContainerEl.scrollHeight - scrollContainerEl.clientHeight);
    scrollContainerEl.scrollTop = Math.round(lastRatio * maxScroll);
    if (!initialized) {
      initialized = true;
      onReady();
    }
    emitScrollProgress();
  }

  function handleScroll() {
    if (settings.flow !== "scroll") return;
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      emitScrollProgress();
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
        nextPage();
      } else {
        prevPage();
      }
      return;
    }

    if (absX < 12 && absY < 12 && dt < 350) {
      const target = e.target as HTMLElement | null;
      if (target?.closest("a, button, input, select, textarea")) return;
      if (window.getSelection()?.toString().trim()) return;

      lastTouchHandledAt = Date.now();
      const host = settings.flow === "paginated" ? viewportEl : scrollContainerEl;
      const rect = host?.getBoundingClientRect();
      const width = rect?.width || window.innerWidth;
      const relX = e.changedTouches[0].clientX - (rect?.left || 0);
      const ratio = relX / Math.max(1, width);

      if (settings.flow === "paginated") {
        if (ratio < 0.28) {
          prevPage();
        } else if (ratio > 0.72) {
          nextPage();
        } else {
          onToggleHud();
        }
      } else {
        onToggleHud();
      }
    }
  }

  function handlePagedWheel(e: WheelEvent) {
    if (settings.flow !== "paginated" || e.ctrlKey) return;
    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(delta) < 10) return;
    e.preventDefault();
    const now = Date.now();
    if (now - lastWheelTurnAt < 260) return;
    lastWheelTurnAt = now;
    if (delta > 0) {
      nextPage();
    } else {
      prevPage();
    }
  }

  function handleClick(e: MouseEvent) {
    if (Date.now() - lastTouchHandledAt < 450) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("a, button, input, select, textarea")) return;
    if (window.getSelection()?.toString().trim()) return;

    const host = settings.flow === "paginated" ? viewportEl : scrollContainerEl;
    const rect = host?.getBoundingClientRect();
    const width = rect?.width || window.innerWidth;
    const relX = e.clientX - (rect?.left || 0);
    const ratio = relX / Math.max(1, width);

    if (settings.flow === "paginated") {
      if (ratio < 0.24) {
        prevPage();
      } else if (ratio > 0.76) {
        nextPage();
      } else {
        onToggleHud();
      }
    } else {
      onToggleHud();
    }
  }

  onMount(() => {
    pageIndex = Math.max(0, initialPageIndex);
    lastRatio = Math.max(0, Math.min(1, initialScrollRatio || 0));
    if (settings.flow === "paginated") {
      void measurePagination(false);
    } else {
      void restoreScrollPosition();
    }

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        if (settings.flow !== "paginated") return;
        if (recalcTimer) clearTimeout(recalcTimer);
        recalcTimer = setTimeout(() => {
          void measurePagination(true);
        }, 120);
      });
      if (viewportEl) resizeObserver.observe(viewportEl);
    }
  });

  $effect(() => {
    const flow = settings.flow;
    const fs = settings.fontSize;
    const lh = settings.lineHeight;
    const ps = settings.paragraphSpacing;
    const ff = settings.fontFamily;
    const mt = settings.marginTop;
    const mb = settings.marginBottom;
    const ml = settings.marginLeft;
    const mr = settings.marginRight;
    void fs;
    void lh;
    void ps;
    void ff;
    void mt;
    void mb;
    void ml;
    void mr;
    void html;

    if (!initialized) return;

    if (flow === "paginated") {
      void (async () => {
        await tick();
        if (viewportEl && resizeObserver) {
          resizeObserver.disconnect();
          resizeObserver.observe(viewportEl);
        }
        await measurePagination(true);
      })();
    } else {
      void restoreScrollPosition();
    }
  });

  onDestroy(() => {
    if (recalcTimer) clearTimeout(recalcTimer);
    if (scrollTimer) clearTimeout(scrollTimer);
    if (fadeTimer) clearTimeout(fadeTimer);
    resizeObserver?.disconnect();
  });

  function triggerFadeAnim() {
    if (settings.pageTurnAnimation !== "fade" || settings.pageTurnDuration <= 0) return;
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeActive = false;
    fadeAnimKey += 1;
    requestAnimationFrame(() => {
      fadeActive = true;
      fadeTimer = setTimeout(() => {
        fadeActive = false;
      }, settings.pageTurnDuration + 30);
    });
  }

  let effectiveSlideTransition = $derived.by(() => {
    if (disableTransition) return "none";
    if (settings.pageTurnAnimation !== "slide" || settings.pageTurnDuration <= 0) return "none";
    return `transform ${settings.pageTurnDuration}ms cubic-bezier(0.22, 1, 0.36, 1)`;
  });

  export function prevPage() {
    if (settings.flow === "paginated") {
      if (pageIndex <= 0) return;
      pageIndex -= 1;
      triggerFadeAnim();
      emitPagedProgress();
    } else if (scrollContainerEl) {
      scrollContainerEl.scrollBy({
        top: -scrollContainerEl.clientHeight * 0.85,
        behavior: settings.pageTurnAnimation === "none" ? "instant" : "smooth",
      });
    }
  }

  export function nextPage() {
    if (settings.flow === "paginated") {
      if (pageIndex >= totalPages - 1) return;
      pageIndex += 1;
      triggerFadeAnim();
      emitPagedProgress();
    } else if (scrollContainerEl) {
      scrollContainerEl.scrollBy({
        top: scrollContainerEl.clientHeight * 0.85,
        behavior: settings.pageTurnAnimation === "none" ? "instant" : "smooth",
      });
    }
  }

  export function goToAnchor(anchorId: string) {
    if (settings.flow === "paginated" && pagedContentEl) {
      const target = pagedContentEl.querySelector<HTMLElement>(`#${CSS.escape(anchorId)}`);
      if (!target) return;
      const targetPage = Math.max(0, Math.min(totalPages - 1, Math.floor(target.offsetLeft / stride)));
      pageIndex = targetPage;
      emitPagedProgress();
    } else if (scrollContainerEl) {
      const target = scrollContainerEl.querySelector<HTMLElement>(`#${CSS.escape(anchorId)}`);
      if (!target) return;
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      setTimeout(() => emitScrollProgress(), 250);
    }
  }

  export function goToPercentage(pct: number) {
    const ratio = Math.max(0, Math.min(1, pct / 100));
    lastRatio = ratio;
    if (settings.flow === "paginated") {
      pageIndex = Math.max(0, Math.min(totalPages - 1, Math.round(ratio * (totalPages - 1))));
      emitPagedProgress();
    } else if (scrollContainerEl) {
      const maxScroll = Math.max(0, scrollContainerEl.scrollHeight - scrollContainerEl.clientHeight);
      scrollContainerEl.scrollTop = Math.round(ratio * maxScroll);
      emitScrollProgress();
    }
  }

  export function goToPageIndex(idx: number) {
    if (settings.flow === "paginated") {
      pageIndex = Math.max(0, Math.min(totalPages - 1, idx));
      emitPagedProgress();
    }
  }

  export function goToScrollRatio(ratio: number) {
    goToPercentage(ratio * 100);
  }

  function getActiveProseRoot(): HTMLElement | null {
    return settings.flow === "paginated"
      ? (pagedContentEl ?? null)
      : (scrollContainerEl?.querySelector<HTMLElement>(".reflow-scroll-article") ?? null);
  }

  export function clearSearch() {
    const root = getActiveProseRoot();
    if (!root) return;
    const marks = root.querySelectorAll("mark.reader-search-hit");
    if (marks.length === 0) return;
    marks.forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(mark.textContent || ""), mark);
      parent.normalize();
    });
  }

  export function search(query: string): SearchResultItem[] {
    clearSearch();
    const q = query.trim();
    const root = getActiveProseRoot();
    if (!q || !root) return [];

    const lowerQ = q.toLowerCase();
    const maxResults = 300;
    const ctxRadius = 30;
    const results: SearchResultItem[] = [];

    // Collect text nodes first before mutating DOM
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
      if (current.nodeValue && current.nodeValue.trim().length > 0) {
        textNodes.push(current as Text);
      }
      current = walker.nextNode();
    }

    let hitIdx = 0;

    for (const node of textNodes) {
      if (hitIdx >= maxResults) break;
      const text = node.nodeValue || "";
      const lower = text.toLowerCase();
      if (!lower.includes(lowerQ)) continue;

      const parent = node.parentNode;
      if (!parent) continue;

      const frag = document.createDocumentFragment();
      let cursor = 0;

      while (hitIdx < maxResults) {
        const found = lower.indexOf(lowerQ, cursor);
        if (found === -1) break;

        if (found > cursor) {
          frag.appendChild(document.createTextNode(text.slice(cursor, found)));
        }

        const matchedText = text.slice(found, found + q.length);
        const mark = document.createElement("mark");
        mark.className = "reader-search-hit";
        mark.dataset.hitIdx = String(hitIdx);
        mark.textContent = matchedText;
        frag.appendChild(mark);

        // Build excerpt around match
        const start = Math.max(0, found - ctxRadius);
        const end = Math.min(text.length, found + q.length + ctxRadius);
        const prefix = start > 0 ? "…" : "";
        const suffix = end < text.length ? "…" : "";
        const excerpt = (prefix + text.slice(start, end) + suffix).replace(/\s+/g, " ");
        const matchStart = prefix.length + (found - start);

        results.push({
          id: `reflow-hit-${hitIdx}`,
          excerpt,
          matchStart,
          matchLength: q.length,
          locationLabel: `#${hitIdx + 1}`,
          reflowMatchIndex: hitIdx,
        });

        hitIdx += 1;
        cursor = found + Math.max(1, q.length);
      }

      if (cursor < text.length) {
        frag.appendChild(document.createTextNode(text.slice(cursor)));
      }
      parent.replaceChild(frag, node);
    }

    // Refine location labels in paginated mode to show page numbers
    if (settings.flow === "paginated" && pagedContentEl && stride > 0) {
      pagedContentEl.querySelectorAll<HTMLElement>("mark.reader-search-hit").forEach((el) => {
        const idx = Number(el.dataset.hitIdx);
        if (!Number.isFinite(idx) || !results[idx]) return;
        const p = Math.max(1, Math.min(totalPages, Math.floor(el.offsetLeft / stride) + 1));
        results[idx].locationLabel = `P.${p}`;
      });
    }

    return results;
  }

  export function goToSearchMatch(index: number) {
    const root = getActiveProseRoot();
    if (!root) return;
    root.querySelectorAll("mark.reader-search-hit.active").forEach((el) => {
      el.classList.remove("active");
    });
    const target = root.querySelector<HTMLElement>(`mark.reader-search-hit[data-hit-idx="${index}"]`);
    if (!target) return;
    target.classList.add("active");

    if (settings.flow === "paginated" && pagedContentEl) {
      const targetPage = Math.max(0, Math.min(totalPages - 1, Math.floor(target.offsetLeft / stride)));
      pageIndex = targetPage;
      emitPagedProgress();
    } else if (scrollContainerEl) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => emitScrollProgress(), 250);
    }
  }
</script>

{#if settings.flow === "paginated"}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="reflow-paged-viewport"
    bind:this={viewportEl}
    style:background={palette.bg}
    style:color={palette.text}
    style:padding-top="{settings.marginTop}px"
    style:padding-bottom="{settings.marginBottom}px"
    style:padding-left="{settings.marginLeft}px"
    style:padding-right="{settings.marginRight}px"
    onwheel={handlePagedWheel}
    ontouchstart={handleTouchStart}
    ontouchend={handleTouchEnd}
    onclick={handleClick}
  >
    <div
      class="reflow-paged-content reader-prose"
      class:fade-turn={fadeActive}
      data-fade-key={fadeAnimKey}
      bind:this={pagedContentEl}
      style:font-size="{settings.fontSize}px"
      style:line-height={settings.lineHeight}
      style:font-family={fontCss}
      style:column-width="{pageWidth}px"
      style:column-gap="{columnGap}px"
      style:transform="translateX(-{pageIndex * stride}px)"
      style:transition={effectiveSlideTransition}
      style:--turn-duration="{settings.pageTurnDuration}ms"
      style:--reader-paragraph-spacing="{settings.paragraphSpacing}em"
      style:--reader-accent={palette.accent}
      style:--reader-border={palette.border}
      style:--reader-muted={palette.muted}
      style:--reader-surface={palette.surface}
    >
      {@html html}
    </div>
  </div>
{:else}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="reflow-scroll-viewport"
    bind:this={scrollContainerEl}
    style:background={palette.bg}
    style:color={palette.text}
    onscroll={handleScroll}
    ontouchstart={handleTouchStart}
    ontouchend={handleTouchEnd}
    onclick={handleClick}
  >
    <article
      class="reflow-scroll-article reader-prose"
      style:font-size="{settings.fontSize}px"
      style:line-height={settings.lineHeight}
      style:font-family={fontCss}
      style:padding-top="{Math.max(12, settings.marginTop)}px"
      style:padding-bottom="{Math.max(48, settings.marginBottom + 36)}px"
      style:padding-left="{settings.marginLeft}px"
      style:padding-right="{settings.marginRight}px"
      style:--reader-paragraph-spacing="{settings.paragraphSpacing}em"
      style:--reader-accent={palette.accent}
      style:--reader-border={palette.border}
      style:--reader-muted={palette.muted}
      style:--reader-surface={palette.surface}
    >
      {@html html}
    </article>
  </div>
{/if}

<style>
  .reflow-paged-viewport {
    width: 100%;
    height: 100%;
    overflow: hidden;
    position: relative;
    user-select: text;
    touch-action: pan-y;
  }

  .reflow-paged-content {
    height: 100%;
    column-fill: auto;
    will-change: transform, opacity;
  }

  .reflow-paged-content.fade-turn {
    animation: reflowFadeIn var(--turn-duration, 200ms) ease-out;
  }

  @keyframes reflowFadeIn {
    from {
      opacity: 0.25;
    }
    to {
      opacity: 1;
    }
  }

  .reflow-scroll-viewport {
    width: 100%;
    height: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
  }

  .reflow-scroll-article {
    max-width: 780px;
    margin: 0 auto;
    padding-top: 24px;
    padding-bottom: 72px;
  }

  .reader-prose {
    word-break: break-word;
    overflow-wrap: anywhere;
  }

  .reader-prose :global(h1),
  .reader-prose :global(h2),
  .reader-prose :global(h3),
  .reader-prose :global(h4) {
    line-height: 1.35;
    margin: 1.2em 0 0.6em;
    font-weight: 700;
    break-after: avoid;
  }

  .reader-prose :global(h1) {
    font-size: 1.5em;
  }

  .reader-prose :global(h2) {
    font-size: 1.28em;
  }

  .reader-prose :global(h3) {
    font-size: 1.12em;
  }

  .reader-prose :global(p) {
    margin: 0 0 var(--reader-paragraph-spacing, 0.85em);
    text-align: justify;
  }

  .reader-prose :global(img) {
    max-width: 100%;
    max-height: 75vh;
    height: auto;
    display: block;
    margin: 12px auto;
    border-radius: 4px;
    break-inside: avoid;
  }

  .reader-prose :global(blockquote) {
    margin: 0.9em 0;
    padding: 0.4em 0.9em;
    border-left: 3px solid var(--reader-accent);
    color: var(--reader-muted);
    background: var(--reader-surface);
    border-radius: 0 4px 4px 0;
  }

  .reader-prose :global(table) {
    width: 100%;
    border-collapse: collapse;
    margin: 1em 0;
    font-size: 0.9em;
    break-inside: avoid;
  }

  .reader-prose :global(th),
  .reader-prose :global(td) {
    border: 1px solid var(--reader-border);
    padding: 6px 8px;
    text-align: left;
  }

  .reader-prose :global(pre) {
    padding: 10px 12px;
    border-radius: 6px;
    background: var(--reader-surface);
    overflow-x: auto;
    font-size: 0.86em;
    line-height: 1.5;
  }

  .reader-prose :global(a) {
    color: var(--reader-accent);
    text-decoration: underline;
  }

  .reader-prose :global(mark.reader-search-hit) {
    background: rgba(250, 204, 21, 0.42);
    color: inherit;
    border-radius: 3px;
    padding: 0 1px;
  }

  .reader-prose :global(mark.reader-search-hit.active) {
    background: #f59e0b;
    color: #111827;
    box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.35);
  }
</style>
