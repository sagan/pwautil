export type EncodingId =
  | "base64"
  | "base32"
  | "base16"
  | "base2"
  | "base36"
  | "base45"
  | "base58"
  | "base62"
  | "base85"
  | "base91"
  | "base122"
  | "uuencode"
  | "xxencode"
  | "quoted-printable";

export type EncodingGroup = "power2" | "alphanumeric" | "high-density" | "utf8" | "classic";

export interface EncodingVariant {
  id: string;
  labelKey: string;
  defaultPadding?: boolean;
}

export interface EncodingOptions {
  variant?: string;
  padding?: boolean;
  wrapDelimiters?: boolean; // Ascii85 <~ ... ~> or UU/XX begin/end
}

export interface EncodingSpec {
  id: EncodingId;
  name: string;
  shortName: string;
  group: EncodingGroup;
  radix: number | string;
  efficiency: string; // theoretical efficiency e.g. "75.0%"
  descKey: string;
  sampleEncoded: string; // sample for "Hello, PWAUtil!"
  variants?: EncodingVariant[];
  defaultVariant?: string;
  supportsPadding?: boolean;
  defaultPadding?: boolean;
  supportsWrapper?: boolean;
  wrapperLabelKey?: string;
  defaultWrapper?: boolean;
  noteKey?: string;
  encode: (bytes: Uint8Array, options?: EncodingOptions) => string;
  decode: (input: string, options?: EncodingOptions) => Uint8Array;
}

// ---------------------------------------------------------------------------
// Hex / UTF-8 byte helpers
// ---------------------------------------------------------------------------

export function textToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function bytesToText(bytes: Uint8Array): { text: string; validUtf8: boolean } {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text, validUtf8: true };
  } catch {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    return { text, validUtf8: false };
  }
}

export function hexToBytes(hex: string): Uint8Array {
  const cleaned = hex
    .trim()
    .replace(/0x/gi, "")
    .replace(/[\s,:-]+/g, "");
  if (cleaned.length === 0) return new Uint8Array(0);
  if (cleaned.length % 2 !== 0) {
    throw new Error("Invalid hex input: odd number of hex digits");
  }
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) {
    throw new Error("Invalid hex input: contains non-hexadecimal characters");
  }
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array, spaced = true, upper = true): string {
  const parts: string[] = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const h = bytes[i].toString(16).padStart(2, "0");
    parts[i] = upper ? h.toUpperCase() : h;
  }
  return spaced ? parts.join(" ") : parts.join("");
}

// ---------------------------------------------------------------------------
// Generic BigInt radix encoding with leading-zero byte preservation
// (Used by Base36, Base58, Base62)
// ---------------------------------------------------------------------------

function encodeBaseN(bytes: Uint8Array, alphabet: string): string {
  if (bytes.length === 0) return "";
  const base = BigInt(alphabet.length);

  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros++;
  }

  let value = 0n;
  for (let i = leadingZeros; i < bytes.length; i++) {
    value = (value << 8n) | BigInt(bytes[i]);
  }

  const chars: string[] = [];
  while (value > 0n) {
    const rem = Number(value % base);
    value /= base;
    chars.push(alphabet[rem]);
  }

  for (let i = 0; i < leadingZeros; i++) {
    chars.push(alphabet[0]);
  }

  return chars.reverse().join("");
}

