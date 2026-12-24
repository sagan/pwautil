export type AnimFormat = "gif" | "apng" | "webp";

export type DetectedFormat = "gif" | "apng" | "webp" | "static";

export type FitMode = "contain" | "cover" | "stretch" | "custom";

export type CropRatioKey = "free" | "canvas" | "1:1" | "4:3" | "16:9" | "3:2" | "9:16";

export type PreviewBg = "checker" | "dark" | "light";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AnimFrame {
  id: string;
  /** Full-resolution RGBA frame canvas (width === project.width, height === project.height) */
  canvas: HTMLCanvasElement;
  /** Cached data URL for filmstrip thumbnail */
  thumbUrl: string;
  /** Frame display duration in milliseconds (>= 10) */
  delayMs: number;
}

export interface DecodedAnimation {
  format: DetectedFormat;
  width: number;
  height: number;
  loopCount: number;
  frames: Array<{
    canvas: HTMLCanvasElement;
    delayMs: number;
  }>;
}

export interface FrameTransformOptions {
  crop: Rect;
  rotation: number; // 0 | 90 | 180 | 270
  flipH: boolean;
  flipV: boolean;
  fitMode: FitMode;
  scalePct: number; // used when fitMode === "custom"
  offsetX: number; // px offset from center when fitMode === "custom"
  offsetY: number;
  bgColor: string; // "transparent" or hex color
}

export interface ExportOptions {
  format: AnimFormat;
  width: number;
  height: number;
  loopCount: number; // 0 = infinite
  /** GIF max palette colors (16..256) */
  gifColors: number;
  /** GIF Floyd-Steinberg dithering */
  gifDither: boolean;
  /** WebP quality (1..100) */
  webpQuality: number;
}

export interface ExportResult {
  blob: Blob;
  format: AnimFormat;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  frameCount: number;
  durationMs: number;
}
