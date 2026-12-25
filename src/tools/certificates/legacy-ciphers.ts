/**
 * Pure TypeScript legacy cryptographic primitives needed for full compatibility with
 * PKCS#12 (.p12/.pfx), OpenSSL legacy encrypted PEM keys, and PBES1/PBES2:
 * - PKCS#12 KDF (RFC 7292 Appendix B)
 * - 3DES-CBC (DES-EDE3-CBC)
 * - RC2-CBC (40/64/128-bit)
 * - OpenSSL EVP_BytesToKey (MD5-based)
 * - PKCS#7 padding / unpadding
 */
import { md5 } from "hash-wasm";
import { concatBytes, hexToBytes, toArrayBuffer } from "./asn1";

// ============================================================================
// PKCS#7 Padding
// ============================================================================

export function pkcs7Pad(data: Uint8Array, blockSize: number): Uint8Array<ArrayBuffer> {
  const padLen = blockSize - (data.length % blockSize);
  const out = new Uint8Array(new ArrayBuffer(data.length + padLen));
  out.set(data);
  out.fill(padLen, data.length);
  return out;
}

export function pkcs7Unpad(data: Uint8Array, blockSize: number): Uint8Array<ArrayBuffer> {
  if (data.length === 0 || data.length % blockSize !== 0) {
    throw new Error("Invalid padded length");
  }
  const padLen = data[data.length - 1];
  if (padLen < 1 || padLen > blockSize) {
    throw new Error("Invalid decryption padding (wrong password?)");
  }
  for (let i = data.length - padLen; i < data.length; i++) {
    if (data[i] !== padLen) {
      throw new Error("Invalid decryption padding (wrong password?)");
    }
  }
  const out = new Uint8Array(new ArrayBuffer(data.length - padLen));
  out.set(data.subarray(0, data.length - padLen));
  return out;
}

// ============================================================================
// PKCS#12 Key Derivation Function (RFC 7292 Appendix B)
// ============================================================================

export function encodePkcs12Password(password: string): Uint8Array<ArrayBuffer> {
  if (password.length === 0) {
    // Empty password in PKCS#12 is a single UTF-16BE NUL terminator (0x00, 0x00)
    return new Uint8Array(new ArrayBuffer(2));
  }
  const out = new Uint8Array(new ArrayBuffer((password.length + 1) * 2));
  for (let i = 0; i < password.length; i++) {
    const code = password.charCodeAt(i);
    out[i * 2] = (code >>> 8) & 0xff;
    out[i * 2 + 1] = code & 0xff;
  }
  // Trailing 0x00, 0x00 already zero-initialized
  return out;
}

export async function pkcs12Kdf(
  password: string,
  salt: Uint8Array,
  iterations: number,
  id: 1 | 2 | 3, // 1=key, 2=IV, 3=MAC
  length: number,
  hashAlg: "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512" = "SHA-1",
): Promise<Uint8Array<ArrayBuffer>> {
  const u = hashAlg === "SHA-1" ? 20 : hashAlg === "SHA-256" ? 32 : hashAlg === "SHA-384" ? 48 : 64;
  const v = hashAlg === "SHA-384" || hashAlg === "SHA-512" ? 128 : 64;

  const D = new Uint8Array(v).fill(id);

  const repeatToMultiple = (src: Uint8Array): Uint8Array => {
    if (src.length === 0) return new Uint8Array(0);
    const total = v * Math.ceil(src.length / v);
    const buf = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      buf[i] = src[i % src.length];
    }
    return buf;
  };

  const S = repeatToMultiple(salt);
  const P = repeatToMultiple(encodePkcs12Password(password));
  const I = concatBytes(S, P);

  const c = Math.ceil(length / u);
  const result = new Uint8Array(new ArrayBuffer(c * u));

  for (let i = 0; i < c; i++) {
    let A = new Uint8Array(await crypto.subtle.digest(hashAlg, toArrayBuffer(concatBytes(D, I))));
    for (let j = 1; j < iterations; j++) {
      A = new Uint8Array(await crypto.subtle.digest(hashAlg, toArrayBuffer(A)));
    }
    result.set(A, i * u);

    if (i < c - 1) {
      const B = new Uint8Array(v);
      for (let k = 0; k < v; k++) {
        B[k] = A[k % A.length];
      }
      // For each v-byte block I_j in I: I_j = (I_j + B + 1) mod 2^(8*v)
      for (let j = 0; j < I.length; j += v) {
        let carry = 1;
        for (let k = v - 1; k >= 0; k--) {
          const sum = I[j + k] + B[k] + carry;
          I[j + k] = sum & 0xff;
          carry = sum >>> 8;
        }
      }
    }
  }

  return result.slice(0, length);
}

