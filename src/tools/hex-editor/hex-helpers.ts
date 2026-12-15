/**
 * Formatting, encoding, offset parsing, and sample binary helpers for Hex Editor.
 */

export type CopyFormat = "hex" | "hex-compact" | "utf8" | "base64" | "c-array";
export type OffsetRadix = "hex" | "dec";

const HEX_UPPER: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).toUpperCase().padStart(2, "0"));
const HEX_LOWER: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

export function byteToHex(b: number, uppercase = true): string {
  return uppercase ? HEX_UPPER[b & 0xff] : HEX_LOWER[b & 0xff];
}

export function byteToAscii(b: number): string {
  return b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".";
}

export function formatOffset(offset: number, radix: OffsetRadix, minHexDigits = 8): string {
  if (radix === "dec") {
    return offset.toString(10).padStart(minHexDigits, "0");
  }
  return offset.toString(16).toUpperCase().padStart(minHexDigits, "0");
}

export function getOffsetDigits(fileSize: number, radix: OffsetRadix): number {
  if (radix === "dec") {
    return Math.max(8, String(Math.max(0, fileSize)).length);
  }
  const hexLen = Math.max(0, fileSize).toString(16).length;
  return Math.max(8, Math.ceil(hexLen / 2) * 2);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let val = bytes / 1024;
  let u = 0;
  while (val >= 1024 && u < units.length - 1) {
    val /= 1024;
    u += 1;
  }
  return `${val.toFixed(val >= 100 ? 1 : 2)} ${units[u]}`;
}

export function formatBytesAs(bytes: Uint8Array, format: CopyFormat, uppercase = true): string {
  switch (format) {
    case "hex": {
      const parts = new Array<string>(bytes.byteLength);
      for (let i = 0; i < bytes.byteLength; i++) parts[i] = byteToHex(bytes[i], uppercase);
      return parts.join(" ");
    }
    case "hex-compact": {
      const parts = new Array<string>(bytes.byteLength);
      for (let i = 0; i < bytes.byteLength; i++) parts[i] = byteToHex(bytes[i], uppercase);
      return parts.join("");
    }
    case "utf8": {
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
    case "base64": {
      let binary = "";
      const step = 32768;
      for (let i = 0; i < bytes.byteLength; i += step) {
        binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.byteLength)));
      }
      return btoa(binary);
    }
    case "c-array": {
      const parts = new Array<string>(bytes.byteLength);
      for (let i = 0; i < bytes.byteLength; i++) {
        parts[i] = `0x${byteToHex(bytes[i], uppercase)}`;
      }
      const lines: string[] = [];
      for (let i = 0; i < parts.length; i += 12) {
        lines.push("  " + parts.slice(i, i + 12).join(", "));
      }
      return `const uint8_t data[${bytes.byteLength}] = {\n${lines.join(",\n")}\n};`;
    }
  }
}

/**
 * Parse a Go-To-Offset expression:
 * - Hex: "0x1A4", "1A4h", or bare hex when defaultRadix === "hex"
 * - Decimal: "420" when defaultRadix === "dec"
 * - Relative: "+16", "-0x10"
 * - Percentage: "50%"
 */
export function parseOffsetInput(
  raw: string,
  currentOffset: number,
  fileSize: number,
  defaultRadix: OffsetRadix,
): number | null {
  const s = raw.trim();
  if (!s) return null;

  if (s.endsWith("%")) {
    const pct = Number(s.slice(0, -1).trim());
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
    return Math.min(Math.max(0, Math.floor((fileSize * pct) / 100)), Math.max(0, fileSize - 1));
  }

  let sign = 0;
  let body = s;
  if (body.startsWith("+")) {
    sign = 1;
    body = body.slice(1).trim();
  } else if (body.startsWith("-")) {
    sign = -1;
    body = body.slice(1).trim();
  }

  let value: number;
  if (/^0x[0-9a-f]+$/i.test(body)) {
    value = parseInt(body.slice(2), 16);
  } else if (/^[0-9a-f]+h$/i.test(body)) {
    value = parseInt(body.slice(0, -1), 16);
  } else if (defaultRadix === "hex" && /^[0-9a-f]+$/i.test(body)) {
    value = parseInt(body, 16);
  } else if (/^\d+$/.test(body)) {
    value = parseInt(body, 10);
  } else {
    return null;
  }

  if (!Number.isSafeInteger(value) || value < 0) return null;

  const target = sign === 0 ? value : currentOffset + sign * value;
  if (fileSize === 0) return 0;
  return Math.max(0, Math.min(target, fileSize - 1));
}

export function decodeBase64ToBytes(input: string): Uint8Array | null {
  try {
    const cleaned = input.replace(/\s+/g, "");
    if (!cleaned) return new Uint8Array(0);
    const bin = atob(cleaned);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * Generates a realistic compact binary sample (a miniature PNG + metadata + IEEE-754 numbers + UTF-8)
 * so users can immediately explore Hex Editor & Data Inspector features.
 */
export function createSampleBinary(): { data: Uint8Array; fileName: string } {
  const parts: number[] = [];

  // 1) PNG magic header (8 bytes)
  parts.push(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

  // 2) Fake IHDR chunk header
  const ihdr = new Uint8Array(25);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, 13, false); // length
  ihdr.set([0x49, 0x48, 0x44, 0x52], 4); // "IHDR"
  dv.setUint32(8, 1920, false); // width
  dv.setUint32(12, 1080, false); // height
  ihdr[16] = 8; // bit depth
  ihdr[17] = 6; // RGBA
  ihdr[18] = 0;
  ihdr[19] = 0;
  ihdr[20] = 0;
  dv.setUint32(21, 0xdeadbeef, false);
  parts.push(...ihdr);

  // Pad to 48 bytes
  while (parts.length < 48) parts.push(0x00);

  // 3) ASCII & UTF-8 banner
  const banner = new TextEncoder().encode("PWAUtil Hex Editor — VS Code style binary inspector! 🚀 你好\n");
  parts.push(...banner);

  // Pad to 128 bytes
  while (parts.length < 128) parts.push(0x00);

  // 4) Structured numeric payload (Little-Endian) for testing Data Inspector
  const nums = new Uint8Array(48);
  const ndv = new DataView(nums.buffer);
  ndv.setInt16(0, -12345, true);
  ndv.setUint16(2, 65535, true);
  ndv.setInt32(4, -20261215, true);
  ndv.setUint32(8, 0x12345678, true);
  ndv.setFloat32(12, 3.1415927, true);
  ndv.setFloat64(16, Math.E, true);
  ndv.setBigInt64(24, -987654321012345n, true);
  ndv.setBigUint64(32, 0xfedcba9876543210n, true);
  // UTF-16LE "HEX!"
  ndv.setUint16(40, 0x0048, true);
  ndv.setUint16(42, 0x0045, true);
  ndv.setUint16(44, 0x0058, true);
  ndv.setUint16(46, 0x0021, true);
  parts.push(...nums);

  // 5) Full 0x00..0xFF byte table (256 bytes)
  for (let i = 0; i < 256; i++) parts.push(i);

  return {
    data: new Uint8Array(parts),
    fileName: "sample.bin",
  };
}
