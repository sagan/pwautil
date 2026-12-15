import { concatBytes, toArrayBuffer } from "./bytes";

export type AesMode = "GCM" | "CBC" | "CTR" | "ECB";
export type AesPadding = "pkcs7" | "none";

export interface AesOptions {
  mode: AesMode;
  key: Uint8Array;
  iv?: Uint8Array;
  padding?: AesPadding;
  aad?: Uint8Array;
  tagLength?: 96 | 104 | 112 | 120 | 128;
  counterLength?: number;
}

// ============================================================================
// Pure TypeScript FIPS 197 AES Block Cipher (128 / 192 / 256-bit)
// Used for ECB, CBC-NoPadding, and 192-bit keys (unsupported by Chromium WebCrypto)
// ============================================================================

const SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76, 0xca, 0x82, 0xc9,
  0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0, 0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f,
  0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15, 0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07,
  0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75, 0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3,
  0x29, 0xe3, 0x2f, 0x84, 0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58,
  0xcf, 0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8, 0x51, 0xa3,
  0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2, 0xcd, 0x0c, 0x13, 0xec, 0x5f,
  0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73, 0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88,
  0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb, 0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac,
  0x62, 0x91, 0x95, 0xe4, 0x79, 0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a,
  0xae, 0x08, 0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a, 0x70,
  0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e, 0xe1, 0xf8, 0x98, 0x11,
  0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf, 0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42,
  0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]);

const INV_SBOX = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  INV_SBOX[SBOX[i]] = i;
}

const RCON = new Uint8Array([0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]);

function xtime(a: number): number {
  return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
}

function gfMul(a: number, b: number): number {
  let p = 0;
  let x = a;
  let y = b;
  for (let i = 0; i < 8; i++) {
    if (y & 1) p ^= x;
    x = xtime(x);
    y >>>= 1;
  }
  return p;
}

class AesBlockCipher {
  private readonly nr: number;
  private readonly roundKeys: Uint8Array;

  constructor(key: Uint8Array) {
    const nk = key.length / 4;
    if (nk !== 4 && nk !== 6 && nk !== 8) {
      throw new Error(`Invalid AES key length: ${key.length} bytes (expected 16, 24, or 32 bytes)`);
    }
    this.nr = nk + 6;
    const totalWords = 4 * (this.nr + 1);
    const rk = new Uint8Array(totalWords * 4);
    rk.set(key);

    let rconIdx = 1;
    const temp = new Uint8Array(4);
    for (let i = nk; i < totalWords; i++) {
      temp[0] = rk[(i - 1) * 4];
      temp[1] = rk[(i - 1) * 4 + 1];
      temp[2] = rk[(i - 1) * 4 + 2];
      temp[3] = rk[(i - 1) * 4 + 3];

      if (i % nk === 0) {
        const t = temp[0];
        temp[0] = SBOX[temp[1]] ^ RCON[rconIdx++];
        temp[1] = SBOX[temp[2]];
        temp[2] = SBOX[temp[3]];
        temp[3] = SBOX[t];
      } else if (nk > 6 && i % nk === 4) {
        temp[0] = SBOX[temp[0]];
        temp[1] = SBOX[temp[1]];
        temp[2] = SBOX[temp[2]];
        temp[3] = SBOX[temp[3]];
      }

      const prev = (i - nk) * 4;
      const cur = i * 4;
      rk[cur] = rk[prev] ^ temp[0];
      rk[cur + 1] = rk[prev + 1] ^ temp[1];
      rk[cur + 2] = rk[prev + 2] ^ temp[2];
      rk[cur + 3] = rk[prev + 3] ^ temp[3];
    }
    this.roundKeys = rk;
  }