// ============================================================================
// OpenSSL EVP_BytesToKey (MD5) for legacy PEM DEK-Info
// ============================================================================

export async function evpBytesToKeyMd5(
  password: string,
  salt8: Uint8Array,
  keyLen: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const passBytes = new TextEncoder().encode(password);
  const derived: Uint8Array[] = [];
  let total = 0;
  let prev = new Uint8Array(0);
  while (total < keyLen) {
    const input = concatBytes(prev, passBytes, salt8);
    const hex = await md5(input);
    prev = hexToBytes(hex);
    derived.push(prev);
    total += prev.length;
  }
  return concatBytes(...derived).slice(0, keyLen);
}

// ============================================================================
// Pure TypeScript DES / 3DES-CBC (FIPS 46-3)
// ============================================================================

const IP = [
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
];

const FP = [
  40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25,
];

const E_BIT = [
  32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9, 8, 9, 10, 11,
  12, 13, 12, 13, 14, 15, 16, 17, 16, 17, 18, 19, 20, 21, 20, 21,
  22, 23, 24, 25, 24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1,
];

const P_BOX = [
  16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10,
  2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25,
];

const PC1 = [
  57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18,
  10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22,
  14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4,
];

const PC2 = [
  14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4,
  26, 8, 16, 7, 27, 20, 13, 2, 41, 52, 31, 37, 47, 55, 30, 40,
  51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32,
];

const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];

