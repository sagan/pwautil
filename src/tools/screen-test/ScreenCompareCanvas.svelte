<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { calculateScreenMetrics, type ScreenMetrics, type ScreenSpec } from "./screen-calc";

  interface Props {
    screens: ScreenSpec[];
    referenceId: string | null;
    onSelectReference: (id: string) => void;
  }

  let { screens, referenceId, onSelectReference }: Props = $props();

  type LayoutMode = "overlay" | "side-by-side";
  type OverlayAlign = "bottom-left" | "center";
  type UnitMode = "cm" | "inch";

  let layoutMode = $state<LayoutMode>("overlay");
  let overlayAlign = $state<OverlayAlign>("bottom-left");
  let unitMode = $state<UnitMode>("cm");
  let showVideo16x9 = $state(true);
  let hoveredId = $state<string | null>(null);
  let svgEl: SVGSVGElement | undefined = $state();

  interface ComputedItem {
    spec: ScreenSpec;
    metrics: ScreenMetrics;
  }

  // Sort largest area first so smaller screens render on top in overlay mode
  let items = $derived.by<ComputedItem[]>(() => {
    return screens
      .map((spec) => ({ spec, metrics: calculateScreenMetrics(spec) }))
      .sort((a, b) => b.metrics.areaSqCm - a.metrics.areaSqCm);
  });

  let refItem = $derived.by<ComputedItem | null>(() => {
    if (items.length === 0) return null;
    if (referenceId) {
      const found = items.find((i) => i.spec.id === referenceId);
      if (found) return found;
    }
    return items[0];
  });

  let activeItem = $derived.by<ComputedItem | null>(() => {
    if (hoveredId) {
      const found = items.find((i) => i.spec.id === hoveredId);
      if (found) return found;
    }
    return refItem;
  });

  const SVG_W = 920;
  const SVG_H = 440;
  const PAD_LEFT = 52;
  const PAD_RIGHT = 32;
  const PAD_TOP = 38;
  const PAD_BOTTOM = 54;

  interface RectPlacement {
    item: ComputedItem;
    x: number;
    y: number;
    w: number;
    h: number;
    v16x9X: number;
    v16x9Y: number;
    v16x9W: number;
    v16x9H: number;
    labelX: number;
    labelY: number;
  }

  function computeVideo16x9Box(item: ComputedItem, x: number, y: number, w: number, h: number, scale: number) {
    const isPortrait = item.metrics.heightCm > item.metrics.widthCm;
    const vw = (isPortrait ? item.metrics.video16x9HeightCm : item.metrics.video16x9WidthCm) * scale;
    const vh = (isPortrait ? item.metrics.video16x9WidthCm : item.metrics.video16x9HeightCm) * scale;
    return {
      v16x9X: x + (w - vw) / 2,
      v16x9Y: y + (h - vh) / 2,
      v16x9W: Math.max(1, vw),
      v16x9H: Math.max(1, vh),
    };
  }

  let layout = $derived.by(() => {
    const drawW = SVG_W - PAD_LEFT - PAD_RIGHT;
    const drawH = SVG_H - PAD_TOP - PAD_BOTTOM;

    if (items.length === 0) {
      return { placements: [] as RectPlacement[], scalePxPerCm: 1, maxWcm: 0, maxHcm: 0 };
    }

    if (layoutMode === "overlay") {
      const maxWcm = Math.max(...items.map((i) => i.metrics.widthCm));
      const maxHcm = Math.max(...items.map((i) => i.metrics.heightCm));
      const scale = Math.min(drawW / maxWcm, drawH / maxHcm);

      const totalW = maxWcm * scale;
      const totalH = maxHcm * scale;
      const originX = PAD_LEFT + (drawW - totalW) / 2;
      const bottomY = PAD_TOP + (drawH + totalH) / 2;

      const placements: RectPlacement[] = items.map((item) => {
        const w = item.metrics.widthCm * scale;
        const h = item.metrics.heightCm * scale;
        const x = overlayAlign === "center" ? originX + (totalW - w) / 2 : originX;
        const y = overlayAlign === "center" ? bottomY - totalH + (totalH - h) / 2 : bottomY - h;
        const vBox = computeVideo16x9Box(item, x, y, w, h, scale);
        return {
          item,
          x,
          y,
          w,
          h,
          ...vBox,
          labelX: x + w - 6,
          labelY: y + 16,
        };
      });

      return { placements, scalePxPerCm: scale, maxWcm, maxHcm };
    } else {
      // Side-by-side sorted from smallest to largest left-to-right for pleasant step-up
      const ordered = [...items].reverse();
      const gapPx = 18;
      const totalGapPx = gapPx * Math.max(0, ordered.length - 1);
      const sumWcm = ordered.reduce((acc, i) => acc + i.metrics.widthCm, 0);
      const maxHcm = Math.max(...ordered.map((i) => i.metrics.heightCm));
      const availW = Math.max(100, drawW - totalGapPx);
      const scale = Math.min(availW / sumWcm, drawH / maxHcm);

      const usedW = sumWcm * scale + totalGapPx;
      const startX = PAD_LEFT + (drawW - usedW) / 2;
      const bottomY = PAD_TOP + drawH;

      let cursorX = startX;
      const placements: RectPlacement[] = ordered.map((item) => {
        const w = item.metrics.widthCm * scale;
        const h = item.metrics.heightCm * scale;
        const x = cursorX;
        const y = bottomY - h;
        cursorX += w + gapPx;
        const vBox = computeVideo16x9Box(item, x, y, w, h, scale);
        return {
          item,
          x,
          y,
          w,
          h,
          ...vBox,
          labelX: x + w / 2,
          labelY: y - 8,
        };
      });

      return { placements, scalePxPerCm: scale, maxWcm: sumWcm, maxHcm };
    }
  });

  function formatDim(cm: number): string {
    if (unitMode === "inch") return `${(cm / 2.54).toFixed(1)}"`;
    return `${cm.toFixed(1)} cm`;
  }

  function formatArea(m: ScreenMetrics): string {
    if (unitMode === "inch") return `${m.areaSqInch.toFixed(1)} in²`;
    return `${m.areaSqCm.toFixed(0)} cm²`;
  }

  function relativeAreaText(item: ComputedItem): string {
    if (!refItem || refItem.spec.id === item.spec.id) return t("screen.viz.baseline");
    const ratio = item.metrics.areaSqCm / refItem.metrics.areaSqCm;
    const pct = (ratio - 1) * 100;
    const sign = pct >= 0 ? "+" : "";
    return `${ratio.toFixed(2)}× (${sign}${pct.toFixed(0)}%)`;
  }

  function downloadSvg() {
    if (!svgEl) return;
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const serialized = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "screen-comparison.svg";
    a.click();
    URL.revokeObjectURL(url);
  }
