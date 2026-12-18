export type BencodeValue =
  | number
  | bigint
  | Uint8Array
  | BencodeValue[]
  | BencodeRawDict
  | BencodeDict;

export interface BencodeDict {
  /** Preserves insertion order; keys are UTF-8 decoded strings, rawKeys preserves exact bytes if needed */
  [key: string]: BencodeValue;
}

/**
 * Raw byte-level dictionary entry used when keys may be arbitrary binary
 * (e.g. BEP 52 `piece layers` where keys are 32-byte raw SHA-256 pieces roots).
 */
export class BencodeRawDict {
  readonly entries: Array<{ key: Uint8Array; value: BencodeValue }> = [];

  constructor(entries?: Array<{ key: Uint8Array; value: BencodeValue }>) {
    if (entries) {
      this.entries = entries;
    }
  }

  get(key: string | Uint8Array): BencodeValue | undefined {
    const target = typeof key === "string" ? textEncoder.encode(key) : key;
    for (const entry of this.entries) {
      if (bytesEqual(entry.key, target)) {
        return entry.value;
      }
    }
    return undefined;
  }

  has(key: string | Uint8Array): boolean {
    return this.get(key) !== undefined;
  }

  set(key: string | Uint8Array, value: BencodeValue): this {
    const target = typeof key === "string" ? textEncoder.encode(key) : key;
    for (const entry of this.entries) {
      if (bytesEqual(entry.key, target)) {
        entry.value = value;
        return this;
      }
    }
    this.entries.push({ key: target, value });
    return this;
  }
}