function decodeBaseN(
  input: string,
  alphabet: string,
  opts?: { caseInsensitive?: boolean; label?: string },
): Uint8Array {
  const cleaned = input.replace(/\s+/g, "");
  if (cleaned.length === 0) return new Uint8Array(0);

  const label = opts?.label ?? `Base${alphabet.length}`;
  const map = new Map<string, number>();
  for (let i = 0; i < alphabet.length; i++) {
    const ch = alphabet[i];
    map.set(ch, i);
    if (opts?.caseInsensitive) {
      map.set(ch.toLowerCase(), i);
      map.set(ch.toUpperCase(), i);
    }
  }

  const zeroChar = alphabet[0];
  let leadingZeros = 0;
  while (
    leadingZeros < cleaned.length &&
    (cleaned[leadingZeros] === zeroChar ||
      (opts?.caseInsensitive && cleaned[leadingZeros].toUpperCase() === zeroChar.toUpperCase()))
  ) {
    leadingZeros++;
  }

  const base = BigInt(alphabet.length);
  let value = 0n;
  for (let i = leadingZeros; i < cleaned.length; i++) {
    const digit = map.get(cleaned[i]);
    if (digit === undefined) {
      throw new Error(`Invalid ${label} character: '${cleaned[i]}'`);
    }
    value = value * base + BigInt(digit);
  }

  const bytes: number[] = [];
  while (value > 0n) {
    bytes.push(Number(value & 0xffn));
    value >>= 8n;
  }
  bytes.reverse();

  const out = new Uint8Array(leadingZeros + bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[leadingZeros + i] = bytes[i];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Base64 (RFC 4648: Standard, URL-Safe, MIME)
// ---------------------------------------------------------------------------

const BASE64_STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function encodeBase64(bytes: Uint8Array, options?: EncodingOptions): string {
  const variant = options?.variant ?? "standard";
  const alphabet = variant === "urlsafe" ? BASE64_URL : BASE64_STD;
  const padding = options?.padding ?? (variant !== "urlsafe");

  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;

    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += alphabet[(triple >>> 18) & 63];
    out += alphabet[(triple >>> 12) & 63];
    if (has1) {
      out += alphabet[(triple >>> 6) & 63];
    } else if (padding) {
      out += "=";
    }
    if (has2) {
      out += alphabet[triple & 63];
    } else if (padding) {
      out += "=";
    }
  }

  if (variant === "mime" && out.length > 76) {
    const lines: string[] = [];
    for (let i = 0; i < out.length; i += 76) {
      lines.push(out.slice(i, i + 76));
    }
    return lines.join("\r\n");
  }
  return out;
}

function decodeBase64(input: string): Uint8Array {
  let cleaned = input.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (cleaned.length === 0) return new Uint8Array(0);
  // Strip trailing padding for uniform processing, validate padding placement
  const firstEq = cleaned.indexOf("=");
  if (firstEq !== -1) {
    const padPart = cleaned.slice(firstEq);
    if (!/^=+$/.test(padPart) || padPart.length > 2) {
      throw new Error("Invalid Base64 padding");
    }
    cleaned = cleaned.slice(0, firstEq);
  }
  if (cleaned.length % 4 === 1) {
    throw new Error("Invalid Base64 length");
  }

  const outLen = Math.floor((cleaned.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE64_STD.indexOf(cleaned[i]);
    if (idx === -1) {
      throw new Error(`Invalid Base64 character: '${cleaned[i]}'`);
    }
    buffer = (buffer << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[outIdx++] = (buffer >>> bits) & 0xff;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Base32 (RFC 4648, Base32hex, Crockford, z-base-32)
// ---------------------------------------------------------------------------

const BASE32_ALPHABETS: Record<string, string> = {
  rfc4648: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",
  base32hex: "0123456789ABCDEFGHIJKLMNOPQRSTUV",
  crockford: "0123456789ABCDEFGHJKMNPQRSTVWXYZ",
  zbase32: "ybndrfg8ejkmcpqxot1uwisza345h769",
};

function encodeBase32(bytes: Uint8Array, options?: EncodingOptions): string {
  const variant = options?.variant ?? "rfc4648";
  const alphabet = BASE32_ALPHABETS[variant] ?? BASE32_ALPHABETS.rfc4648;
  const defaultPad = variant === "rfc4648" || variant === "base32hex";
  const padding = options?.padding ?? defaultPad;

  if (bytes.length === 0) return "";

  let out = "";
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < bytes.length; i++) {
    buffer = (buffer << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += alphabet[(buffer >>> bits) & 31];
    }
  }

  if (bits > 0) {
    out += alphabet[(buffer << (5 - bits)) & 31];
  }

  if (padding) {
    while (out.length % 8 !== 0) {
      out += "=";
    }
  }
  return out;
}

function decodeBase32(input: string, options?: EncodingOptions): Uint8Array {
  const variant = options?.variant ?? "rfc4648";
  const alphabet = BASE32_ALPHABETS[variant] ?? BASE32_ALPHABETS.rfc4648;

  let cleaned = input.replace(/\s+/g, "").replace(/=+$/, "");
  if (variant === "crockford") {
    cleaned = cleaned.replace(/-/g, "").toUpperCase().replace(/[IL]/g, "1").replace(/O/g, "0");
  }
  if (cleaned.length === 0) return new Uint8Array(0);

  const map = new Map<string, number>();
  for (let i = 0; i < alphabet.length; i++) {
    map.set(alphabet[i].toUpperCase(), i);
    map.set(alphabet[i].toLowerCase(), i);
  }

  const out: number[] = [];
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const val = map.get(cleaned[i]);
    if (val === undefined) {
      throw new Error(`Invalid Base32 (${variant}) character: '${cleaned[i]}'`);
    }
    buffer = (buffer << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >>> bits) & 0xff);
    }
  }

  return new Uint8Array(out);
}

// ---------------------------------------------------------------------------
// Base16 (Hex) & Base2 (Binary)
// ---------------------------------------------------------------------------

function encodeBase16(bytes: Uint8Array, options?: EncodingOptions): string {
  const variant = options?.variant ?? "upper";
  if (variant === "spaced") return bytesToHex(bytes, true, true);
  if (variant === "lower") return bytesToHex(bytes, false, false);
  return bytesToHex(bytes, false, true);
}

function encodeBase2(bytes: Uint8Array, options?: EncodingOptions): string {
  const variant = options?.variant ?? "spaced";
  const parts: string[] = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    parts[i] = bytes[i].toString(2).padStart(8, "0");
  }
  return variant === "compact" ? parts.join("") : parts.join(" ");
}

