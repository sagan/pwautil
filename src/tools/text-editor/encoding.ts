import chardet from "chardet";
import iconv from "iconv-lite";
import { Buffer } from "buffer";

export type EolType = "LF" | "CRLF";

export type EncodingId =
  | "utf-8"
  | "utf-8-bom"
  | "utf-16le"
  | "utf-16be"
  | "gbk"
  | "gb18030"
  | "gb2312"
  | "big5"
  | "shift_jis"
  | "euc-jp"
  | "euc-kr"
  | "windows-1252"
  | "iso-8859-1"
  | "iso-8859-2"
  | "windows-1250"
  | "windows-1251"
  | "koi8-r"
  | "windows-1254"
  | "windows-1256"
  | "windows-874";

export interface EncodingOption {
  id: EncodingId;
  label: string;
  shortLabel: string;
  group: "unicode" | "cjk" | "other";
  iconvName?: string;
}

export const ENCODING_OPTIONS: EncodingOption[] = [
  // Unicode
  { id: "utf-8", label: "UTF-8", shortLabel: "UTF-8", group: "unicode" },
  { id: "utf-8-bom", label: "UTF-8 with BOM", shortLabel: "UTF-8-BOM", group: "unicode" },
  { id: "utf-16le", label: "UTF-16 LE", shortLabel: "UTF-16 LE", group: "unicode", iconvName: "utf16le" },
  { id: "utf-16be", label: "UTF-16 BE", shortLabel: "UTF-16 BE", group: "unicode", iconvName: "utf16be" },

  // CJK
  { id: "gbk", label: "GBK (Simplified Chinese)", shortLabel: "GBK", group: "cjk", iconvName: "gbk" },
  { id: "gb18030", label: "GB18030 (Chinese)", shortLabel: "GB18030", group: "cjk", iconvName: "gb18030" },
  { id: "gb2312", label: "GB2312 (Simplified Chinese)", shortLabel: "GB2312", group: "cjk", iconvName: "gb2312" },
  { id: "big5", label: "Big5 (Traditional Chinese)", shortLabel: "Big5", group: "cjk", iconvName: "big5" },
  { id: "shift_jis", label: "Shift_JIS (Japanese)", shortLabel: "Shift_JIS", group: "cjk", iconvName: "shift_jis" },
  { id: "euc-jp", label: "EUC-JP (Japanese)", shortLabel: "EUC-JP", group: "cjk", iconvName: "euc-jp" },
  { id: "euc-kr", label: "EUC-KR (Korean)", shortLabel: "EUC-KR", group: "cjk", iconvName: "euc-kr" },

  // Western / Cyrillic / Other
  { id: "windows-1252", label: "Windows-1252 (ANSI)", shortLabel: "Windows-1252", group: "other", iconvName: "win1252" },
  { id: "iso-8859-1", label: "ISO-8859-1 (Latin-1)", shortLabel: "ISO-8859-1", group: "other", iconvName: "iso-8859-1" },
  { id: "iso-8859-2", label: "ISO-8859-2 (Central European)", shortLabel: "ISO-8859-2", group: "other", iconvName: "iso-8859-2" },
  { id: "windows-1250", label: "Windows-1250 (Central European)", shortLabel: "Windows-1250", group: "other", iconvName: "win1250" },
  { id: "windows-1251", label: "Windows-1251 (Cyrillic)", shortLabel: "Windows-1251", group: "other", iconvName: "win1251" },
  { id: "koi8-r", label: "KOI8-R (Cyrillic)", shortLabel: "KOI8-R", group: "other", iconvName: "koi8-r" },
  { id: "windows-1254", label: "Windows-1254 (Turkish)", shortLabel: "Windows-1254", group: "other", iconvName: "win1254" },
  { id: "windows-1256", label: "Windows-1256 (Arabic)", shortLabel: "Windows-1256", group: "other", iconvName: "win1256" },
  { id: "windows-874", label: "Windows-874 (Thai)", shortLabel: "Windows-874", group: "other", iconvName: "win874" },
];

const ENCODING_MAP = new Map<EncodingId, EncodingOption>(
  ENCODING_OPTIONS.map((opt) => [opt.id, opt]),
);

export function getEncodingOption(id: EncodingId): EncodingOption {
  return ENCODING_MAP.get(id) ?? ENCODING_OPTIONS[0];
}

export interface DetectionResult {
  encoding: EncodingId;
  detectedRaw: string;
  confidence: number;
  hasBom: boolean;
}

const CHARDET_SAMPLE_LIMIT = 128 * 1024;

function isPureAscii(bytes: Uint8Array): boolean {
  const len = Math.min(bytes.length, CHARDET_SAMPLE_LIMIT);
  for (let i = 0; i < len; i++) {
    if (bytes[i] > 0x7f) return false;
  }
  return true;
}

function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    const sample = bytes.length > CHARDET_SAMPLE_LIMIT ? bytes.subarray(0, CHARDET_SAMPLE_LIMIT) : bytes;
    // Trim up to 3 trailing bytes if we sliced in the middle of a multi-byte sequence
    let end = sample.length;
    if (bytes.length > CHARDET_SAMPLE_LIMIT) {
      let back = 0;
      while (back < 4 && end > 0 && (sample[end - 1] & 0xc0) === 0x80) {
        end--;
        back++;
      }
      if (end > 0 && (sample[end - 1] & 0xc0) === 0xc0) {
        end--;
      }
    }
    const decoder = new TextDecoder("utf-8", { fatal: true });
    decoder.decode(sample.subarray(0, end));
    return true;
  } catch {
    return false;
  }
}