export interface DecodeResult {
  value: BencodeValue;
  /** Exact raw byte slice of the top-level `info` dictionary, if present */
  infoRawBytes?: Uint8Array;
  /** Byte offset where parsing finished */
  bytesRead: number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

export function decodeUtf8(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

export function encodeUtf8(str: string): Uint8Array {
  return textEncoder.encode(str);
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/\s+/g, "");
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("Invalid hex string");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function bytesToBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

/**
 * Decode a Bencode buffer, preserving raw Uint8Array values and capturing
 * the exact byte slice of the top-level `info` dictionary for lossless InfoHash calculation.
 */
export function decodeBencode(data: Uint8Array): DecodeResult {
  let pos = 0;
  let infoRawBytes: Uint8Array | undefined;

  function parseByteString(): Uint8Array {
    const start = pos;
    while (pos < data.length && data[pos] !== 0x3a /* ':' */) {
      const ch = data[pos];
      if (ch < 0x30 || ch > 0x39) {
        throw new Error(`Invalid byte string length at offset ${pos}`);
      }
      pos++;
    }
    if (pos >= data.length || pos === start) {
      throw new Error(`Unexpected end of input while reading string length at offset ${start}`);
    }
    const lenStr = textDecoder.decode(data.subarray(start, pos));
    const len = Number(lenStr);
    if (!Number.isSafeInteger(len) || len < 0) {
      throw new Error(`Invalid byte string length "${lenStr}" at offset ${start}`);
    }
    pos++; // skip ':'
    if (pos + len > data.length) {
      throw new Error(`Byte string length ${len} exceeds buffer at offset ${pos}`);
    }
    const slice = data.subarray(pos, pos + len);
    pos += len;
    return slice;
  }

  function parseInteger(): number | bigint {
    pos++; // skip 'i'
    const start = pos;
    while (pos < data.length && data[pos] !== 0x65 /* 'e' */) {
      pos++;
    }
    if (pos >= data.length || pos === start) {
      throw new Error(`Unterminated integer at offset ${start}`);
    }
    const numStr = textDecoder.decode(data.subarray(start, pos));
    pos++; // skip 'e'
    if (!/^-?(0|[1-9]\d*)$/.test(numStr)) {
      // Some non-standard encoders emit -0 or leading zeros; allow parsing gracefully
      if (!/^-?\d+$/.test(numStr)) {
        throw new Error(`Invalid integer "${numStr}" at offset ${start}`);
      }
    }
    const big = BigInt(numStr);
    if (big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number(big);
    }
    return big;
  }

  function parseList(depth: number): BencodeValue[] {
    pos++; // skip 'l'
    const list: BencodeValue[] = [];
    while (pos < data.length && data[pos] !== 0x65 /* 'e' */) {
      list.push(parseValue(depth + 1));
    }
    if (pos >= data.length) {
      throw new Error(`Unterminated list at offset ${pos}`);
    }
    pos++; // skip 'e'
    return list;
  }

  function parseDict(depth: number): BencodeRawDict {
    pos++; // skip 'd'
    const dict = new BencodeRawDict();
    while (pos < data.length && data[pos] !== 0x65 /* 'e' */) {
      const keyBytes = parseByteString();
      const valStart = pos;
      const value = parseValue(depth + 1);
      const valEnd = pos;
      if (depth === 0 && keyBytes.length === 4 &&
          keyBytes[0] === 0x69 && keyBytes[1] === 0x6e && keyBytes[2] === 0x66 && keyBytes[3] === 0x6f) {
        // Exact raw byte slice of top-level "info"
        infoRawBytes = data.slice(valStart, valEnd);
      }
      dict.entries.push({ key: keyBytes, value });
    }
    if (pos >= data.length) {
      throw new Error(`Unterminated dictionary at offset ${pos}`);
    }
    pos++; // skip 'e'
    return dict;
  }

  function parseValue(depth: number): BencodeValue {
    if (depth > 128) {
      throw new Error("Bencode nesting depth exceeded maximum limit");
    }
    if (pos >= data.length) {
      throw new Error(`Unexpected end of input at offset ${pos}`);
    }
    const ch = data[pos];
    if (ch === 0x69 /* 'i' */) return parseInteger();
    if (ch === 0x6c /* 'l' */) return parseList(depth);
    if (ch === 0x64 /* 'd' */) return parseDict(depth);
    if (ch >= 0x30 && ch <= 0x39) return parseByteString();
    throw new Error(`Unexpected byte 0x${ch.toString(16)} at offset ${pos}`);
  }

  if (data.length === 0) {
    throw new Error("Empty input");
  }

  const value = parseValue(0);
  return {
    value,
    infoRawBytes,
    bytesRead: pos,
  };
}

/**
 * Encode a value into canonical Bencode (with dictionary keys sorted by raw byte order).
 */
export function encodeBencode(value: BencodeValue | string): Uint8Array {
  const chunks: Uint8Array[] = [];
  let totalLen = 0;

  function push(bytes: Uint8Array) {
    chunks.push(bytes);
    totalLen += bytes.length;
  }

  function pushAscii(str: string) {
    const arr = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      arr[i] = str.charCodeAt(i);
    }
    push(arr);
  }

  function encodeVal(val: BencodeValue | string) {
    if (typeof val === "number") {
      if (!Number.isFinite(val)) {
        throw new Error(`Cannot bencode non-finite number: ${val}`);
      }
      pushAscii(`i${Math.trunc(val)}e`);
      return;
    }
    if (typeof val === "bigint") {
      pushAscii(`i${val.toString()}e`);
      return;
    }
    if (typeof val === "string") {
      const bytes = textEncoder.encode(val);
      pushAscii(`${bytes.length}:`);
      push(bytes);
      return;
    }
    if (val instanceof Uint8Array) {
      pushAscii(`${val.length}:`);
      push(val);
      return;
    }
    if (Array.isArray(val)) {
      pushAscii("l");
      for (const item of val) {
        encodeVal(item);
      }
      pushAscii("e");
      return;
    }
    if (val instanceof BencodeRawDict) {
      pushAscii("d");
      const sorted = [...val.entries].sort((a, b) => compareBytes(a.key, b.key));
      for (const entry of sorted) {
        pushAscii(`${entry.key.length}:`);
        push(entry.key);
        encodeVal(entry.value);
      }
      pushAscii("e");
      return;
    }
    if (val && typeof val === "object") {
      pushAscii("d");
      const entries = Object.entries(val)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => ({ key: textEncoder.encode(k), value: v }))
        .sort((a, b) => compareBytes(a.key, b.key));
      for (const entry of entries) {
        pushAscii(`${entry.key.length}:`);
        push(entry.key);
        encodeVal(entry.value);
      }
      pushAscii("e");
      return;
    }
    throw new Error(`Unsupported bencode value type: ${typeof val}`);
  }

  encodeVal(value);

  const result = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