function decodeBase2(input: string): Uint8Array {
  const cleaned = input.replace(/\s+/g, "");
  if (cleaned.length === 0) return new Uint8Array(0);
  if (!/^[01]+$/.test(cleaned)) {
    throw new Error("Invalid Base2 (binary) input: only '0' and '1' are allowed");
  }
  if (cleaned.length % 8 !== 0) {
    throw new Error(`Invalid Base2 length: ${cleaned.length} bits (must be a multiple of 8)`);
  }
  const out = new Uint8Array(cleaned.length / 8);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 8, i * 8 + 8), 2);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Base36, Base58, Base62
// ---------------------------------------------------------------------------

const BASE36_UPPER = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const BASE36_LOWER = "0123456789abcdefghijklmnopqrstuvwxyz";

const BASE58_ALPHABETS: Record<string, string> = {
  bitcoin: "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz",
  flickr: "123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ",
  ripple: "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz",
};

const BASE62_ALPHABETS: Record<string, string> = {
  standard: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
  inverted: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ",
};

// ---------------------------------------------------------------------------
// Base45 (RFC 9285)
// ---------------------------------------------------------------------------

const BASE45_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

function encodeBase45(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 2) {
    if (i + 1 < bytes.length) {
      let n = (bytes[i] << 8) | bytes[i + 1];
      const c = n % 45;
      n = Math.floor(n / 45);
      const d = n % 45;
      const e = Math.floor(n / 45);
      out += BASE45_ALPHABET[c] + BASE45_ALPHABET[d] + BASE45_ALPHABET[e];
    } else {
      const n = bytes[i];
      const c = n % 45;
      const d = Math.floor(n / 45);
      out += BASE45_ALPHABET[c] + BASE45_ALPHABET[d];
    }
  }
  return out;
}

function decodeBase45(input: string): Uint8Array {
  // Space is a valid Base45 character; only strip line breaks
  const cleaned = input.replace(/[\r\n]+/g, "");
  if (cleaned.length === 0) return new Uint8Array(0);
  if (cleaned.length % 3 === 1) {
    throw new Error("Invalid Base45 length");
  }

  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i += 3) {
    const v0 = BASE45_ALPHABET.indexOf(cleaned[i]);
    const v1 = BASE45_ALPHABET.indexOf(cleaned[i + 1]);
    if (v0 === -1) throw new Error(`Invalid Base45 character: '${cleaned[i]}'`);
    if (v1 === -1) throw new Error(`Invalid Base45 character: '${cleaned[i + 1]}'`);

    if (i + 2 < cleaned.length) {
      const v2 = BASE45_ALPHABET.indexOf(cleaned[i + 2]);
      if (v2 === -1) throw new Error(`Invalid Base45 character: '${cleaned[i + 2]}'`);
      const n = v0 + v1 * 45 + v2 * 2025;
      if (n > 0xffff) {
        throw new Error("Invalid Base45 triplet: value exceeds 65535");
      }
      out.push((n >>> 8) & 0xff, n & 0xff);
    } else {
      const n = v0 + v1 * 45;
      if (n > 0xff) {
        throw new Error("Invalid Base45 pair: value exceeds 255");
      }
      out.push(n);
    }
  }
  return new Uint8Array(out);
}

// ---------------------------------------------------------------------------
// Base85 (Adobe Ascii85, btoa, ZeroMQ Z85, RFC 1924)
// ---------------------------------------------------------------------------

const ASCII85_ALPHABET = Array.from({ length: 85 }, (_, i) => String.fromCharCode(33 + i)).join("");
const Z85_ALPHABET =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#";
const RFC1924_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~";

function getBase85Alphabet(variant: string): string {
  if (variant === "z85") return Z85_ALPHABET;
  if (variant === "rfc1924") return RFC1924_ALPHABET;
  return ASCII85_ALPHABET;
}

function encodeBase85(bytes: Uint8Array, options?: EncodingOptions): string {
  const variant = options?.variant ?? "adobe";
  const alphabet = getBase85Alphabet(variant);
  const useZ = variant === "adobe" || variant === "btoa";
  const useY = variant === "btoa";
  const wrap = variant === "adobe" && (options?.wrapDelimiters ?? true);

  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 4) {
    const rem = Math.min(4, len - i);
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const b3 = i + 3 < len ? bytes[i + 3] : 0;

    const val = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;

    if (rem === 4 && useZ && val === 0) {
      out += "z";
      continue;
    }
    if (rem === 4 && useY && val === 0x20202020) {
      out += "y";
      continue;
    }

    const digits = new Array<string>(5);
    let v = val;
    for (let j = 4; j >= 0; j--) {
      digits[j] = alphabet[v % 85];
      v = Math.floor(v / 85);
    }

    out += digits.slice(0, rem + 1).join("");
  }

  return wrap ? `<~${out}~>` : out;
}