  encryptBlock(input: Uint8Array, inOff = 0, out?: Uint8Array, outOff = 0): Uint8Array {
    const s = new Uint8Array(16);
    const rk = this.roundKeys;
    for (let i = 0; i < 16; i++) s[i] = input[inOff + i] ^ rk[i];

    for (let round = 1; round < this.nr; round++) {
      // SubBytes + ShiftRows
      const t0 = SBOX[s[0]],
        t1 = SBOX[s[5]],
        t2 = SBOX[s[10]],
        t3 = SBOX[s[15]];
      const t4 = SBOX[s[4]],
        t5 = SBOX[s[9]],
        t6 = SBOX[s[14]],
        t7 = SBOX[s[3]];
      const t8 = SBOX[s[8]],
        t9 = SBOX[s[13]],
        t10 = SBOX[s[2]],
        t11 = SBOX[s[7]];
      const t12 = SBOX[s[12]],
        t13 = SBOX[s[1]],
        t14 = SBOX[s[6]],
        t15 = SBOX[s[11]];

      // MixColumns + AddRoundKey
      const k = round * 16;
      const mix = (a: number, b: number, c: number, d: number, idx: number) => {
        const tmp = a ^ b ^ c ^ d;
        s[idx] = a ^ tmp ^ xtime(a ^ b) ^ rk[k + idx];
        s[idx + 1] = b ^ tmp ^ xtime(b ^ c) ^ rk[k + idx + 1];
        s[idx + 2] = c ^ tmp ^ xtime(c ^ d) ^ rk[k + idx + 2];
        s[idx + 3] = d ^ tmp ^ xtime(d ^ a) ^ rk[k + idx + 3];
      };
      mix(t0, t1, t2, t3, 0);
      mix(t4, t5, t6, t7, 4);
      mix(t8, t9, t10, t11, 8);
      mix(t12, t13, t14, t15, 12);
    }

    // Final round (no MixColumns)
    const k = this.nr * 16;
    const dst = out ?? new Uint8Array(16);
    dst[outOff + 0] = SBOX[s[0]] ^ rk[k + 0];
    dst[outOff + 1] = SBOX[s[5]] ^ rk[k + 1];
    dst[outOff + 2] = SBOX[s[10]] ^ rk[k + 2];
    dst[outOff + 3] = SBOX[s[15]] ^ rk[k + 3];
    dst[outOff + 4] = SBOX[s[4]] ^ rk[k + 4];
    dst[outOff + 5] = SBOX[s[9]] ^ rk[k + 5];
    dst[outOff + 6] = SBOX[s[14]] ^ rk[k + 6];
    dst[outOff + 7] = SBOX[s[3]] ^ rk[k + 7];
    dst[outOff + 8] = SBOX[s[8]] ^ rk[k + 8];
    dst[outOff + 9] = SBOX[s[13]] ^ rk[k + 9];
    dst[outOff + 10] = SBOX[s[2]] ^ rk[k + 10];
    dst[outOff + 11] = SBOX[s[7]] ^ rk[k + 11];
    dst[outOff + 12] = SBOX[s[12]] ^ rk[k + 12];
    dst[outOff + 13] = SBOX[s[1]] ^ rk[k + 13];
    dst[outOff + 14] = SBOX[s[6]] ^ rk[k + 14];
    dst[outOff + 15] = SBOX[s[11]] ^ rk[k + 15];
    return dst;
  }

