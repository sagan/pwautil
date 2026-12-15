import {
  argon2d,
  argon2i,
  argon2id,
  argon2Verify,
  bcrypt,
  bcryptVerify,
  createMD5,
  createSHA256,
  createSHA512,
  scrypt,
} from "hash-wasm";
import { Yescrypt, YESCRYPT_DEFAULTS, YESCRYPT_RW, YESCRYPT_WORM } from "yescrypt-wasm";

export type PasswordHashAlgorithm =
  | "argon2id"
  | "argon2i"
  | "argon2d"
  | "bcrypt"
  | "yescrypt"
  | "scrypt"
  | "sha512crypt"
  | "sha256crypt"
  | "md5crypt"
  | "apr1"
  | "pbkdf2-sha256"
  | "pbkdf2-sha512"
  | "django-pbkdf2-sha256"
  | "django-pbkdf2-sha512";

export type BcryptVersion = "2b" | "2a" | "2y";

export interface PasswordHashOptions {
  algorithm: PasswordHashAlgorithm;
  password: string;
  /** Optional custom salt. If omitted/empty, a cryptographically secure random salt is generated. */
  salt?: string;
  /** How custom salt string is interpreted for binary-salt algorithms (argon2/bcrypt/yescrypt/scrypt/pbkdf2-phc). */
  saltEncoding?: "utf8" | "hex" | "base64";
  // Argon2
  argon2MemoryKiB?: number;
  argon2Iterations?: number;
  argon2Parallelism?: number;
  argon2HashLength?: number;
  // bcrypt
  bcryptVersion?: BcryptVersion;
  bcryptCost?: number;
  // yescrypt
  yescryptNLog2?: number;
  yescryptR?: number;
  yescryptP?: number;
  yescryptT?: number;
  yescryptG?: number;
  // scrypt
  scryptNLog2?: number;
  scryptR?: number;
  scryptP?: number;
  scryptHashLength?: number;
  // sha512crypt / sha256crypt
  shaCryptRounds?: number;
  // pbkdf2
  pbkdf2Iterations?: number;
  pbkdf2HashLength?: number;
}

export interface ParsedHashInfo {
  algorithm: string;
  format: string;
  params: Record<string, string | number>;
  salt: string;
  digest: string;
  supported: boolean;
}

export interface HashComputeResult {
  hash: string;
  elapsedMs: number;
  parsed: ParsedHashInfo | null;
  warning?: string;
}

export interface HashVerifyResult {
  valid: boolean;
  elapsedMs: number;
  parsed: ParsedHashInfo | null;
}

const CRYPT_B64 = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const CRYPT_B64_MAP = new Int8Array(128).fill(-1);
for (let i = 0; i < CRYPT_B64.length; i++) {
  CRYPT_B64_MAP[CRYPT_B64.charCodeAt(i)] = i;
}

const textEncoder = new TextEncoder();

let yescryptPromise: Promise<Yescrypt> | null = null;
function getYescrypt(): Promise<Yescrypt> {
  if (!yescryptPromise) {
    yescryptPromise = Yescrypt.init();
  }
  return yescryptPromise;
}

function getRandomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(new ArrayBuffer(length));
  crypto.getRandomValues(buf);
  return buf;
}

function randomCryptSaltString(length: number): string {
  const bytes = getRandomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += CRYPT_B64[bytes[i] & 63];
  }
  return out;
}

function randomDjangoSaltString(length: number): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = getRandomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function constantTimeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function toBase64(bytes: Uint8Array, pad = true): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(bin);
  return pad ? b64 : b64.replace(/=+$/, "");
}