const S_BOX = [
  [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
  [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
  [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
  [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
  [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
  [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
  [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
  [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11],
];

function getBit64(hi: number, lo: number, pos1: number): number {
  const idx = pos1 - 1;
  return idx < 32 ? (hi >>> (31 - idx)) & 1 : (lo >>> (63 - idx)) & 1;
}

function permute64(hi: number, lo: number, table: number[]): [number, number] {
  let outHi = 0;
  let outLo = 0;
  for (let i = 0; i < 32; i++) {
    outHi = (outHi << 1) | getBit64(hi, lo, table[i]);
  }
  for (let i = 32; i < 64; i++) {
    outLo = (outLo << 1) | getBit64(hi, lo, table[i]);
  }
  return [outHi >>> 0, outLo >>> 0];
}

function desKeySchedule(key8: Uint8Array): [number, number][] {
  const kh = ((key8[0] << 24) | (key8[1] << 16) | (key8[2] << 8) | key8[3]) >>> 0;
  const kl = ((key8[4] << 24) | (key8[5] << 16) | (key8[6] << 8) | key8[7]) >>> 0;
  let C = 0;
  let D = 0;
  for (let i = 0; i < 28; i++) C = (C << 1) | getBit64(kh, kl, PC1[i]);
  for (let i = 28; i < 56; i++) D = (D << 1) | getBit64(kh, kl, PC1[i]);
  C >>>= 0;
  D >>>= 0;

  const subkeys: [number, number][] = [];
  for (let r = 0; r < 16; r++) {
    const s = SHIFTS[r];
    C = (((C << s) | (C >>> (28 - s))) & 0x0fffffff) >>> 0;
    D = (((D << s) | (D >>> (28 - s))) & 0x0fffffff) >>> 0;
    let kHi = 0;
    let kLo = 0;
    for (let i = 0; i < 24; i++) {
      const p = PC2[i] - 1;
      const bit = p < 28 ? (C >>> (27 - p)) & 1 : (D >>> (55 - p)) & 1;
      kHi = (kHi << 1) | bit;
    }
    for (let i = 24; i < 48; i++) {
      const p = PC2[i] - 1;
      const bit = p < 28 ? (C >>> (27 - p)) & 1 : (D >>> (55 - p)) & 1;
      kLo = (kLo << 1) | bit;
    }
    subkeys.push([kHi >>> 0, kLo >>> 0]);
  }
  return subkeys;
}

function desBlock(hi: number, lo: number, subkeys: [number, number][], decrypt: boolean): [number, number] {
  let [L, R] = permute64(hi, lo, IP);
  for (let r = 0; r < 16; r++) {
    const [kHi, kLo] = subkeys[decrypt ? 15 - r : r];
    let eHi = 0;
    let eLo = 0;
    for (let i = 0; i < 24; i++) eHi = (eHi << 1) | ((R >>> (32 - E_BIT[i])) & 1);
    for (let i = 24; i < 48; i++) eLo = (eLo << 1) | ((R >>> (32 - E_BIT[i])) & 1);
    eHi = (eHi ^ kHi) >>> 0;
    eLo = (eLo ^ kLo) >>> 0;

    let sOut = 0;
    for (let b = 0; b < 8; b++) {
      const six = b < 4 ? (eHi >>> ((3 - b) * 6)) & 0x3f : (eLo >>> ((7 - b) * 6)) & 0x3f;
      const row = ((six & 0x20) >>> 4) | (six & 1);
      const col = (six >>> 1) & 0x0f;
      sOut = (sOut << 4) | S_BOX[b][row * 16 + col];
    }
    let pOut = 0;
    for (let i = 0; i < 32; i++) {
      pOut = (pOut << 1) | ((sOut >>> (32 - P_BOX[i])) & 1);
    }
    const nextR = (L ^ pOut) >>> 0;
    L = R;
    R = nextR;
  }
  return permute64(R, L, FP);
}

export function tripleDesCbcDecrypt(
  ciphertext: Uint8Array,
  key24: Uint8Array,
  iv8: Uint8Array,
): Uint8Array<ArrayBuffer> {
  if (ciphertext.length % 8 !== 0) throw new Error("3DES ciphertext length must be multiple of 8");
  const k1 = desKeySchedule(key24.subarray(0, 8));
  const k2 = desKeySchedule(key24.subarray(8, 16));
  const k3 = desKeySchedule(key24.subarray(16, 24));
  const out = new Uint8Array(new ArrayBuffer(ciphertext.length));

  let prevHi = ((iv8[0] << 24) | (iv8[1] << 16) | (iv8[2] << 8) | iv8[3]) >>> 0;
  let prevLo = ((iv8[4] << 24) | (iv8[5] << 16) | (iv8[6] << 8) | iv8[7]) >>> 0;

  for (let i = 0; i < ciphertext.length; i += 8) {
    const cHi = ((ciphertext[i] << 24) | (ciphertext[i + 1] << 16) | (ciphertext[i + 2] << 8) | ciphertext[i + 3]) >>> 0;
    const cLo = ((ciphertext[i + 4] << 24) | (ciphertext[i + 5] << 16) | (ciphertext[i + 6] << 8) | ciphertext[i + 7]) >>> 0;

    let [h, l] = desBlock(cHi, cLo, k3, true);
    [h, l] = desBlock(h, l, k2, false);
    [h, l] = desBlock(h, l, k1, true);

    h = (h ^ prevHi) >>> 0;
    l = (l ^ prevLo) >>> 0;

    out[i] = (h >>> 24) & 0xff;
    out[i + 1] = (h >>> 16) & 0xff;
    out[i + 2] = (h >>> 8) & 0xff;
    out[i + 3] = h & 0xff;
    out[i + 4] = (l >>> 24) & 0xff;
    out[i + 5] = (l >>> 16) & 0xff;
    out[i + 6] = (l >>> 8) & 0xff;
    out[i + 7] = l & 0xff;

    prevHi = cHi;
    prevLo = cLo;
  }
  return pkcs7Unpad(out, 8);
}

// ============================================================================
// Pure TypeScript RC2-CBC (RFC 2268) — for legacy PKCS#12 (40-bit & 128-bit)
// ============================================================================

const RC2_PITABLE = [
  0xd9, 0x78, 0xf9, 0xc4, 0x19, 0xdd, 0xb5, 0xed, 0x28, 0xe9, 0xfd, 0x79, 0x4a, 0xa0, 0xd8, 0x9d,
  0xc6, 0x7e, 0x37, 0x83, 0x2b, 0x76, 0x53, 0x8e, 0x62, 0x4c, 0x64, 0x88, 0x44, 0x8b, 0xfb, 0xa2,
  0x17, 0x9a, 0x59, 0xf5, 0x87, 0xb3, 0x4f, 0x13, 0x61, 0x45, 0x6d, 0x8d, 0x09, 0x81, 0x7d, 0x32,
  0xbd, 0x8f, 0x40, 0xeb, 0x86, 0xb7, 0x7b, 0x0b, 0xf0, 0x95, 0x21, 0x22, 0x5c, 0x6b, 0x4e, 0x82,
  0x54, 0xd6, 0x65, 0x93, 0xce, 0x60, 0xb2, 0x1c, 0x73, 0x56, 0xc0, 0x14, 0xa7, 0x8c, 0xf1, 0xdc,
  0x12, 0x75, 0xca, 0x1f, 0x3b, 0xbe, 0xe4, 0xd1, 0x42, 0x3d, 0xd4, 0x30, 0xa3, 0x3c, 0xb6, 0x26,
  0x6f, 0xbf, 0x0e, 0xda, 0x46, 0x69, 0x07, 0x57, 0x27, 0xf2, 0x1d, 0x9b, 0xbc, 0x94, 0x43, 0x03,
  0xf8, 0x11, 0xc7, 0xf6, 0x90, 0xef, 0x3e, 0xe7, 0x06, 0xc3, 0xd5, 0x2f, 0xc8, 0x66, 0x1e, 0xd7,
  0x08, 0xe8, 0xea, 0xde, 0x80, 0x52, 0xee, 0xf7, 0x84, 0xaa, 0x72, 0xac, 0x35, 0x4d, 0x6a, 0x2a,
  0x96, 0x1a, 0xd2, 0x71, 0x5a, 0x15, 0x49, 0x74, 0x4b, 0x9f, 0xd0, 0x5e, 0x04, 0x18, 0xa4, 0xec,
  0xc2, 0xe0, 0x41, 0x6e, 0x0f, 0x51, 0xcb, 0xcc, 0x24, 0x91, 0xaf, 0x50, 0xa1, 0xf4, 0x70, 0x39,
  0x99, 0x7c, 0x3a, 0x85, 0x23, 0xb8, 0xb4, 0x7a, 0xfc, 0x02, 0x36, 0x5b, 0x25, 0x55, 0x97, 0x31,
  0x2d, 0x5d, 0xfa, 0x98, 0xe3, 0x8a, 0x92, 0xae, 0x05, 0xdf, 0x29, 0x10, 0x67, 0x6c, 0xba, 0xc9,
  0xd3, 0x00, 0xe6, 0xcf, 0xe1, 0x9e, 0xa8, 0x2c, 0x63, 0x16, 0x01, 0x3f, 0x58, 0xe2, 0x89, 0xa9,
  0x0d, 0x38, 0x34, 0x1b, 0xab, 0x33, 0xff, 0xb0, 0xbb, 0x48, 0x0c, 0x5f, 0xb9, 0xb1, 0xcd, 0x2e,
  0xc5, 0xf3, 0xdb, 0x47, 0xe5, 0xa5, 0x9c, 0x77, 0x0a, 0xa6, 0x20, 0x68, 0xfe, 0x7f, 0xc1, 0xad,
];

function rc2KeyExpand(key: Uint8Array, effectiveKeyBits: number): Uint16Array {
  const L = new Uint8Array(128);
  L.set(key);
  const T = key.length;
  for (let i = T; i < 128; i++) {
    L[i] = RC2_PITABLE[(L[i - 1] + L[i - T]) & 0xff];
  }
  const T8 = Math.floor((effectiveKeyBits + 7) / 8);
  const TM = 0xff >>> (8 * T8 - effectiveKeyBits);
  L[128 - T8] = RC2_PITABLE[L[128 - T8] & TM];
  for (let i = 127 - T8; i >= 0; i--) {
    L[i] = RC2_PITABLE[L[i + 1] ^ L[i + T8]];
  }
  const K = new Uint16Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = L[2 * i] | (L[2 * i + 1] << 8);
  }
  return K;
}

function ror16(v: number, s: number): number {
  return ((v >>> s) | (v << (16 - s))) & 0xffff;
}

export function rc2CbcDecrypt(
  ciphertext: Uint8Array,
  key: Uint8Array,
  iv8: Uint8Array,
  effectiveKeyBits: number,
): Uint8Array<ArrayBuffer> {
  if (ciphertext.length % 8 !== 0) throw new Error("RC2 ciphertext length must be multiple of 8");
  const K = rc2KeyExpand(key, effectiveKeyBits);
  const out = new Uint8Array(new ArrayBuffer(ciphertext.length));
  const prev = new Uint8Array(iv8.subarray(0, 8));

  for (let off = 0; off < ciphertext.length; off += 8) {
    let r0 = ciphertext[off] | (ciphertext[off + 1] << 8);
    let r1 = ciphertext[off + 2] | (ciphertext[off + 3] << 8);
    let r2 = ciphertext[off + 4] | (ciphertext[off + 5] << 8);
    let r3 = ciphertext[off + 6] | (ciphertext[off + 7] << 8);

    let j = 63;
    const rmix = () => {
      r3 = (ror16(r3, 5) - K[j--] - (r2 & r1) - (~r2 & r0)) & 0xffff;
      r2 = (ror16(r2, 3) - K[j--] - (r1 & r0) - (~r1 & r3)) & 0xffff;
      r1 = (ror16(r1, 2) - K[j--] - (r0 & r3) - (~r0 & r2)) & 0xffff;
      r0 = (ror16(r0, 1) - K[j--] - (r3 & r2) - (~r3 & r1)) & 0xffff;
    };
    const rmash = () => {
      r3 = (r3 - K[r2 & 63]) & 0xffff;
      r2 = (r2 - K[r1 & 63]) & 0xffff;
      r1 = (r1 - K[r0 & 63]) & 0xffff;
      r0 = (r0 - K[r3 & 63]) & 0xffff;
    };

    for (let i = 0; i < 5; i++) rmix();
    rmash();
    for (let i = 0; i < 6; i++) rmix();
    rmash();
    for (let i = 0; i < 5; i++) rmix();

    const block = new Uint8Array([
      r0 & 0xff, (r0 >>> 8) & 0xff,
      r1 & 0xff, (r1 >>> 8) & 0xff,
      r2 & 0xff, (r2 >>> 8) & 0xff,
      r3 & 0xff, (r3 >>> 8) & 0xff,
    ]);
    for (let i = 0; i < 8; i++) {
      out[off + i] = block[i] ^ prev[i];
      prev[i] = ciphertext[off + i];
    }
  }
  return pkcs7Unpad(out, 8);
}
