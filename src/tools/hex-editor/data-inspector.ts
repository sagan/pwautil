/**
 * VS Code Hex Editor-compatible Data Inspector decoder & encoder.
 * Decodes 1..8 bytes at the cursor into Binary, Int/Uint 8/16/24/32/64,
 * Float32/Float64, UTF-8, and UTF-16, and supports editing any field back to bytes.
 */

export type InspectorFieldId =
  | "binary"
  | "int8"
  | "uint8"
  | "int16"
  | "uint16"
  | "int24"
  | "uint24"
  | "int32"
  | "uint32"
  | "int64"
  | "uint64"
  | "float32"
  | "float64"
  | "utf8"
  | "utf16";

export interface InspectorRow {
  id: InspectorFieldId;
  label: string;
  byteLength: number;
  value: string;
  available: boolean;
  editable: boolean;
}

export function inspectBytes(bytes: Uint8Array, littleEndian: boolean): InspectorRow[] {
  const len = bytes.byteLength;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const b0 = len >= 1 ? bytes[0] : 0;

  // Int24 / Uint24
  let uint24Str = "—";
  let int24Str = "—";
  if (len >= 3) {
    const u24 = littleEndian
      ? bytes[0] | (bytes[1] << 8) | (bytes[2] << 16)
      : (bytes[0] << 16) | (bytes[1] << 8) | bytes[2];
    uint24Str = String(u24 >>> 0);
    const i24 = u24 & 0x800000 ? u24 | ~0xffffff : u24;
    int24Str = String(i24);
  }

  // UTF-8 character at offset 0
  let utf8Str = "—";
  let utf8Len = 1;
  let utf8Avail = false;
  if (len >= 1) {
    const decoded = decodeFirstUtf8Char(bytes);
    if (decoded) {
      utf8Str = decoded.display;
      utf8Len = decoded.byteLength;
      utf8Avail = true;
    } else {
      utf8Str = "Invalid UTF-8";
      utf8Len = 1;
      utf8Avail = false;
    }
  }

  // UTF-16 code unit / surrogate pair at offset 0
  let utf16Str = "—";
  let utf16Len = 2;
  let utf16Avail = false;
  if (len >= 2) {
    const u1 = view.getUint16(0, littleEndian);
    if (u1 >= 0xd800 && u1 <= 0xdbff && len >= 4) {
      const u2 = view.getUint16(2, littleEndian);
      if (u2 >= 0xdc00 && u2 <= 0xdfff) {
        const cp = 0x10000 + ((u1 - 0xd800) << 10) + (u2 - 0xdc00);
        utf16Str = formatCodePoint(cp);
        utf16Len = 4;
        utf16Avail = true;
      } else {
        utf16Str = `U+${u1.toString(16).toUpperCase().padStart(4, "0")} (unpaired)`;
        utf16Len = 2;
        utf16Avail = true;
      }
    } else {
      utf16Str = formatCodePoint(u1);
      utf16Len = 2;
      utf16Avail = true;
    }
  }

  return [
    {
      id: "binary",
      label: "8 bit Binary",
      byteLength: 1,
      value: len >= 1 ? b0.toString(2).padStart(8, "0") : "—",
      available: len >= 1,
      editable: len >= 1,
    },
    {
      id: "int8",
      label: "Int8",
      byteLength: 1,
      value: len >= 1 ? String(view.getInt8(0)) : "—",
      available: len >= 1,
      editable: len >= 1,
    },
    {
      id: "uint8",
      label: "Uint8",
      byteLength: 1,
      value: len >= 1 ? String(view.getUint8(0)) : "—",
      available: len >= 1,
      editable: len >= 1,
    },
    {
      id: "int16",
      label: "Int16",
      byteLength: 2,
      value: len >= 2 ? String(view.getInt16(0, littleEndian)) : "—",
      available: len >= 2,
      editable: len >= 2,
    },
    {
      id: "uint16",
      label: "Uint16",
      byteLength: 2,
      value: len >= 2 ? String(view.getUint16(0, littleEndian)) : "—",
      available: len >= 2,
      editable: len >= 2,
    },
    {
      id: "int24",
      label: "Int24",
      byteLength: 3,
      value: int24Str,
      available: len >= 3,
      editable: len >= 3,
    },
    {
      id: "uint24",
      label: "Uint24",
      byteLength: 3,
      value: uint24Str,
      available: len >= 3,
      editable: len >= 3,
    },
    {
      id: "int32",
      label: "Int32",
      byteLength: 4,
      value: len >= 4 ? String(view.getInt32(0, littleEndian)) : "—",
      available: len >= 4,
      editable: len >= 4,
    },
    {
      id: "uint32",
      label: "Uint32",
      byteLength: 4,
      value: len >= 4 ? String(view.getUint32(0, littleEndian)) : "—",
      available: len >= 4,
      editable: len >= 4,
    },
    {
      id: "int64",
      label: "Int64",
      byteLength: 8,
      value: len >= 8 ? String(view.getBigInt64(0, littleEndian)) : "—",
      available: len >= 8,
      editable: len >= 8,
    },
    {
      id: "uint64",
      label: "Uint64",
      byteLength: 8,
      value: len >= 8 ? String(view.getBigUint64(0, littleEndian)) : "—",
      available: len >= 8,
      editable: len >= 8,
    },
    {
      id: "float32",
      label: "Float32",
      byteLength: 4,
      value: len >= 4 ? formatFloat(view.getFloat32(0, littleEndian)) : "—",
      available: len >= 4,
      editable: len >= 4,
    },
    {
      id: "float64",
      label: "Float64",
      byteLength: 8,
      value: len >= 8 ? formatFloat(view.getFloat64(0, littleEndian)) : "—",
      available: len >= 8,
      editable: len >= 8,
    },
    {
      id: "utf8",
      label: "UTF-8",
      byteLength: utf8Len,
      value: utf8Str,
      available: utf8Avail,
      editable: len >= 1,
    },
    {
      id: "utf16",
      label: "UTF-16",
      byteLength: utf16Len,
      value: utf16Str,
      available: utf16Avail,
      editable: len >= 2,
    },
  ];
}

