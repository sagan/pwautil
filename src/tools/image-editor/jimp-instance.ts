import { createJimp, BlendMode } from "@jimp/core";
import {
  defaultFormats,
  defaultPlugins,
  ResizeStrategy,
  intToRGBA,
  rgbaToInt,
  cssColorToHex,
} from "jimp";
import webp from "@jimp/wasm-webp";
import avif from "@jimp/wasm-avif";
import jxl from "@jimp/wasm-jxl";
import svg from "@jimp/wasm-svg";
import jpeg2000 from "@jimp/wasm-jpeg2000";

export { BlendMode, ResizeStrategy, intToRGBA, rgbaToInt, cssColorToHex };

/**
 * Unified pure-JS + WASM Jimp instance supporting all common image formats:
 * - Pure JS: PNG, JPEG, BMP, GIF, TIFF, ICO
 * - WASM extensions: WebP, AVIF, JPEG XL (JXL), JPEG 2000 (JP2), SVG (read)
 */
export const EditorJimp = createJimp({
  formats: [...defaultFormats, webp, avif, jxl, svg, jpeg2000],
  plugins: defaultPlugins,
});

export type EditorJimpImage = InstanceType<typeof EditorJimp>;

export type ExportMime =
  | "image/png"
  | "image/jpeg"
  | "image/webp"
  | "image/avif"
  | "image/jxl"
  | "image/jp2"
  | "image/bmp"
  | "image/gif"
  | "image/tiff"
  | "image/x-icon";

export interface ExportFormatInfo {
  mime: ExportMime;
  label: string;
  ext: string;
  wasm: boolean;
  supportsQuality: boolean;
  supportsAlpha: boolean;
  supportsLossless?: boolean;
}

export const EXPORT_FORMATS: ExportFormatInfo[] = [
  { mime: "image/png", label: "PNG", ext: "png", wasm: false, supportsQuality: false, supportsAlpha: true },
  { mime: "image/jpeg", label: "JPEG", ext: "jpg", wasm: false, supportsQuality: true, supportsAlpha: false },
  {
    mime: "image/webp",
    label: "WebP (WASM)",
    ext: "webp",
    wasm: true,
    supportsQuality: true,
    supportsAlpha: true,
    supportsLossless: true,
  },
  {
    mime: "image/avif",
    label: "AVIF (WASM)",
    ext: "avif",
    wasm: true,
    supportsQuality: true,
    supportsAlpha: true,
    supportsLossless: true,
  },
  {
    mime: "image/jxl",
    label: "JPEG XL (WASM)",
    ext: "jxl",
    wasm: true,
    supportsQuality: true,
    supportsAlpha: true,
    supportsLossless: true,
  },
  {
    mime: "image/jp2",
    label: "JPEG 2000 (WASM)",
    ext: "jp2",
    wasm: true,
    supportsQuality: false,
    supportsAlpha: true,
  },
  { mime: "image/gif", label: "GIF", ext: "gif", wasm: false, supportsQuality: false, supportsAlpha: true },
  { mime: "image/bmp", label: "BMP", ext: "bmp", wasm: false, supportsQuality: false, supportsAlpha: false },
  { mime: "image/tiff", label: "TIFF", ext: "tiff", wasm: false, supportsQuality: false, supportsAlpha: true },
  { mime: "image/x-icon", label: "ICO", ext: "ico", wasm: false, supportsQuality: false, supportsAlpha: true },
];

export const ACCEPTED_IMPORT_EXTENSIONS =
  ".pwimg,.png,.jpg,.jpeg,.webp,.avif,.jxl,.jp2,.j2k,.gif,.bmp,.tif,.tiff,.ico,.svg,image/*";

