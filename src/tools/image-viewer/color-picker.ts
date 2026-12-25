export interface PickedColor {
  r: number;
  g: number;
  b: number;
  a: number;
  hex: string;
  hexAlpha: string;
  rgb: string;
  hsl: string;
  hsv: string;
  cmyk: string;
  x: number;
  y: number;
  imageWidth: number;
  imageHeight: number;
  imageName: string;
  timestamp: number;
}

export interface StageTransform {
  rotation: number;
  flipH: boolean;
  flipV: boolean;
}

export interface SampleResult {
  color: PickedColor;
  /** 11x11 RGBA pixel grid centered on (x, y) for magnifier loupe */
  grid: Uint8ClampedArray;
  gridSize: number;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function toHexByte(n: number): string {
  return clampByte(n).toString(16).padStart(2, "0").toUpperCase();
}

export function rgbaToHex(r: number, g: number, b: number): string {
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
}

export function rgbaToHexAlpha(r: number, g: number, b: number, a: number): string {
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}${toHexByte(a)}`;
}

export function rgbaToRgbString(r: number, g: number, b: number, a: number): string {
  const cr = clampByte(r);
  const cg = clampByte(g);
  const cb = clampByte(b);
  const ca = clampByte(a);
  if (ca < 255) {
    const alpha = Number((ca / 255).toFixed(2));
    return `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
  }
  return `rgb(${cr}, ${cg}, ${cb})`;
}

export function rgbaToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = clampByte(r) / 255;
  const gn = clampByte(g) / 255;
  const bn = clampByte(b) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) {
      h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    } else if (max === gn) {
      h = ((bn - rn) / d + 2) / 6;
    } else {
      h = ((rn - gn) / d + 4) / 6;
    }
  }

  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

export function rgbaToHslString(r: number, g: number, b: number, a: number): string {
  const [h, s, l] = rgbaToHsl(r, g, b);
  const ca = clampByte(a);
  if (ca < 255) {
    const alpha = Number((ca / 255).toFixed(2));
    return `hsla(${h}, ${s}%, ${l}%, ${alpha})`;
  }
  return `hsl(${h}, ${s}%, ${l}%)`;
}

export function rgbaToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = clampByte(r) / 255;
  const gn = clampByte(g) / 255;
  const bn = clampByte(b) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  const s = max === 0 ? 0 : d / max;
  const v = max;

  if (d !== 0) {
    if (max === rn) {
      h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    } else if (max === gn) {
      h = ((bn - rn) / d + 2) / 6;
    } else {
      h = ((rn - gn) / d + 4) / 6;
    }
  }

  return [Math.round(h * 360), Math.round(s * 100), Math.round(v * 100)];
}

export function rgbaToHsvString(r: number, g: number, b: number): string {
  const [h, s, v] = rgbaToHsv(r, g, b);
  return `hsv(${h}, ${s}%, ${v}%)`;
}

export function rgbaToCmyk(r: number, g: number, b: number): [number, number, number, number] {
  const rn = clampByte(r) / 255;
  const gn = clampByte(g) / 255;
  const bn = clampByte(b) / 255;
  const k = 1 - Math.max(rn, gn, bn);
  if (k >= 1) return [0, 0, 0, 100];
  const c = (1 - rn - k) / (1 - k);
  const m = (1 - gn - k) / (1 - k);
  const y = (1 - bn - k) / (1 - k);
  return [
    Math.round(c * 100),
    Math.round(m * 100),
    Math.round(y * 100),
    Math.round(k * 100),
  ];
}

export function rgbaToCmykString(r: number, g: number, b: number): string {
  const [c, m, y, k] = rgbaToCmyk(r, g, b);
  return `cmyk(${c}%, ${m}%, ${y}%, ${k}%)`;
}

export function buildPickedColor(
  r: number,
  g: number,
  b: number,
  a: number,
  meta: { x: number; y: number; imageWidth: number; imageHeight: number; imageName: string },
): PickedColor {
  const cr = clampByte(r);
  const cg = clampByte(g);
  const cb = clampByte(b);
  const ca = clampByte(a);
  return {
    r: cr,
    g: cg,
    b: cb,
    a: ca,
    hex: rgbaToHex(cr, cg, cb),
    hexAlpha: rgbaToHexAlpha(cr, cg, cb, ca),
    rgb: rgbaToRgbString(cr, cg, cb, ca),
    hsl: rgbaToHslString(cr, cg, cb, ca),
    hsv: rgbaToHsvString(cr, cg, cb),
    cmyk: rgbaToCmykString(cr, cg, cb),
    x: meta.x,
    y: meta.y,
    imageWidth: meta.imageWidth,
    imageHeight: meta.imageHeight,
    imageName: meta.imageName,
    timestamp: Date.now(),
  };
}

/**
 * Returns whether light or dark text has better contrast on the given RGB color.
 */
export function isLightColor(r: number, g: number, b: number): boolean {
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62;
}

interface CachedCanvas {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
}

const MAX_CACHED_CANVASES = 4;
const LOUPE_GRID_SIZE = 11;

export class ImagePixelSampler {
  private cache = new Map<string, CachedCanvas>();