function fromBase64(str: string): Uint8Array<ArrayBuffer> {
  // Support standard base64, URL-safe base64, and passlib ab64 ('.' instead of '+')
  let normalized = str.trim().replace(/\./g, "+").replace(/-/g, "+").replace(/_/g, "/");
  const mod = normalized.length % 4;
  if (mod === 2) normalized += "==";
  else if (mod === 3) normalized += "=";
  else if (mod === 1) throw new Error("Invalid Base64 length");
  const bin = atob(normalized);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const cleaned = hex.replace(/\s+/g, "").replace(/^0x/i, "");
  if (cleaned.length === 0 || cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    throw new Error("Invalid hex salt");
  }
  const out = new Uint8Array(new ArrayBuffer(cleaned.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function resolveBinarySalt(
  salt: string | undefined,
  encoding: "utf8" | "hex" | "base64" = "utf8",
  defaultLength = 16,
  exactLength?: number,
): Uint8Array<ArrayBuffer> {
  if (!salt || salt.length === 0) {
    return getRandomBytes(exactLength ?? defaultLength);
  }
  let bytes: Uint8Array<ArrayBuffer>;
  if (encoding === "hex") {
    bytes = fromHex(salt);
  } else if (encoding === "base64") {
    bytes = fromBase64(salt);
  } else {
    const encoded = textEncoder.encode(salt);
    bytes = new Uint8Array(new ArrayBuffer(encoded.length));
    bytes.set(encoded);
  }
  if (exactLength !== undefined && bytes.length !== exactLength) {
    throw new Error(`Salt must be exactly ${exactLength} bytes (got ${bytes.length} bytes)`);
  }
  return bytes;
}

// ============================================================================
// Yescrypt ($y$) Parameter & Salt Decoder (Openwall yescrypt-common.c)
// ============================================================================

interface YescryptDecoded {
  flags: number;
  N: number;
  NLog2: number;
  r: number;
  p: number;
  t: number;
  g: number;
  saltBytes: Uint8Array;
  saltEncoded: string;
  hashEncoded: string;
}

function decodeYescryptUint32(str: string, pos: { i: number }, min: number): number {
  let start = 0;
  let end = 47;
  let chars = 1;
  let bits = 0;

  if (pos.i >= str.length) {
    throw new Error("Unexpected end of yescrypt parameter string");
  }
  const firstCode = str.charCodeAt(pos.i);
  const first = firstCode < 128 ? CRYPT_B64_MAP[firstCode] : -1;
  if (first < 0) {
    throw new Error("Invalid character in yescrypt parameter string");
  }
  pos.i++;

  let base = min;
  while (first > end) {
    base += (end + 1 - start) << bits;
    start = end + 1;
    end = start + Math.floor((62 - end) / 2);
    chars++;
    bits += 6;
    if (start > 63) {
      throw new Error("Invalid yescrypt parameter encoding");
    }
  }

  let val = (first - start) << bits;
  for (let c = 1; c < chars; c++) {
    if (pos.i >= str.length) {
      throw new Error("Truncated yescrypt parameter string");
    }
    const code = str.charCodeAt(pos.i++);
    const idx = code < 128 ? CRYPT_B64_MAP[code] : -1;
    if (idx < 0) {
      throw new Error("Invalid character in yescrypt parameter string");
    }
    val |= idx << ((c - 1) * 6);
  }

  return base + val;
}

function decodeYescryptBase64(str: string): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < str.length) {
    const rem = str.length - i;
    if (rem === 1) {
      throw new Error("Invalid yescrypt base64 length");
    }
    const read6 = (): number => {
      const code = str.charCodeAt(i++);
      const idx = code < 128 ? CRYPT_B64_MAP[code] : -1;
      if (idx < 0) throw new Error("Invalid yescrypt base64 character");
      return idx;
    };
    let v = read6() | (read6() << 6);
    out.push(v & 0xff);
    if (rem >= 3) {
      v |= read6() << 12;
      out.push((v >> 8) & 0xff);
      if (rem >= 4) {
        v |= read6() << 18;
        out.push((v >> 16) & 0xff);
      }
    }
  }
  return new Uint8Array(out);
}

function decodeYescryptHash(hashStr: string): YescryptDecoded {
  const parts = hashStr.split("$");
  // Expected: ["", "y", params, salt, hash]
  if (parts.length !== 5 || parts[0] !== "" || parts[1] !== "y") {
    throw new Error("Invalid yescrypt hash format (expected $y$<params>$<salt>$<hash>)");
  }
  const paramStr = parts[2];
  const saltEncoded = parts[3];
  const hashEncoded = parts[4];
  if (!paramStr || !saltEncoded || !hashEncoded) {
    throw new Error("Incomplete yescrypt hash fields");
  }

  const pos = { i: 0 };
  const flavor = decodeYescryptUint32(paramStr, pos, 0);
  let flags: number;
  if (flavor < 2) {
    flags = flavor; // 0 = classic scrypt, 1 = YESCRYPT_WORM
  } else {
    flags = YESCRYPT_RW | ((flavor - 2) << 2);
  }

  const NLog2 = decodeYescryptUint32(paramStr, pos, 1);
  if (NLog2 > 30) {
    throw new Error(`yescrypt N_log2 too large: ${NLog2}`);
  }
  const N = 2 ** NLog2;
  const r = decodeYescryptUint32(paramStr, pos, 1);
  let p = 1;
  let t = 0;
  let g = 0;

  if (pos.i < paramStr.length) {
    const have = decodeYescryptUint32(paramStr, pos, 1);
    if (have & 1) p = decodeYescryptUint32(paramStr, pos, 2);
    if (have & 2) t = decodeYescryptUint32(paramStr, pos, 1);
    if (have & 4) g = decodeYescryptUint32(paramStr, pos, 1);
    if (have & 8) {
      throw new Error("yescrypt ROM mode is not supported");
    }
  }

  const saltBytes = decodeYescryptBase64(saltEncoded);
  return { flags, N, NLog2, r, p, t, g, saltBytes, saltEncoded, hashEncoded };
}

// ============================================================================
// SHA-256 Crypt ($5$) & SHA-512 Crypt ($6$) — Ulrich Drepper Spec
// ============================================================================

function cryptB64From24Bit(b2: number, b1: number, b0: number, n: number): string {
  let w = ((b2 & 0xff) << 16) | ((b1 & 0xff) << 8) | (b0 & 0xff);
  let out = "";
  for (let i = 0; i < n; i++) {
    out += CRYPT_B64[w & 0x3f];
    w >>>= 6;
  }
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function repeatToLength(src: Uint8Array, len: number): Uint8Array {
  const out = new Uint8Array(len);
  let offset = 0;
  while (offset + src.length <= len) {
    out.set(src, offset);
    offset += src.length;
  }
  if (offset < len) {
    out.set(src.subarray(0, len - offset), offset);
  }
  return out;
}

async function computeShaCrypt(
  variant: "sha256" | "sha512",
  password: string,
  saltStr: string,
  rounds: number,
  explicitRounds: boolean,
): Promise<string> {
  const clampedRounds = Math.min(999999999, Math.max(1000, Math.floor(rounds)));
  const cleanSalt = saltStr.split("$")[0].slice(0, 16);
  const key = textEncoder.encode(password);
  const salt = textEncoder.encode(cleanSalt);
  const keyLen = key.length;
  const saltLen = salt.length;
  const digestLen = variant === "sha512" ? 64 : 32;

  const hasher = variant === "sha512" ? await createSHA512() : await createSHA256();
  const digest = (...parts: Uint8Array[]): Uint8Array => {
    hasher.init();
    for (const p of parts) {
      if (p.length > 0) hasher.update(p);
    }
    return hasher.digest("binary");
  };

  // Step 4-8: Digest B = H(key + salt + key)
  const digestB = digest(key, salt, key);

  // Step 1-3, 9-12: Digest A
  hasher.init();
  hasher.update(key);
  hasher.update(salt);
  let cnt = keyLen;
  while (cnt > digestLen) {
    hasher.update(digestB);
    cnt -= digestLen;
  }
  if (cnt > 0) {
    hasher.update(digestB.subarray(0, cnt));
  }
  for (let k = keyLen; k > 0; k >>>= 1) {
    if (k & 1) {
      hasher.update(digestB);
    } else {
      hasher.update(key);
    }
  }
  let digestA = hasher.digest("binary");

  // Step 13-16: Digest DP -> P
  hasher.init();
  for (let i = 0; i < keyLen; i++) {
    hasher.update(key);
  }
  const digestDP = hasher.digest("binary");
  const P = repeatToLength(digestDP, keyLen);

  // Step 17-20: Digest DS -> S
  hasher.init();
  const sCount = 16 + digestA[0];
  for (let i = 0; i < sCount; i++) {
    hasher.update(salt);
  }
  const digestDS = hasher.digest("binary");
  const S = repeatToLength(digestDS, saltLen);

  // Step 21: rounds loop
  let C = digestA;
  for (let i = 0; i < clampedRounds; i++) {
    hasher.init();
    if (i & 1) {
      hasher.update(P);
    } else {
      hasher.update(C);
    }
    if (i % 3 !== 0) {
      hasher.update(S);
    }
    if (i % 7 !== 0) {
      hasher.update(P);
    }
    if (i & 1) {
      hasher.update(C);
    } else {
      hasher.update(P);
    }
    C = hasher.digest("binary");
  }

  // Step 22: encode hash
  let encoded = "";
  if (variant === "sha512") {
    encoded += cryptB64From24Bit(C[0], C[21], C[42], 4);
    encoded += cryptB64From24Bit(C[22], C[43], C[1], 4);
    encoded += cryptB64From24Bit(C[44], C[2], C[23], 4);
    encoded += cryptB64From24Bit(C[3], C[24], C[45], 4);
    encoded += cryptB64From24Bit(C[25], C[46], C[4], 4);
    encoded += cryptB64From24Bit(C[47], C[5], C[26], 4);
    encoded += cryptB64From24Bit(C[6], C[27], C[48], 4);
    encoded += cryptB64From24Bit(C[28], C[49], C[7], 4);
    encoded += cryptB64From24Bit(C[50], C[8], C[29], 4);
    encoded += cryptB64From24Bit(C[9], C[30], C[51], 4);
    encoded += cryptB64From24Bit(C[31], C[52], C[10], 4);
    encoded += cryptB64From24Bit(C[53], C[11], C[32], 4);
    encoded += cryptB64From24Bit(C[12], C[33], C[54], 4);
    encoded += cryptB64From24Bit(C[34], C[55], C[13], 4);
    encoded += cryptB64From24Bit(C[56], C[14], C[35], 4);
    encoded += cryptB64From24Bit(C[15], C[36], C[57], 4);
    encoded += cryptB64From24Bit(C[37], C[58], C[16], 4);
    encoded += cryptB64From24Bit(C[59], C[17], C[38], 4);
    encoded += cryptB64From24Bit(C[18], C[39], C[60], 4);
    encoded += cryptB64From24Bit(C[40], C[61], C[19], 4);
    encoded += cryptB64From24Bit(C[62], C[20], C[41], 4);
    encoded += cryptB64From24Bit(0, 0, C[63], 2);
  } else {
    encoded += cryptB64From24Bit(C[0], C[10], C[20], 4);
    encoded += cryptB64From24Bit(C[21], C[1], C[11], 4);
    encoded += cryptB64From24Bit(C[12], C[22], C[2], 4);
    encoded += cryptB64From24Bit(C[3], C[13], C[23], 4);
    encoded += cryptB64From24Bit(C[24], C[4], C[14], 4);
    encoded += cryptB64From24Bit(C[15], C[25], C[5], 4);
    encoded += cryptB64From24Bit(C[6], C[16], C[26], 4);
    encoded += cryptB64From24Bit(C[27], C[7], C[17], 4);
    encoded += cryptB64From24Bit(C[18], C[28], C[8], 4);
    encoded += cryptB64From24Bit(C[9], C[19], C[29], 4);
    encoded += cryptB64From24Bit(0, C[31], C[30], 3);
  }

  const prefix = variant === "sha512" ? "$6$" : "$5$";
  const roundsPart = explicitRounds || clampedRounds !== 5000 ? `rounds=${clampedRounds}$` : "";
  return `${prefix}${roundsPart}${cleanSalt}$${encoded}`;
}

// ============================================================================
// MD5 Crypt ($1$) & Apache APR1 ($apr1$) — Poul-Henning Kamp Spec
// ============================================================================

async function computeMd5Crypt(password: string, saltStr: string, magic: "$1$" | "$apr1$"): Promise<string> {
  const cleanSalt = saltStr.split("$")[0].slice(0, 8);
  const key = textEncoder.encode(password);
  const salt = textEncoder.encode(cleanSalt);
  const magicBytes = textEncoder.encode(magic);
  const hasher = await createMD5();

  // Alternate sum: MD5(key + salt + key)
  hasher.init();
  hasher.update(key);
  hasher.update(salt);
  hasher.update(key);
  const alt = hasher.digest("binary");

  // Initial sum: MD5(key + magic + salt + ...)
  hasher.init();
  hasher.update(key);
  hasher.update(magicBytes);
  hasher.update(salt);

  let pl = key.length;
  while (pl > 0) {
    hasher.update(alt.subarray(0, pl > 16 ? 16 : pl));
    pl -= 16;
  }

  const zeroByte = new Uint8Array([0]);
  const firstKeyByte = key.length > 0 ? key.subarray(0, 1) : zeroByte;
  for (let i = key.length; i > 0; i >>>= 1) {
    if (i & 1) {
      hasher.update(zeroByte);
    } else {
      hasher.update(firstKeyByte);
    }
  }
  let final = hasher.digest("binary");

  // 1000 rounds
  for (let i = 0; i < 1000; i++) {
    hasher.init();
    if (i & 1) {
      hasher.update(key);
    } else {
      hasher.update(final);
    }
    if (i % 3 !== 0) {
      hasher.update(salt);
    }
    if (i % 7 !== 0) {
      hasher.update(key);
    }
    if (i & 1) {
      hasher.update(final);
    } else {
      hasher.update(key);
    }
    final = hasher.digest("binary");
  }

  const encoded =
    cryptB64From24Bit(final[0], final[6], final[12], 4) +
    cryptB64From24Bit(final[1], final[7], final[13], 4) +
    cryptB64From24Bit(final[2], final[8], final[14], 4) +
    cryptB64From24Bit(final[3], final[9], final[15], 4) +
    cryptB64From24Bit(final[4], final[10], final[5], 4) +
    cryptB64From24Bit(0, 0, final[11], 2);

  return `${magic}${cleanSalt}$${encoded}`;
}

// ============================================================================
// PBKDF2 (Web Crypto)
// ============================================================================

async function derivePbkdf2(
  password: string,
  saltBytes: Uint8Array<ArrayBuffer>,
  iterations: number,
  hashAlg: "SHA-1" | "SHA-256" | "SHA-512",
  hashLengthBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: hashAlg,
    },
    keyMaterial,
    hashLengthBytes * 8,
  );
  return new Uint8Array(bits);
}

