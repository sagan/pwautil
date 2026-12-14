import type { VectorFont } from "jimp/load-ttf";
import { HorizontalAlign } from "@jimp/core";
import {
  BlendMode,
  EditorJimp,
  ResizeStrategy,
  cloneImageFromRaw,
  createBlankImage,
  hexToRgbaColor,
  rgbaIntToHex,
  rgbaToInt,
  type EditorJimpImage,
} from "./jimp-instance";
import type {
  CanvasAnchor,
  ColorAdjustments,
  ConvolutionPreset,
  DocumentSnapshot,
  EditorLayer,
  FilterParams,
  HistogramData,
  Rect,
  TextLayerData,
} from "./editor-types";

let layerSeq = 1;
export function nextLayerId(): string {
  return `layer-${Date.now().toString(36)}-${layerSeq++}`;
}

export function createLayer(
  name: string,
  image: EditorJimpImage,
  opts?: Partial<Pick<EditorLayer, "x" | "y" | "opacity" | "blendMode" | "visible" | "locked" | "textData">>,
): EditorLayer {
  return {
    id: nextLayerId(),
    name,
    visible: opts?.visible ?? true,
    locked: opts?.locked ?? false,
    opacity: opts?.opacity ?? 100,
    blendMode: opts?.blendMode ?? BlendMode.SRC_OVER,
    x: opts?.x ?? 0,
    y: opts?.y ?? 0,
    image,
    textData: opts?.textData ? { ...opts.textData } : undefined,
  };
}

/**
 * Pure-JS Jimp layer stack compositing.
 * Composites all visible layers from bottom (index 0) to top (last index).
 */
export function compositeLayers(
  width: number,
  height: number,
  layers: EditorLayer[],
  previewOverride?: { layerId: string; image: EditorJimpImage },
): EditorJimpImage {
  const result = createBlankImage(width, height, 0x00000000);
  for (const layer of layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    const src =
      previewOverride && previewOverride.layerId === layer.id ? previewOverride.image : layer.image;
    result.composite(src, Math.round(layer.x), Math.round(layer.y), {
      mode: layer.blendMode,
      opacitySource: Math.max(0, Math.min(1, layer.opacity / 100)),
    });
  }
  return result;
}

/**
 * Snapshot & restore for full multi-step undo/redo.
 */
export function captureSnapshot(
  label: string,
  width: number,
  height: number,
  activeLayerId: string,
  layers: EditorLayer[],
): DocumentSnapshot {
  return {
    label,
    width,
    height,
    activeLayerId,
    layers: layers.map((l) => {
      const dataCopy = new Uint8Array(l.image.bitmap.data.length);
      dataCopy.set(l.image.bitmap.data);
      return {
        id: l.id,
        name: l.name,
        visible: l.visible,
        locked: l.locked,
        opacity: l.opacity,
        blendMode: l.blendMode,
        x: l.x,
        y: l.y,
        width: l.image.width,
        height: l.image.height,
        data: dataCopy,
        textData: l.textData ? { ...l.textData } : undefined,
      };
    }),
  };
}

export function restoreSnapshot(snap: DocumentSnapshot): {
  width: number;
  height: number;
  activeLayerId: string;
  layers: EditorLayer[];
} {
  return {
    width: snap.width,
    height: snap.height,
    activeLayerId: snap.activeLayerId,
    layers: snap.layers.map((ls) => ({
      id: ls.id,
      name: ls.name,
      visible: ls.visible,
      locked: ls.locked,
      opacity: ls.opacity,
      blendMode: ls.blendMode,
      x: ls.x,
      y: ls.y,
      image: cloneImageFromRaw(ls.width, ls.height, ls.data),
      textData: ls.textData ? { ...ls.textData } : undefined,
    })),
  };
}

/**
 * Normalize a potentially inverted drag rect and clamp to document bounds.
 */