  private getCanvasForImage(img: HTMLImageElement): CachedCanvas | null {
    const key = img.currentSrc || img.src;
    if (!key) return null;

    const existing = this.cache.get(key);
    if (
      existing &&
      existing.width === img.naturalWidth &&
      existing.height === img.naturalHeight
    ) {
      // Touch LRU order
      this.cache.delete(key);
      this.cache.set(key, existing);
      return existing;
    }

    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (w <= 0 || h <= 0) return null;

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    try {
      ctx.drawImage(img, 0, 0, w, h);
    } catch {
      return null;
    }

    const entry: CachedCanvas = { canvas, ctx, width: w, height: h };
    this.cache.set(key, entry);

    while (this.cache.size > MAX_CACHED_CANVASES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const old = this.cache.get(oldestKey);
      if (old) {
        old.canvas.width = 0;
        old.canvas.height = 0;
      }
      this.cache.delete(oldestKey);
    }

    return entry;
  }

  /**
   * Sample the pixel color and 11x11 neighborhood grid under (clientX, clientY)
   * from any visible <img> inside containerEl.
   */
  sampleAtClientPoint(
    containerEl: HTMLElement,
    clientX: number,
    clientY: number,
    stageTransform?: StageTransform | null,
  ): SampleResult | null {
    const containerRect = containerEl.getBoundingClientRect();
    if (
      clientX < containerRect.left ||
      clientX > containerRect.right ||
      clientY < containerRect.top ||
      clientY > containerRect.bottom
    ) {
      return null;
    }

    const imgs = containerEl.querySelectorAll<HTMLImageElement>("img");
    // Iterate in reverse DOM order so topmost painted image wins if overlapping
    for (let i = imgs.length - 1; i >= 0; i--) {
      const img = imgs[i];
      if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) continue;

      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        continue;
      }

      // Normalized visual coordinates in [0, 1]
      const u = (clientX - rect.left) / rect.width;
      const v = (clientY - rect.top) / rect.height;

      // Apply inverse stage transform only for .stage-img inside ImageStage
      let imgU = u;
      let imgV = v;
      const isStageImg = img.classList.contains("stage-img");
      if (isStageImg && stageTransform) {
        const vx = u - 0.5;
        const vy = v - 0.5;
        const rot = ((stageTransform.rotation % 360) + 360) % 360;
        let x1 = vx;
        let y1 = vy;
        if (rot === 90) {
          x1 = vy;
          y1 = -vx;
        } else if (rot === 180) {
          x1 = -vx;
          y1 = -vy;
        } else if (rot === 270) {
          x1 = -vy;
          y1 = vx;
        }
        const fx = stageTransform.flipH ? -1 : 1;
        const fy = stageTransform.flipV ? -1 : 1;
        imgU = fx * x1 + 0.5;
        imgV = fy * y1 + 0.5;
      }

      const nw = img.naturalWidth;
      const nh = img.naturalHeight;
      const objectFit = getComputedStyle(img).objectFit;

      let px: number;
      let py: number;

      if (objectFit === "cover" || objectFit === "contain") {
        // clientWidth/clientHeight give the unrotated layout box dimensions
        const boxW = img.clientWidth || rect.width;
        const boxH = img.clientHeight || rect.height;
        const s =
          objectFit === "cover"
            ? Math.max(boxW / nw, boxH / nh)
            : Math.min(boxW / nw, boxH / nh);
        const offsetX = (boxW - nw * s) / 2;
        const offsetY = (boxH - nh * s) / 2;
        px = (imgU * boxW - offsetX) / s;
        py = (imgV * boxH - offsetY) / s;

        if (objectFit === "contain" && (px < 0 || px >= nw || py < 0 || py >= nh)) {
          continue;
        }
      } else {
        px = imgU * nw;
        py = imgV * nh;
      }

      const ix = Math.max(0, Math.min(nw - 1, Math.floor(px)));
      const iy = Math.max(0, Math.min(nh - 1, Math.floor(py)));

      const cached = this.getCanvasForImage(img);
      if (!cached) continue;

      const half = Math.floor(LOUPE_GRID_SIZE / 2);
      const grid = new Uint8ClampedArray(LOUPE_GRID_SIZE * LOUPE_GRID_SIZE * 4);

      // Compute clamped source region to read in a single getImageData call
      const sx = Math.max(0, ix - half);
      const sy = Math.max(0, iy - half);
      const ex = Math.min(nw, ix + half + 1);
      const ey = Math.min(nh, iy + half + 1);
      const sw = ex - sx;
      const sh = ey - sy;

      let imgData: ImageData;
      try {
        imgData = cached.ctx.getImageData(sx, sy, sw, sh);
      } catch {
        continue;
      }

      const src = imgData.data;
      for (let row = 0; row < sh; row++) {
        const dstRow = row + (sy - (iy - half));
        for (let col = 0; col < sw; col++) {
          const dstCol = col + (sx - (ix - half));
          const srcIdx = (row * sw + col) * 4;
          const dstIdx = (dstRow * LOUPE_GRID_SIZE + dstCol) * 4;
          grid[dstIdx] = src[srcIdx];
          grid[dstIdx + 1] = src[srcIdx + 1];
          grid[dstIdx + 2] = src[srcIdx + 2];
          grid[dstIdx + 3] = src[srcIdx + 3];
        }
      }

      const centerIdx = (half * LOUPE_GRID_SIZE + half) * 4;
      const color = buildPickedColor(
        grid[centerIdx],
        grid[centerIdx + 1],
        grid[centerIdx + 2],
        grid[centerIdx + 3],
        {
          x: ix,
          y: iy,
          imageWidth: nw,
          imageHeight: nh,
          imageName: img.alt || "",
        },
      );

      return {
        color,
        grid,
        gridSize: LOUPE_GRID_SIZE,
      };
    }

    return null;
  }

  clear() {
    for (const entry of this.cache.values()) {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    }
    this.cache.clear();
  }
}
