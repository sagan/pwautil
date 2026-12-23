import { getFontCss, type Bounds, type ResizeHandle, type Viewport, type WhiteboardElement } from "./types";

export function screenToWorld(sx: number, sy: number, viewport: Viewport): { x: number; y: number } {
  return {
    x: (sx - viewport.x) / viewport.zoom,
    y: (sy - viewport.y) / viewport.zoom,
  };
}

export function worldToScreen(wx: number, wy: number, viewport: Viewport): { x: number; y: number } {
  return {
    x: wx * viewport.zoom + viewport.x,
    y: wy * viewport.zoom + viewport.y,
  };
}

let measureCtx: CanvasRenderingContext2D | null = null;

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtx) return measureCtx;
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  measureCtx = c.getContext("2d");
  return measureCtx;
}

export function measureTextBlock(
  text: string,
  fontSize: number,
  fontFamily: WhiteboardElement["fontFamily"],
): { width: number; height: number; lines: string[]; lineHeight: number } {
  const lines = (text || "").split("\n");
  const lineHeight = Math.round(fontSize * 1.35);
  const ctx = getMeasureCtx();
  let maxWidth = 0;

  if (ctx) {
    ctx.font = `${fontSize}px ${getFontCss(fontFamily)}`;
    for (const line of lines) {
      const m = ctx.measureText(line || " ");
      if (m.width > maxWidth) maxWidth = m.width;
    }
  } else {
    for (const line of lines) {
      maxWidth = Math.max(maxWidth, line.length * fontSize * 0.65);
    }
  }

  return {
    width: Math.max(24, Math.ceil(maxWidth) + 8),
    height: Math.max(lineHeight, lines.length * lineHeight),
    lines,
    lineHeight,
  };
}

export function getElementBounds(el: WhiteboardElement): Bounds {
  if (el.type === "pen" && el.points && el.points.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [dx, dy] of el.points) {
      const px = el.x + dx;
      const py = el.y + dy;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
    const pad = Math.max(4, el.strokeWidth);
    return {
      x: minX - pad,
      y: minY - pad,
      width: Math.max(8, maxX - minX + pad * 2),
      height: Math.max(8, maxY - minY + pad * 2),
    };
  }

  if ((el.type === "line" || el.type === "arrow") && el.linePoints && el.linePoints.length >= 2) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [dx, dy] of el.linePoints) {
      const px = el.x + dx;
      const py = el.y + dy;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
    return {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }

  const x = el.width >= 0 ? el.x : el.x + el.width;
  const y = el.height >= 0 ? el.y : el.y + el.height;
  return {
    x,
    y,
    width: Math.abs(el.width),
    height: Math.abs(el.height),
  };
}