  decryptBlock(input: Uint8Array, inOff = 0, out?: Uint8Array, outOff = 0): Uint8Array {
    const s = new Uint8Array(16);
    const rk = this.roundKeys;
    const kLast = this.nr * 16;
    for (let i = 0; i < 16; i++) s[i] = input[inOff + i] ^ rk[kLast + i];

    for (let round = this.nr - 1; round >= 1; round--) {
      // InvShiftRows + InvSubBytes
      const t0 = INV_SBOX[s[0]],
        t1 = INV_SBOX[s[13]],
        t2 = INV_SBOX[s[10]],
        t3 = INV_SBOX[s[7]];
      const t4 = INV_SBOX[s[4]],
        t5 = INV_SBOX[s[1]],
        t6 = INV_SBOX[s[14]],
        t7 = INV_SBOX[s[11]];
      const t8 = INV_SBOX[s[8]],
        t9 = INV_SBOX[s[5]],
        t10 = INV_SBOX[s[2]],
        t11 = INV_SBOX[s[15]];
      const t12 = INV_SBOX[s[12]],
        t13 = INV_SBOX[s[9]],
        t14 = INV_SBOX[s[6]],
        t15 = INV_SBOX[s[3]];

      // AddRoundKey + InvMixColumns
      const k = round * 16;
      const invMix = (a: number, b: number, c: number, d: number, idx: number) => {
        const x0 = a ^ rk[k + idx];
        const x1 = b ^ rk[k + idx + 1];
        const x2 = c ^ rk[k + idx + 2];
        const x3 = d ^ rk[k + idx + 3];
        s[idx] = gfMul(x0, 14) ^ gfMul(x1, 11) ^ gfMul(x2, 13) ^ gfMul(x3, 9);
        s[idx + 1] = gfMul(x0, 9) ^ gfMul(x1, 14) ^ gfMul(x2, 11) ^ gfMul(x3, 13);
        s[idx + 2] = gfMul(x0, 13) ^ gfMul(x1, 9) ^ gfMul(x2, 14) ^ gfMul(x3, 11);
        s[idx + 3] = gfMul(x0, 11) ^ gfMul(x1, 13) ^ gfMul(x2, 9) ^ gfMul(x3, 14);
      };
      invMix(t0, t1, t2, t3, 0);
      invMix(t4, t5, t6, t7, 4);
      invMix(t8, t9, t10, t11, 8);
      invMix(t12, t13, t14, t15, 12);
    }

    const dst = out ?? new Uint8Array(16);
    dst[outOff + 0] = INV_SBOX[s[0]] ^ rk[0];
    dst[outOff + 1] = INV_SBOX[s[13]] ^ rk[1];
    dst[outOff + 2] = INV_SBOX[s[10]] ^ rk[2];
    dst[outOff + 3] = INV_SBOX[s[7]] ^ rk[3];
    dst[outOff + 4] = INV_SBOX[s[4]] ^ rk[4];
    dst[outOff + 5] = INV_SBOX[s[1]] ^ rk[5];
    dst[outOff + 6] = INV_SBOX[s[14]] ^ rk[6];
    dst[outOff + 7] = INV_SBOX[s[11]] ^ rk[7];
    dst[outOff + 8] = INV_SBOX[s[8]] ^ rk[8];
    dst[outOff + 9] = INV_SBOX[s[5]] ^ rk[9];
    dst[outOff + 10] = INV_SBOX[s[2]] ^ rk[10];
    dst[outOff + 11] = INV_SBOX[s[15]] ^ rk[11];
    dst[outOff + 12] = INV_SBOX[s[12]] ^ rk[12];
    dst[outOff + 13] = INV_SBOX[s[9]] ^ rk[13];
    dst[outOff + 14] = INV_SBOX[s[6]] ^ rk[14];
    dst[outOff + 15] = INV_SBOX[s[3]] ^ rk[15];
    return dst;
  }
}

// ============================================================================
// PKCS#7 Padding
// ============================================================================

function pkcs7Pad(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const padLen = 16 - (data.length % 16);
  const out = new Uint8Array(new ArrayBuffer(data.length + padLen));
  out.set(data);
  out.fill(padLen, data.length);
  return out;
}

