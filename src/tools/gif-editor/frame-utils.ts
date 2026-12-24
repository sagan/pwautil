import type { AnimFrame, FrameTransformOptions, Rect } from "./types";

let frameIdCounter = 0;

export function nextFrameId(): string {
  frameIdCounter += 1;
  return `frame-${Date.now()}-${frameIdCounter}`;
}

export function generateThumbUrl(canvas: HTMLCanvasElement, maxEdge = 160): string {
  const scale = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height, 1));
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  const thumb = document.createElement("canvas");
  thumb.width = w;
  thumb.height = h;
  const ctx = thumb.getContext("2d");
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "medium";
    ctx.drawImage(canvas, 0, 0, w, h);
  }
  return thumb.toDataURL("image/png");
}

export function createFrameFromCanvas(canvas: HTMLCanvasElement, delayMs = 100): AnimFrame {
  return {
    id: nextFrameId(),
    canvas,
    thumbUrl: generateThumbUrl(canvas),
    delayMs: Math.max(10, Math.round(delayMs)),
  };
}

export function cloneFrame(frame: AnimFrame): AnimFrame {
  const c = document.createElement("canvas");
  c.width = frame.canvas.width;
  c.height = frame.canvas.height;
  const ctx = c.getContext("2d");
  if (ctx) ctx.drawImage(frame.canvas, 0, 0);
  return {
    id: nextFrameId(),
    canvas: c,
    thumbUrl: frame.thumbUrl,
    delayMs: frame.delayMs,
  };
}

export function createBlankCanvas(width: number, height: number, bgColor: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  if (bgColor && bgColor !== "transparent") {
    const ctx = c.getContext("2d");
    if (ctx) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, c.width, c.height);
    }
  }
  return c;
}

/**
 * Apply rotation (0/90/180/270) and horizontal/vertical flip to a source canvas.
 */
export function buildOrientedCanvas(
  source: HTMLCanvasElement,
  rotation: number,
  flipH: boolean,
  flipV: boolean,
): HTMLCanvasElement {
  const normRot = ((rotation % 360) + 360) % 360;
  const swap = normRot === 90 || normRot === 270;
  const tw = swap ? source.height : source.width;
  const th = swap ? source.width : source.height;

  const out = document.createElement("canvas");
  out.width = tw;
  out.height = th;
  const ctx = out.getContext("2d")!;
  ctx.save();
  ctx.translate(tw / 2, th / 2);
  ctx.rotate((normRot * Math.PI) / 180);
  ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  ctx.restore();
  return out;
}

/**
 * Render an oriented source canvas with crop + fit/scale onto a target canvas of (targetW x targetH).
 */
export function renderTransformedFrame(
  orientedSource: HTMLCanvasElement,
  targetW: number,
  targetH: number,
  opts: FrameTransformOptions,
): HTMLCanvasElement {
  const out = createBlankCanvas(targetW, targetH, opts.bgColor);
  const ctx = out.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const sx = Math.max(0, Math.min(orientedSource.width - 1, Math.round(opts.crop.x)));
  const sy = Math.max(0, Math.min(orientedSource.height - 1, Math.round(opts.crop.y)));
  const sw = Math.max(1, Math.min(orientedSource.width - sx, Math.round(opts.crop.w)));
  const sh = Math.max(1, Math.min(orientedSource.height - sy, Math.round(opts.crop.h)));

  let dw = targetW;
  let dh = targetH;
  let dx = 0;
  let dy = 0;

  if (opts.fitMode === "contain") {
    const scale = Math.min(targetW / sw, targetH / sh);
    dw = sw * scale;
    dh = sh * scale;
    dx = (targetW - dw) / 2;
    dy = (targetH - dh) / 2;
  } else if (opts.fitMode === "cover") {
    const scale = Math.max(targetW / sw, targetH / sh);
    dw = sw * scale;
    dh = sh * scale;
    dx = (targetW - dw) / 2;
    dy = (targetH - dh) / 2;
  } else if (opts.fitMode === "stretch") {
    dw = targetW;
    dh = targetH;
    dx = 0;
    dy = 0;
  } else {
    // custom scale %
    const factor = Math.max(0.05, opts.scalePct / 100);
    dw = sw * factor;
    dh = sh * factor;
    dx = (targetW - dw) / 2 + opts.offsetX;
    dy = (targetH - dh) / 2 + opts.offsetY;
  }

  ctx.drawImage(orientedSource, sx, sy, sw, sh, dx, dy, dw, dh);
  return out;
}

export function resizeFrameCanvas(
  source: HTMLCanvasElement,
  newW: number,
  newH: number,
  mode: "stretch" | "contain" | "cover" | "crop",
  bgColor = "transparent",
): HTMLCanvasElement {
  const out = createBlankCanvas(newW, newH, bgColor);
  const ctx = out.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (mode === "crop") {
    const dx = Math.round((newW - source.width) / 2);
    const dy = Math.round((newH - source.height) / 2);
    ctx.drawImage(source, dx, dy);
    return out;
  }

  const crop: Rect = { x: 0, y: 0, w: source.width, h: source.height };
  return renderTransformedFrame(source, newW, newH, {
    crop,
    rotation: 0,
    flipH: false,
    flipV: false,
    fitMode: mode,
    scalePct: 100,
    offsetX: 0,
    offsetY: 0,
    bgColor,
  });
}

/**
 * Generates a crisp 12-frame sample animation for instant demoing.
 */
export function createSampleAnimation(): { width: number; height: number; frames: AnimFrame[] } {
  const width = 480;
  const height = 320;
  const totalFrames = 12;
  const frames: AnimFrame[] = [];

  for (let i = 0; i < totalFrames; i++) {
    const t = i / totalFrames;
    const angle = t * Math.PI * 2;
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    const ctx = c.getContext("2d")!;

    // Smooth dark gradient background
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, "#0f172a");
    grad.addColorStop(1, "#1e293b");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle grid
    ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
    ctx.lineWidth = 1;
    for (let x = 40; x < width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 40; y < height; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Orbiting rings & spheres
    const cx = width / 2;
    const cy = height / 2 - 14;
    ctx.strokeStyle = "rgba(96, 165, 250, 0.35)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 110, 44, 0, 0, Math.PI * 2);
    ctx.stroke();

    const colors = ["#38bdf8", "#a855f7", "#f472b6", "#34d399"];
    for (let k = 0; k < colors.length; k++) {
      const a = angle + (k * Math.PI * 2) / colors.length;
      const bx = cx + Math.cos(a) * 110;
      const by = cy + Math.sin(a) * 44;
      const radius = 14 + Math.sin(a) * 5;
      ctx.fillStyle = colors[k];
      ctx.beginPath();
      ctx.arc(bx, by, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center badge
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 26px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("PWAUtil GIF", cx, cy);

    // Progress bar & frame number
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.fillRect(90, height - 48, width - 180, 8);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(90, height - 48, ((width - 180) * (i + 1)) / totalFrames, 8);

    ctx.fillStyle = "rgba(226, 232, 240, 0.85)";
    ctx.font = "600 13px monospace";
    ctx.fillText(`FRAME ${String(i + 1).padStart(2, "0")} / ${totalFrames}`, cx, height - 22);

    frames.push(createFrameFromCanvas(c, 90));
  }

  return { width, height, frames };
}