function decodeBase85(input: string, options?: EncodingOptions): Uint8Array {
  const variant = options?.variant ?? "adobe";
  const alphabet = getBase85Alphabet(variant);
  const useZ = variant === "adobe" || variant === "btoa";
  const useY = variant === "btoa";

  let cleaned = input.trim();
  if (variant === "adobe") {
    if (cleaned.startsWith("<~")) cleaned = cleaned.slice(2);
    if (cleaned.endsWith("~>")) cleaned = cleaned.slice(0, -2);
  }
  cleaned = cleaned.replace(/\s+/g, "");
  if (cleaned.length === 0) return new Uint8Array(0);

  const map = new Map<string, number>();
  for (let i = 0; i < alphabet.length; i++) {
    map.set(alphabet[i], i);
  }

  const out: number[] = [];
  const chunk: number[] = [];

  const flushChunk = () => {
    if (chunk.length === 0) return;
    if (chunk.length === 1) {
      throw new Error("Invalid Base85 input: dangling single character at end");
    }
    const origLen = chunk.length;
    while (chunk.length < 5) {
      chunk.push(84);
    }
    let val = 0;
    for (let j = 0; j < 5; j++) {
      val = val * 85 + chunk[j];
    }
    if (val > 0xffffffff) {
      throw new Error("Invalid Base85 block: decoded 32-bit value overflows");
    }
    const emitBytes = origLen - 1;
    if (emitBytes >= 1) out.push((val >>> 24) & 0xff);
    if (emitBytes >= 2) out.push((val >>> 16) & 0xff);
    if (emitBytes >= 3) out.push((val >>> 8) & 0xff);
    if (emitBytes >= 4) out.push(val & 0xff);
    chunk.length = 0;
  };

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (useZ && ch === "z") {
      if (chunk.length !== 0) {
        throw new Error("Invalid Ascii85: 'z' shorthand inside a 5-character group");
      }
      out.push(0, 0, 0, 0);
      continue;
    }
    if (useY && ch === "y") {
      if (chunk.length !== 0) {
        throw new Error("Invalid Ascii85: 'y' shorthand inside a 5-character group");
      }
      out.push(0x20, 0x20, 0x20, 0x20);
      continue;
    }
    const digit = map.get(ch);
    if (digit === undefined) {
      throw new Error(`Invalid Base85 (${variant}) character: '${ch}'`);
    }
    chunk.push(digit);
    if (chunk.length === 5) {
      flushChunk();
    }
  }
  flushChunk();

  return new Uint8Array(out);
}

// ---------------------------------------------------------------------------
// basE91 (Joachim Henke)
// ---------------------------------------------------------------------------