function pkcs7Unpad(data: Uint8Array): Uint8Array<ArrayBuffer> {
  if (data.length === 0 || data.length % 16 !== 0) {
    throw new Error("Invalid PKCS#7 padded data length");
  }
  const padLen = data[data.length - 1];
  if (padLen < 1 || padLen > 16) {
    throw new Error("Invalid PKCS#7 padding (wrong key, IV, or corrupted ciphertext)");
  }
  for (let i = data.length - padLen; i < data.length; i++) {
    if (data[i] !== padLen) {
      throw new Error("Invalid PKCS#7 padding (wrong key, IV, or corrupted ciphertext)");
    }
  }
  const out = new Uint8Array(new ArrayBuffer(data.length - padLen));
  out.set(data.subarray(0, data.length - padLen));
  return out;
}

// ============================================================================
// Pure-TS Modes: ECB, CBC, CTR, GCM (NIST SP 800-38A / 38D)
// ============================================================================

function ecbEncrypt(key: Uint8Array, data: Uint8Array, padding: AesPadding): Uint8Array<ArrayBuffer> {
  const cipher = new AesBlockCipher(key);
  const input = padding === "pkcs7" ? pkcs7Pad(data) : data;
  if (input.length % 16 !== 0) {
    throw new Error(`ECB with NoPadding requires input length to be a multiple of 16 bytes (got ${input.length})`);
  }
  const out = new Uint8Array(new ArrayBuffer(input.length));
  for (let off = 0; off < input.length; off += 16) {
    cipher.encryptBlock(input, off, out, off);
  }
  return out;
}

function ecbDecrypt(key: Uint8Array, data: Uint8Array, padding: AesPadding): Uint8Array<ArrayBuffer> {
  if (data.length === 0 || data.length % 16 !== 0) {
    throw new Error(`ECB ciphertext length must be a non-zero multiple of 16 bytes (got ${data.length})`);
  }
  const cipher = new AesBlockCipher(key);
  const out = new Uint8Array(new ArrayBuffer(data.length));
  for (let off = 0; off < data.length; off += 16) {
    cipher.decryptBlock(data, off, out, off);
  }
  return padding === "pkcs7" ? pkcs7Unpad(out) : out;
}

function cbcEncryptPure(
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
  padding: AesPadding,
): Uint8Array<ArrayBuffer> {
  const cipher = new AesBlockCipher(key);
  const input = padding === "pkcs7" ? pkcs7Pad(data) : data;
  if (input.length % 16 !== 0) {
    throw new Error(`CBC with NoPadding requires input length to be a multiple of 16 bytes (got ${input.length})`);
  }
  const out = new Uint8Array(new ArrayBuffer(input.length));
  const block = new Uint8Array(16);
  let prev: Uint8Array = iv;
  for (let off = 0; off < input.length; off += 16) {
    for (let i = 0; i < 16; i++) block[i] = input[off + i] ^ prev[i];
    cipher.encryptBlock(block, 0, out, off);
    prev = out.subarray(off, off + 16);
  }
  return out;
}

function cbcDecryptPure(
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
  padding: AesPadding,
): Uint8Array<ArrayBuffer> {
  if (data.length === 0 || data.length % 16 !== 0) {
    throw new Error(`CBC ciphertext length must be a non-zero multiple of 16 bytes (got ${data.length})`);
  }
  const cipher = new AesBlockCipher(key);
  const out = new Uint8Array(new ArrayBuffer(data.length));
  const decrypted = new Uint8Array(16);
  let prev: Uint8Array = iv;
  for (let off = 0; off < data.length; off += 16) {
    cipher.decryptBlock(data, off, decrypted, 0);
    for (let i = 0; i < 16; i++) out[off + i] = decrypted[i] ^ prev[i];
    prev = data.subarray(off, off + 16);
  }
  return padding === "pkcs7" ? pkcs7Unpad(out) : out;
}

function incrementCounter(counter: Uint8Array, counterBits: number): void {
  let bitsLeft = counterBits;
  for (let i = 15; i >= 0 && bitsLeft > 0; i--) {
    if (bitsLeft >= 8) {
      const next = (counter[i] + 1) & 0xff;
      counter[i] = next;
      if (next !== 0) break;
      bitsLeft -= 8;
    } else {
      const mask = (1 << bitsLeft) - 1;
      const low = (counter[i] + 1) & mask;
      counter[i] = (counter[i] & ~mask) | low;
      break;
    }
  }
}