export function normalizeRect(x1: number, y1: number, x2: number, y2: number, maxW: number, maxH: number): Rect {
  const left = Math.max(0, Math.min(maxW, Math.round(Math.min(x1, x2))));
  const top = Math.max(0, Math.min(maxH, Math.round(Math.min(y1, y2))));
  const right = Math.max(0, Math.min(maxW, Math.round(Math.max(x1, x2))));
  const bottom = Math.max(0, Math.min(maxH, Math.round(Math.max(y1, y2))));
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

/**
 * Pure-JS brush stroke using Jimp's antialiased drawLine.
 */
export function drawBrushSegment(
  layer: EditorLayer,
  canvasX1: number,
  canvasY1: number,
  canvasX2: number,
  canvasY2: number,
  hexColor: string,
  size: number,
  opacityPct: number,
): void {
  const x1 = canvasX1 - layer.x;
  const y1 = canvasY1 - layer.y;
  const x2 = canvasX2 - layer.x;
  const y2 = canvasY2 - layer.y;
  const rgba = hexToRgbaColor(hexColor, opacityPct);

  if (Math.hypot(x2 - x1, y2 - y1) < 0.5) {
    layer.image.drawEllipse({
      cx: x1,
      cy: y1,
      rx: Math.max(0.5, size / 2),
      ry: Math.max(0.5, size / 2),
      fill: rgba,
    });
  } else {
    layer.image.drawLine({
      x1,
      y1,
      x2,
      y2,
      color: rgba,
      width: Math.max(1, size),
      cap: "round",
    });
  }
}

/**
 * Pure-JS circular alpha eraser operating directly on Jimp's RGBA bitmap.
 */
export function eraseSegment(
  layer: EditorLayer,
  canvasX1: number,
  canvasY1: number,
  canvasX2: number,
  canvasY2: number,
  size: number,
  hardnessPct = 80,
): void {
  const x1 = canvasX1 - layer.x;
  const y1 = canvasY1 - layer.y;
  const x2 = canvasX2 - layer.x;
  const y2 = canvasY2 - layer.y;
  const radius = Math.max(1, size / 2);
  const hardRatio = Math.max(0, Math.min(1, hardnessPct / 100));
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const step = Math.max(1, radius * 0.35);
  const steps = Math.max(1, Math.ceil(dist / step));

  const { width, height, data } = layer.image.bitmap;
  const rCeil = Math.ceil(radius);

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    const cx = x1 + (x2 - x1) * t;
    const cy = y1 + (y2 - y1) * t;

    const minX = Math.max(0, Math.floor(cx - rCeil));
    const maxX = Math.min(width - 1, Math.ceil(cx + rCeil));
    const minY = Math.max(0, Math.floor(cy - rCeil));
    const maxY = Math.min(height - 1, Math.ceil(cy + rCeil));

    for (let py = minY; py <= maxY; py++) {
      const dy = py - cy;
      for (let px = minX; px <= maxX; px++) {
        const dx = px - cx;
        const d = Math.hypot(dx, dy);
        if (d > radius) continue;

        let strength = 1;
        if (hardRatio < 1 && d > radius * hardRatio) {
          const edge = (d - radius * hardRatio) / (radius * (1 - hardRatio));
          strength = Math.max(0, 1 - edge);
        }
        const idx = (py * width + px) * 4 + 3;
        const curA = data[idx]!;
        if (curA > 0) {
          data[idx] = Math.round(curA * (1 - strength));
        }
      }
    }
  }
}

/**
 * Bucket flood fill on active layer using Jimp floodFill.
 */
export function floodFillOnLayer(
  layer: EditorLayer,
  canvasX: number,
  canvasY: number,
  hexColor: string,
  opacityPct: number,
  tolerance: number,
): boolean {
  const lx = Math.round(canvasX - layer.x);
  const ly = Math.round(canvasY - layer.y);
  if (lx < 0 || ly < 0 || lx >= layer.image.width || ly >= layer.image.height) {
    return false;
  }
  const rgba = hexToRgbaColor(hexColor, opacityPct);
  layer.image.floodFill({
    x: lx,
    y: ly,
    color: rgba,
    tolerance: Math.max(0, Math.min(255, Math.round((tolerance / 100) * 255))),
  });
  return true;
}

/**
 * Draw linear or radial gradient on active layer using Jimp drawRect + gradient paint.
 */