// ============================================================================
// Hash Format Parser (MCF / PHC / Django)
// ============================================================================

export function parsePasswordHash(rawHash: string): ParsedHashInfo | null {
  const hash = rawHash.trim();
  if (!hash) return null;

  // 1. Argon2 ($argon2id$, $argon2i$, $argon2d$)
  const argonMatch = hash.match(
    /^\$(argon2id|argon2i|argon2d)(?:\$v=(\d+))?\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/=_-]+)\$([A-Za-z0-9+/=_-]+)$/,
  );
  if (argonMatch) {
    const [, variant, version, m, t, p, salt, digest] = argonMatch;
    return {
      algorithm: variant,
      format: "PHC String Format",
      params: {
        version: version ? Number(version) : 19,
        memoryKiB: Number(m),
        iterations: Number(t),
        parallelism: Number(p),
      },
      salt,
      digest,
      supported: true,
    };
  }

  // 2. bcrypt ($2a$, $2b$, $2y$, $2x$)
  const bcryptMatch = hash.match(/^\$(2[abyx])\$(\d{2})\$([.\/A-Za-z0-9]{22})([.\/A-Za-z0-9]{31})$/);
  if (bcryptMatch) {
    const [, version, cost, salt, digest] = bcryptMatch;
    return {
      algorithm: `bcrypt ($${version}$)`,
      format: "Modular Crypt Format (MCF)",
      params: {
        version: `$${version}$`,
        cost: Number(cost),
      },
      salt,
      digest,
      supported: version !== "2x",
    };
  }

  // 3. yescrypt ($y$)
  if (hash.startsWith("$y$")) {
    try {
      const dec = decodeYescryptHash(hash);
      const modeLabel =
        dec.flags === 0
          ? "classic scrypt"
          : dec.flags === YESCRYPT_WORM
            ? "WORM"
            : dec.flags === YESCRYPT_DEFAULTS
              ? "RW (default)"
              : `RW (flags=0x${dec.flags.toString(16)})`;
      return {
        algorithm: "yescrypt ($y$)",
        format: "Linux /etc/shadow MCF",
        params: {
          mode: modeLabel,
          N: dec.N,
          r: dec.r,
          p: dec.p,
          ...(dec.t ? { t: dec.t } : {}),
          ...(dec.g ? { g: dec.g } : {}),
        },
        salt: dec.saltEncoded,
        digest: dec.hashEncoded,
        supported: true,
      };
    } catch {
      return null;
    }
  }

  // 4. scrypt ($scrypt$ln=...,r=...,p=...$salt$hash)
  const scryptMatch = hash.match(
    /^\$scrypt\$ln=(\d+),r=(\d+),p=(\d+)\$([A-Za-z0-9+/=._-]+)\$([A-Za-z0-9+/=._-]+)$/,
  );
  if (scryptMatch) {
    const [, ln, r, p, salt, digest] = scryptMatch;
    return {
      algorithm: "scrypt ($scrypt$)",
      format: "PHC String Format",
      params: {
        N: 2 ** Number(ln),
        ln: Number(ln),
        r: Number(r),
        p: Number(p),
      },
      salt,
      digest,
      supported: true,
    };
  }

  // 5. SHA-512 crypt ($6$) & SHA-256 crypt ($5$)
  const shaCryptMatch = hash.match(/^\$(5|6)\$(?:rounds=(\d+)\$)?([^$]{0,16})\$([.\/0-9A-Za-z]+)$/);
  if (shaCryptMatch) {
    const [, id, roundsStr, salt, digest] = shaCryptMatch;
    const is512 = id === "6";
    const expectedLen = is512 ? 86 : 43;
    if (digest.length === expectedLen) {
      return {
        algorithm: is512 ? "SHA-512 crypt ($6$)" : "SHA-256 crypt ($5$)",
        format: "Linux /etc/shadow MCF",
        params: {
          rounds: roundsStr ? Number(roundsStr) : 5000,
        },
        salt,
        digest,
        supported: true,
      };
    }
  }

  // 6. MD5 crypt ($1$) & Apache APR1 ($apr1$)
  const md5CryptMatch = hash.match(/^\$(1|apr1)\$([^$]{0,8})\$([.\/0-9A-Za-z]{22})$/);
  if (md5CryptMatch) {
    const [, id, salt, digest] = md5CryptMatch;
    return {
      algorithm: id === "1" ? "MD5 crypt ($1$)" : "Apache APR1 ($apr1$)",
      format: id === "1" ? "Linux /etc/shadow MCF" : "Apache htpasswd MCF",
      params: { rounds: 1000 },
      salt,
      digest,
      supported: true,
    };
  }

  // 7. PBKDF2 PHC/Passlib ($pbkdf2-sha256$, $pbkdf2-sha512$, $pbkdf2-sha1$)
  const pbkdf2PhcMatch = hash.match(
    /^\$pbkdf2-(sha1|sha256|sha512)\$(\d+)\$([A-Za-z0-9+/=._-]+)\$([A-Za-z0-9+/=._-]+)$/,
  );
  if (pbkdf2PhcMatch) {
    const [, digestAlg, rounds, salt, digest] = pbkdf2PhcMatch;
    return {
      algorithm: `PBKDF2-${digestAlg.toUpperCase()} ($pbkdf2-${digestAlg}$)`,
      format: "Passlib / PHC Format",
      params: {
        iterations: Number(rounds),
      },
      salt,
      digest,
      supported: true,
    };
  }

  // 8. Django PBKDF2 (pbkdf2_sha256$iterations$salt$hash)
  const djangoMatch = hash.match(/^pbkdf2_(sha1|sha256|sha512)\$(\d+)\$([^$]+)\$([A-Za-z0-9+/=]+)$/);
  if (djangoMatch) {
    const [, digestAlg, iterations, salt, digest] = djangoMatch;
    return {
      algorithm: `Django PBKDF2-${digestAlg.toUpperCase()}`,
      format: "Django Password Hash",
      params: {
        iterations: Number(iterations),
      },
      salt,
      digest,
      supported: true,
    };
  }

  return null;
}

