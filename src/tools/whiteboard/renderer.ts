import rough from "roughjs";
import type { Options as RoughOptions } from "roughjs/bin/core";
import getStroke from "perfect-freehand";
import {
  getCombinedBounds,
  getElementBounds,
  getHandlePositions,
  measureTextBlock,
} from "./geometry";
import {
  getFontCss,
  resolveCanvasBackground,
  type Bounds,
  type CanvasBgMode,
  type GridMode,
  type StrokeStyle,
  type Viewport,
  type WhiteboardElement,
} from "./types";

const imageCache = new Map<string, HTMLImageElement>();

export function preloadImage(dataUrl: string, onLoad?: () => void): HTMLImageElement | null {
  if (typeof Image === "undefined") return null;
  const cached = imageCache.get(dataUrl);
  if (cached) {
    if (cached.complete) return cached;
    if (onLoad) cached.addEventListener("load", onLoad, { once: true });
    return cached;
  }
  const img = new Image();
  img.src = dataUrl;
  if (onLoad) img.addEventListener("load", onLoad, { once: true });
  imageCache.set(dataUrl, img);
  return img;
}

function getStrokeDash(style: StrokeStyle, strokeWidth: number): number[] | undefined {
  if (style === "dashed") return [strokeWidth * 3.5, strokeWidth * 2.5];
  if (style === "dotted") return [strokeWidth * 0.8, strokeWidth * 2.2];
  return undefined;
}

function buildRoughOptions(el: WhiteboardElement, displayStroke: string): RoughOptions {
  const dash = getStrokeDash(el.strokeStyle, el.strokeWidth);
  const opts: RoughOptions = {
    seed: el.seed,
    roughness: el.roughness,
    stroke: displayStroke,
    strokeWidth: el.strokeWidth,
    bowing: el.roughness > 0 ? 1 : 0,
    strokeLineDash: dash,
  };
  if (el.fillColor && el.fillColor !== "transparent") {
    opts.fill = el.fillColor;
    opts.fillStyle = el.fillStyle;
    opts.fillWeight = Math.max(1, el.strokeWidth * 0.65);
    opts.hachureGap = Math.max(4, el.strokeWidth * 2.6);
  }
  return opts;
}

/**
 * Adapt dark ink on dark canvas / white ink on light canvas only if needed?
 * We keep exact colors chosen by user so exported images match what they see!
 */
function getSvgPathFromStroke(stroke: number[][]): string {
  if (!stroke.length) return "";
  const d: (string | number)[] = [];
  const [first, ...rest] = stroke;
  d.push("M", first[0].toFixed(2), first[1].toFixed(2));
  if (rest.length === 0) {
    d.push("Z");
    return d.join(" ");
  }
  d.push("Q");
  for (let i = 0; i < stroke.length; i++) {
    const p0 = stroke[i];
    const p1 = stroke[(i + 1) % stroke.length];
    const mx = (p0[0] + p1[0]) / 2;
    const my = (p0[1] + p1[1]) / 2;
    d.push(p0[0].toFixed(2), p0[1].toFixed(2), mx.toFixed(2), my.toFixed(2));
  }
  d.push("Z");
  return d.join(" ");
}

function buildFreehandPath(el: WhiteboardElement): string {
  if (!el.points || el.points.length === 0) return "";
  const pts = el.points.map(([dx, dy, p]) => [el.x + dx, el.y + dy, p]);
  const stroke = getStroke(pts, {
    size: Math.max(2, el.strokeWidth * 2.2),
    thinning: 0.45,
    smoothing: 0.55,
    streamline: 0.5,
    easing: (t) => t,
    start: { taper: 0, cap: true },
    end: { taper: 0, cap: true },
    simulatePressure: el.points.every(([, , p]) => p === 0.5),
  });
  return getSvgPathFromStroke(stroke);
}