export function drawGradientOnLayer(
  layer: EditorLayer,
  canvasX1: number,
  canvasY1: number,
  canvasX2: number,
  canvasY2: number,
  fgHex: string,
  bgHex: string,
  opacityPct: number,
  gradientType: "linear" | "radial",
  selection: Rect | null,
): void {
  const x1 = canvasX1 - layer.x;
  const y1 = canvasY1 - layer.y;
  const x2 = canvasX2 - layer.x;
  const y2 = canvasY2 - layer.y;

  const rx = selection ? Math.max(0, selection.x - layer.x) : 0;
  const ry = selection ? Math.max(0, selection.y - layer.y) : 0;
  const rw = selection ? Math.min(layer.image.width - rx, selection.w) : layer.image.width;
  const rh = selection ? Math.min(layer.image.height - ry, selection.h) : layer.image.height;
  if (rw <= 0 || rh <= 0) return;

  const c1 = hexToRgbaColor(fgHex, opacityPct);
  const c2 = hexToRgbaColor(bgHex, opacityPct);

  const paint =
    gradientType === "linear"
      ? {
          type: "linear" as const,
          x1,
          y1,
          x2: Math.hypot(x2 - x1, y2 - y1) < 1 ? x1 + 1 : x2,
          y2,
          stops: [
            { offset: 0, color: c1 },
            { offset: 1, color: c2 },
          ],
          dither: true,
        }
      : {
          type: "radial" as const,
          cx: x1,
          cy: y1,
          r: Math.max(1, Math.hypot(x2 - x1, y2 - y1)),
          stops: [
            { offset: 0, color: c1 },
            { offset: 1, color: c2 },
          ],
          dither: true,
        };

  layer.image.drawRect({ x: rx, y: ry, w: rw, h: rh, fill: paint });
}

/**
 * Draw shape (line / rect / ellipse) on active layer via Jimp plugin-draw.
 */
export function drawShapeOnLayer(
  layer: EditorLayer,
  kind: "line" | "rect" | "ellipse",
  canvasX1: number,
  canvasY1: number,
  canvasX2: number,
  canvasY2: number,
  opts: {
    fillEnabled: boolean;
    strokeEnabled: boolean;
    fillHex: string;
    strokeHex: string;
    strokeWidth: number;
    cornerRadius: number;
    opacityPct: number;
  },
): void {
  const x1 = canvasX1 - layer.x;
  const y1 = canvasY1 - layer.y;
  const x2 = canvasX2 - layer.x;
  const y2 = canvasY2 - layer.y;

  const fillColor = opts.fillEnabled ? hexToRgbaColor(opts.fillHex, opts.opacityPct) : undefined;
  const strokeColor = opts.strokeEnabled ? hexToRgbaColor(opts.strokeHex, opts.opacityPct) : undefined;

  if (kind === "line") {
    layer.image.drawLine({
      x1,
      y1,
      x2,
      y2,
      color: hexToRgbaColor(opts.fillHex, opts.opacityPct),
      width: Math.max(1, opts.strokeWidth),
      cap: "round",
    });
    return;
  }

  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const w = Math.abs(x2 - x1);
  const h = Math.abs(y2 - y1);
  if (w < 1 || h < 1) return;

  if (kind === "rect") {
    layer.image.drawRect({
      x: left,
      y: top,
      w,
      h,
      fill: fillColor,
      stroke: strokeColor,
      strokeWidth: strokeColor ? Math.max(1, opts.strokeWidth) : undefined,
      radius: opts.cornerRadius > 0 ? opts.cornerRadius : undefined,
    });
  } else if (kind === "ellipse") {
    layer.image.drawEllipse({
      cx: left + w / 2,
      cy: top + h / 2,
      rx: Math.max(1, w / 2),
      ry: Math.max(1, h / 2),
      fill: fillColor,
      stroke: strokeColor,
      strokeWidth: strokeColor ? Math.max(1, opts.strokeWidth) : undefined,
    });
  }
}

/**
 * Fill or clear rectangular selection on active layer.
 */
export function fillSelectionOnLayer(
  layer: EditorLayer,
  selection: Rect,
  hexColor: string,
  opacityPct: number,
): void {
  const rx = Math.max(0, Math.round(selection.x - layer.x));
  const ry = Math.max(0, Math.round(selection.y - layer.y));
  const rw = Math.min(layer.image.width - rx, Math.round(selection.w - Math.max(0, layer.x - selection.x)));
  const rh = Math.min(layer.image.height - ry, Math.round(selection.h - Math.max(0, layer.y - selection.y)));
  if (rw <= 0 || rh <= 0) return;
  layer.image.drawRect({
    x: rx,
    y: ry,
    w: rw,
    h: rh,
    fill: hexToRgbaColor(hexColor, opacityPct),
  });
}

