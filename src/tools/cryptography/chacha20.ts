export type ChaCha20Mode = "ChaCha20-Poly1305" | "XChaCha20-Poly1305";

export interface ChaCha20Options {
  mode: ChaCha20Mode;
  key: Uint8Array;
  nonce: Uint8Array;
  aad?: Uint8Array;
}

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

function writeU64LE(buf: Uint8Array, offset: number, value: number): void {
  const lo = value >>> 0;
  const hi = Math.floor(value / 0x100000000) >>> 0;
  writeU32LE(buf, offset, lo);
  writeU32LE(buf, offset + 4, hi);
}

function quarterRound(s: Uint32Array, a: number, b: number, c: number, d: number): void {
  s[a] = (s[a] + s[b]) >>> 0;
  s[d] = rotl32(s[d] ^ s[a], 16);
  s[c] = (s[c] + s[d]) >>> 0;
  s[b] = rotl32(s[b] ^ s[c], 12);
  s[a] = (s[a] + s[b]) >>> 0;
  s[d] = rotl32(s[d] ^ s[a], 8);
  s[c] = (s[c] + s[d]) >>> 0;
  s[b] = rotl32(s[b] ^ s[c], 7);
}

function chacha20Rounds(s: Uint32Array): void {
  for (let i = 0; i < 10; i++) {
    // Column rounds
    quarterRound(s, 0, 4, 8, 12);
    quarterRound(s, 1, 5, 9, 13);
    quarterRound(s, 2, 6, 10, 14);
    quarterRound(s, 3, 7, 11, 15);
    // Diagonal rounds
    quarterRound(s, 0, 5, 10, 15);
    quarterRound(s, 1, 6, 11, 12);
    quarterRound(s, 2, 7, 8, 13);
    quarterRound(s, 3, 4, 9, 14);
  }
}

function chacha20Block(key: Uint8Array, counter: number, nonce12: Uint8Array): Uint8Array {
  const init = new Uint32Array(16);
  init[0] = SIGMA0;
  init[1] = SIGMA1;
  init[2] = SIGMA2;
  init[3] = SIGMA3;
  for (let i = 0; i < 8; i++) {
    init[4 + i] = readU32LE(key, i * 4);
  }
  init[12] = counter >>> 0;
  init[13] = readU32LE(nonce12, 0);
  init[14] = readU32LE(nonce12, 4);
  init[15] = readU32LE(nonce12, 8);

  const working = new Uint32Array(init);
  chacha20Rounds(working);

  const out = new Uint8Array(64);
  for (let i = 0; i < 16; i++) {
    writeU32LE(out, i * 4, (working[i] + init[i]) >>> 0);
  }
  return out;
}

/**
 * HChaCha20 subkey derivation (draft-irtf-cfrg-xchacha §2.2).
 */
function hchacha20(key: Uint8Array, nonce16: Uint8Array): Uint8Array {
  const state = new Uint32Array(16);
  state[0] = SIGMA0;
  state[1] = SIGMA1;
  state[2] = SIGMA2;
  state[3] = SIGMA3;
  for (let i = 0; i < 8; i++) {
    state[4 + i] = readU32LE(key, i * 4);
  }
  for (let i = 0; i < 4; i++) {
    state[12 + i] = readU32LE(nonce16, i * 4);
  }

  chacha20Rounds(state);

  const subkey = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    writeU32LE(subkey, i * 4, state[i]);
    writeU32LE(subkey, 16 + i * 4, state[12 + i]);
  }
  return subkey;
}

function chacha20Xor(
  key: Uint8Array,
  initialCounter: number,
  nonce12: Uint8Array,
  input: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(input.length));
  let counter = initialCounter >>> 0;
  for (let offset = 0; offset < input.length; offset += 64) {
    const block = chacha20Block(key, counter, nonce12);
    counter = (counter + 1) >>> 0;
    const chunkLen = Math.min(64, input.length - offset);
    for (let i = 0; i < chunkLen; i++) {
      out[offset + i] = input[offset + i] ^ block[i];
    }
  }
  return out;
}

function leBytesToBigInt(bytes: Uint8Array): bigint {
  let res = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    res = (res << 8n) | BigInt(bytes[i]);
  }
  return res;
}