function mapChardetName(rawName: string): EncodingId {
  const norm = rawName.trim().toLowerCase().replace(/[_\s]+/g, "-");
  switch (norm) {
    case "utf-8":
    case "utf8":
    case "ascii":
      return "utf-8";
    case "utf-16le":
    case "utf16le":
      return "utf-16le";
    case "utf-16be":
    case "utf16be":
      return "utf-16be";
    case "gb18030":
      return "gb18030";
    case "gbk":
      return "gbk";
    case "gb2312":
      return "gb2312";
    case "big5":
      return "big5";
    case "shift-jis":
    case "shiftjis":
    case "sjis":
      return "shift_jis";
    case "euc-jp":
      return "euc-jp";
    case "euc-kr":
      return "euc-kr";
    case "windows-1252":
      return "windows-1252";
    case "iso-8859-1":
      return "iso-8859-1";
    case "iso-8859-2":
      return "iso-8859-2";
    case "windows-1250":
      return "windows-1250";
    case "windows-1251":
      return "windows-1251";
    case "koi8-r":
      return "koi8-r";
    case "windows-1254":
      return "windows-1254";
    case "windows-1256":
      return "windows-1256";
    case "windows-874":
    case "tis-620":
      return "windows-874";
    default:
      return "utf-8";
  }
}

/**
 * Detect the character encoding of a byte array using BOM checks + chardet.
 */
export function detectEncoding(bytes: Uint8Array): DetectionResult {
  if (bytes.length === 0) {
    return { encoding: "utf-8", detectedRaw: "UTF-8", confidence: 100, hasBom: false };
  }

  // 1. Check BOM markers first
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: "utf-8-bom", detectedRaw: "UTF-8 (BOM)", confidence: 100, hasBom: true };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { encoding: "utf-16le", detectedRaw: "UTF-16LE (BOM)", confidence: 100, hasBom: true };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { encoding: "utf-16be", detectedRaw: "UTF-16BE (BOM)", confidence: 100, hasBom: true };
  }

  // 2. Pure ASCII defaults to UTF-8 without BOM
  if (isPureAscii(bytes)) {
    return { encoding: "utf-8", detectedRaw: "ASCII / UTF-8", confidence: 100, hasBom: false };
  }

  // 3. Run chardet on a sample slice
  const sample = bytes.length > CHARDET_SAMPLE_LIMIT ? bytes.subarray(0, CHARDET_SAMPLE_LIMIT) : bytes;
  const matches = chardet.analyse(sample);
  const top = matches[0];

  if (top) {
    const mapped = mapChardetName(top.name);
    // If chardet guesses a single-byte western encoding with low confidence on valid UTF-8, prefer UTF-8
    if (mapped !== "utf-8" && top.confidence < 60 && isValidUtf8(bytes)) {
      return { encoding: "utf-8", detectedRaw: "UTF-8", confidence: 90, hasBom: false };
    }
    return {
      encoding: mapped,
      detectedRaw: top.name,
      confidence: Math.round(top.confidence),
      hasBom: false,
    };
  }

  // 4. Fallback
  if (isValidUtf8(bytes)) {
    return { encoding: "utf-8", detectedRaw: "UTF-8", confidence: 80, hasBom: false };
  }
  return { encoding: "windows-1252", detectedRaw: "Windows-1252", confidence: 50, hasBom: false };
}

/**
 * Decode raw file bytes into a JavaScript string using the specified encoding.
 * Uses native TextDecoder for UTF-8 and iconv-lite for non-UTF-8 encodings.
 */
export function decodeBytes(bytes: Uint8Array, encoding: EncodingId): string {
  if (bytes.length === 0) return "";

  if (encoding === "utf-8") {
    return new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(bytes);
  }

  if (encoding === "utf-8-bom") {
    const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    const slice = hasBom ? bytes.subarray(3) : bytes;
    return new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(slice);
  }

  const opt = getEncodingOption(encoding);
  const iconvName = opt.iconvName ?? encoding;
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return iconv.decode(buf, iconvName);
}

/**
 * Encode a JavaScript string (internal LF newlines) to raw bytes using the selected
 * encoding and target line ending (\n or \r\n).
 * Uses native TextEncoder for UTF-8 and iconv-lite for non-UTF-8 encodings.
 */
export function encodeText(text: string, encoding: EncodingId, eol: EolType): Uint8Array {
  const normalizedLf = normalizeToLf(text);
  const outputText = eol === "CRLF" ? normalizedLf.replace(/\n/g, "\r\n") : normalizedLf;

  if (encoding === "utf-8") {
    return new TextEncoder().encode(outputText);
  }

  if (encoding === "utf-8-bom") {
    const body = new TextEncoder().encode(outputText);
    const out = new Uint8Array(3 + body.length);
    out[0] = 0xef;
    out[1] = 0xbb;
    out[2] = 0xbf;
    out.set(body, 3);
    return out;
  }

  const opt = getEncodingOption(encoding);
  const iconvName = opt.iconvName ?? encoding;
  const addBOM = encoding === "utf-16le" || encoding === "utf-16be";
  const buf = iconv.encode(outputText, iconvName, { addBOM });
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * Detect predominant line ending style (\n vs \r\n) from decoded text.
 */
export function detectEol(text: string): EolType {
  let crlfCount = 0;
  let lfCount = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 0x0d /* \r */) {
      if (i + 1 < text.length && text.charCodeAt(i + 1) === 0x0a /* \n */) {
        crlfCount++;
        i++;
      }
    } else if (ch === 0x0a /* \n */) {
      lfCount++;
    }
  }
  return crlfCount > 0 && crlfCount >= lfCount ? "CRLF" : "LF";
}

/**
 * Normalize all line endings to \n for in-memory textarea editing.
 */
export function normalizeToLf(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}
