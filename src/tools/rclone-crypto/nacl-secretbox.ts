// Pure TypeScript NaCl SecretBox (XSalsa20-Poly1305) implementation.
// Compatible with golang.org/x/crypto/nacl/secretbox used by rclone crypt.

export const SECRETBOX_KEY_SIZE = 32;
export const SECRETBOX_NONCE_SIZE = 24;
export const SECRETBOX_OVERHEAD = 16;

const SIGMA0 = 0x61707865; // "expa"
const SIGMA1 = 0x3320646e; // "nd 3"
const SIGMA2 = 0x79622d32; // "2-by"
const SIGMA3 = 0x6b206574; // "te k"

const POLY1305_P = (1n << 130n) - 5n;
const MASK_128 = (1n << 128n) - 1n;

function rotl32(v: number, c: number): number {
  return (v << c) | (v >>> (32 - c));
}

function readU32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16) | (buf[offset + 3] << 24)) >>> 0
  );
}

function writeU32LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

function salsa20Rounds(x: Uint32Array): void {
  for (let i = 0; i < 10; i++) {
    // Column rounds
    x[4] ^= rotl32((x[0] + x[12]) >>> 0, 7);
    x[8] ^= rotl32((x[4] + x[0]) >>> 0, 9);
    x[12] ^= rotl32((x[8] + x[4]) >>> 0, 13);
    x[0] ^= rotl32((x[12] + x[8]) >>> 0, 18);

    x[9] ^= rotl32((x[5] + x[1]) >>> 0, 7);
    x[13] ^= rotl32((x[9] + x[5]) >>> 0, 9);
    x[1] ^= rotl32((x[13] + x[9]) >>> 0, 13);
    x[5] ^= rotl32((x[1] + x[13]) >>> 0, 18);

    x[14] ^= rotl32((x[10] + x[6]) >>> 0, 7);
    x[2] ^= rotl32((x[14] + x[10]) >>> 0, 9);
    x[6] ^= rotl32((x[2] + x[14]) >>> 0, 13);
    x[10] ^= rotl32((x[6] + x[2]) >>> 0, 18);

    x[3] ^= rotl32((x[15] + x[11]) >>> 0, 7);
    x[7] ^= rotl32((x[3] + x[15]) >>> 0, 9);
    x[11] ^= rotl32((x[7] + x[3]) >>> 0, 13);
    x[15] ^= rotl32((x[11] + x[7]) >>> 0, 18);

    // Row rounds
    x[1] ^= rotl32((x[0] + x[3]) >>> 0, 7);
    x[2] ^= rotl32((x[1] + x[0]) >>> 0, 9);
    x[3] ^= rotl32((x[2] + x[1]) >>> 0, 13);
    x[0] ^= rotl32((x[3] + x[2]) >>> 0, 18);

    x[6] ^= rotl32((x[5] + x[4]) >>> 0, 7);
    x[7] ^= rotl32((x[6] + x[5]) >>> 0, 9);
    x[4] ^= rotl32((x[7] + x[6]) >>> 0, 13);
    x[5] ^= rotl32((x[4] + x[7]) >>> 0, 18);

    x[11] ^= rotl32((x[10] + x[9]) >>> 0, 7);
    x[8] ^= rotl32((x[11] + x[10]) >>> 0, 9);
    x[9] ^= rotl32((x[8] + x[11]) >>> 0, 13);
    x[10] ^= rotl32((x[9] + x[8]) >>> 0, 18);

    x[12] ^= rotl32((x[15] + x[14]) >>> 0, 7);
    x[13] ^= rotl32((x[12] + x[15]) >>> 0, 9);
    x[14] ^= rotl32((x[13] + x[12]) >>> 0, 13);
    x[15] ^= rotl32((x[14] + x[13]) >>> 0, 18);
  }
}