export const BLEND_MODES: { value: BlendMode; labelKey: string }[] = [
  { value: BlendMode.SRC_OVER, labelKey: "ie.blend.srcOver" },
  { value: BlendMode.MULTIPLY, labelKey: "ie.blend.multiply" },
  { value: BlendMode.SCREEN, labelKey: "ie.blend.screen" },
  { value: BlendMode.OVERLAY, labelKey: "ie.blend.overlay" },
  { value: BlendMode.DARKEN, labelKey: "ie.blend.darken" },
  { value: BlendMode.LIGHTEN, labelKey: "ie.blend.lighten" },
  { value: BlendMode.ADD, labelKey: "ie.blend.add" },
  { value: BlendMode.HARD_LIGHT, labelKey: "ie.blend.hardLight" },
  { value: BlendMode.SOFT_LIGHT, labelKey: "ie.blend.softLight" },
  { value: BlendMode.COLOR_DODGE, labelKey: "ie.blend.colorDodge" },
  { value: BlendMode.COLOR_BURN, labelKey: "ie.blend.colorBurn" },
  { value: BlendMode.DIFFERENCE, labelKey: "ie.blend.difference" },
  { value: BlendMode.EXCLUSION, labelKey: "ie.blend.exclusion" },
  { value: BlendMode.HUE, labelKey: "ie.blend.hue" },
  { value: BlendMode.SATURATION, labelKey: "ie.blend.saturation" },
  { value: BlendMode.COLOR, labelKey: "ie.blend.color" },
  { value: BlendMode.LUMINOSITY, labelKey: "ie.blend.luminosity" },
  { value: BlendMode.DST_OVER, labelKey: "ie.blend.dstOver" },
];

export function createBlankImage(width: number, height: number, color: number | string = 0x00000000): EditorJimpImage {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  return new EditorJimp({ width: w, height: h, color });
}

export function cloneImageFromRaw(width: number, height: number, data: Uint8Array): EditorJimpImage {
  const copy = new Uint8Array(data.length);
  copy.set(data);
  return EditorJimp.fromBitmap({ width, height, data: copy });
}

export async function readImageFromFile(file: File, svgScale = 2): Promise<EditorJimpImage> {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  const isSvgFile =
    file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg");

  if (isSvgFile) {
    return EditorJimp.read(bytes, {
      "image/svg+xml": { scale: svgScale },
    });
  }
  return EditorJimp.read(bytes);
}

export interface ExportOptions {
  quality: number; // 1..100
  lossless?: boolean;
  bgColor?: string; // used to flatten alpha for non-alpha formats like JPEG/BMP
}

export async function exportJimpImage(
  image: EditorJimpImage,
  mime: ExportMime,
  options: ExportOptions,
): Promise<Blob> {
  const info = EXPORT_FORMATS.find((f) => f.mime === mime);
  let target = image;

  // Flatten transparent background for formats without alpha
  if (info && !info.supportsAlpha && options.bgColor) {
    const bg = createBlankImage(image.width, image.height, options.bgColor);
    bg.composite(image, 0, 0);
    target = bg;
  }

  // ICO requires max 256x256
  if (mime === "image/x-icon" && (target.width > 256 || target.height > 256)) {
    target = target.clone().scaleToFit({ w: 256, h: 256 });
  }

  let buf: Uint8Array;
  switch (mime) {
    case "image/jpeg":
      buf = await target.getBuffer("image/jpeg", { quality: Math.max(1, Math.min(100, options.quality)) });
      break;
    case "image/webp":
      buf = await target.getBuffer("image/webp", {
        quality: Math.max(0, Math.min(100, options.quality)),
        lossless: options.lossless ? 1 : 0,
      });
      break;
    case "image/avif":
      buf = await target.getBuffer("image/avif", {
        quality: Math.max(0, Math.min(100, options.quality)),
        lossless: Boolean(options.lossless),
      });
      break;
    case "image/jxl":
      buf = await target.getBuffer("image/jxl", {
        quality: Math.max(0, Math.min(100, options.quality)),
        lossless: Boolean(options.lossless),
      });
      break;
    case "image/jp2":
      buf = await target.getBuffer("image/jp2");
      break;
    case "image/png":
      buf = await target.getBuffer("image/png");
      break;
    case "image/gif":
      buf = await target.getBuffer("image/gif");
      break;
    case "image/bmp":
      buf = await target.getBuffer("image/bmp");
      break;
    case "image/tiff":
      buf = await target.getBuffer("image/tiff");
      break;
    case "image/x-icon":
      buf = await target.getBuffer("image/x-icon");
      break;
  }

  const outBytes = new Uint8Array(buf.byteLength);
  outBytes.set(buf);
  return new Blob([outBytes], { type: mime });
}

export function hexToRgbaColor(hex: string, alphaPct = 100): { r: number; g: number; b: number; a: number } {
  const num = cssColorToHex(hex);
  const { r, g, b } = intToRGBA(num);
  return { r, g, b, a: Math.round((Math.max(0, Math.min(100, alphaPct)) / 100) * 255) };
}

export function rgbaIntToHex(colorInt: number): string {
  const { r, g, b } = intToRGBA(colorInt);
  return (
    "#" +
    r.toString(16).padStart(2, "0") +
    g.toString(16).padStart(2, "0") +
    b.toString(16).padStart(2, "0")
  );
}