export function clearSelectionOnLayer(layer: EditorLayer, selection: Rect): void {
  const rx = Math.max(0, Math.round(selection.x - layer.x));
  const ry = Math.max(0, Math.round(selection.y - layer.y));
  const rw = Math.min(layer.image.width - rx, Math.round(selection.w - Math.max(0, layer.x - selection.x)));
  const rh = Math.min(layer.image.height - ry, Math.round(selection.h - Math.max(0, layer.y - selection.y)));
  if (rw <= 0 || rh <= 0) return;

  const { width, data } = layer.image.bitmap;
  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = 0;
      data[idx + 1] = 0;
      data[idx + 2] = 0;
      data[idx + 3] = 0;
    }
  }
}

/**
 * Helper: apply a Jimp transform function to either the whole layer image
 * or strictly within the active rectangular selection.
 */
export function applyWithSelection(
  layer: EditorLayer,
  selection: Rect | null,
  fn: (img: EditorJimpImage) => EditorJimpImage | void,
): EditorJimpImage {
  const cloned = layer.image.clone();
  if (!selection || selection.w <= 0 || selection.h <= 0) {
    const out = fn(cloned);
    return out ?? cloned;
  }

  const rx = Math.max(0, Math.round(selection.x - layer.x));
  const ry = Math.max(0, Math.round(selection.y - layer.y));
  const right = Math.min(cloned.width, Math.round(selection.x + selection.w - layer.x));
  const bottom = Math.min(cloned.height, Math.round(selection.y + selection.h - layer.y));
  const rw = right - rx;
  const rh = bottom - ry;
  if (rw <= 0 || rh <= 0) return cloned;

  const sub = cloned.clone().crop({ x: rx, y: ry, w: rw, h: rh });
  const processed = fn(sub) ?? sub;
  cloned.blit({ src: processed, x: rx, y: ry });
  return cloned;
}

/**
 * Apply GIMP-style color adjustments using Jimp plugins.
 */
export function applyColorAdjustments(img: EditorJimpImage, adj: ColorAdjustments): EditorJimpImage {
  if (adj.brightness !== 0) {
    img.brightness(adj.brightness / 100);
  }
  if (adj.contrast !== 0) {
    img.contrast(adj.contrast / 100);
  }
  if (adj.exposure !== 0) {
    img.exposure(adj.exposure / 100);
  }
  if (adj.vibrance !== 0) {
    img.vibrance(adj.vibrance / 100);
  }

  const actions: Array<{ apply: any; params: any }> = [];
  if (adj.hue !== 0) {
    actions.push({ apply: "hue", params: [adj.hue] });
  }
  if (adj.saturation > 0) {
    actions.push({ apply: "saturate", params: [adj.saturation] });
  } else if (adj.saturation < 0) {
    actions.push({ apply: "desaturate", params: [Math.abs(adj.saturation)] });
  }
  if (adj.red !== 0) {
    actions.push({ apply: "red", params: [Math.round((adj.red / 100) * 255)] });
  }
  if (adj.green !== 0) {
    actions.push({ apply: "green", params: [Math.round((adj.green / 100) * 255)] });
  }
  if (adj.blue !== 0) {
    actions.push({ apply: "blue", params: [Math.round((adj.blue / 100) * 255)] });
  }
  if (actions.length > 0) {
    img.color(actions);
  }
  return img;
}

const CONVOLUTION_KERNELS: Record<ConvolutionPreset, { kernel: number[][]; divisor?: number; bias?: number }> = {
  emboss: {
    kernel: [
      [-2, -1, 0],
      [-1, 1, 1],
      [0, 1, 2],
    ],
  },
  edge: {
    kernel: [
      [-1, -1, -1],
      [-1, 8, -1],
      [-1, -1, -1],
    ],
  },
  sharpen: {
    kernel: [
      [0, -1, 0],
      [-1, 5, -1],
      [0, -1, 0],
    ],
  },
  ridge: {
    kernel: [
      [-1, -1, -1],
      [-1, 9, -1],
      [-1, -1, -1],
    ],
  },
  blur3x3: {
    kernel: [
      [1, 2, 1],
      [2, 4, 2],
      [1, 2, 1],
    ],
    divisor: 16,
  },
};