function ctrCryptPure(
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
  counterLength: number,
): Uint8Array<ArrayBuffer> {
  const cipher = new AesBlockCipher(key);
  const counter = new Uint8Array(iv);
  const out = new Uint8Array(new ArrayBuffer(data.length));
  const keystream = new Uint8Array(16);
  for (let off = 0; off < data.length; off += 16) {
    cipher.encryptBlock(counter, 0, keystream, 0);
    const len = Math.min(16, data.length - off);
    for (let i = 0; i < len; i++) {
      out[off + i] = data[off + i] ^ keystream[i];
    }
    incrementCounter(counter, counterLength);
  }
  return out;
}

// GHASH multiplication in GF(2^128) with polynomial x^128 + x^7 + x^2 + x + 1
function ghashMul(x: Uint8Array, y: Uint8Array): Uint8Array<ArrayBuffer> {
  const z = new Uint8Array(new ArrayBuffer(16));
  const v = new Uint8Array(y);
  for (let i = 0; i < 128; i++) {
    const bit = (x[i >>> 3] >>> (7 - (i & 7))) & 1;
    if (bit) {
      for (let j = 0; j < 16; j++) z[j] ^= v[j];
    }
    const lsb = v[15] & 1;
    for (let j = 15; j > 0; j--) {
      v[j] = (v[j] >>> 1) | ((v[j - 1] & 1) << 7);
    }
    v[0] >>>= 1;
    if (lsb) v[0] ^= 0xe1;
  }
  return z;
}

function ghash(h: Uint8Array, aad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  let y = new Uint8Array(16);
  const block = new Uint8Array(16);

  const feed = (buf: Uint8Array) => {
    for (let off = 0; off < buf.length; off += 16) {
      block.fill(0);
      const len = Math.min(16, buf.length - off);
      block.set(buf.subarray(off, off + len));
      for (let i = 0; i < 16; i++) y[i] ^= block[i];
      y = ghashMul(y, h);
    }
  };

  feed(aad);
  feed(ciphertext);

  // Length block: 64-bit bit-length of AAD || 64-bit bit-length of ciphertext
  block.fill(0);
  const view = new DataView(block.buffer);
  const aadBits = BigInt(aad.length) * 8n;
  const ctBits = BigInt(ciphertext.length) * 8n;
  view.setBigUint64(0, aadBits, false);
  view.setBigUint64(8, ctBits, false);
  for (let i = 0; i < 16; i++) y[i] ^= block[i];
  return ghashMul(y, h);
}

function inc32(block: Uint8Array): void {
  for (let i = 15; i >= 12; i--) {
    block[i] = (block[i] + 1) & 0xff;
    if (block[i] !== 0) break;
  }
}

function gcmJ0(h: Uint8Array, iv: Uint8Array): Uint8Array {
  if (iv.length === 12) {
    const j0 = new Uint8Array(16);
    j0.set(iv);
    j0[15] = 1;
    return j0;
  }
  return ghash(h, new Uint8Array(0), iv);
}

function gcmEncryptPure(
  key: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
  tagBytes: number,
): Uint8Array<ArrayBuffer> {
  const cipher = new AesBlockCipher(key);
  const h = cipher.encryptBlock(new Uint8Array(16));
  const j0 = gcmJ0(h, iv);

  const counter = new Uint8Array(j0);
  inc32(counter);
  const ct = new Uint8Array(new ArrayBuffer(plaintext.length));
  const ks = new Uint8Array(16);
  for (let off = 0; off < plaintext.length; off += 16) {
    cipher.encryptBlock(counter, 0, ks, 0);
    const len = Math.min(16, plaintext.length - off);
    for (let i = 0; i < len; i++) ct[off + i] = plaintext[off + i] ^ ks[i];
    inc32(counter);
  }

  const s = ghash(h, aad, ct);
  const ej0 = cipher.encryptBlock(j0);
  const tag = new Uint8Array(tagBytes);
  for (let i = 0; i < tagBytes; i++) tag[i] = s[i] ^ ej0[i];

  return concatBytes(ct, tag);
}