</script>

<div class="panel viz-panel">
  <div class="viz-header">
    <div class="viz-title">
      <Icon name="layers" size={16} />
      <h3>{t("screen.viz.title")}</h3>
      <span class="badge">{items.length}</span>
    </div>

    <div class="viz-controls">
      <div class="segmented">
        <button
          type="button"
          class:active={layoutMode === "overlay"}
          onclick={() => (layoutMode = "overlay")}
        >
          {t("screen.viz.overlay")}
        </button>
        <button
          type="button"
          class:active={layoutMode === "side-by-side"}
          onclick={() => (layoutMode = "side-by-side")}
        >
          {t("screen.viz.sideBySide")}
        </button>
      </div>

      {#if layoutMode === "overlay"}
        <div class="segmented">
          <button
            type="button"
            class:active={overlayAlign === "bottom-left"}
            onclick={() => (overlayAlign = "bottom-left")}
          >
            {t("screen.viz.alignBL")}
          </button>
          <button
            type="button"
            class:active={overlayAlign === "center"}
            onclick={() => (overlayAlign = "center")}
          >
            {t("screen.viz.alignCenter")}
          </button>
        </div>
      {/if}

      <div class="segmented">
        <button type="button" class:active={unitMode === "cm"} onclick={() => (unitMode = "cm")}>cm</button>
        <button type="button" class:active={unitMode === "inch"} onclick={() => (unitMode = "inch")}>inch</button>
      </div>

      <label class="checkbox-label viz-toggle">
        <input type="checkbox" bind:checked={showVideo16x9} />
        <span>{t("screen.viz.show16x9")}</span>
      </label>

      <button type="button" class="btn btn-sm" onclick={downloadSvg} disabled={items.length === 0}>
        <Icon name="download" size={14} />
        <span>SVG</span>
      </button>
    </div>
  </div>

  {#if items.length === 0}
    <div class="viz-empty">
      <p>{t("screen.viz.empty")}</p>
    </div>
  {:else}
    <div class="svg-wrap">
      <svg
        bind:this={svgEl}
        class="compare-svg"
        viewBox="0 0 {SVG_W} {SVG_H}"
        role="img"
        aria-label={t("screen.viz.title")}
      >
        <defs>
          <pattern id="vizBgGrid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="currentColor" stroke-opacity="0.06" stroke-width="1" />
          </pattern>
        </defs>

        <rect width={SVG_W} height={SVG_H} fill="url(#vizBgGrid)" rx="8" />

        <!-- Scale Bar -->
        {#if layout.scalePxPerCm > 0}
          {@const barCm = layout.maxWcm > 120 ? 50 : layout.maxWcm > 50 ? 20 : layout.maxWcm > 20 ? 10 : 5}
          {@const barPx = barCm * layout.scalePxPerCm}
          <g class="scale-bar" transform="translate({PAD_LEFT}, {SVG_H - 18})">
            <line x1="0" y1="0" x2={barPx} y2="0" stroke="currentColor" stroke-opacity="0.45" stroke-width="2" />
            <line x1="0" y1="-4" x2="0" y2="4" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.5" />
            <line x1={barPx} y1="-4" x2={barPx} y2="4" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.5" />
            <text x={barPx + 8} y="4" fill="currentColor" fill-opacity="0.6" font-size="11" font-family="monospace">
              {unitMode === "inch" ? `${(barCm / 2.54).toFixed(1)}"` : `${barCm} cm`}
            </text>
          </g>
        {/if}

        <!-- Screen Rectangles -->
        {#each layout.placements as p}
          {@const isHovered = hoveredId === p.item.spec.id}
          {@const isRef = refItem?.spec.id === p.item.spec.id}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <g
            class="screen-rect-group"
            onmouseenter={() => (hoveredId = p.item.spec.id)}
            onmouseleave={() => (hoveredId = null)}
            onclick={() => onSelectReference(p.item.spec.id)}
          >
            <rect
              x={p.x}
              y={p.y}
              width={Math.max(2, p.w)}
              height={Math.max(2, p.h)}
              rx="3"
              fill={p.item.spec.color}
              fill-opacity={isHovered ? 0.24 : 0.12}
              stroke={p.item.spec.color}
              stroke-width={isHovered || isRef ? 2.5 : 1.75}
            />

            {#if showVideo16x9}
              <rect
                x={p.v16x9X}
                y={p.v16x9Y}
                width={p.v16x9W}
                height={p.v16x9H}
                rx="2"
                fill={p.item.spec.color}
                fill-opacity={isHovered ? 0.18 : 0.06}
                stroke={p.item.spec.color}
                stroke-width={isHovered ? 1.8 : 1.2}
                stroke-dasharray="5 3"
                stroke-opacity={isHovered ? 0.95 : 0.72}
              />
              {#if p.v16x9W > 56 && p.v16x9H > 22 && (isHovered || layoutMode === "side-by-side")}
                <text
                  x={p.v16x9X + 5}
                  y={p.v16x9Y + 13}
                  fill={p.item.spec.color}
                  fill-opacity="0.9"
                  font-size="9.5"
                  font-weight="700"
                  font-family="monospace"
                >
                  16:9 ({(p.item.metrics.video16x9Utilization * 100).toFixed(0)}%)
                </text>
              {/if}
            {/if}

            {#if layoutMode === "overlay"}
              {#if p.w > 70 && p.h > 26}
                <text
                  x={p.labelX}
                  y={p.labelY}
                  text-anchor="end"
                  fill={p.item.spec.color}
                  font-size="12"
                  font-weight="700"
                  font-family="system-ui, sans-serif"
                >
                  {p.item.spec.diagonalInch}" · {p.item.spec.name.length > 18 ? p.item.spec.name.slice(0, 17) + "…" : p.item.spec.name}
                </text>
              {/if}
              {#if p.w > 110 && p.h > 44}
                <text
                  x={p.labelX}
                  y={p.labelY + 15}
                  text-anchor="end"
                  fill="currentColor"
                  fill-opacity="0.7"
                  font-size="10.5"
                  font-family="monospace"
                >
                  {formatArea(p.item.metrics)} · {Math.round(p.item.metrics.ppi)} PPI
                </text>
              {/if}
            {:else}
              <!-- Side-by-side labels -->
              <text
                x={p.x + p.w / 2}
                y={p.y - 8}
                text-anchor="middle"
                fill={p.item.spec.color}
                font-size="11.5"
                font-weight="700"
                font-family="system-ui, sans-serif"
              >
                {p.item.spec.diagonalInch}"
              </text>
              {#if p.w > 46 && p.h > 36}
                <text
                  x={p.x + p.w / 2}
                  y={p.y + p.h / 2 - 2}
                  text-anchor="middle"
                  fill="currentColor"
                  fill-opacity="0.85"
                  font-size="11"
                  font-weight="600"
                  font-family="monospace"
                >
                  {formatArea(p.item.metrics)}
                </text>
                <text
                  x={p.x + p.w / 2}
                  y={p.y + p.h / 2 + 13}
                  text-anchor="middle"
                  fill="currentColor"
                  fill-opacity="0.65"
                  font-size="10"
                  font-family="monospace"
                >
                  {Math.round(p.item.metrics.ppi)} PPI
                </text>
              {/if}
              <text
                x={p.x + p.w / 2}
                y={p.y + p.h + 15}
                text-anchor="middle"
                fill="currentColor"
                fill-opacity="0.7"
                font-size="10.5"
                font-family="monospace"
              >
                {formatDim(p.item.metrics.widthCm)} × {formatDim(p.item.metrics.heightCm)}
              </text>
            {/if}
          </g>
        {/each}
      </svg>
    </div>

    <!-- Legend & Active Detail Bar -->
    <div class="legend-row">
      {#each items as item}
        {@const isRef = refItem?.spec.id === item.spec.id}
        {@const isHover = hoveredId === item.spec.id}
        <button
          type="button"
          class="legend-pill"
          class:is-ref={isRef}
          class:is-hover={isHover}
          onmouseenter={() => (hoveredId = item.spec.id)}
          onmouseleave={() => (hoveredId = null)}
          onclick={() => onSelectReference(item.spec.id)}
          title={t("screen.viz.clickSetBaseline")}
        >
          <span class="legend-dot" style:background={item.spec.color}></span>
          <span class="legend-name">{item.spec.name}</span>
          <span class="legend-stat mono">{formatArea(item.metrics)}</span>
          {#if isRef}
            <span class="ref-tag">{t("screen.viz.baseline")}</span>
          {/if}
        </button>
      {/each}
    </div>

    {#if activeItem}
      <div class="detail-strip">
        <div class="detail-name">
          <span class="legend-dot" style:background={activeItem.spec.color}></span>
          <strong>{activeItem.spec.name}</strong>
          <span class="badge mono">{activeItem.spec.diagonalInch}" · {activeItem.metrics.aspectLabel}</span>
          <span class="badge mono">{activeItem.spec.widthPx}×{activeItem.spec.heightPx}</span>
        </div>
        <div class="detail-metrics mono">
          <span>{t("screen.calc.size")}: {formatDim(activeItem.metrics.widthCm)} × {formatDim(activeItem.metrics.heightCm)}</span>
          <span>{t("screen.calc.area")}: {activeItem.metrics.areaSqCm.toFixed(1)} cm² ({activeItem.metrics.areaSqInch.toFixed(1)} in²)</span>
          <span>
            {t("screen.calc.video16x9Area")}: {activeItem.metrics.video16x9AreaSqCm.toFixed(1)} cm² ({(activeItem.metrics.video16x9Utilization * 100).toFixed(1)}%, ≈{activeItem.metrics.video16x9DiagonalInch.toFixed(1)}")
          </span>
          <span>PPI: {activeItem.metrics.ppi.toFixed(1)}</span>
          <span>{t("screen.calc.retina")}: {activeItem.metrics.retinaDistCm.toFixed(1)} cm</span>
          <span class="rel-badge">{t("screen.viz.relativeArea")}: {relativeAreaText(activeItem)}</span>
        </div>
      </div>
    {/if}
  {/if}
</div>

<style>
  .viz-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .viz-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .viz-title {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .viz-title h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .viz-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .viz-empty {
    padding: 36px 16px;
    text-align: center;
    color: var(--text-muted);
    background: var(--bg);
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-md);
  }

  .viz-empty p {
    margin: 0;
  }

  .svg-wrap {
    width: 100%;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .compare-svg {
    width: 100%;
    height: auto;
    max-height: 440px;
    display: block;
    color: var(--text);
  }

  .screen-rect-group {
    cursor: pointer;
    transition: opacity 0.15s;
  }

  .legend-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .legend-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 9px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    font-size: 12px;
    color: var(--text-secondary);
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .legend-pill:hover,
  .legend-pill.is-hover {
    border-color: var(--primary);
    color: var(--text);
  }

  .legend-pill.is-ref {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--text);
  }

  .legend-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .legend-name {
    font-weight: 500;
  }

  .legend-stat {
    font-size: 11px;
    color: var(--text-muted);
  }

  .ref-tag {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--primary);
    color: #ffffff;
    font-weight: 600;
  }

  .detail-strip {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .detail-name {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 13px;
  }

  .detail-metrics {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .rel-badge {
    color: var(--primary);
    font-weight: 600;
  }
</style>
