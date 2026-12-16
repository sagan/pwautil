// Rclone crypt compatible key derivation, file content encryption/decryption,
// and filename encryption/decryption.
// Matches rclone/backend/crypt/cipher.go.

import { scrypt } from "hash-wasm";
import { Aes256BlockCipher, emeDecrypt, emeEncrypt, pkcs7Pad, pkcs7Unpad } from "./eme";
import {
  decodeFilenameBytes,
  encodeFilenameBytes,
  type FilenameEncoding,
} from "./filename-encoding";
import {
  SECRETBOX_NONCE_SIZE,
  SECRETBOX_OVERHEAD,
  secretboxOpen,
  secretboxSeal,
} from "./nacl-secretbox";

export type FilenameEncryptionMode = "standard" | "obfuscate" | "off";

export interface RcloneCryptKeys {
  dataKey: Uint8Array; // 32 bytes (NaCl SecretBox)
  nameKey: Uint8Array; // 32 bytes (AES-256 EME / obfuscate)
  nameTweak: Uint8Array; // 16 bytes (EME tweak)
}

export interface FilenameCryptOptions {
  mode: FilenameEncryptionMode;
  encoding: FilenameEncoding;
  directoryNameEncryption: boolean;
  suffix: string;
}

// Default salt from rclone/backend/crypt/cipher.go
const DEFAULT_SALT = new Uint8Array([
  0xa8, 0x0d, 0xf4, 0x3a, 0x8f, 0xbd, 0x03, 0x08,
  0xa7, 0xca, 0xb8, 0x3e, 0x58, 0x1f, 0x86, 0xb1,
]);

// File format constants from rclone/backend/crypt/cipher.go
export const FILE_MAGIC = new Uint8Array([0x52, 0x43, 0x4c, 0x4f, 0x4e, 0x45, 0x00, 0x00]); // "RCLONE\x00\x00"
export const FILE_HEADER_SIZE = FILE_MAGIC.length + SECRETBOX_NONCE_SIZE; // 32
export const BLOCK_HEADER_SIZE = SECRETBOX_OVERHEAD; // 16
export const BLOCK_DATA_SIZE = 64 * 1024; // 65536
export const BLOCK_SIZE = BLOCK_HEADER_SIZE + BLOCK_DATA_SIZE; // 65552

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

/**
 * Derives the 80-byte rclone crypt key material (dataKey[32], nameKey[32], nameTweak[16])
 * using scrypt(password, salt, N=16384, r=8, p=1, dkLen=80).
 * If password is empty, rclone uses 80 zero bytes without running scrypt.
 */
export async function deriveRcloneCryptKeys(
  password: string,
  salt: string = "",
): Promise<RcloneCryptKeys> {
  let keyBytes: Uint8Array;
  if (password === "") {
    keyBytes = new Uint8Array(80);
  } else {
    const saltBytes = salt === "" ? DEFAULT_SALT : textEncoder.encode(salt);
    keyBytes = await scrypt({
      password,
      salt: saltBytes,
      costFactor: 16384,
      blockSize: 8,
      parallelism: 1,
      hashLength: 80,
      outputType: "binary",
    });
  }

  return {
    dataKey: keyBytes.slice(0, 32),
    nameKey: keyBytes.slice(32, 64),
    nameTweak: keyBytes.slice(64, 80),
  };
}

/**
 * Increments a 24-byte nonce in little-endian order (matches rclone nonce.increment()).
 */