// ============================================================================
// Compute Password Hash
// ============================================================================

export async function computePasswordHash(opts: PasswordHashOptions): Promise<HashComputeResult> {
  const start = performance.now();
  let hash = "";
  let warning: string | undefined;

  switch (opts.algorithm) {
    case "argon2id":
    case "argon2i":
    case "argon2d": {
      const saltBytes = resolveBinarySalt(opts.salt, opts.saltEncoding, 16);
      if (saltBytes.length < 8) {
        throw new Error("Argon2 salt must be at least 8 bytes");
      }
      const memorySize = Math.max(8, Math.floor(opts.argon2MemoryKiB ?? 19456));
      const iterations = Math.max(1, Math.floor(opts.argon2Iterations ?? 2));
      const parallelism = Math.max(1, Math.floor(opts.argon2Parallelism ?? 1));
      const hashLength = Math.max(4, Math.min(128, Math.floor(opts.argon2HashLength ?? 32)));
      const fn = opts.algorithm === "argon2id" ? argon2id : opts.algorithm === "argon2i" ? argon2i : argon2d;
      hash = await fn({
        password: opts.password,
        salt: saltBytes,
        memorySize,
        iterations,
        parallelism,
        hashLength,
        outputType: "encoded",
      });
      break;
    }

    case "bcrypt": {
      const pwBytes = textEncoder.encode(opts.password);
      if (pwBytes.length > 72) {
        warning = "bcrypt truncates passwords longer than 72 UTF-8 bytes";
      }
      const saltBytes = resolveBinarySalt(opts.salt, opts.saltEncoding, 16, 16);
      const costFactor = Math.max(4, Math.min(31, Math.floor(opts.bcryptCost ?? 10)));
      const version = opts.bcryptVersion ?? "2b";
      const rawHash = await bcrypt({
        password: opts.password,
        salt: saltBytes,
        costFactor,
        outputType: "encoded",
      });
      // hash-wasm emits $2a$; replace prefix with requested $2b$/$2y$/$2a$
      hash = `$${version}$${rawHash.slice(4)}`;
      break;
    }

    case "yescrypt": {
      const y = await getYescrypt();
      const saltBytes = resolveBinarySalt(opts.salt, opts.saltEncoding, 16);
      const nLog2 = Math.max(4, Math.min(20, Math.floor(opts.yescryptNLog2 ?? 12)));
      const N = 2 ** nLog2;
      const r = Math.max(1, Math.min(128, Math.floor(opts.yescryptR ?? 32)));
      const p = Math.max(1, Math.min(16, Math.floor(opts.yescryptP ?? 1)));
      const t = Math.max(0, Math.min(16, Math.floor(opts.yescryptT ?? 0)));
      const g = Math.max(0, Math.min(16, Math.floor(opts.yescryptG ?? 0)));
      hash = y.yescrypt_hash(textEncoder.encode(opts.password), saltBytes, N, r, p, t, YESCRYPT_DEFAULTS, g);
      if (!hash) {
        throw new Error("yescrypt_hash failed (check parameters or memory limit)");
      }
      break;
    }

    case "scrypt": {
      const saltBytes = resolveBinarySalt(opts.salt, opts.saltEncoding, 16);
      const ln = Math.max(4, Math.min(20, Math.floor(opts.scryptNLog2 ?? 14)));
      const N = 2 ** ln;
      const r = Math.max(1, Math.min(64, Math.floor(opts.scryptR ?? 8)));
      const p = Math.max(1, Math.min(16, Math.floor(opts.scryptP ?? 1)));
      const hashLength = Math.max(16, Math.min(128, Math.floor(opts.scryptHashLength ?? 32)));
      const dk = await scrypt({
        password: opts.password,
        salt: saltBytes,
        costFactor: N,
        blockSize: r,
        parallelism: p,
        hashLength,
        outputType: "binary",
      });
      hash = `$scrypt$ln=${ln},r=${r},p=${p}$${toBase64(saltBytes, false)}$${toBase64(dk, false)}`;
      break;
    }

    case "sha512crypt":
    case "sha256crypt": {
      const saltStr = opts.salt && opts.salt.length > 0 ? opts.salt : randomCryptSaltString(16);
      const rounds = opts.shaCryptRounds ?? 5000;
      hash = await computeShaCrypt(
        opts.algorithm === "sha512crypt" ? "sha512" : "sha256",
        opts.password,
        saltStr,
        rounds,
        rounds !== 5000,
      );
      break;
    }

    case "md5crypt":
    case "apr1": {
      const saltStr = opts.salt && opts.salt.length > 0 ? opts.salt : randomCryptSaltString(8);
      hash = await computeMd5Crypt(opts.password, saltStr, opts.algorithm === "md5crypt" ? "$1$" : "$apr1$");
      break;
    }

    case "pbkdf2-sha256":
    case "pbkdf2-sha512": {
      const is512 = opts.algorithm === "pbkdf2-sha512";
      const saltBytes = resolveBinarySalt(opts.salt, opts.saltEncoding, 16);
      const iterations = Math.max(1000, Math.floor(opts.pbkdf2Iterations ?? (is512 ? 210000 : 600000)));
      const hashLength = Math.max(16, Math.min(128, Math.floor(opts.pbkdf2HashLength ?? (is512 ? 64 : 32))));
      const dk = await derivePbkdf2(opts.password, saltBytes, iterations, is512 ? "SHA-512" : "SHA-256", hashLength);
      const saltB64 = toBase64(saltBytes, false).replace(/\+/g, ".");
      const dkB64 = toBase64(dk, false).replace(/\+/g, ".");
      hash = `$pbkdf2-${is512 ? "sha512" : "sha256"}$${iterations}$${saltB64}$${dkB64}`;
      break;
    }

    case "django-pbkdf2-sha256":
    case "django-pbkdf2-sha512": {
      const is512 = opts.algorithm === "django-pbkdf2-sha512";
      const saltStr = opts.salt && opts.salt.length > 0 ? opts.salt : randomDjangoSaltString(22);
      if (saltStr.includes("$")) {
        throw new Error("Django salt cannot contain '$'");
      }
      const iterations = Math.max(1000, Math.floor(opts.pbkdf2Iterations ?? (is512 ? 210000 : 600000)));
      const hashLength = is512 ? 64 : 32;
      const saltUtf8 = textEncoder.encode(saltStr);
      const saltBuf = new Uint8Array(new ArrayBuffer(saltUtf8.length));
      saltBuf.set(saltUtf8);
      const dk = await derivePbkdf2(opts.password, saltBuf, iterations, is512 ? "SHA-512" : "SHA-256", hashLength);
      hash = `pbkdf2_${is512 ? "sha512" : "sha256"}$${iterations}$${saltStr}$${toBase64(dk, true)}`;
      break;
    }
  }

  const elapsedMs = Math.round(performance.now() - start);
  return {
    hash,
    elapsedMs,
    parsed: parsePasswordHash(hash),
    warning,
  };
}