function poly1305Mac(otk32: Uint8Array, msg: Uint8Array): Uint8Array {
  const rBytes = new Uint8Array(otk32.subarray(0, 16));
  // Clamp r per RFC 8439 §2.5
  rBytes[3] &= 15;
  rBytes[7] &= 15;
  rBytes[11] &= 15;
  rBytes[15] &= 15;
  rBytes[4] &= 252;
  rBytes[8] &= 252;
  rBytes[12] &= 252;

  const r = leBytesToBigInt(rBytes);
  const s = leBytesToBigInt(otk32.subarray(16, 32));

  let acc = 0n;
  for (let offset = 0; offset < msg.length; offset += 16) {
    const chunk = msg.subarray(offset, Math.min(offset + 16, msg.length));
    const n = leBytesToBigInt(chunk) | (1n << BigInt(chunk.length * 8));
    acc = ((acc + n) * r) % POLY1305_P;
  }

  let tagVal = (acc + s) & MASK_128;
  const tag = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    tag[i] = Number(tagVal & 0xffn);
    tagVal >>= 8n;
  }
  return tag;
}

function computeAeadTag(key: Uint8Array, nonce12: Uint8Array, ciphertext: Uint8Array, aad: Uint8Array): Uint8Array {
  const otk = chacha20Block(key, 0, nonce12).subarray(0, 32);
  const aadPad = (16 - (aad.length % 16)) % 16;
  const ctPad = (16 - (ciphertext.length % 16)) % 16;
  const macData = new Uint8Array(aad.length + aadPad + ciphertext.length + ctPad + 16);

  let pos = 0;
  macData.set(aad, pos);
  pos += aad.length + aadPad;
  macData.set(ciphertext, pos);
  pos += ciphertext.length + ctPad;
  writeU64LE(macData, pos, aad.length);
  writeU64LE(macData, pos + 8, ciphertext.length);

  return poly1305Mac(otk, macData);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function resolveEffectiveKeyAndNonce(opts: ChaCha20Options): { key: Uint8Array; nonce12: Uint8Array } {
  if (opts.key.length !== 32) {
    throw new Error(`Invalid key length: ${opts.key.length} bytes. ChaCha20 requires a 32-byte (256-bit) key.`);
  }
  if (opts.mode === "ChaCha20-Poly1305") {
    if (opts.nonce.length !== 12) {
      throw new Error(
        `Invalid nonce length: ${opts.nonce.length} bytes. ChaCha20-Poly1305 requires a 12-byte (96-bit) nonce.`,
      );
    }
    return { key: opts.key, nonce12: opts.nonce };
  }

  // XChaCha20-Poly1305
  if (opts.nonce.length !== 24) {
    throw new Error(
      `Invalid nonce length: ${opts.nonce.length} bytes. XChaCha20-Poly1305 requires a 24-byte (192-bit) nonce.`,
    );
  }
  const subkey = hchacha20(opts.key, opts.nonce.subarray(0, 16));
  const nonce12 = new Uint8Array(12);
  nonce12.set(opts.nonce.subarray(16, 24), 4);
  return { key: subkey, nonce12 };
}

export function chacha20Encrypt(plaintext: Uint8Array, opts: ChaCha20Options): Uint8Array<ArrayBuffer> {
  const { key, nonce12 } = resolveEffectiveKeyAndNonce(opts);
  const aad = opts.aad ?? new Uint8Array(0);
  const ciphertext = chacha20Xor(key, 1, nonce12, plaintext);
  const tag = computeAeadTag(key, nonce12, ciphertext, aad);

  const out = new Uint8Array(new ArrayBuffer(ciphertext.length + 16));
  out.set(ciphertext, 0);
  out.set(tag, ciphertext.length);
  return out;
}

export function chacha20Decrypt(ciphertextWithTag: Uint8Array, opts: ChaCha20Options): Uint8Array<ArrayBuffer> {
  const { key, nonce12 } = resolveEffectiveKeyAndNonce(opts);
  if (ciphertextWithTag.length < 16) {
    throw new Error("Ciphertext is too short (must include 16-byte Poly1305 authentication tag).");
  }
  const aad = opts.aad ?? new Uint8Array(0);
  const ctLen = ciphertextWithTag.length - 16;
  const ciphertext = ciphertextWithTag.subarray(0, ctLen);
  const providedTag = ciphertextWithTag.subarray(ctLen);

  const expectedTag = computeAeadTag(key, nonce12, ciphertext, aad);
  if (!constantTimeEqual(expectedTag, providedTag)) {
    throw new Error("Authentication failed: invalid key, nonce, AAD, or corrupted ciphertext/tag.");
  }

  return chacha20Xor(key, 1, nonce12, ciphertext);
}