function hsalsa20(key32: Uint8Array, nonce16: Uint8Array): Uint8Array {
  const x = new Uint32Array(16);
  x[0] = SIGMA0;
  x[1] = readU32LE(key32, 0);
  x[2] = readU32LE(key32, 4);
  x[3] = readU32LE(key32, 8);
  x[4] = readU32LE(key32, 12);
  x[5] = SIGMA1;
  x[6] = readU32LE(nonce16, 0);
  x[7] = readU32LE(nonce16, 4);
  x[8] = readU32LE(nonce16, 8);
  x[9] = readU32LE(nonce16, 12);
  x[10] = SIGMA2;
  x[11] = readU32LE(key32, 16);
  x[12] = readU32LE(key32, 20);
  x[13] = readU32LE(key32, 24);
  x[14] = readU32LE(key32, 28);
  x[15] = SIGMA3;

  salsa20Rounds(x);

  const out = new Uint8Array(32);
  writeU32LE(out, 0, x[0]);
  writeU32LE(out, 4, x[5]);
  writeU32LE(out, 8, x[10]);
  writeU32LE(out, 12, x[15]);
  writeU32LE(out, 16, x[6]);
  writeU32LE(out, 20, x[7]);
  writeU32LE(out, 24, x[8]);
  writeU32LE(out, 28, x[9]);
  return out;
}

function salsa20Block(
  subkey32: Uint8Array,
  nonce8: Uint8Array,
  counterLo: number,
  counterHi: number,
  out64: Uint8Array,
): void {
  const init = new Uint32Array(16);
  init[0] = SIGMA0;
  init[1] = readU32LE(subkey32, 0);
  init[2] = readU32LE(subkey32, 4);
  init[3] = readU32LE(subkey32, 8);
  init[4] = readU32LE(subkey32, 12);
  init[5] = SIGMA1;
  init[6] = readU32LE(nonce8, 0);
  init[7] = readU32LE(nonce8, 4);
  init[8] = counterLo >>> 0;
  init[9] = counterHi >>> 0;
  init[10] = SIGMA2;
  init[11] = readU32LE(subkey32, 16);
  init[12] = readU32LE(subkey32, 20);
  init[13] = readU32LE(subkey32, 24);
  init[14] = readU32LE(subkey32, 28);
  init[15] = SIGMA3;

  const working = new Uint32Array(init);
  salsa20Rounds(working);

  for (let i = 0; i < 16; i++) {
    writeU32LE(out64, i * 4, (working[i] + init[i]) >>> 0);
  }
}

function bytesToBigIntLE(buf: Uint8Array, offset: number, len: number): bigint {
  let result = 0n;
  for (let i = len - 1; i >= 0; i--) {
    result = (result << 8n) | BigInt(buf[offset + i]);
  }
  return result;
}

function poly1305Mac(message: Uint8Array, key32: Uint8Array): Uint8Array {
  const rBytes = new Uint8Array(16);
  rBytes.set(key32.subarray(0, 16));
  // Clamp r
  rBytes[3] &= 15;
  rBytes[7] &= 15;
  rBytes[11] &= 15;
  rBytes[15] &= 15;
  rBytes[4] &= 252;
  rBytes[8] &= 252;
  rBytes[12] &= 252;

  const r = bytesToBigIntLE(rBytes, 0, 16);
  const s = bytesToBigIntLE(key32, 16, 16);

  let acc = 0n;
  for (let offset = 0; offset < message.length; offset += 16) {
    const chunkLen = Math.min(16, message.length - offset);
    const n = bytesToBigIntLE(message, offset, chunkLen) | (1n << BigInt(chunkLen * 8));
    acc = ((acc + n) * r) % POLY1305_P;
  }

  acc = (acc + s) & MASK_128;
  const tag = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    tag[i] = Number((acc >> BigInt(i * 8)) & 0xffn);
  }
  return tag;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Encrypts and authenticates a message using NaCl SecretBox (XSalsa20-Poly1305).
 * Returns `16-byte Poly1305 tag || ciphertext`.
 */