// ============================================================================
// Verify Password Hash (auto-detects format)
// ============================================================================

export async function verifyPasswordHash(password: string, rawHash: string): Promise<HashVerifyResult> {
  const start = performance.now();
  const hash = rawHash.trim();
  if (!hash) {
    throw new Error("Hash string is empty");
  }

  const parsed = parsePasswordHash(hash);
  if (!parsed) {
    throw new Error("Unrecognized or malformed password hash format");
  }
  if (!parsed.supported) {
    throw new Error(`Unsupported hash variant: ${parsed.algorithm}`);
  }

  let valid = false;

  if (hash.startsWith("$argon2id$") || hash.startsWith("$argon2i$") || hash.startsWith("$argon2d$")) {
    valid = await argon2Verify({ password, hash });
  } else if (/^\$2[aby]\$/.test(hash)) {
    valid = await bcryptVerify({ password, hash });
  } else if (hash.startsWith("$y$")) {
    const dec = decodeYescryptHash(hash);
    const y = await getYescrypt();
    const recomputed = y.yescrypt_hash(
      textEncoder.encode(password),
      dec.saltBytes,
      dec.N,
      dec.r,
      dec.p,
      dec.t,
      dec.flags,
      dec.g,
    );
    valid = constantTimeEqualStrings(recomputed, hash);
  } else if (hash.startsWith("$scrypt$")) {
    const m = hash.match(/^\$scrypt\$ln=(\d+),r=(\d+),p=(\d+)\$([A-Za-z0-9+/=._-]+)\$([A-Za-z0-9+/=._-]+)$/);
    if (!m) throw new Error("Invalid $scrypt$ hash");
    const ln = Number(m[1]);
    const r = Number(m[2]);
    const p = Number(m[3]);
    const saltBytes = fromBase64(m[4]);
    const expectedDk = fromBase64(m[5]);
    const actualDk = await scrypt({
      password,
      salt: saltBytes,
      costFactor: 2 ** ln,
      blockSize: r,
      parallelism: p,
      hashLength: expectedDk.length,
      outputType: "binary",
    });
    valid = constantTimeEqualBytes(actualDk, expectedDk);
  } else if (hash.startsWith("$6$") || hash.startsWith("$5$")) {
    const m = hash.match(/^\$(5|6)\$(?:rounds=(\d+)\$)?([^$]{0,16})\$([.\/0-9A-Za-z]+)$/);
    if (!m) throw new Error("Invalid SHA-crypt hash");
    const variant = m[1] === "6" ? "sha512" : "sha256";
    const hasExplicitRounds = m[2] !== undefined;
    const rounds = hasExplicitRounds ? Number(m[2]) : 5000;
    const salt = m[3];
    const recomputed = await computeShaCrypt(variant, password, salt, rounds, hasExplicitRounds);
    valid = constantTimeEqualStrings(recomputed, hash);
  } else if (hash.startsWith("$1$") || hash.startsWith("$apr1$")) {
    const m = hash.match(/^\$(1|apr1)\$([^$]{0,8})\$([.\/0-9A-Za-z]{22})$/);
    if (!m) throw new Error("Invalid MD5-crypt hash");
    const magic = m[1] === "1" ? "$1$" : "$apr1$";
    const recomputed = await computeMd5Crypt(password, m[2], magic);
    valid = constantTimeEqualStrings(recomputed, hash);
  } else if (hash.startsWith("$pbkdf2-")) {
    const m = hash.match(
      /^\$pbkdf2-(sha1|sha256|sha512)\$(\d+)\$([A-Za-z0-9+/=._-]+)\$([A-Za-z0-9+/=._-]+)$/,
    );
    if (!m) throw new Error("Invalid PBKDF2 hash");
    const alg = m[1] === "sha512" ? "SHA-512" : m[1] === "sha256" ? "SHA-256" : "SHA-1";
    const iterations = Number(m[2]);
    const saltBytes = fromBase64(m[3]);
    const expectedDk = fromBase64(m[4]);
    const actualDk = await derivePbkdf2(password, saltBytes, iterations, alg, expectedDk.length);
    valid = constantTimeEqualBytes(actualDk, expectedDk);
  } else if (hash.startsWith("pbkdf2_")) {
    const m = hash.match(/^pbkdf2_(sha1|sha256|sha512)\$(\d+)\$([^$]+)\$([A-Za-z0-9+/=]+)$/);
    if (!m) throw new Error("Invalid Django PBKDF2 hash");
    const alg = m[1] === "sha512" ? "SHA-512" : m[1] === "sha256" ? "SHA-256" : "SHA-1";
    const iterations = Number(m[2]);
    const saltUtf8 = textEncoder.encode(m[3]);
    const saltBuf = new Uint8Array(new ArrayBuffer(saltUtf8.length));
    saltBuf.set(saltUtf8);
    const expectedDk = fromBase64(m[4]);
    const actualDk = await derivePbkdf2(password, saltBuf, iterations, alg, expectedDk.length);
    valid = constantTimeEqualBytes(actualDk, expectedDk);
  } else {
    throw new Error(`Unsupported hash format: ${parsed.algorithm}`);
  }

  return {
    valid,
    elapsedMs: Math.round(performance.now() - start),
    parsed,
  };
}
