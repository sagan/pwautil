import JsBarcode from "jsbarcode";
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
  type ResultPoint,
} from "@zxing/library";

export type BarcodeFormatId =
  | "CODE128"
  | "EAN13"
  | "EAN8"
  | "UPC"
  | "CODE39"
  | "ITF14"
  | "ITF"
  | "MSI"
  | "pharmacode"
  | "codabar";

export interface BarcodeFormatMeta {
  id: BarcodeFormatId;
  label: string;
  sample: string;
  hintKey: string;
}

export const BARCODE_FORMATS: BarcodeFormatMeta[] = [
  { id: "CODE128", label: "CODE 128", sample: "PWAUTIL-2026", hintKey: "qr.bcHintCode128" },
  { id: "EAN13", label: "EAN-13", sample: "6901234567892", hintKey: "qr.bcHintEan13" },
  { id: "EAN8", label: "EAN-8", sample: "96385074", hintKey: "qr.bcHintEan8" },
  { id: "UPC", label: "UPC-A", sample: "012345678905", hintKey: "qr.bcHintUpc" },
  { id: "CODE39", label: "CODE 39", sample: "ABC-1234", hintKey: "qr.bcHintCode39" },
  { id: "ITF14", label: "ITF-14", sample: "10012345678902", hintKey: "qr.bcHintItf14" },
  { id: "ITF", label: "ITF", sample: "12345678", hintKey: "qr.bcHintItf" },
  { id: "MSI", label: "MSI", sample: "1234567", hintKey: "qr.bcHintMsi" },
  { id: "pharmacode", label: "Pharmacode", sample: "1234", hintKey: "qr.bcHintPharmacode" },
  { id: "codabar", label: "Codabar", sample: "A123456B", hintKey: "qr.bcHintCodabar" },
];

export interface BarcodeRenderOptions {
  format: BarcodeFormatId;
  width: number;
  height: number;
  margin: number;
  displayValue: boolean;
  fontSize: number;
  lineColor: string;
  background: string;
}

function buildJsBarcodeOptions(opts: BarcodeRenderOptions, onValid: (ok: boolean) => void) {
  return {
    format: opts.format,
    width: Math.min(4, Math.max(1, Number(opts.width) || 2)),
    height: Math.min(200, Math.max(30, Number(opts.height) || 100)),
    margin: Math.min(30, Math.max(0, Number(opts.margin) ?? 10)),
    displayValue: opts.displayValue,
    fontSize: Math.min(32, Math.max(10, Number(opts.fontSize) || 18)),
    lineColor: opts.lineColor || "#000000",
    background: opts.background || "#ffffff",
    valid: onValid,
  };
}

/**
 * Render a 1D barcode onto a canvas element. Throws if the input is invalid for the selected format.
 */
export function renderBarcodeToCanvas(
  canvas: HTMLCanvasElement,
  text: string,
  opts: BarcodeRenderOptions,
): void {
  let isValid = true;
  JsBarcode(
    canvas,
    text,
    buildJsBarcodeOptions(opts, (ok) => {
      isValid = ok;
    }),
  );
  if (!isValid) {
    throw new Error(`Invalid input for ${opts.format}`);
  }
}

/**
 * Render a 1D barcode to an SVG markup string.
 */
export function renderBarcodeToSvg(text: string, opts: BarcodeRenderOptions): string {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  let isValid = true;
  JsBarcode(
    svg,
    text,
    buildJsBarcodeOptions(opts, (ok) => {
      isValid = ok;
    }),
  );
  if (!isValid) {
    throw new Error(`Invalid input for ${opts.format}`);
  }
  return new XMLSerializer().serializeToString(svg);
}

const FORMAT_LABELS: Record<number, string> = {
  [BarcodeFormat.AZTEC]: "Aztec",
  [BarcodeFormat.CODABAR]: "Codabar",
  [BarcodeFormat.CODE_39]: "CODE 39",
  [BarcodeFormat.CODE_93]: "CODE 93",
  [BarcodeFormat.CODE_128]: "CODE 128",
  [BarcodeFormat.DATA_MATRIX]: "Data Matrix",
  [BarcodeFormat.EAN_8]: "EAN-8",
  [BarcodeFormat.EAN_13]: "EAN-13",
  [BarcodeFormat.ITF]: "ITF",
  [BarcodeFormat.MAXICODE]: "MaxiCode",
  [BarcodeFormat.PDF_417]: "PDF417",
  [BarcodeFormat.QR_CODE]: "QR Code",
  [BarcodeFormat.RSS_14]: "RSS-14",
  [BarcodeFormat.RSS_EXPANDED]: "RSS Expanded",
  [BarcodeFormat.UPC_A]: "UPC-A",
  [BarcodeFormat.UPC_E]: "UPC-E",
  [BarcodeFormat.MICRO_QR_CODE]: "Micro QR",
};

export function formatBarcodeFormatName(format: BarcodeFormat): string {
  return FORMAT_LABELS[format] ?? String(format);
}

const SUPPORTED_ZXING_FORMATS = [
  BarcodeFormat.QR_CODE,
  BarcodeFormat.CODE_128,
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.ITF,
  BarcodeFormat.CODABAR,
  BarcodeFormat.DATA_MATRIX,
  BarcodeFormat.AZTEC,
  BarcodeFormat.PDF_417,
  BarcodeFormat.RSS_14,
  BarcodeFormat.RSS_EXPANDED,
];

let sharedReader: MultiFormatReader | null = null;

function getReader(): MultiFormatReader {
  if (!sharedReader) {
    sharedReader = new MultiFormatReader();
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_ZXING_FORMATS);
    hints.set(DecodeHintType.TRY_HARDER, true);
    sharedReader.setHints(hints);
  }
  return sharedReader;
}

export interface ZxingDecodedResult {
  text: string;
  format: string;
  points: { x: number; y: number }[];
}

/**
 * Decode any 1D barcode or 2D code from RGBA ImageData using ZXing.
 */
export function decodeWithZxing(
  imageData: ImageData,
  width: number,
  height: number,
): ZxingDecodedResult | null {
  const len = width * height;
  const luminances = new Uint8ClampedArray(len);
  const rgba = imageData.data;
  for (let i = 0, j = 0; i < len; i++, j += 4) {
    luminances[i] = (rgba[j] + (rgba[j + 1] << 1) + rgba[j + 2]) >> 2;
  }

  const reader = getReader();
  const source = new RGBLuminanceSource(luminances, width, height);

  const tryDecode = (src: RGBLuminanceSource) => {
    const bitmap = new BinaryBitmap(new HybridBinarizer(src));
    return reader.decode(bitmap);
  };

  let result = null;
  try {
    result = tryDecode(source);
  } catch {
    // Try inverted (e.g. white barcode on dark background)
    try {
      const inverted = new Uint8ClampedArray(len);
      for (let i = 0; i < len; i++) {
        inverted[i] = 255 - luminances[i];
      }
      result = tryDecode(new RGBLuminanceSource(inverted, width, height));
    } catch {
      return null;
    }
  }

  if (!result) return null;
  const text = result.getText();
  if (!text) return null;

  const points: { x: number; y: number }[] = (result.getResultPoints() ?? []).map(
    (p: ResultPoint) => ({
      x: p.getX(),
      y: p.getY(),
    }),
  );

  return {
    text,
    format: formatBarcodeFormatName(result.getBarcodeFormat()),
    points,
  };
}