function gcmDecryptPure(
  key: Uint8Array,
  iv: Uint8Array,
  ciphertextWithTag: Uint8Array,
  aad: Uint8Array,
  tagBytes: number,
): Uint8Array<ArrayBuffer> {
  if (ciphertextWithTag.length < tagBytes) {
    throw new Error(`GCM ciphertext is shorter than authentication tag (${tagBytes} bytes)`);
  }
  const ct = ciphertextWithTag.subarray(0, ciphertextWithTag.length - tagBytes);
  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - tagBytes);

  const cipher = new AesBlockCipher(key);
  const h = cipher.encryptBlock(new Uint8Array(16));
  const j0 = gcmJ0(h, iv);

  const s = ghash(h, aad, ct);
  const ej0 = cipher.encryptBlock(j0);
  let diff = 0;
  for (let i = 0; i < tagBytes; i++) {
    diff |= tag[i] ^ (s[i] ^ ej0[i]);
  }
  if (diff !== 0) {
    throw new Error("AES-GCM authentication failed (invalid tag, key, IV, AAD, or corrupted ciphertext)");
  }

  const counter = new Uint8Array(j0);
  inc32(counter);
  const pt = new Uint8Array(new ArrayBuffer(ct.length));
  const ks = new Uint8Array(16);
  for (let off = 0; off < ct.length; off += 16) {
    cipher.encryptBlock(counter, 0, ks, 0);
    const len = Math.min(16, ct.length - off);
    for (let i = 0; i < len; i++) pt[off + i] = ct[off + i] ^ ks[i];
    inc32(counter);
  }
  return pt;
}

// ============================================================================
// XAES-256-GCM Key Derivation (https://c2sp.org/XAES-256-GCM)
// ============================================================================

export function isXaes256Gcm(mode: AesMode, keyLength: number, ivLength: number): boolean {
  return mode === "GCM" && keyLength === 32 && ivLength === 24;
}

function deriveXaes256GcmKeyAndNonce(
  key32: Uint8Array,
  nonce24: Uint8Array,
): { derivedKey: Uint8Array<ArrayBuffer>; derivedNonce: Uint8Array<ArrayBuffer> } {
  const cipher = new AesBlockCipher(key32);
  // L = AES-256(K, 0^128)
  const L = cipher.encryptBlock(new Uint8Array(16));
  // K1 = dbl(L) in GF(2^128)
  const K1 = new Uint8Array(16);
  const msb = (L[0] & 0x80) !== 0;
  for (let i = 0; i < 15; i++) {
    K1[i] = ((L[i] << 1) | (L[i + 1] >>> 7)) & 0xff;
  }
  K1[15] = (L[15] << 1) & 0xff;
  if (msb) {
    K1[15] ^= 0x87;
  }

  // M1 = 0x00 || 0x01 || 'X' || 0x00 || N[0..11]
  // M2 = 0x00 || 0x02 || 'X' || 0x00 || N[0..11]
  const m1 = new Uint8Array(16);
  m1[0] = 0x00;
  m1[1] = 0x01;
  m1[2] = 0x58; // 'X'
  m1[3] = 0x00;
  m1.set(nonce24.subarray(0, 12), 4);

  const m2 = new Uint8Array(m1);
  m2[1] = 0x02;

  for (let i = 0; i < 16; i++) {
    m1[i] ^= K1[i];
    m2[i] ^= K1[i];
  }

  const derivedKey = new Uint8Array(new ArrayBuffer(32));
  cipher.encryptBlock(m1, 0, derivedKey, 0);
  cipher.encryptBlock(m2, 0, derivedKey, 16);

  const derivedNonce = new Uint8Array(new ArrayBuffer(12));
  derivedNonce.set(nonce24.subarray(12, 24));

  return { derivedKey, derivedNonce };
}