const BASE91_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&()*+,./:;<=>?@[]^_`{|}~"';

const BASE91_DECODE_MAP = (() => {
  const m = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE91_ALPHABET.length; i++) {
    m[BASE91_ALPHABET.charCodeAt(i)] = i;
  }
  return m;
})();

function encodeBase91(bytes: Uint8Array): string {
  let out = "";
  let b = 0;
  let n = 0;

  for (let i = 0; i < bytes.length; i++) {
    b |= bytes[i] << n;
    n += 8;
    if (n > 13) {
      let v = b & 8191;
      if (v > 88) {
        b >>= 13;
        n -= 13;
      } else {
        v = b & 16383;
        b >>= 14;
        n -= 14;
      }
      out += BASE91_ALPHABET[v % 91] + BASE91_ALPHABET[Math.floor(v / 91)];
    }
  }

  if (n > 0) {
    out += BASE91_ALPHABET[b % 91];
    if (n > 7 || b > 90) {
      out += BASE91_ALPHABET[Math.floor(b / 91)];
    }
  }
  return out;
}

function decodeBase91(input: string): Uint8Array {
  const cleaned = input.replace(/\s+/g, "");
  if (cleaned.length === 0) return new Uint8Array(0);

  const out: number[] = [];
  let v = -1;
  let b = 0;
  let n = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const code = cleaned.charCodeAt(i);
    const c = code < 128 ? BASE91_DECODE_MAP[code] : -1;
    if (c === -1) {
      throw new Error(`Invalid basE91 character: '${cleaned[i]}'`);
    }
    if (v < 0) {
      v = c;
    } else {
      v += c * 91;
      b |= v << n;
      n += (v & 8191) > 88 ? 13 : 14;
      while (n > 7) {
        out.push(b & 0xff);
        b >>= 8;
        n -= 8;
      }
      v = -1;
    }
  }

  if (v !== -1) {
    out.push((b | (v << n)) & 0xff);
  }
  return new Uint8Array(out);
}

// ---------------------------------------------------------------------------
// Base122 (Kevin Albertson — UTF-8 7-bit binary encoding)
// ---------------------------------------------------------------------------

const BASE122_ILLEGALS = [0x00, 0x0a, 0x0d, 0x22, 0x26, 0x5c]; // \0, \n, \r, ", &, \
const BASE122_SHORTENED = 0b111;

function encodeBase122(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";

  let curIndex = 0;
  let curBit = 0;

  function getNext7(): number | null {
    if (curIndex >= bytes.length) return null;
    const firstByte = bytes[curIndex];
    const firstPart = ((0b11111110 >>> curBit) & firstByte) << curBit;
    let seven = firstPart >>> 1;
    curBit += 7;
    if (curBit < 8) return seven;
    curBit -= 8;
    curIndex++;
    if (curIndex >= bytes.length) return seven;
    const secondByte = bytes[curIndex];
    const secondPart = (0xff00 >>> curBit) & secondByte;
    seven |= secondPart >>> (8 - curBit);
    return seven;
  }

  const outBytes: number[] = [];
  let bits: number | null;
  while ((bits = getNext7()) !== null) {
    const illegalIdx = BASE122_ILLEGALS.indexOf(bits);
    if (illegalIdx === -1) {
      outBytes.push(bits);
    } else {
      const nextBits = getNext7();
      let b1 = 0b11000010;
      let b2 = 0b10000000;
      if (nextBits === null) {
        b1 |= (BASE122_SHORTENED << 2) | (bits >>> 6);
        b2 |= bits & 0b00111111;
      } else {
        b1 |= (illegalIdx << 2) | (nextBits >>> 6);
        b2 |= nextBits & 0b00111111;
      }
      outBytes.push(b1, b2);
    }
  }

  return new TextDecoder("utf-8").decode(new Uint8Array(outBytes));
}

function decodeBase122(input: string): Uint8Array {
  if (input.length === 0) return new Uint8Array(0);
  const utf8 = new TextEncoder().encode(input);
  const out: number[] = [];

  let curByte = 0;
  let bitOfByte = 0;

  function push7(seven: number) {
    const shifted = (seven & 0x7f) << 1;
    curByte |= shifted >>> bitOfByte;
    bitOfByte += 7;
    if (bitOfByte >= 8) {
      out.push(curByte & 0xff);
      bitOfByte -= 8;
      curByte = (shifted << (7 - bitOfByte)) & 0xff;
    }
  }

  for (let i = 0; i < utf8.length; i++) {
    const b1 = utf8[i];
    if ((b1 & 0x80) === 0) {
      push7(b1);
    } else if ((b1 & 0xe0) === 0xc0) {
      if (i + 1 >= utf8.length) {
        throw new Error("Invalid Base122 input: truncated 2-byte UTF-8 sequence");
      }
      const b2 = utf8[++i];
      if ((b2 & 0xc0) !== 0x80 || (b1 & 0x02) === 0) {
        throw new Error("Invalid Base122 input: malformed 2-byte escape sequence");
      }
      const illegalIdx = (b1 >>> 2) & 0b111;
      const second7 = ((b1 & 0x01) << 6) | (b2 & 0x3f);
      if (illegalIdx === BASE122_SHORTENED) {
        push7(second7);
      } else if (illegalIdx < BASE122_ILLEGALS.length) {
        push7(BASE122_ILLEGALS[illegalIdx]);
        push7(second7);
      } else {
        throw new Error(`Invalid Base122 escape index: ${illegalIdx}`);
      }
    } else {
      throw new Error(`Invalid Base122 UTF-8 leading byte: 0x${b1.toString(16)}`);
    }
  }

  return new Uint8Array(out);
}

// ---------------------------------------------------------------------------
// UUencode & XXencode
// ---------------------------------------------------------------------------

const XX_ALPHABET = "+-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function uuChar(v: number): string {
  return v === 0 ? "`" : String.fromCharCode((v & 63) + 32);
}

function encodeUuOrXx(bytes: Uint8Array, isXx: boolean, wrap: boolean): string {
  const charOf = isXx ? (v: number) => XX_ALPHABET[v & 63] : uuChar;
  const lines: string[] = [];
  if (wrap) lines.push("begin 644 data");

  for (let offset = 0; offset < bytes.length; offset += 45) {
    const chunkLen = Math.min(45, bytes.length - offset);
    let line = charOf(chunkLen);
    for (let i = 0; i < chunkLen; i += 3) {
      const b0 = bytes[offset + i];
      const b1 = i + 1 < chunkLen ? bytes[offset + i + 1] : 0;
      const b2 = i + 2 < chunkLen ? bytes[offset + i + 2] : 0;
      line += charOf(b0 >>> 2);
      line += charOf(((b0 & 3) << 4) | (b1 >>> 4));
      line += charOf(((b1 & 15) << 2) | (b2 >>> 6));
      line += charOf(b2 & 63);
    }
    lines.push(line);
  }

  if (wrap) {
    lines.push(charOf(0));
    lines.push("end");
  }
  return lines.join("\n");
}