export function getCombinedBounds(elements: WhiteboardElement[]): Bounds | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of elements) {
    const b = getElementBounds(el);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestElement(el: WhiteboardElement, wx: number, wy: number, zoom: number): boolean {
  const tol = Math.max(8 / zoom, el.strokeWidth * 0.75 + 4 / zoom);

  if (el.type === "pen" && el.points && el.points.length > 0) {
    const b = getElementBounds(el);
    if (wx < b.x - tol || wx > b.x + b.width + tol || wy < b.y - tol || wy > b.y + b.height + tol) {
      return false;
    }
    if (el.points.length === 1) {
      const [dx, dy] = el.points[0];
      return Math.hypot(wx - (el.x + dx), wy - (el.y + dy)) <= tol;
    }
    for (let i = 1; i < el.points.length; i++) {
      const [x1, y1] = el.points[i - 1];
      const [x2, y2] = el.points[i];
      if (distToSegment(wx, wy, el.x + x1, el.y + y1, el.x + x2, el.y + y2) <= tol) {
        return true;
      }
    }
    return false;
  }

  if ((el.type === "line" || el.type === "arrow") && el.linePoints && el.linePoints.length >= 2) {
    for (let i = 1; i < el.linePoints.length; i++) {
      const [x1, y1] = el.linePoints[i - 1];
      const [x2, y2] = el.linePoints[i];
      if (distToSegment(wx, wy, el.x + x1, el.y + y1, el.x + x2, el.y + y2) <= tol + 2 / zoom) {
        return true;
      }
    }
    return false;
  }

  const b = getElementBounds(el);
  if (el.type === "text" || el.type === "image") {
    return wx >= b.x - 4 / zoom && wx <= b.x + b.width + 4 / zoom && wy >= b.y - 4 / zoom && wy <= b.y + b.height + 4 / zoom;
  }

  const hasFill = el.fillColor && el.fillColor !== "transparent";

  if (el.type === "rect") {
    const insideOuter = wx >= b.x - tol && wx <= b.x + b.width + tol && wy >= b.y - tol && wy <= b.y + b.height + tol;
    if (!insideOuter) return false;
    if (hasFill || b.width < tol * 2.5 || b.height < tol * 2.5) return true;
    const insideInner = wx > b.x + tol && wx < b.x + b.width - tol && wy > b.y + tol && wy < b.y + b.height - tol;
    return !insideInner;
  }

  if (el.type === "ellipse") {
    const rx = Math.max(1, b.width / 2);
    const ry = Math.max(1, b.height / 2);
    const cx = b.x + rx;
    const cy = b.y + ry;
    const nx = (wx - cx) / (rx + tol);
    const ny = (wy - cy) / (ry + tol);
    if (nx * nx + ny * ny > 1) return false;
    if (hasFill || rx <= tol || ry <= tol) return true;
    const inx = (wx - cx) / Math.max(1, rx - tol);
    const iny = (wy - cy) / Math.max(1, ry - tol);
    return inx * inx + iny * iny >= 1;
  }

  if (el.type === "diamond") {
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    const top: [number, number] = [cx, b.y];
    const right: [number, number] = [b.x + b.width, cy];
    const bottom: [number, number] = [cx, b.y + b.height];
    const left: [number, number] = [b.x, cy];
    const onEdge =
      distToSegment(wx, wy, top[0], top[1], right[0], right[1]) <= tol ||
      distToSegment(wx, wy, right[0], right[1], bottom[0], bottom[1]) <= tol ||
      distToSegment(wx, wy, bottom[0], bottom[1], left[0], left[1]) <= tol ||
      distToSegment(wx, wy, left[0], left[1], top[0], top[1]) <= tol;
    if (onEdge) return true;
    if (!hasFill) return false;
    const hw = Math.max(1, b.width / 2);
    const hh = Math.max(1, b.height / 2);
    return Math.abs(wx - cx) / hw + Math.abs(wy - cy) / hh <= 1;
  }

  return false;
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
}

export function getHandlePositions(bounds: Bounds): Record<"nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w", [number, number]> {
  const { x, y, width: w, height: h } = bounds;
  return {
    nw: [x, y],
    n: [x + w / 2, y],
    ne: [x + w, y],
    e: [x + w, y + h / 2],
    se: [x + w, y + h],
    s: [x + w / 2, y + h],
    sw: [x, y + h],
    w: [x, y + h / 2],
  };
}

export function hitTestSelectionHandle(
  selected: WhiteboardElement[],
  wx: number,
  wy: number,
  zoom: number,
): ResizeHandle | null {
  if (selected.length === 0) return null;
  const hitRadius = 10 / zoom;

  if (selected.length === 1 && (selected[0].type === "line" || selected[0].type === "arrow") && selected[0].linePoints) {
    const el = selected[0];
    const linePts = el.linePoints;
    if (!linePts || linePts.length < 2) return null;
    const [sx, sy] = linePts[0];
    const [ex, ey] = linePts[linePts.length - 1];
    if (Math.hypot(wx - (el.x + sx), wy - (el.y + sy)) <= hitRadius) return "start";
    if (Math.hypot(wx - (el.x + ex), wy - (el.y + ey)) <= hitRadius) return "end";
    return null;
  }

  const bounds = getCombinedBounds(selected);
  if (!bounds) return null;
  const pad = 6 / zoom;
  const padded: Bounds = {
    x: bounds.x - pad,
    y: bounds.y - pad,
    width: bounds.width + pad * 2,
    height: bounds.height + pad * 2,
  };
  const handles = getHandlePositions(padded);
  for (const [key, [hx, hy]] of Object.entries(handles) as Array<[ResizeHandle, [number, number]]>) {
    if (Math.hypot(wx - hx, wy - hy) <= hitRadius) {
      return key;
    }
  }
  return null;
}

export function normalizeElement(el: WhiteboardElement): WhiteboardElement {
  if (el.type === "rect" || el.type === "diamond" || el.type === "ellipse" || el.type === "image") {
    const x = el.width >= 0 ? el.x : el.x + el.width;
    const y = el.height >= 0 ? el.y : el.y + el.height;
    return {
      ...el,
      x,
      y,
      width: Math.abs(el.width),
      height: Math.abs(el.height),
    };
  }
  return el;
}

export function getHandleCursor(handle: ResizeHandle | null): string {
  switch (handle) {
    case "nw":
    case "se":
      return "nwse-resize";
    case "ne":
    case "sw":
      return "nesw-resize";
    case "n":
    case "s":
      return "ns-resize";
    case "e":
    case "w":
      return "ew-resize";
    case "start":
    case "end":
      return "grab";
    default:
      return "default";
  }
}