/**
 * Apply GIMP-style filters & effects using Jimp plugins.
 */
export function applyFilterEffect(img: EditorJimpImage, fp: FilterParams): EditorJimpImage {
  switch (fp.kind) {
    case "blur":
      img.blur(Math.max(1, Math.round(fp.radius)));
      break;
    case "gaussian":
      img.gaussian(Math.max(0.5, fp.radius));
      break;
    case "sharpen":
      img.sharpen({
        amount: Math.max(0.1, fp.amount),
        radius: Math.max(0.5, fp.radius),
        threshold: Math.max(0, Math.min(255, fp.threshold)),
      });
      break;
    case "median":
      img.median(Math.max(1, Math.min(12, Math.round(fp.radius))));
      break;
    case "bilateral":
      img.bilateral({
        radius: Math.max(1, Math.min(8, Math.round(fp.radius))),
        tolerance: Math.max(5, Math.min(150, fp.tolerance)),
      });
      break;
    case "pixelate":
      img.pixelate(Math.max(2, Math.round(fp.radius)));
      break;
    case "grain":
      img.grain({ amount: Math.max(1, Math.min(100, fp.amount)) });
      break;
    case "fisheye":
      img.fisheye({ radius: Math.max(1.1, Math.min(4, fp.amount)) });
      break;
    case "threshold":
      img.threshold({ max: Math.max(0, Math.min(255, fp.threshold)) });
      break;
    case "posterize":
      img.posterize(Math.max(2, Math.min(32, Math.round(fp.levels))));
      break;
    case "quantize":
      img.quantize({ colors: Math.max(2, Math.min(64, Math.round(fp.levels))) });
      break;
    case "dither":
      img.dither();
      break;
    case "morphology": {
      const r = Math.max(1, Math.min(8, Math.round(fp.radius)));
      if (fp.morphOp === "erode") img.erode({ radius: r });
      else if (fp.morphOp === "dilate") img.dilate({ radius: r });
      else if (fp.morphOp === "open") img.open({ radius: r });
      else img.close({ radius: r });
      break;
    }
    case "convolute": {
      const preset = CONVOLUTION_KERNELS[fp.convPreset];
      img.convolute({
        kernel: preset.kernel,
        divisor: preset.divisor,
        bias: preset.bias,
        preserveAlpha: true,
      });
      break;
    }
    case "roundCorners":
      img.roundCorners({ radius: Math.max(1, Math.round(fp.radius)) });
      break;
    case "border":
      img.border({
        width: Math.max(1, Math.round(fp.radius)),
        color: fp.color,
      });
      break;
    case "boxShadow": {
      const c = hexToRgbaColor(fp.color, 65);
      img.boxShadow({
        x: fp.offsetX,
        y: fp.offsetY,
        blur: Math.max(0, Math.round(fp.radius)),
        color: rgbaToInt(c.r, c.g, c.b, c.a),
      });
      break;
    }
    case "circle":
      img.circle();
      break;
  }
  return img;
}

/**
 * Resize the entire document and scale all layers proportionally using Jimp resize.
 */
export function resizeDocument(
  oldW: number,
  oldH: number,
  newW: number,
  newH: number,
  strategy: ResizeStrategy,
  layers: EditorLayer[],
): EditorLayer[] {
  const sx = newW / Math.max(1, oldW);
  const sy = newH / Math.max(1, oldH);
  return layers.map((layer) => {
    const lw = Math.max(1, Math.round(layer.image.width * sx));
    const lh = Math.max(1, Math.round(layer.image.height * sy));
    const resized = layer.image.clone().resize({ w: lw, h: lh, mode: strategy });
    return {
      ...layer,
      x: Math.round(layer.x * sx),
      y: Math.round(layer.y * sy),
      image: resized,
    };
  });
}

/**
 * Resize canvas bounds without scaling layers, shifting layers based on anchor.
 */