function decodeUuOrXx(input: string, isXx: boolean): Uint8Array {
  const label = isXx ? "XXencode" : "UUencode";
  const valOf = (ch: string): number => {
    if (isXx) {
      const idx = XX_ALPHABET.indexOf(ch);
      if (idx === -1) throw new Error(`Invalid ${label} character: '${ch}'`);
      return idx;
    }
    const code = ch.charCodeAt(0);
    if (code === 96) return 0; // '`'
    if (code < 32 || code > 95) {
      throw new Error(`Invalid ${label} character: '${ch}'`);
    }
    return (code - 32) & 63;
  };

  const rawLines = input.replace(/\r\n/g, "\n").split("\n");
  const out: number[] = [];

  for (const raw of rawLines) {
    const line = raw.replace(/\r$/, "");
    if (!line.trim()) continue;
    if (/^begin\s+\d+\s+/i.test(line)) continue;
    if (/^end\s*$/i.test(line)) break;

    const len = valOf(line[0]);
    if (len === 0) continue;

    let emitted = 0;
    for (let i = 1; i < line.length && emitted < len; i += 4) {
      const c0 = valOf(line[i] ?? (isXx ? "+" : "`"));
      const c1 = valOf(line[i + 1] ?? (isXx ? "+" : "`"));
      const c2 = valOf(line[i + 2] ?? (isXx ? "+" : "`"));
      const c3 = valOf(line[i + 3] ?? (isXx ? "+" : "`"));

      if (emitted < len) {
        out.push(((c0 << 2) | (c1 >>> 4)) & 0xff);
        emitted++;
      }
      if (emitted < len) {
        out.push(((c1 << 4) | (c2 >>> 2)) & 0xff);
        emitted++;
      }
      if (emitted < len) {
        out.push(((c2 << 6) | c3) & 0xff);
        emitted++;
      }
    }
  }

  return new Uint8Array(out);
}

// ---------------------------------------------------------------------------
// Quoted-Printable (RFC 2045)
// ---------------------------------------------------------------------------

function encodeQuotedPrintable(bytes: Uint8Array): string {
  let out = "";
  let lineLen = 0;

  const appendToken = (token: string) => {
    if (lineLen + token.length > 75) {
      out += "=\r\n";
      lineLen = 0;
    }
    out += token;
    lineLen += token.length;
  };

  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    const isLast = i === bytes.length - 1;
    const isNextNewline = !isLast && (bytes[i + 1] === 0x0a || bytes[i + 1] === 0x0d);

    if (b === 0x0d && i + 1 < bytes.length && bytes[i + 1] === 0x0a) {
      out += "\r\n";
      lineLen = 0;
      i++;
      continue;
    }
    if (b === 0x0a) {
      out += "\n";
      lineLen = 0;
      continue;
    }
    if ((b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !isLast && !isNextNewline)) {
      appendToken(String.fromCharCode(b));
    } else {
      appendToken("=" + b.toString(16).toUpperCase().padStart(2, "0"));
    }
  }

  return out;
}

function decodeQuotedPrintable(input: string): Uint8Array {
  // Remove soft line breaks
  const cleaned = input.replace(/=(\r\n|\n|\r)/g, "");
  const out: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === "=") {
      const hex = cleaned.slice(i + 1, i + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
        throw new Error(`Invalid Quoted-Printable escape sequence: '=${hex}'`);
      }
      out.push(parseInt(hex, 16));
      i += 2;
    } else {
      const code = cleaned.charCodeAt(i);
      if (code > 0xff) {
        const encoded = new TextEncoder().encode(cleaned[i]);
        for (const eb of encoded) out.push(eb);
      } else {
        out.push(code);
      }
    }
  }

  return new Uint8Array(out);
}

// ---------------------------------------------------------------------------
// Registry of all supported binary-to-text encodings
// ---------------------------------------------------------------------------