/**
 * Encode a user-edited Data Inspector string back into bytes.
 * Returns null if the input is invalid or out of range for the type.
 */
export function encodeInspectorValue(
  id: InspectorFieldId,
  rawInput: string,
  littleEndian: boolean,
): Uint8Array | null {
  const s = rawInput.trim();
  if (!s && id !== "utf8" && id !== "utf16") return null;

  try {
    switch (id) {
      case "binary": {
        const cleaned = s.replace(/\s+/g, "");
        if (!/^[01]{1,8}$/.test(cleaned)) return null;
        return new Uint8Array([parseInt(cleaned, 2)]);
      }
      case "int8": {
        const n = parseIntStrict(s);
        if (n === null || n < -128 || n > 127) return null;
        const buf = new Uint8Array(1);
        new DataView(buf.buffer).setInt8(0, n);
        return buf;
      }
      case "uint8": {
        const n = parseIntStrict(s);
        if (n === null || n < 0 || n > 255) return null;
        return new Uint8Array([n]);
      }
      case "int16": {
        const n = parseIntStrict(s);
        if (n === null || n < -32768 || n > 32767) return null;
        const buf = new Uint8Array(2);
        new DataView(buf.buffer).setInt16(0, n, littleEndian);
        return buf;
      }
      case "uint16": {
        const n = parseIntStrict(s);
        if (n === null || n < 0 || n > 65535) return null;
        const buf = new Uint8Array(2);
        new DataView(buf.buffer).setUint16(0, n, littleEndian);
        return buf;
      }
      case "int24": {
        const n = parseIntStrict(s);
        if (n === null || n < -8388608 || n > 8388607) return null;
        const u = n < 0 ? n + 0x1000000 : n;
        return littleEndian
          ? new Uint8Array([u & 0xff, (u >> 8) & 0xff, (u >> 16) & 0xff])
          : new Uint8Array([(u >> 16) & 0xff, (u >> 8) & 0xff, u & 0xff]);
      }
      case "uint24": {
        const n = parseIntStrict(s);
        if (n === null || n < 0 || n > 16777215) return null;
        return littleEndian
          ? new Uint8Array([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff])
          : new Uint8Array([(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
      }
      case "int32": {
        const n = parseIntStrict(s);
        if (n === null || n < -2147483648 || n > 2147483647) return null;
        const buf = new Uint8Array(4);
        new DataView(buf.buffer).setInt32(0, n, littleEndian);
        return buf;
      }
      case "uint32": {
        const n = parseIntStrict(s);
        if (n === null || n < 0 || n > 4294967295) return null;
        const buf = new Uint8Array(4);
        new DataView(buf.buffer).setUint32(0, n, littleEndian);
        return buf;
      }
      case "int64": {
        const bi = BigInt(s);
        if (bi < -(1n << 63n) || bi > (1n << 63n) - 1n) return null;
        const buf = new Uint8Array(8);
        new DataView(buf.buffer).setBigInt64(0, bi, littleEndian);
        return buf;
      }
      case "uint64": {
        const bi = BigInt(s);
        if (bi < 0n || bi > (1n << 64n) - 1n) return null;
        const buf = new Uint8Array(8);
        new DataView(buf.buffer).setBigUint64(0, bi, littleEndian);
        return buf;
      }
      case "float32": {
        const n = Number(s);
        if (Number.isNaN(n) && s.toLowerCase() !== "nan") return null;
        const buf = new Uint8Array(4);
        new DataView(buf.buffer).setFloat32(0, n, littleEndian);
        return buf;
      }
      case "float64": {
        const n = Number(s);
        if (Number.isNaN(n) && s.toLowerCase() !== "nan") return null;
        const buf = new Uint8Array(8);
        new DataView(buf.buffer).setFloat64(0, n, littleEndian);
        return buf;
      }
      case "utf8": {
        if (rawInput.length === 0) return null;
        const chars = Array.from(rawInput);
        return new TextEncoder().encode(chars[0]);
      }
      case "utf16": {
        if (rawInput.length === 0) return null;
        const chars = Array.from(rawInput);
        const first = chars[0];
        const buf = new Uint8Array(first.length * 2);
        const dv = new DataView(buf.buffer);
        for (let i = 0; i < first.length; i++) {
          dv.setUint16(i * 2, first.charCodeAt(i), littleEndian);
        }
        return buf;
      }
    }
  } catch {
    return null;
  }
}

function parseIntStrict(s: string): number | null {
  if (/^[+-]?0x[0-9a-f]+$/i.test(s)) {
    const n = Number(s);
    return Number.isSafeInteger(n) ? n : null;
  }
  if (!/^[+-]?\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

function formatFloat(n: number): string {
  if (Number.isNaN(n)) return "NaN";
  if (!Number.isFinite(n)) return n > 0 ? "Infinity" : "-Infinity";
  if (Object.is(n, -0)) return "-0";
  return String(n);
}

const CONTROL_NAMES: Record<number, string> = {
  0x00: "NUL",
  0x01: "SOH",
  0x02: "STX",
  0x03: "ETX",
  0x04: "EOT",
  0x05: "ENQ",
  0x06: "ACK",
  0x07: "BEL",
  0x08: "BS",
  0x09: "TAB",
  0x0a: "LF",
  0x0b: "VT",
  0x0c: "FF",
  0x0d: "CR",
  0x0e: "SO",
  0x0f: "SI",
  0x1b: "ESC",
  0x7f: "DEL",
};

function formatCodePoint(cp: number): string {
  const hex = `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
  if (cp in CONTROL_NAMES) {
    return `${CONTROL_NAMES[cp]} (${hex})`;
  }
  if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) {
    return hex;
  }
  return `${String.fromCodePoint(cp)} (${hex})`;
}

function decodeFirstUtf8Char(bytes: Uint8Array): { display: string; byteLength: number } | null {
  const b0 = bytes[0];
  if (b0 < 0x80) {
    return { display: formatCodePoint(b0), byteLength: 1 };
  }
  let needed = 0;
  let minCp = 0;
  let cp = 0;
  if ((b0 & 0xe0) === 0xc0) {
    needed = 2;
    minCp = 0x80;
    cp = b0 & 0x1f;
  } else if ((b0 & 0xf0) === 0xe0) {
    needed = 3;
    minCp = 0x800;
    cp = b0 & 0x0f;
  } else if ((b0 & 0xf8) === 0xf0) {
    needed = 4;
    minCp = 0x10000;
    cp = b0 & 0x07;
  } else {
    return null;
  }

  if (bytes.byteLength < needed) return null;
  for (let i = 1; i < needed; i++) {
    const bi = bytes[i];
    if ((bi & 0xc0) !== 0x80) return null;
    cp = (cp << 6) | (bi & 0x3f);
  }
  if (cp < minCp || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
  return { display: formatCodePoint(cp), byteLength: needed };
}