export function resizeCanvasBounds(
  oldW: number,
  oldH: number,
  newW: number,
  newH: number,
  anchor: CanvasAnchor,
  layers: EditorLayer[],
): EditorLayer[] {
  const dw = newW - oldW;
  const dh = newH - oldH;
  const dx = anchor.endsWith("l") ? 0 : anchor.endsWith("r") ? dw : Math.round(dw / 2);
  const dy = anchor.startsWith("t") ? 0 : anchor.startsWith("b") ? dh : Math.round(dh / 2);
  return layers.map((l) => ({
    ...l,
    x: l.x + dx,
    y: l.y + dy,
  }));
}

/**
 * Crop document to rect, adjusting every layer's position & clipping to crop bounds.
 */
export function cropDocument(rect: Rect, layers: EditorLayer[]): EditorLayer[] {
  return layers.map((layer) => {
    // Render layer into crop-sized transparent bitmap at shifted offset
    const cropped = createBlankImage(rect.w, rect.h, 0x00000000);
    cropped.composite(layer.image, Math.round(layer.x - rect.x), Math.round(layer.y - rect.y));
    return {
      ...layer,
      x: 0,
      y: 0,
      image: cropped,
    };
  });
}

/**
 * Compute RGB & Luminance histogram (64 bins) directly from Jimp bitmap data.
 */
export function computeHistogram(image: EditorJimpImage): HistogramData {
  const bins = 64;
  const r = new Array<number>(bins).fill(0);
  const g = new Array<number>(bins).fill(0);
  const b = new Array<number>(bins).fill(0);
  const luma = new Array<number>(bins).fill(0);

  const { data, width, height } = image.bitmap;
  const totalPixels = width * height;
  // Subsample very large images for instant histogram updates
  const step = totalPixels > 262144 ? Math.ceil(totalPixels / 262144) : 1;

  for (let p = 0; p < totalPixels; p += step) {
    const idx = p * 4;
    if (data[idx + 3]! === 0) continue;
    const rv = data[idx]!;
    const gv = data[idx + 1]!;
    const bv = data[idx + 2]!;
    const lv = Math.round(0.299 * rv + 0.587 * gv + 0.114 * bv);
    r[rv >> 2]! += 1;
    g[gv >> 2]! += 1;
    b[bv >> 2]! += 1;
    luma[lv >> 2]! += 1;
  }

  let maxVal = 1;
  for (let i = 0; i < bins; i++) {
    if (r[i]! > maxVal) maxVal = r[i]!;
    if (g[i]! > maxVal) maxVal = g[i]!;
    if (b[i]! > maxVal) maxVal = b[i]!;
    if (luma[i]! > maxVal) maxVal = luma[i]!;
  }

  return { r, g, b, luma, maxVal };
}

/**
 * Extract dominant colors from composited image via Jimp's palette() plugin.
 */
export function extractPaletteHexes(image: EditorJimpImage, count = 8): string[] {
  try {
    // Downscale a copy if large so palette extraction is instant
    const sample =
      image.width > 256 || image.height > 256
        ? image.clone().scaleToFit({ w: 256, h: 256 })
        : image;
    const colors = sample.palette(count);
    return colors.map((c) => rgbaIntToHex(c.color));
  } catch {
    return [];
  }
}

/**
 * Generate a small data URL thumbnail for a layer using Jimp PNG encoding (pure JS)
 * or direct bitmap to ImageData (fast for live layer list).
 */