export function secretboxSeal(
  message: Uint8Array,
  nonce24: Uint8Array,
  key32: Uint8Array,
): Uint8Array {
  if (key32.length !== SECRETBOX_KEY_SIZE) {
    throw new Error("Invalid SecretBox key length");
  }
  if (nonce24.length !== SECRETBOX_NONCE_SIZE) {
    throw new Error("Invalid SecretBox nonce length");
  }

  const subkey = hsalsa20(key32, nonce24.subarray(0, 16));
  const nonce8 = nonce24.subarray(16, 24);

  const out = new Uint8Array(SECRETBOX_OVERHEAD + message.length);
  const ciphertext = out.subarray(SECRETBOX_OVERHEAD);

  const block = new Uint8Array(64);
  salsa20Block(subkey, nonce8, 0, 0, block);
  const polyKey = block.slice(0, 32);

  // First up to 32 bytes use bytes 32..64 of block 0
  const firstLen = Math.min(32, message.length);
  for (let i = 0; i < firstLen; i++) {
    ciphertext[i] = message[i] ^ block[32 + i];
  }

  let msgOffset = firstLen;
  let counterLo = 1;
  let counterHi = 0;
  while (msgOffset < message.length) {
    salsa20Block(subkey, nonce8, counterLo, counterHi, block);
    const take = Math.min(64, message.length - msgOffset);
    for (let i = 0; i < take; i++) {
      ciphertext[msgOffset + i] = message[msgOffset + i] ^ block[i];
    }
    msgOffset += take;
    counterLo = (counterLo + 1) >>> 0;
    if (counterLo === 0) counterHi = (counterHi + 1) >>> 0;
  }

  const tag = poly1305Mac(ciphertext, polyKey);
  out.set(tag, 0);
  return out;
}

/**
 * Verifies and decrypts a NaCl SecretBox (`16-byte tag || ciphertext`).
 * Returns decrypted plaintext, or throws on authentication failure.
 */
export function secretboxOpen(
  box: Uint8Array,
  nonce24: Uint8Array,
  key32: Uint8Array,
): Uint8Array {
  if (key32.length !== SECRETBOX_KEY_SIZE) {
    throw new Error("Invalid SecretBox key length");
  }
  if (nonce24.length !== SECRETBOX_NONCE_SIZE) {
    throw new Error("Invalid SecretBox nonce length");
  }
  if (box.length < SECRETBOX_OVERHEAD) {
    throw new Error("Encrypted block too short");
  }

  const subkey = hsalsa20(key32, nonce24.subarray(0, 16));
  const nonce8 = nonce24.subarray(16, 24);

  const tag = box.subarray(0, SECRETBOX_OVERHEAD);
  const ciphertext = box.subarray(SECRETBOX_OVERHEAD);

  const block = new Uint8Array(64);
  salsa20Block(subkey, nonce8, 0, 0, block);
  const polyKey = block.slice(0, 32);

  const expectedTag = poly1305Mac(ciphertext, polyKey);
  if (!constantTimeEqual(tag, expectedTag)) {
    throw new Error("Authentication failed (wrong password/salt or corrupted data)");
  }

  const plaintext = new Uint8Array(ciphertext.length);
  const firstLen = Math.min(32, ciphertext.length);
  for (let i = 0; i < firstLen; i++) {
    plaintext[i] = ciphertext[i] ^ block[32 + i];
  }

  let offset = firstLen;
  let counterLo = 1;
  let counterHi = 0;
  while (offset < ciphertext.length) {
    salsa20Block(subkey, nonce8, counterLo, counterHi, block);
    const take = Math.min(64, ciphertext.length - offset);
    for (let i = 0; i < take; i++) {
      plaintext[offset + i] = ciphertext[offset + i] ^ block[i];
    }
    offset += take;
    counterLo = (counterLo + 1) >>> 0;
    if (counterLo === 0) counterHi = (counterHi + 1) >>> 0;
  }

  return plaintext;
}