function computeArrowHead(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  strokeWidth: number,
): [[number, number], [number, number]] {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const headLen = Math.max(12, strokeWidth * 4.5);
  const spread = Math.PI / 6.5;
  return [
    [x2 - headLen * Math.cos(angle - spread), y2 - headLen * Math.sin(angle - spread)],
    [x2 - headLen * Math.cos(angle + spread), y2 - headLen * Math.sin(angle + spread)],
  ];
}

function renderElementToCanvas(
  ctx: CanvasRenderingContext2D,
  rc: ReturnType<typeof rough.canvas>,
  el: WhiteboardElement,
  onImageLoad?: () => void,
) {
  ctx.save();
  ctx.globalAlpha = el.opacity;

  if (el.type === "pen") {
    const pathStr = buildFreehandPath(el);
    if (pathStr) {
      const path = new Path2D(pathStr);
      ctx.fillStyle = el.strokeColor;
      ctx.fill(path);
    }
    ctx.restore();
    return;
  }

  if (el.type === "image" && el.dataUrl) {
    const img = preloadImage(el.dataUrl, onImageLoad);
    const b = getElementBounds(el);
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.drawImage(img, b.x, b.y, b.width, b.height);
    } else {
      ctx.strokeStyle = "#94a3b8";
      ctx.strokeRect(b.x, b.y, b.width, b.height);
    }
    ctx.restore();
    return;
  }

  if (el.type === "text") {
    const fontSize = el.fontSize ?? 22;
    const { lines, lineHeight, width } = measureTextBlock(el.text ?? "", fontSize, el.fontFamily);
    ctx.font = `${fontSize}px ${getFontCss(el.fontFamily)}`;
    ctx.fillStyle = el.strokeColor;
    ctx.textBaseline = "top";
    const align = el.textAlign ?? "left";
    ctx.textAlign = align;
    const drawX = align === "center" ? el.x + width / 2 : align === "right" ? el.x + width : el.x;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], drawX, el.y + i * lineHeight);
    }
    ctx.restore();
    return;
  }

  const opts = buildRoughOptions(el, el.strokeColor);

  if (el.type === "rect") {
    const b = getElementBounds(el);
    if (b.width > 0.5 || b.height > 0.5) {
      rc.rectangle(b.x, b.y, b.width, b.height, opts);
    }
  } else if (el.type === "ellipse") {
    const b = getElementBounds(el);
    if (b.width > 0.5 || b.height > 0.5) {
      rc.ellipse(b.x + b.width / 2, b.y + b.height / 2, b.width, b.height, opts);
    }
  } else if (el.type === "diamond") {
    const b = getElementBounds(el);
    if (b.width > 0.5 || b.height > 0.5) {
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      rc.polygon(
        [
          [cx, b.y],
          [b.x + b.width, cy],
          [cx, b.y + b.height],
          [b.x, cy],
        ],
        opts,
      );
    }
  } else if ((el.type === "line" || el.type === "arrow") && el.linePoints && el.linePoints.length >= 2) {
    const [sx, sy] = el.linePoints[0];
    const [ex, ey] = el.linePoints[el.linePoints.length - 1];
    const x1 = el.x + sx;
    const y1 = el.y + sy;
    const x2 = el.x + ex;
    const y2 = el.y + ey;
    rc.line(x1, y1, x2, y2, opts);
    if (el.type === "arrow" && Math.hypot(x2 - x1, y2 - y1) > 4) {
      const [h1, h2] = computeArrowHead(x1, y1, x2, y2, el.strokeWidth);
      const headOpts: RoughOptions = { ...opts, strokeLineDash: undefined };
      rc.line(x2, y2, h1[0], h1[1], headOpts);
      rc.line(x2, y2, h2[0], h2[1], headOpts);
    }
  }

  ctx.restore();
}

function drawGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  viewport: Viewport,
  gridMode: GridMode,
  isDark: boolean,
) {
  if (gridMode === "none") return;

  let step = 24;
  while (step * viewport.zoom < 14) step *= 2;
  while (step * viewport.zoom > 64) step /= 2;

  const worldLeft = -viewport.x / viewport.zoom;
  const worldTop = -viewport.y / viewport.zoom;
  const worldRight = (width - viewport.x) / viewport.zoom;
  const worldBottom = (height - viewport.y) / viewport.zoom;

  const startX = Math.floor(worldLeft / step) * step;
  const startY = Math.floor(worldTop / step) * step;

  ctx.save();
  if (gridMode === "dots") {
    ctx.fillStyle = isDark ? "rgba(148, 163, 184, 0.25)" : "rgba(100, 116, 139, 0.28)";
    const radius = Math.max(1, Math.min(2, 1.3 * viewport.zoom));
    for (let wx = startX; wx <= worldRight; wx += step) {
      const sx = wx * viewport.zoom + viewport.x;
      for (let wy = startY; wy <= worldBottom; wy += step) {
        const sy = wy * viewport.zoom + viewport.y;
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (gridMode === "grid") {
    ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.12)" : "rgba(100, 116, 139, 0.15)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let wx = startX; wx <= worldRight; wx += step) {
      const sx = Math.round(wx * viewport.zoom + viewport.x) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, height);
    }
    for (let wy = startY; wy <= worldBottom; wy += step) {
      const sy = Math.round(wy * viewport.zoom + viewport.y) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(width, sy);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export interface RenderState {
  elements: WhiteboardElement[];
  draftElement: WhiteboardElement | null;
  selectedIds: Set<string>;
  editingTextId: string | null;
  marqueeBox: Bounds | null;
  erasingIds: Set<string>;
  viewport: Viewport;
  gridMode: GridMode;
  canvasBg: CanvasBgMode;
  isDarkTheme: boolean;
  onImageLoad?: () => void;
}

export function renderWhiteboardCanvas(canvas: HTMLCanvasElement, state: RenderState) {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  const { bg, isDark } = resolveCanvasBackground(state.canvasBg, state.isDarkTheme);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  drawGrid(ctx, width, height, state.viewport, state.gridMode, isDark);

  ctx.save();
  ctx.translate(state.viewport.x, state.viewport.y);
  ctx.scale(state.viewport.zoom, state.viewport.zoom);

  const rc = rough.canvas(canvas);

  for (const el of state.elements) {
    if (el.id === state.editingTextId) continue;
    const isErasing = state.erasingIds.has(el.id);
    if (isErasing) {
      ctx.save();
      ctx.globalAlpha = 0.25;
      renderElementToCanvas(ctx, rc, el, state.onImageLoad);
      ctx.restore();
    } else {
      renderElementToCanvas(ctx, rc, el, state.onImageLoad);
    }
  }

  if (state.draftElement) {
    renderElementToCanvas(ctx, rc, state.draftElement, state.onImageLoad);
  }

  // Selection overlay
  const selectedElements = state.elements.filter((el) => state.selectedIds.has(el.id));
  if (selectedElements.length > 0) {
    const z = state.viewport.zoom;
    const accent = "#2563eb";
    ctx.save();

    if (
      selectedElements.length === 1 &&
      (selectedElements[0].type === "line" || selectedElements[0].type === "arrow") &&
      selectedElements[0].linePoints &&
      selectedElements[0].linePoints.length >= 2
    ) {
      const el = selectedElements[0];
      const linePts = el.linePoints!;
      const [sx, sy] = linePts[0];
      const [ex, ey] = linePts[linePts.length - 1];
      const pts: Array<[number, number]> = [
        [el.x + sx, el.y + sy],
        [el.x + ex, el.y + ey],
      ];
      for (const [px, py] of pts) {
        ctx.beginPath();
        ctx.arc(px, py, 5.5 / z, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 2 / z;
        ctx.strokeStyle = accent;
        ctx.stroke();
      }
    } else {
      const bounds = getCombinedBounds(selectedElements);
      if (bounds) {
        const pad = 6 / z;
        const padded: Bounds = {
          x: bounds.x - pad,
          y: bounds.y - pad,
          width: bounds.width + pad * 2,
          height: bounds.height + pad * 2,
        };
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.5 / z;
        ctx.setLineDash([5 / z, 4 / z]);
        ctx.strokeRect(padded.x, padded.y, padded.width, padded.height);
        ctx.setLineDash([]);

        const handles = getHandlePositions(padded);
        const hs = 8 / z;
        for (const [hx, hy] of Object.values(handles)) {
          ctx.fillStyle = "#ffffff";
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.6 / z;
          ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
          ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
        }
      }
    }

    ctx.restore();
  }

  // Marquee box
  if (state.marqueeBox) {
    const z = state.viewport.zoom;
    ctx.save();
    ctx.fillStyle = "rgba(37, 99, 235, 0.1)";
    ctx.strokeStyle = "#2563eb";
    ctx.lineWidth = 1.2 / z;
    ctx.fillRect(state.marqueeBox.x, state.marqueeBox.y, state.marqueeBox.width, state.marqueeBox.height);
    ctx.strokeRect(state.marqueeBox.x, state.marqueeBox.y, state.marqueeBox.width, state.marqueeBox.height);
    ctx.restore();
  }

  ctx.restore();
  ctx.restore();
}

export interface ExportOptions {
  transparent: boolean;
  backgroundColor: string;
  padding?: number;
  scale?: number;
}

export function exportElementsToSvg(elements: WhiteboardElement[], options: ExportOptions): string {
  const padding = options.padding ?? 28;
  const bounds = getCombinedBounds(elements);
  const width = bounds ? Math.ceil(bounds.width + padding * 2) : 800;
  const height = bounds ? Math.ceil(bounds.height + padding * 2) : 600;
  const offsetX = bounds ? padding - bounds.x : 0;
  const offsetY = bounds ? padding - bounds.y : 0;

  const SVG_NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));

  if (!options.transparent) {
    const bgRect = document.createElementNS(SVG_NS, "rect");
    bgRect.setAttribute("x", "0");
    bgRect.setAttribute("y", "0");
    bgRect.setAttribute("width", String(width));
    bgRect.setAttribute("height", String(height));
    bgRect.setAttribute("fill", options.backgroundColor);
    svg.appendChild(bgRect);
  }

  const rootG = document.createElementNS(SVG_NS, "g");
  rootG.setAttribute("transform", `translate(${offsetX.toFixed(2)}, ${offsetY.toFixed(2)})`);
  svg.appendChild(rootG);

  const rs = rough.svg(svg);

  for (const el of elements) {
    const g = document.createElementNS(SVG_NS, "g");
    if (el.opacity < 1) {
      g.setAttribute("opacity", String(el.opacity));
    }

    if (el.type === "pen") {
      const pathStr = buildFreehandPath(el);
      if (pathStr) {
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", pathStr);
        path.setAttribute("fill", el.strokeColor);
        g.appendChild(path);
      }
    } else if (el.type === "image" && el.dataUrl) {
      const b = getElementBounds(el);
      const img = document.createElementNS(SVG_NS, "image");
      img.setAttribute("href", el.dataUrl);
      img.setAttribute("x", String(b.x));
      img.setAttribute("y", String(b.y));
      img.setAttribute("width", String(b.width));
      img.setAttribute("height", String(b.height));
      img.setAttribute("preserveAspectRatio", "none");
      g.appendChild(img);
    } else if (el.type === "text") {
      const fontSize = el.fontSize ?? 22;
      const { lines, lineHeight, width: textW } = measureTextBlock(el.text ?? "", fontSize, el.fontFamily);
      const align = el.textAlign ?? "left";
      const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
      const drawX = align === "center" ? el.x + textW / 2 : align === "right" ? el.x + textW : el.x;

      for (let i = 0; i < lines.length; i++) {
        const tEl = document.createElementNS(SVG_NS, "text");
        tEl.setAttribute("x", String(drawX));
        tEl.setAttribute("y", String(el.y + i * lineHeight + fontSize * 0.88));
        tEl.setAttribute("fill", el.strokeColor);
        tEl.setAttribute("font-size", String(fontSize));
        tEl.setAttribute("font-family", getFontCss(el.fontFamily));
        tEl.setAttribute("text-anchor", anchor);
        tEl.setAttribute("xml:space", "preserve");
        tEl.textContent = lines[i] || " ";
        g.appendChild(tEl);
      }
    } else {
      const opts = buildRoughOptions(el, el.strokeColor);
      if (el.type === "rect") {
        const b = getElementBounds(el);
        if (b.width > 0.5 || b.height > 0.5) {
          g.appendChild(rs.rectangle(b.x, b.y, b.width, b.height, opts));
        }
      } else if (el.type === "ellipse") {
        const b = getElementBounds(el);
        if (b.width > 0.5 || b.height > 0.5) {
          g.appendChild(rs.ellipse(b.x + b.width / 2, b.y + b.height / 2, b.width, b.height, opts));
        }
      } else if (el.type === "diamond") {
        const b = getElementBounds(el);
        if (b.width > 0.5 || b.height > 0.5) {
          const cx = b.x + b.width / 2;
          const cy = b.y + b.height / 2;
          g.appendChild(
            rs.polygon(
              [
                [cx, b.y],
                [b.x + b.width, cy],
                [cx, b.y + b.height],
                [b.x, cy],
              ],
              opts,
            ),
          );
        }
      } else if ((el.type === "line" || el.type === "arrow") && el.linePoints && el.linePoints.length >= 2) {
        const [sx, sy] = el.linePoints[0];
        const [ex, ey] = el.linePoints[el.linePoints.length - 1];
        const x1 = el.x + sx;
        const y1 = el.y + sy;
        const x2 = el.x + ex;
        const y2 = el.y + ey;
        g.appendChild(rs.line(x1, y1, x2, y2, opts));
        if (el.type === "arrow" && Math.hypot(x2 - x1, y2 - y1) > 4) {
          const [h1, h2] = computeArrowHead(x1, y1, x2, y2, el.strokeWidth);
          const headOpts: RoughOptions = { ...opts, strokeLineDash: undefined };
          g.appendChild(rs.line(x2, y2, h1[0], h1[1], headOpts));
          g.appendChild(rs.line(x2, y2, h2[0], h2[1], headOpts));
        }
      }
    }

    rootG.appendChild(g);
  }

  return new XMLSerializer().serializeToString(svg);
}

async function ensureImagesLoaded(elements: WhiteboardElement[]): Promise<void> {
  const promises: Promise<void>[] = [];
  for (const el of elements) {
    if (el.type === "image" && el.dataUrl) {
      const img = preloadImage(el.dataUrl);
      if (img && !img.complete) {
        promises.push(
          new Promise((resolve) => {
            img.addEventListener("load", () => resolve(), { once: true });
            img.addEventListener("error", () => resolve(), { once: true });
          }),
        );
      }
    }
  }
  if (promises.length > 0) {
    await Promise.all(promises);
  }
}

export async function exportElementsToPngBlob(
  elements: WhiteboardElement[],
  options: ExportOptions,
): Promise<Blob> {
  await ensureImagesLoaded(elements);

  const padding = options.padding ?? 28;
  const scale = options.scale ?? 2;
  const bounds = getCombinedBounds(elements);
  const width = bounds ? Math.ceil(bounds.width + padding * 2) : 800;
  const height = bounds ? Math.ceil(bounds.height + padding * 2) : 600;
  const offsetX = bounds ? padding - bounds.x : 0;
  const offsetY = bounds ? padding - bounds.y : 0;

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(width * scale));
  canvas.height = Math.max(1, Math.floor(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  ctx.scale(scale, scale);
  if (!options.transparent) {
    ctx.fillStyle = options.backgroundColor;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.translate(offsetX, offsetY);
  const rc = rough.canvas(canvas);
  for (const el of elements) {
    renderElementToCanvas(ctx, rc, el);
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to encode PNG"));
    }, "image/png");
  });
}