// ============================================================================
// Public Encrypt / Decrypt API
// ============================================================================

function validateKeyAndIv(opts: AesOptions): {
  iv: Uint8Array;
  padding: AesPadding;
  tagLength: number;
  counterLength: number;
} {
  const { mode, key, iv, padding = "pkcs7", tagLength = 128, counterLength = 64 } = opts;
  if (key.length !== 16 && key.length !== 24 && key.length !== 32) {
    throw new Error(
      `Invalid AES key length: ${key.length} bytes. Must be 16 (AES-128), 24 (AES-192), or 32 (AES-256) bytes.`,
    );
  }
  const resolvedIv = iv ?? new Uint8Array(0);
  if (mode === "CBC" || mode === "CTR") {
    if (resolvedIv.length !== 16) {
      throw new Error(`AES-${mode} requires a 16-byte (128-bit) IV/Counter (got ${resolvedIv.length} bytes).`);
    }
  } else if (mode === "GCM") {
    if (resolvedIv.length === 0) {
      throw new Error("AES-GCM requires a non-empty IV/Nonce (12 bytes recommended).");
    }
  }
  return { iv: resolvedIv, padding, tagLength, counterLength };
}

export async function aesEncrypt(data: Uint8Array, opts: AesOptions): Promise<Uint8Array<ArrayBuffer>> {
  const { iv, padding, tagLength, counterLength } = validateKeyAndIv(opts);
  const aad = opts.aad ?? new Uint8Array(0);

  if (opts.mode === "ECB") {
    return ecbEncrypt(opts.key, data, padding);
  }

  // XAES-256-GCM: 256-bit key + 24-byte (192-bit) nonce in GCM mode
  let effectiveKey = opts.key;
  let effectiveIv = iv;
  if (isXaes256Gcm(opts.mode, opts.key.length, iv.length)) {
    const derived = deriveXaes256GcmKeyAndNonce(opts.key, iv);
    effectiveKey = derived.derivedKey;
    effectiveIv = derived.derivedNonce;
  }

  // Use pure TS for 192-bit keys (Chromium rejects 192-bit AES in WebCrypto) or CBC NoPadding
  const usePure =
    effectiveKey.length === 24 || (opts.mode === "CBC" && padding === "none") || !globalThis.crypto?.subtle;

  if (!usePure) {
    try {
      if (opts.mode === "GCM") {
        const cryptoKey = await crypto.subtle.importKey("raw", toArrayBuffer(effectiveKey), "AES-GCM", false, [
          "encrypt",
        ]);
        const alg: AesGcmParams = {
          name: "AES-GCM",
          iv: toArrayBuffer(effectiveIv),
          tagLength,
          ...(aad.length > 0 ? { additionalData: toArrayBuffer(aad) } : {}),
        };
        const out = await crypto.subtle.encrypt(alg, cryptoKey, toArrayBuffer(data));
        return new Uint8Array(out);
      }
      if (opts.mode === "CBC") {
        const cryptoKey = await crypto.subtle.importKey("raw", toArrayBuffer(effectiveKey), "AES-CBC", false, [
          "encrypt",
        ]);
        const out = await crypto.subtle.encrypt(
          { name: "AES-CBC", iv: toArrayBuffer(effectiveIv) },
          cryptoKey,
          toArrayBuffer(data),
        );
        return new Uint8Array(out);
      }
      if (opts.mode === "CTR") {
        const cryptoKey = await crypto.subtle.importKey("raw", toArrayBuffer(effectiveKey), "AES-CTR", false, [
          "encrypt",
        ]);
        const out = await crypto.subtle.encrypt(
          { name: "AES-CTR", counter: toArrayBuffer(effectiveIv), length: counterLength },
          cryptoKey,
          toArrayBuffer(data),
        );
        return new Uint8Array(out);
      }
    } catch {
      // Fallback to pure TS if WebCrypto rejects parameters in a specific browser
    }
  }

  if (opts.mode === "CBC") return cbcEncryptPure(effectiveKey, effectiveIv, data, padding);
  if (opts.mode === "CTR") return ctrCryptPure(effectiveKey, effectiveIv, data, counterLength);
  return gcmEncryptPure(effectiveKey, effectiveIv, data, aad, tagLength / 8);
}