export const ENCODINGS: EncodingSpec[] = [
  {
    id: "base64",
    name: "Base64",
    shortName: "Base64",
    group: "power2",
    radix: 64,
    efficiency: "75.0%",
    descKey: "codec.desc.base64",
    sampleEncoded: "SGVsbG8sIFBXQVV0aWwh",
    variants: [
      { id: "standard", labelKey: "codec.variant.base64.standard", defaultPadding: true },
      { id: "urlsafe", labelKey: "codec.variant.base64.urlsafe", defaultPadding: false },
      { id: "mime", labelKey: "codec.variant.base64.mime", defaultPadding: true },
    ],
    defaultVariant: "standard",
    supportsPadding: true,
    defaultPadding: true,
    encode: encodeBase64,
    decode: decodeBase64,
  },
  {
    id: "base32",
    name: "Base32",
    shortName: "Base32",
    group: "power2",
    radix: 32,
    efficiency: "62.5%",
    descKey: "codec.desc.base32",
    sampleEncoded: "JBSWY3DPFQQFAV2BKV2GS3BB",
    variants: [
      { id: "rfc4648", labelKey: "codec.variant.base32.rfc4648", defaultPadding: true },
      { id: "base32hex", labelKey: "codec.variant.base32.base32hex", defaultPadding: true },
      { id: "crockford", labelKey: "codec.variant.base32.crockford", defaultPadding: false },
      { id: "zbase32", labelKey: "codec.variant.base32.zbase32", defaultPadding: false },
    ],
    defaultVariant: "rfc4648",
    supportsPadding: true,
    defaultPadding: true,
    encode: encodeBase32,
    decode: decodeBase32,
  },
  {
    id: "base16",
    name: "Base16 (Hex)",
    shortName: "Base16",
    group: "power2",
    radix: 16,
    efficiency: "50.0%",
    descKey: "codec.desc.base16",
    sampleEncoded: "48656C6C6F2C205057415574696C21",
    variants: [
      { id: "upper", labelKey: "codec.variant.case.upper" },
      { id: "lower", labelKey: "codec.variant.case.lower" },
      { id: "spaced", labelKey: "codec.variant.spaced" },
    ],
    defaultVariant: "upper",
    encode: encodeBase16,
    decode: (input) => hexToBytes(input),
  },
  {
    id: "base2",
    name: "Base2 (Binary)",
    shortName: "Base2",
    group: "power2",
    radix: 2,
    efficiency: "12.5%",
    descKey: "codec.desc.base2",
    sampleEncoded: "01001000 01100101 01101100 01101100 01101111",
    variants: [
      { id: "spaced", labelKey: "codec.variant.spaced" },
      { id: "compact", labelKey: "codec.variant.compact" },
    ],
    defaultVariant: "spaced",
    encode: encodeBase2,
    decode: decodeBase2,
  },
  {
    id: "base36",
    name: "Base36",
    shortName: "Base36",
    group: "alphanumeric",
    radix: 36,
    efficiency: "64.6%",
    descKey: "codec.desc.base36",
    sampleEncoded: "1I8K69F83P3F6A2T5I0O11D9",
    variants: [
      { id: "upper", labelKey: "codec.variant.case.upper" },
      { id: "lower", labelKey: "codec.variant.case.lower" },
    ],
    defaultVariant: "upper",
    encode: (bytes, opts) =>
      encodeBaseN(bytes, opts?.variant === "lower" ? BASE36_LOWER : BASE36_UPPER),
    decode: (input) => decodeBaseN(input, BASE36_UPPER, { caseInsensitive: true, label: "Base36" }),
  },
  {
    id: "base45",
    name: "Base45 (RFC 9285)",
    shortName: "Base45",
    group: "alphanumeric",
    radix: 45,
    efficiency: "66.7%",
    descKey: "codec.desc.base45",
    sampleEncoded: "%69 VDL270L%700%6P1",
    encode: encodeBase45,
    decode: decodeBase45,
  },
  {
    id: "base58",
    name: "Base58",
    shortName: "Base58",
    group: "alphanumeric",
    radix: 58,
    efficiency: "73.2%",
    descKey: "codec.desc.base58",
    sampleEncoded: "2NEpo7TZRRrLZSi2U",
    variants: [
      { id: "bitcoin", labelKey: "codec.variant.base58.bitcoin" },
      { id: "flickr", labelKey: "codec.variant.base58.flickr" },
      { id: "ripple", labelKey: "codec.variant.base58.ripple" },
    ],
    defaultVariant: "bitcoin",
    encode: (bytes, opts) =>
      encodeBaseN(bytes, BASE58_ALPHABETS[opts?.variant ?? "bitcoin"] ?? BASE58_ALPHABETS.bitcoin),
    decode: (input, opts) => {
      const variant = opts?.variant ?? "bitcoin";
      return decodeBaseN(input, BASE58_ALPHABETS[variant] ?? BASE58_ALPHABETS.bitcoin, {
        label: `Base58 (${variant})`,
      });
    },
  },
  {
    id: "base62",
    name: "Base62",
    shortName: "Base62",
    group: "alphanumeric",
    radix: 62,
    efficiency: "74.4%",
    descKey: "codec.desc.base62",
    sampleEncoded: "T8dgcjRGuYUueWht",
    variants: [
      { id: "standard", labelKey: "codec.variant.base62.standard" },
      { id: "inverted", labelKey: "codec.variant.base62.inverted" },
    ],
    defaultVariant: "standard",
    encode: (bytes, opts) =>
      encodeBaseN(
        bytes,
        BASE62_ALPHABETS[opts?.variant ?? "standard"] ?? BASE62_ALPHABETS.standard,
      ),
    decode: (input, opts) => {
      const variant = opts?.variant ?? "standard";
      return decodeBaseN(input, BASE62_ALPHABETS[variant] ?? BASE62_ALPHABETS.standard, {
        label: `Base62 (${variant})`,
      });
    },
  },
  {
    id: "base85",
    name: "Base85 (Ascii85)",
    shortName: "Base85",
    group: "high-density",
    radix: 85,
    efficiency: "80.0%",
    descKey: "codec.desc.base85",
    sampleEncoded: "<~87cURDZBb;5!C26Bl7Q+~>",
    variants: [
      { id: "adobe", labelKey: "codec.variant.base85.adobe" },
      { id: "z85", labelKey: "codec.variant.base85.z85" },
      { id: "rfc1924", labelKey: "codec.variant.base85.rfc1924" },
      { id: "btoa", labelKey: "codec.variant.base85.btoa" },
    ],
    defaultVariant: "adobe",
    supportsWrapper: true,
    wrapperLabelKey: "codec.wrapAscii85",
    defaultWrapper: true,
    encode: encodeBase85,
    decode: decodeBase85,
  },
  {
    id: "base91",
    name: "basE91",
    shortName: "basE91",
    group: "high-density",
    radix: 91,
    efficiency: "81.3%",
    descKey: "codec.desc.base91",
    sampleEncoded: ">OwJh>Io0Tv!8PE",
    encode: encodeBase91,
    decode: decodeBase91,
  },
  {
    id: "base122",
    name: "Base122 (UTF-8)",
    shortName: "Base122",
    group: "utf8",
    radix: 122,
    efficiency: "87.5%",
    descKey: "codec.desc.base122",
    sampleEncoded: "Hello, PWAUtil!",
    noteKey: "codec.note.base122",
    encode: encodeBase122,
    decode: decodeBase122,
  },
  {
    id: "uuencode",
    name: "UUencode",
    shortName: "UUencode",
    group: "classic",
    radix: 64,
    efficiency: "~73%",
    descKey: "codec.desc.uuencode",
    sampleEncoded: "begin 644 data\n/2&5L;&\\L(%!7055T:6PA\n`\nend",
    supportsWrapper: true,
    wrapperLabelKey: "codec.wrapUuHeader",
    defaultWrapper: true,
    encode: (bytes, opts) => encodeUuOrXx(bytes, false, opts?.wrapDelimiters ?? true),
    decode: (input) => decodeUuOrXx(input, false),
  },
  {
    id: "xxencode",
    name: "XXencode",
    shortName: "XXencode",
    group: "classic",
    radix: 64,
    efficiency: "~73%",
    descKey: "codec.desc.xxencode",
    sampleEncoded: "begin 644 data\nDH4RZJ4P4+43I43IJ+43E\n+\nend",
    supportsWrapper: true,
    wrapperLabelKey: "codec.wrapUuHeader",
    defaultWrapper: true,
    encode: (bytes, opts) => encodeUuOrXx(bytes, true, opts?.wrapDelimiters ?? true),
    decode: (input) => decodeUuOrXx(input, true),
  },
  {
    id: "quoted-printable",
    name: "Quoted-Printable",
    shortName: "QP",
    group: "classic",
    radix: "MIME",
    efficiency: "33–100%",
    descKey: "codec.desc.qp",
    sampleEncoded: "Hello=2C PWAUtil=21 =E4=BD=A0=E5=A5=BD",
    encode: encodeQuotedPrintable,
    decode: decodeQuotedPrintable,
  },
];

export const ENCODING_MAP: Record<EncodingId, EncodingSpec> = Object.fromEntries(
  ENCODINGS.map((e) => [e.id, e]),
) as Record<EncodingId, EncodingSpec>;

export const ENCODING_GROUPS: { id: EncodingGroup; labelKey: string }[] = [
  { id: "power2", labelKey: "codec.group.power2" },
  { id: "alphanumeric", labelKey: "codec.group.alphanumeric" },
  { id: "high-density", labelKey: "codec.group.highDensity" },
  { id: "utf8", labelKey: "codec.group.utf8" },
  { id: "classic", labelKey: "codec.group.classic" },
];

export function getEncodingSpec(id: string): EncodingSpec {
  return ENCODING_MAP[id as EncodingId] ?? ENCODING_MAP.base64;
}
