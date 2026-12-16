// Pure TypeScript AES-256 Block Cipher + EME (ECB-Mix-ECB) mode + PKCS#7 padding.
// Matches github.com/rfjakob/eme and rclone/backend/crypt/pkcs7 used by rclone crypt filenames.

const SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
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

export class Aes256BlockCipher {
  private readonly nr = 14;
  private readonly roundKeys: Uint8Array;

  constructor(key: Uint8Array) {
    if (key.length !== 32) {
      throw new Error(`AES-256 requires a 32-byte key, got ${key.length}`);
    }
    const nk = 8;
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
      } else if (i % nk === 4) {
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

  encryptBlock(input: Uint8Array, inOff = 0): Uint8Array {
    const s = new Uint8Array(16);
    const rk = this.roundKeys;
    for (let i = 0; i < 16; i++) s[i] = input[inOff + i] ^ rk[i];

    for (let r = 1; r <= this.nr; r++) {
      // SubBytes
      for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
      // ShiftRows
      let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
      t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
      t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
      // MixColumns
      if (r < this.nr) {
        for (let c = 0; c < 4; c++) {
          const i = c * 4;
          const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
          const x = a0 ^ a1 ^ a2 ^ a3;
          s[i] = a0 ^ x ^ xtime(a0 ^ a1);
          s[i + 1] = a1 ^ x ^ xtime(a1 ^ a2);
          s[i + 2] = a2 ^ x ^ xtime(a2 ^ a3);
          s[i + 3] = a3 ^ x ^ xtime(a3 ^ a0);
        }
      }
      // AddRoundKey
      const ro = r * 16;
      for (let i = 0; i < 16; i++) s[i] ^= rk[ro + i];
    }
    return s;
  }

  decryptBlock(input: Uint8Array, inOff = 0): Uint8Array {
    const s = new Uint8Array(16);
    const rk = this.roundKeys;
    const lastRo = this.nr * 16;
    for (let i = 0; i < 16; i++) s[i] = input[inOff + i] ^ rk[lastRo + i];

    for (let r = this.nr - 1; r >= 0; r--) {
      // InvShiftRows
      let t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t;
      t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
      t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
      // InvSubBytes
      for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
      // AddRoundKey
      const ro = r * 16;
      for (let i = 0; i < 16; i++) s[i] ^= rk[ro + i];
      // InvMixColumns
      if (r > 0) {
        for (let c = 0; c < 4; c++) {
          const i = c * 4;
          const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
          s[i] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
          s[i + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
          s[i + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
          s[i + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
        }
      }
    }
    return s;
  }
}

function multByTwo(input: Uint8Array): Uint8Array {
  const out = new Uint8Array(16);
  let last = 0;
  for (let j = 0; j < 16; j++) {
    out[j] = ((input[j] << 1) | last) & 0xff;
    last = input[j] >>> 7;
  }
  if (input[15] >= 128) {
    out[0] ^= 0x87;
  }
  return out;
}

function xorBlocks(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = a[i] ^ b[i];
  return out;
}

function tabulateL(cipher: Aes256BlockCipher, m: number): Uint8Array[] {
  let Li = cipher.encryptBlock(new Uint8Array(16));
  const table: Uint8Array[] = new Array(m);
  for (let i = 0; i < m; i++) {
    Li = multByTwo(Li);
    table[i] = Li;
  }
  return table;
}

function emeTransform(
  cipher: Aes256BlockCipher,
  tweak: Uint8Array,
  inputData: Uint8Array,
  encrypt: boolean,
): Uint8Array {
  if (tweak.length !== 16) {
    throw new Error(`EME tweak must be 16 bytes, got ${tweak.length}`);
  }
  if (inputData.length === 0 || inputData.length % 16 !== 0) {
    throw new Error(`EME input length must be a positive multiple of 16 bytes, got ${inputData.length}`);
  }
  const m = inputData.length / 16;
  if (m > 128) {
    throw new Error(`EME supports at most 128 blocks (2048 bytes), got ${m} blocks`);
  }

  const LTable = tabulateL(cipher, m);
  const C = new Uint8Array(inputData.length);
  const aesFn = (blk: Uint8Array) => (encrypt ? cipher.encryptBlock(blk) : cipher.decryptBlock(blk));

  // Step 1: PPj = Pj ^ LTable[j], PPPj = AES(PPj)
  for (let j = 0; j < m; j++) {
    const Pj = inputData.subarray(j * 16, (j + 1) * 16);
    const PPj = xorBlocks(Pj, LTable[j]);
    C.set(aesFn(PPj), j * 16);
  }

  // Step 2: MP = PPP0 ^ T ^ PPP1 ^ ... ^ PPP_{m-1}
  let MP = xorBlocks(C.subarray(0, 16), tweak);
  for (let j = 1; j < m; j++) {
    MP = xorBlocks(MP, C.subarray(j * 16, (j + 1) * 16));
  }
  const MC = aesFn(MP);
  let M = xorBlocks(MP, MC);

  // Step 3: CCCj = PPPj ^ (2^j * M) for j = 1..m-1
  for (let j = 1; j < m; j++) {
    M = multByTwo(M);
    const CCCj = xorBlocks(C.subarray(j * 16, (j + 1) * 16), M);
    C.set(CCCj, j * 16);
  }

  // Step 4: CCC0 = MC ^ T ^ CCC1 ^ ... ^ CCC_{m-1}
  let CCC0 = xorBlocks(MC, tweak);
  for (let j = 1; j < m; j++) {
    CCC0 = xorBlocks(CCC0, C.subarray(j * 16, (j + 1) * 16));
  }
  C.set(CCC0, 0);

  // Step 5: Cj = AES(CCCj) ^ LTable[j]
  for (let j = 0; j < m; j++) {
    const enc = aesFn(C.subarray(j * 16, (j + 1) * 16));
    C.set(xorBlocks(enc, LTable[j]), j * 16);
  }

  return C;
}

export function emeEncrypt(cipher: Aes256BlockCipher, tweak: Uint8Array, plaintext: Uint8Array): Uint8Array {
  return emeTransform(cipher, tweak, plaintext, true);
}

export function emeDecrypt(cipher: Aes256BlockCipher, tweak: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  return emeTransform(cipher, tweak, ciphertext, false);
}

export function pkcs7Pad(data: Uint8Array, blockSize = 16): Uint8Array {
  const padLen = blockSize - (data.length % blockSize);
  const out = new Uint8Array(data.length + padLen);
  out.set(data);
  out.fill(padLen, data.length);
  return out;
}

export function pkcs7Unpad(data: Uint8Array, blockSize = 16): Uint8Array {
  if (data.length === 0 || data.length % blockSize !== 0) {
    throw new Error("Invalid PKCS#7 padded data length");
  }
  const padLen = data[data.length - 1];
  if (padLen < 1 || padLen > blockSize) {
    throw new Error("Invalid PKCS#7 padding byte");
  }
  for (let i = data.length - padLen; i < data.length; i++) {
    if (data[i] !== padLen) {
      throw new Error("Invalid PKCS#7 padding");
    }
  }
  return data.subarray(0, data.length - padLen);
}
