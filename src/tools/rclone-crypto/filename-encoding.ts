// Rclone crypt filename encodings: base32 (lowercase RFC 4648 base32hex unpadded),
// base64 (RFC 4648 RawURL unpadded), and base32768.

import { decode as decodeB32768, encode as encodeB32768 } from "base32768";
import { decodeBase64RawUrl, encodeBase64RawUrl } from "./obscure";

export type FilenameEncoding = "base32" | "base64" | "base32768";

const BASE32HEX_ALPHABET = "0123456789abcdefghijklmnopqrstuv";
const BASE32HEX_MAP = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE32HEX_ALPHABET.length; i++) {
  const ch = BASE32HEX_ALPHABET.charCodeAt(i);
  BASE32HEX_MAP[ch] = i;
  // Also accept uppercase on decode (case-insensitive)
  if (ch >= 97 && ch <= 122) {
    BASE32HEX_MAP[ch - 32] = i;
  }
}

/**
 * Encodes bytes using lowercase unpadded RFC 4648 base32hex (rclone's default `base32`).
 */
export function encodeBase32HexLower(bytes: Uint8Array): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32HEX_ALPHABET[(value >>> bits) & 31];
    }
  }
  if (bits > 0) {
    out += BASE32HEX_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

/**
 * Decodes unpadded (or padded) RFC 4648 base32hex (case-insensitive).
 */
export function decodeBase32HexLower(input: string): Uint8Array {
  const cleaned = input.replace(/=+$/g, "");
  if (cleaned.length === 0) return new Uint8Array(0);
  // Valid unpadded base32 lengths have mod 8 in {0, 2, 4, 5, 7}
  const mod = cleaned.length % 8;
  if (mod === 1 || mod === 3 || mod === 6) {
    throw new Error("Invalid Base32hex length");
  }
  const outLen = Math.floor((cleaned.length * 5) / 8);
  const out = new Uint8Array(outLen);
  let bits = 0;
  let value = 0;
  let outIdx = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const code = cleaned.charCodeAt(i);
    const digit = code < 128 ? BASE32HEX_MAP[code] : -1;
    if (digit < 0) {
      throw new Error(`Invalid Base32hex character: '${cleaned[i]}'`);
    }
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[outIdx++] = (value >>> bits) & 0xff;
    }
  }
  // Check non-zero trailing bits
  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) {
    throw new Error("Invalid Base32hex trailing bits");
  }
  return out;
}

export function encodeFilenameBytes(bytes: Uint8Array, encoding: FilenameEncoding): string {
  switch (encoding) {
    case "base32":
      return encodeBase32HexLower(bytes);
    case "base64":
      return encodeBase64RawUrl(bytes);
    case "base32768":
      return encodeB32768(bytes);
  }
}

export function decodeFilenameBytes(text: string, encoding: FilenameEncoding): Uint8Array {
  switch (encoding) {
    case "base32":
      return decodeBase32HexLower(text);
    case "base64":
      return decodeBase64RawUrl(text);
    case "base32768":
      return decodeB32768(text);
  }
}