export async function aesDecrypt(data: Uint8Array, opts: AesOptions): Promise<Uint8Array<ArrayBuffer>> {
  const { iv, padding, tagLength, counterLength } = validateKeyAndIv(opts);
  const aad = opts.aad ?? new Uint8Array(0);

  if (opts.mode === "ECB") {
    return ecbDecrypt(opts.key, data, padding);
  }

  // XAES-256-GCM: 256-bit key + 24-byte (192-bit) nonce in GCM mode
  let effectiveKey = opts.key;
  let effectiveIv = iv;
  const xaes = isXaes256Gcm(opts.mode, opts.key.length, iv.length);
  if (xaes) {
    const derived = deriveXaes256GcmKeyAndNonce(opts.key, iv);
    effectiveKey = derived.derivedKey;
    effectiveIv = derived.derivedNonce;
  }

  const usePure =
    effectiveKey.length === 24 || (opts.mode === "CBC" && padding === "none") || !globalThis.crypto?.subtle;

  if (!usePure) {
    try {
      if (opts.mode === "GCM") {
        const cryptoKey = await crypto.subtle.importKey("raw", toArrayBuffer(effectiveKey), "AES-GCM", false, [
          "decrypt",
        ]);
        const alg: AesGcmParams = {
          name: "AES-GCM",
          iv: toArrayBuffer(effectiveIv),
          tagLength,
          ...(aad.length > 0 ? { additionalData: toArrayBuffer(aad) } : {}),
        };
        const out = await crypto.subtle.decrypt(alg, cryptoKey, toArrayBuffer(data));
        return new Uint8Array(out);
      }
      if (opts.mode === "CBC") {
        const cryptoKey = await crypto.subtle.importKey("raw", toArrayBuffer(effectiveKey), "AES-CBC", false, [
          "decrypt",
        ]);
        const out = await crypto.subtle.decrypt(
          { name: "AES-CBC", iv: toArrayBuffer(effectiveIv) },
          cryptoKey,
          toArrayBuffer(data),
        );
        return new Uint8Array(out);
      }
      if (opts.mode === "CTR") {
        const cryptoKey = await crypto.subtle.importKey("raw", toArrayBuffer(effectiveKey), "AES-CTR", false, [
          "decrypt",
        ]);
        const out = await crypto.subtle.decrypt(
          { name: "AES-CTR", counter: toArrayBuffer(effectiveIv), length: counterLength },
          cryptoKey,
          toArrayBuffer(data),
        );
        return new Uint8Array(out);
      }
    } catch (e) {
      if (opts.mode === "GCM") {
        throw new Error(
          `${xaes ? "XAES-256-GCM" : "AES-GCM"} authentication failed (invalid tag, key, IV, AAD, or corrupted ciphertext)`,
        );
      }
      if (opts.mode === "CBC") {
        throw new Error("AES-CBC decryption failed (wrong key, IV, padding, or corrupted ciphertext)");
      }
      throw e;
    }
  }

  if (opts.mode === "CBC") return cbcDecryptPure(effectiveKey, effectiveIv, data, padding);
  if (opts.mode === "CTR") return ctrCryptPure(effectiveKey, effectiveIv, data, counterLength);
  return gcmDecryptPure(effectiveKey, effectiveIv, data, aad, tagLength / 8);
}