export function renderJimpToCanvas(image: EditorJimpImage, canvas: HTMLCanvasElement): void {
  if (canvas.width !== image.width) canvas.width = image.width;
  if (canvas.height !== image.height) canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const clamped = new Uint8ClampedArray(image.bitmap.data.length);
  clamped.set(image.bitmap.data);
  const imgData = new ImageData(clamped, image.width, image.height);
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Rasterize an editable TextLayerData into a Jimp RGBA bitmap.
 * - Uses Jimp's pure-JS `print` + `loadTTF` when a custom uploaded TTF/OTF font is selected.
 * - Uses system font glyph rasterization -> `EditorJimp.fromBitmap` for full CJK/Unicode/Emoji system fonts.
 */
export function renderTextLayerImage(
  td: TextLayerData,
  customFonts?: Map<string, VectorFont>,
): EditorJimpImage {
  const fontSize = Math.max(8, Math.min(400, Math.round(td.fontSize) || 32));
  const lineHeight = Math.max(0.8, Math.min(3, td.lineHeight || 1.25));
  const strokeW = Math.max(0, Math.min(32, td.strokeWidth || 0));
  const lines = (td.text || " ").split(/\r?\n/);
  const pad = Math.ceil(strokeW + fontSize * 0.25 + 6);

  // Path A: Custom TTF/OTF font via Jimp's pure-JS vector print plugin
  const customFont = customFonts?.get(td.fontFamily);
  if (customFont) {
    const approxCharW = fontSize * 0.65;
    const maxLineChars = Math.max(1, ...lines.map((l) => l.length));
    const estW = Math.max(32, Math.min(4096, Math.ceil(maxLineChars * approxCharW + pad * 2 + fontSize)));
    const estH = Math.max(
      32,
      Math.min(4096, Math.ceil(lines.length * fontSize * lineHeight + pad * 2 + fontSize * 0.5)),
    );
    const img = createBlankImage(estW, estH, 0x00000000);
    const alignX =
      td.align === "center"
        ? HorizontalAlign.CENTER
        : td.align === "right"
          ? HorizontalAlign.RIGHT
          : HorizontalAlign.LEFT;
    img.print({
      font: customFont,
      x: pad,
      y: pad,
      maxWidth: estW - pad * 2,
      text: { text: td.text || " ", alignmentX: alignX },
      size: fontSize,
      color: td.color,
      lineHeight,
      stroke: strokeW > 0 ? td.strokeColor : undefined,
      strokeWidth: strokeW > 0 ? strokeW : undefined,
    });
    const rect = img.autocropRect();
    if (rect.w > 0 && rect.h > 0) {
      const cropPad = Math.min(8, rect.x, rect.y);
      const cx = Math.max(0, rect.x - cropPad);
      const cy = Math.max(0, rect.y - cropPad);
      const cw = Math.min(img.width - cx, rect.w + cropPad * 2);
      const ch = Math.min(img.height - cy, rect.h + cropPad * 2);
      img.crop({ x: cx, y: cy, w: cw, h: ch });
    }
    return img;
  }

  // Path B: System / Web font glyph rasterization imported into Jimp RGBA bitmap
  const fontSpec = `${td.fontStyle} ${td.fontWeight} ${fontSize}px ${td.fontFamily}`;
  const measureCanvas = document.createElement("canvas");
  const mctx = measureCanvas.getContext("2d");
  if (!mctx) return createBlankImage(120, 48, 0x00000000);
  mctx.font = fontSpec;

  let maxLineW = 16;
  for (const line of lines) {
    const m = mctx.measureText(line || " ");
    const w = Math.ceil(m.width);
    if (w > maxLineW) maxLineW = w;
  }

  const lineStep = Math.ceil(fontSize * lineHeight);
  const w = Math.max(16, Math.min(4096, maxLineW + pad * 2));
  const h = Math.max(16, Math.min(4096, lines.length * lineStep + pad * 2));

  measureCanvas.width = w;
  measureCanvas.height = h;
  const ctx = measureCanvas.getContext("2d");
  if (!ctx) return createBlankImage(w, h, 0x00000000);

  ctx.clearRect(0, 0, w, h);
  ctx.font = fontSpec;
  ctx.textBaseline = "top";
  ctx.textAlign = td.align;
  ctx.lineJoin = "round";

  const anchorX = td.align === "center" ? w / 2 : td.align === "right" ? w - pad : pad;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const y = pad + i * lineStep;
    if (strokeW > 0) {
      ctx.strokeStyle = td.strokeColor;
      ctx.lineWidth = strokeW * 2;
      ctx.strokeText(line, anchorX, y);
    }
    ctx.fillStyle = td.color;
    ctx.fillText(line, anchorX, y);
  }

  const imgData = ctx.getImageData(0, 0, w, h);
  const rgba = new Uint8Array(imgData.data.length);
  rgba.set(imgData.data);
  return EditorJimp.fromBitmap({ width: w, height: h, data: rgba });
}