function incrementNonce(nonce: Uint8Array): void {
  for (let i = 0; i < nonce.length; i++) {
    const digit = nonce[i];
    const next = (digit + 1) & 0xff;
    nonce[i] = next;
    if (next >= digit) {
      break;
    }
  }
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Encrypts file content in rclone crypt format:
 *   "RCLONE\x00\x00" (8B) || nonce (24B) || secretbox(block_0) || secretbox(block_1) || ...
 */
export async function encryptFileContent(
  plaintext: Uint8Array,
  keys: RcloneCryptKeys,
  onProgress?: (processedBytes: number, totalBytes: number) => void,
  customNonce?: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const nonce = new Uint8Array(SECRETBOX_NONCE_SIZE);
  if (customNonce) {
    if (customNonce.length !== SECRETBOX_NONCE_SIZE) {
      throw new Error("Nonce must be 24 bytes");
    }
    nonce.set(customNonce);
  } else {
    crypto.getRandomValues(nonce);
  }

  const totalBlocks = plaintext.length === 0 ? 0 : Math.ceil(plaintext.length / BLOCK_DATA_SIZE);
  const outLen = FILE_HEADER_SIZE + plaintext.length + totalBlocks * BLOCK_HEADER_SIZE;
  const out = new Uint8Array(new ArrayBuffer(outLen));

  out.set(FILE_MAGIC, 0);
  out.set(nonce, FILE_MAGIC.length);

  const curNonce = new Uint8Array(nonce);
  let inOffset = 0;
  let outOffset = FILE_HEADER_SIZE;
  let blocksSinceYield = 0;

  while (inOffset < plaintext.length) {
    const chunkEnd = Math.min(inOffset + BLOCK_DATA_SIZE, plaintext.length);
    const chunk = plaintext.subarray(inOffset, chunkEnd);
    const sealed = secretboxSeal(chunk, curNonce, keys.dataKey);
    out.set(sealed, outOffset);
    inOffset = chunkEnd;
    outOffset += sealed.length;
    incrementNonce(curNonce);

    blocksSinceYield++;
    if (blocksSinceYield >= 32) {
      blocksSinceYield = 0;
      onProgress?.(inOffset, plaintext.length);
      await yieldToEventLoop();
    }
  }

  onProgress?.(plaintext.length, plaintext.length);
  return out;
}

/**
 * Decrypts rclone crypt file content.
 */
export async function decryptFileContent(
  ciphertext: Uint8Array,
  keys: RcloneCryptKeys,
  onProgress?: (processedBytes: number, totalBytes: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  if (ciphertext.length < FILE_HEADER_SIZE) {
    throw new Error("File is too short to be a valid rclone crypt file (minimum 32 bytes)");
  }
  for (let i = 0; i < FILE_MAGIC.length; i++) {
    if (ciphertext[i] !== FILE_MAGIC[i]) {
      throw new Error('Invalid rclone crypt file magic header (expected "RCLONE\\x00\\x00")');
    }
  }

  const curNonce = new Uint8Array(ciphertext.subarray(FILE_MAGIC.length, FILE_HEADER_SIZE));
  const bodyLen = ciphertext.length - FILE_HEADER_SIZE;

  if (bodyLen === 0) {
    onProgress?.(ciphertext.length, ciphertext.length);
    return new Uint8Array(new ArrayBuffer(0));
  }

  const fullBlocks = Math.floor(bodyLen / BLOCK_SIZE);
  const rem = bodyLen % BLOCK_SIZE;
  if (rem > 0 && rem < BLOCK_HEADER_SIZE) {
    throw new Error("Encrypted file is truncated or corrupted (incomplete trailing block)");
  }

  const totalBlocks = fullBlocks + (rem > 0 ? 1 : 0);
  const plainLen = bodyLen - totalBlocks * BLOCK_HEADER_SIZE;
  const out = new Uint8Array(new ArrayBuffer(plainLen));

  let inOffset = FILE_HEADER_SIZE;
  let outOffset = 0;
  let blocksSinceYield = 0;

  while (inOffset < ciphertext.length) {
    const chunkEnd = Math.min(inOffset + BLOCK_SIZE, ciphertext.length);
    const block = ciphertext.subarray(inOffset, chunkEnd);
    const opened = secretboxOpen(block, curNonce, keys.dataKey);
    out.set(opened, outOffset);
    inOffset = chunkEnd;
    outOffset += opened.length;
    incrementNonce(curNonce);

    blocksSinceYield++;
    if (blocksSinceYield >= 32) {
      blocksSinceYield = 0;
      onProgress?.(inOffset, ciphertext.length);
      await yieldToEventLoop();
    }
  }

  onProgress?.(ciphertext.length, ciphertext.length);
  return out;
}

// ============================================================================
// Filename Encryption / Decryption
// ============================================================================

function encryptStandardSegment(
  segment: string,
  cipher: Aes256BlockCipher,
  tweak: Uint8Array,
  encoding: FilenameEncoding,
): string {
  if (segment === "") return "";
  const raw = textEncoder.encode(segment);
  const padded = pkcs7Pad(raw, 16);
  const encrypted = emeEncrypt(cipher, tweak, padded);
  return encodeFilenameBytes(encrypted, encoding);
}

function decryptStandardSegment(
  segment: string,
  cipher: Aes256BlockCipher,
  tweak: Uint8Array,
  encoding: FilenameEncoding,
): string {
  if (segment === "") return "";
  const raw = decodeFilenameBytes(segment, encoding);
  if (raw.length === 0 || raw.length % 16 !== 0) {
    throw new Error("Decoded filename length is not a multiple of 16 bytes");
  }
  const decrypted = emeDecrypt(cipher, tweak, raw);
  const unpadded = pkcs7Unpad(decrypted, 16);
  return textDecoder.decode(unpadded);
}

function keySum(nameKey: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < nameKey.length; i++) {
    sum += nameKey[i];
  }
  return sum;
}

function obfuscateSegment(plaintext: string, nameKey: Uint8Array): string {
  if (plaintext === "") return "";
  let dir = 0;
  const codePoints: number[] = [];
  for (const ch of plaintext) {
    const cp = ch.codePointAt(0)!;
    codePoints.push(cp);
    dir += cp;
  }
  dir = dir % 256;

  let result = `${dir}.`;
  dir += keySum(nameKey);

  for (const r of codePoints) {
    if (r === 0x21) {
      // '!'
      result += "!!";
    } else if (r >= 0x30 && r <= 0x39) {
      // '0'..'9'
      const thisdir = (dir % 9) + 1;
      const next = 0x30 + ((r - 0x30 + thisdir) % 10);
      result += String.fromCodePoint(next);
    } else if ((r >= 0x41 && r <= 0x5a) || (r >= 0x61 && r <= 0x7a)) {
      // 'A'..'Z', 'a'..'z' (combined 52-char ring, shift in 1..25)
      const thisdir = (dir % 25) + 1;
      const pos = r >= 0x61 ? r - 0x61 + 26 : r - 0x41;
      const nextPos = (pos + thisdir) % 52;
      const next = nextPos >= 26 ? 0x61 + (nextPos - 26) : 0x41 + nextPos;
      result += String.fromCodePoint(next);
    } else if (r >= 0xa0 && r <= 0xff) {
      // Latin-1 supplement (96 chars)
      const thisdir = (dir % 95) + 1;
      const next = 0xa0 + ((r - 0xa0 + thisdir) % 96);
      result += String.fromCodePoint(next);
    } else if (r >= 0x100) {
      // Unicode rotated within its 256-codepoint block (rclone uses dir%127 + 1)
      const thisdir = (dir % 127) + 1;
      const base = r - (r % 256);
      const next = base + ((r - base + thisdir) % 256);
      result += String.fromCodePoint(next);
    } else {
      result += String.fromCodePoint(r);
    }
  }
  return result;
}

function deobfuscateSegment(ciphertext: string, nameKey: Uint8Array): string {
  if (ciphertext === "") return "";
  const dotIdx = ciphertext.indexOf(".");
  if (dotIdx === -1) {
    throw new Error("Not a valid obfuscated filename (missing '.' prefix)");
  }
  const prefix = ciphertext.slice(0, dotIdx);
  const rest = ciphertext.slice(dotIdx + 1);
  if (prefix === "!") {
    return rest;
  }
  if (!/^\d+$/.test(prefix)) {
    throw new Error("Not a valid obfuscated filename (invalid numeric prefix)");
  }
  let dir = parseInt(prefix, 10);
  if (dir < 0 || dir > 255) {
    throw new Error("Invalid obfuscated filename prefix range");
  }
  dir += keySum(nameKey);

  const codePoints: number[] = [];
  for (const ch of rest) {
    codePoints.push(ch.codePointAt(0)!);
  }

  let result = "";
  let inQuote = false;
  for (const r of codePoints) {
    if (inQuote) {
      result += String.fromCodePoint(r);
      inQuote = false;
      continue;
    }
    if (r === 0x21) {
      inQuote = true;
      continue;
    }
    if (r >= 0x30 && r <= 0x39) {
      const thisdir = (dir % 9) + 1;
      const next = 0x30 + (((r - 0x30 - thisdir) % 10) + 10) % 10;
      result += String.fromCodePoint(next);
    } else if ((r >= 0x41 && r <= 0x5a) || (r >= 0x61 && r <= 0x7a)) {
      const thisdir = (dir % 25) + 1;
      const pos = r >= 0x61 ? r - 0x61 + 26 : r - 0x41;
      const nextPos = (((pos - thisdir) % 52) + 52) % 52;
      const next = nextPos >= 26 ? 0x61 + (nextPos - 26) : 0x41 + nextPos;
      result += String.fromCodePoint(next);
    } else if (r >= 0xa0 && r <= 0xff) {
      const thisdir = (dir % 95) + 1;
      const next = 0xa0 + (((r - 0xa0 - thisdir) % 96) + 96) % 96;
      result += String.fromCodePoint(next);
    } else if (r >= 0x100) {
      const thisdir = (dir % 127) + 1;
      const base = r - (r % 256);
      const next = base + (((r - base - thisdir) % 256) + 256) % 256;
      result += String.fromCodePoint(next);
    } else {
      result += String.fromCodePoint(r);
    }
  }
  return result;
}

function effectiveSuffix(suffix: string): string {
  if (!suffix || suffix.toLowerCase() === "none") return "";
  return suffix;
}

/**
 * Encrypts a file path (forward-slash separated) according to rclone crypt options.
 */
export function encryptFileName(
  path: string,
  keys: RcloneCryptKeys,
  options: FilenameCryptOptions,
): string {
  if (path === "") return "";
  if (options.mode === "off") {
    const sfx = effectiveSuffix(options.suffix);
    return path + sfx;
  }

  const segments = path.split("/");
  const cipher = options.mode === "standard" ? new Aes256BlockCipher(keys.nameKey) : null;

  const transformSeg = (seg: string) => {
    if (seg === "") return "";
    if (options.mode === "standard") {
      return encryptStandardSegment(seg, cipher!, keys.nameTweak, options.encoding);
    }
    return obfuscateSegment(seg, keys.nameKey);
  };

  if (options.directoryNameEncryption) {
    return segments.map(transformSeg).join("/");
  }
  // Only encrypt the last segment (filename)
  const lastIdx = segments.length - 1;
  segments[lastIdx] = transformSeg(segments[lastIdx]);
  return segments.join("/");
}

/**
 * Decrypts a file path (forward-slash separated) according to rclone crypt options.
 */
export function decryptFileName(
  path: string,
  keys: RcloneCryptKeys,
  options: FilenameCryptOptions,
): string {
  if (path === "") return "";
  if (options.mode === "off") {
    const sfx = effectiveSuffix(options.suffix);
    if (sfx && !path.endsWith(sfx)) {
      throw new Error(`Encrypted filename does not end with expected suffix "${sfx}"`);
    }
    return sfx ? path.slice(0, -sfx.length) : path;
  }

  const segments = path.split("/");
  const cipher = options.mode === "standard" ? new Aes256BlockCipher(keys.nameKey) : null;

  const transformSeg = (seg: string) => {
    if (seg === "") return "";
    if (options.mode === "standard") {
      return decryptStandardSegment(seg, cipher!, keys.nameTweak, options.encoding);
    }
    return deobfuscateSegment(seg, keys.nameKey);
  };

  if (options.directoryNameEncryption) {
    return segments.map(transformSeg).join("/");
  }
  const lastIdx = segments.length - 1;
  segments[lastIdx] = transformSeg(segments[lastIdx]);
  return segments.join("/");
}
