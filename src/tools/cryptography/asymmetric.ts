import { md5 } from "hash-wasm";
import {
  base64ToBytes,
  base64UrlToBytes,
  bytesToBase64,
  bytesToBase64Url,
  bytesToHex,
  concatBytes,
  toArrayBuffer,
  utf8ToBytes,
} from "./bytes";

export type AsymmetricAlgorithm = "RSA" | "Ed25519";
export type RsaKeySize = 2048 | 3072 | 4096;
export type RsaSignScheme = "RSASSA-PKCS1-v1_5" | "RSA-PSS";
export type RsaEncryptScheme = "RSA-OAEP" | "RSAES-PKCS1-v1_5";
export type HashAlgorithm = "SHA-256" | "SHA-384" | "SHA-512";
export type RsaOaepHashAlgorithm = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";
export type PublicKeyFormat = "PEM" | "SSH" | "PGP";
export type PrivateKeyFormat = "PEM (PKCS#8)" | "PEM (PKCS#1)" | "OpenSSH";

export interface GeneratedKeyPair {
  algorithm: AsymmetricAlgorithm;
  privateKeyPem: string;
  publicKeyPem: string;
  publicKeySsh: string;
  publicKeyPgp: string;
  detail: string;
}

export interface DerivedPublicKey {
  algorithm: AsymmetricAlgorithm;
  sourceFormat: PrivateKeyFormat;
  publicKeyPem: string;
  publicKeySsh: string;
  publicKeyPgp: string;
  detail: string;
}

export interface PgpKeyFingerprintEntry {
  role: "primary" | "subkey";
  version: number;
  algorithm: string;
  createdAt?: string;
  fingerprintHex: string;
  fingerprintFormatted: string;
  longKeyId: string;
  shortKeyId: string;
  hashAlgorithm: "SHA-1" | "SHA-256" | "MD5";
}

export interface PublicKeyFingerprintResult {
  format: "SSH" | "PGP" | "PEM";
  keyType: string;
  detail: string;
  comment?: string;
  // SSH fingerprints
  sshSha256?: string;
  sshMd5?: string;
  sshSha256Hex?: string;
  // PGP fingerprints
  pgpUserIds?: string[];
  pgpKeys?: PgpKeyFingerprintEntry[];
  // PEM SPKI fingerprints
  spkiSha256Base64?: string;
  spkiSha256Hex?: string;
}

export interface ParsedPublicKeyInfo {
  algorithm: AsymmetricAlgorithm;
  format: PublicKeyFormat;
  detail: string;
  spkiDer?: Uint8Array<ArrayBuffer>;
  rsaJwk?: JsonWebKey;
}

export interface ParsedPrivateKeyInfo {
  algorithm: AsymmetricAlgorithm;
  format: PrivateKeyFormat;
  detail: string;
  pkcs8Der?: Uint8Array<ArrayBuffer>;
  rsaJwk?: JsonWebKey;
}

// ============================================================================
// ASN.1 DER & PEM Utilities
// ============================================================================

const ED25519_SPKI_PREFIX = new Uint8Array([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00]);

const ED25519_PKCS8_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

// AlgorithmIdentifier for rsaEncryption (1.2.840.113549.1.1.1) + NULL
const RSA_ALG_ID = new Uint8Array([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
]);

// OpenPGP Ed25519 OID: 1.3.6.1.4.1.11591.15.1
const PGP_ED25519_OID = new Uint8Array([0x2b, 0x06, 0x01, 0x04, 0x01, 0xda, 0x47, 0x0f, 0x01]);

function derLength(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function derWrap(tag: number, content: Uint8Array): Uint8Array<ArrayBuffer> {
  return concatBytes(new Uint8Array([tag]), derLength(content.length), content);
}

function wrapPkcs1PubToSpki(pkcs1: Uint8Array): Uint8Array<ArrayBuffer> {
  const bitString = derWrap(0x03, concatBytes(new Uint8Array([0x00]), pkcs1));
  return derWrap(0x30, concatBytes(RSA_ALG_ID, bitString));
}

function wrapPkcs1PrivToPkcs8(pkcs1: Uint8Array): Uint8Array<ArrayBuffer> {
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const octetString = derWrap(0x04, pkcs1);
  return derWrap(0x30, concatBytes(version, RSA_ALG_ID, octetString));
}

function wrapLines(b64: string, lineLen = 64): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += lineLen) {
    lines.push(b64.slice(i, i + lineLen));
  }
  return lines.join("\n");
}

function toPem(label: string, der: Uint8Array): string {
  return `-----BEGIN ${label}-----\n${wrapLines(bytesToBase64(der))}\n-----END ${label}-----`;
}

function parsePemBlock(input: string): { label: string; bytes: Uint8Array<ArrayBuffer> } | null {
  const match = input.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/);
  if (!match) return null;
  const label = match[1].trim();
  const body = match[2].replace(/\s+/g, "");
  return { label, bytes: base64ToBytes(body) };
}

function stripLeadingZeros(bytes: Uint8Array): Uint8Array {
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i++;
  return bytes.subarray(i);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function containsSubsequence(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let result = 0n;
  for (let i = 0; i < bytes.length; i++) {
    result = (result << 8n) | BigInt(bytes[i]);
  }
  return result;
}

function bigIntToBytes(n: bigint): Uint8Array<ArrayBuffer> {
  if (n === 0n) return new Uint8Array(new ArrayBuffer(1));
  let hex = n.toString(16);
  if (hex.length % 2 !== 0) hex = "0" + hex;
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// ============================================================================
// OpenSSH Wire Format Reader / Writer
// ============================================================================

class SshReader {
  private offset = 0;
  private readonly view: DataView;

  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  readUint32(): number {
    if (this.offset + 4 > this.data.length) throw new Error("Unexpected end of SSH key data");
    const val = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return val;
  }

  readBytes(): Uint8Array {
    const len = this.readUint32();
    if (this.offset + len > this.data.length) throw new Error("Invalid SSH field length");
    const slice = this.data.subarray(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  readString(): string {
    return new TextDecoder().decode(this.readBytes());
  }

  readMpintUnsigned(): Uint8Array {
    return stripLeadingZeros(this.readBytes());
  }

  skip(n: number): void {
    if (this.offset + n > this.data.length) throw new Error("Unexpected end of SSH key data");
    this.offset += n;
  }
}

function sshString(data: Uint8Array | string): Uint8Array<ArrayBuffer> {
  const bytes = typeof data === "string" ? utf8ToBytes(data) : data;
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, bytes.length, false);
  return concatBytes(len, bytes);
}

function sshMpint(unsignedBytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const trimmed = stripLeadingZeros(unsignedBytes);
  if (trimmed.length === 1 && trimmed[0] === 0) {
    return new Uint8Array(new ArrayBuffer(4));
  }
  if (trimmed[0] & 0x80) {
    return sshString(concatBytes(new Uint8Array([0x00]), trimmed));
  }
  return sshString(trimmed);
}

// ============================================================================
// OpenPGP CRC24 & Packet Encoder / Parser (RFC 4880 / RFC 9580)
// ============================================================================

function pgpCrc24(data: Uint8Array): Uint8Array<ArrayBuffer> {
  let crc = 0xb704ce;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 16;
    for (let j = 0; j < 8; j++) {
      crc <<= 1;
      if (crc & 0x1000000) crc ^= 0x1864cfb;
    }
  }
  crc &= 0xffffff;
  const out = new Uint8Array(new ArrayBuffer(3));
  out[0] = (crc >>> 16) & 0xff;
  out[1] = (crc >>> 8) & 0xff;
  out[2] = crc & 0xff;
  return out;
}

function pgpEncodeMpi(unsignedBytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const trimmed = stripLeadingZeros(unsignedBytes);
  if (trimmed.length === 1 && trimmed[0] === 0) {
    return new Uint8Array(new ArrayBuffer(2));
  }
  const topByte = trimmed[0];
  let topBits = 0;
  for (let b = topByte; b > 0; b >>>= 1) topBits++;
  const bitLen = (trimmed.length - 1) * 8 + topBits;
  const header = new Uint8Array([(bitLen >>> 8) & 0xff, bitLen & 0xff]);
  return concatBytes(header, trimmed);
}

function pgpEncodeNewPacket(tag: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const tagByte = new Uint8Array([0xc0 | (tag & 0x3f)]);
  let lenBytes: Uint8Array;
  if (body.length < 192) {
    lenBytes = new Uint8Array([body.length]);
  } else if (body.length < 8384) {
    const n = body.length - 192;
    lenBytes = new Uint8Array([(n >>> 8) + 192, n & 0xff]);
  } else {
    lenBytes = new Uint8Array(5);
    lenBytes[0] = 255;
    new DataView(lenBytes.buffer).setUint32(1, body.length, false);
  }
  return concatBytes(tagByte, lenBytes, body);
}

function pgpArmorPublicKey(packetBytes: Uint8Array): string {
  const body = wrapLines(bytesToBase64(packetBytes), 64);
  const checksum = bytesToBase64(pgpCrc24(packetBytes));
  return ["-----BEGIN PGP PUBLIC KEY BLOCK-----", "", body, `=${checksum}`, "-----END PGP PUBLIC KEY BLOCK-----"].join(
    "\n",
  );
}

function exportRsaToPgp(jwk: JsonWebKey): string {
  const n = base64UrlToBytes(jwk.n!);
  const e = base64UrlToBytes(jwk.e!);
  const now = Math.floor(Date.now() / 1000);
  const header = new Uint8Array(6);
  header[0] = 4; // Version 4
  new DataView(header.buffer).setUint32(1, now, false);
  header[5] = 1; // RSA (Encrypt or Sign)
  const body = concatBytes(header, pgpEncodeMpi(n), pgpEncodeMpi(e));
  return pgpArmorPublicKey(pgpEncodeNewPacket(6, body));
}

function exportEd25519ToPgp(rawPub32: Uint8Array): string {
  const now = Math.floor(Date.now() / 1000);
  const header = new Uint8Array(6);
  header[0] = 4; // Version 4
  new DataView(header.buffer).setUint32(1, now, false);
  header[5] = 22; // EdDSA Legacy (widely compatible with GnuPG & OpenPGP)
  const oidPart = concatBytes(new Uint8Array([PGP_ED25519_OID.length]), PGP_ED25519_OID);
  const qPoint = concatBytes(new Uint8Array([0x40]), rawPub32);
  const body = concatBytes(header, oidPart, pgpEncodeMpi(qPoint));
  return pgpArmorPublicKey(pgpEncodeNewPacket(6, body));
}

function parsePgpArmor(input: string): Uint8Array<ArrayBuffer> {
  const match = input.match(/-----BEGIN PGP PUBLIC KEY BLOCK-----([\s\S]*?)-----END PGP PUBLIC KEY BLOCK-----/);
  if (!match) {
    throw new Error("Invalid PGP public key armor block");
  }
  const lines = match[1].replace(/\r\n/g, "\n").split("\n");
  // Skip armor headers until first blank line (or start immediately if none)
  let startIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === "" && i > 0) {
      startIdx = i + 1;
      break;
    }
    if (trimmed !== "" && !trimmed.includes(":")) {
      startIdx = i;
      break;
    }
  }
  const b64Lines: string[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith("=")) break; // CRC24 checksum line
    b64Lines.push(line);
  }
  return base64ToBytes(b64Lines.join(""));
}

interface PgpPacket {
  tag: number;
  body: Uint8Array;
}

function parsePgpPackets(data: Uint8Array): PgpPacket[] {
  const packets: PgpPacket[] = [];
  let offset = 0;
  while (offset < data.length) {
    const first = data[offset++];
    if ((first & 0x80) === 0) {
      throw new Error("Invalid OpenPGP packet header");
    }
    const isNew = (first & 0x40) !== 0;
    if (isNew) {
      const tag = first & 0x3f;
      const chunks: Uint8Array[] = [];
      let done = false;
      while (!done) {
        if (offset >= data.length) throw new Error("Truncated OpenPGP packet length");
        const b0 = data[offset++];
        let len: number;
        if (b0 < 192) {
          len = b0;
          done = true;
        } else if (b0 < 224) {
          const b1 = data[offset++];
          len = ((b0 - 192) << 8) + b1 + 192;
          done = true;
        } else if (b0 === 255) {
          len = ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>> 0;
          offset += 4;
          done = true;
        } else {
          // Partial body length
          len = 1 << (b0 & 0x1f);
        }
        if (offset + len > data.length) throw new Error("Truncated OpenPGP packet body");
        chunks.push(data.subarray(offset, offset + len));
        offset += len;
      }
      packets.push({ tag, body: chunks.length === 1 ? chunks[0] : concatBytes(...chunks) });
    } else {
      const tag = (first >>> 2) & 0x0f;
      const lenType = first & 0x03;
      let len: number;
      if (lenType === 0) {
        len = data[offset++];
      } else if (lenType === 1) {
        len = (data[offset] << 8) | data[offset + 1];
        offset += 2;
      } else if (lenType === 2) {
        len = ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>> 0;
        offset += 4;
      } else {
        len = data.length - offset;
      }
      if (offset + len > data.length) throw new Error("Truncated OpenPGP packet body");
      packets.push({ tag, body: data.subarray(offset, offset + len) });
      offset += len;
    }
  }
  return packets;
}

function readPgpMpi(buf: Uint8Array, offset: number): { bytes: Uint8Array; nextOffset: number; bitLength: number } {
  if (offset + 2 > buf.length) throw new Error("Truncated OpenPGP MPI header");
  const bitLength = (buf[offset] << 8) | buf[offset + 1];
  const byteLength = Math.ceil(bitLength / 8);
  const start = offset + 2;
  if (start + byteLength > buf.length) throw new Error("Truncated OpenPGP MPI body");
  return {
    bytes: buf.subarray(start, start + byteLength),
    nextOffset: start + byteLength,
    bitLength,
  };
}

function parsePgpPublicKeyPacket(body: Uint8Array): ParsedPublicKeyInfo | null {
  if (body.length < 6) return null;
  const version = body[0];
  let offset = 1;
  if (version === 4) {
    offset += 4; // creation time
  } else if (version === 6) {
    offset += 4; // creation time
  } else if (version === 3) {
    offset += 6; // creation time (4) + validity days (2)
  } else {
    throw new Error(`Unsupported OpenPGP public key version: ${version}`);
  }
  const alg = body[offset++];
  if (version === 6) {
    offset += 4; // 4-byte public key material octet count
  }

  // RSA: alg 1 (Encrypt or Sign), 2 (Encrypt-Only), 3 (Sign-Only)
  if (alg === 1 || alg === 2 || alg === 3) {
    const nMpi = readPgpMpi(body, offset);
    const eMpi = readPgpMpi(body, nMpi.nextOffset);
    const nBytes = stripLeadingZeros(nMpi.bytes);
    const eBytes = stripLeadingZeros(eMpi.bytes);
    return {
      algorithm: "RSA",
      format: "PGP",
      detail: `PGP · RSA ${nMpi.bitLength}-bit`,
      rsaJwk: {
        kty: "RSA",
        n: bytesToBase64Url(nBytes),
        e: bytesToBase64Url(eBytes),
        ext: true,
      },
    };
  }

  // EdDSA Legacy (alg 22, GnuPG / RFC 4880-bis)
  if (alg === 22) {
    const oidLen = body[offset++];
    const oid = body.subarray(offset, offset + oidLen);
    offset += oidLen;
    if (!bytesEqual(oid, PGP_ED25519_OID)) {
      throw new Error("Unsupported OpenPGP EdDSA curve (only Ed25519 is supported)");
    }
    const qMpi = readPgpMpi(body, offset);
    let rawPub: Uint8Array;
    if (qMpi.bytes.length === 33 && qMpi.bytes[0] === 0x40) {
      rawPub = qMpi.bytes.subarray(1);
    } else if (qMpi.bytes.length === 32) {
      rawPub = qMpi.bytes;
    } else if (qMpi.bytes[0] === 0x40 && qMpi.bytes.length < 33) {
      const padded = new Uint8Array(32);
      padded.set(qMpi.bytes.subarray(1), 32 - (qMpi.bytes.length - 1));
      rawPub = padded;
    } else {
      throw new Error("Invalid OpenPGP Ed25519 public key point");
    }
    return {
      algorithm: "Ed25519",
      format: "PGP",
      detail: "PGP · Ed25519",
      spkiDer: concatBytes(ED25519_SPKI_PREFIX, rawPub),
    };
  }

  // Ed25519 (alg 27, RFC 9580)
  if (alg === 27) {
    if (offset + 32 > body.length) throw new Error("Truncated OpenPGP Ed25519 key");
    const rawPub = body.subarray(offset, offset + 32);
    return {
      algorithm: "Ed25519",
      format: "PGP",
      detail: "PGP · Ed25519",
      spkiDer: concatBytes(ED25519_SPKI_PREFIX, rawPub),
    };
  }

  return null;
}

// ============================================================================
// Public Key Parser (PEM, SSH, PGP)
// ============================================================================

export function parsePublicKey(input: string): ParsedPublicKeyInfo {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Public key is empty");
  }

  // 1. OpenPGP ASCII-armored public key
  if (trimmed.includes("-----BEGIN PGP PUBLIC KEY BLOCK-----")) {
    const raw = parsePgpArmor(trimmed);
    const packets = parsePgpPackets(raw);
    const pubPackets = packets.filter((p) => p.tag === 6 || p.tag === 14);
    for (const pkt of pubPackets) {
      const parsed = parsePgpPublicKeyPacket(pkt.body);
      if (parsed) return parsed;
    }
    throw new Error("No supported RSA or Ed25519 public key found in PGP key block");
  }

  // 2. OpenSSH public key (ssh-rsa / ssh-ed25519)
  const sshMatch = trimmed.match(/^(ssh-rsa|ssh-ed25519)\s+([A-Za-z0-9+/=]+)/);
  if (sshMatch) {
    const keyType = sshMatch[1];
    const blob = base64ToBytes(sshMatch[2]);
    const reader = new SshReader(blob);
    const wireType = reader.readString();
    if (wireType !== keyType) {
      throw new Error(`SSH key type mismatch: header '${keyType}', payload '${wireType}'`);
    }
    if (keyType === "ssh-rsa") {
      const e = reader.readMpintUnsigned();
      const n = reader.readMpintUnsigned();
      const bitLen = (n.length - 1) * 8 + (32 - Math.clz32(n[0]));
      return {
        algorithm: "RSA",
        format: "SSH",
        detail: `SSH · RSA ${bitLen}-bit`,
        rsaJwk: {
          kty: "RSA",
          n: bytesToBase64Url(n),
          e: bytesToBase64Url(e),
          ext: true,
        },
      };
    }
    if (keyType === "ssh-ed25519") {
      const pub = reader.readBytes();
      if (pub.length !== 32) {
        throw new Error(`Invalid ssh-ed25519 public key length: ${pub.length} bytes`);
      }
      return {
        algorithm: "Ed25519",
        format: "SSH",
        detail: "SSH · Ed25519",
        spkiDer: concatBytes(ED25519_SPKI_PREFIX, pub),
      };
    }
  }

  // 3. PEM public key (SPKI or PKCS#1 RSA)
  const pem = parsePemBlock(trimmed);
  if (pem) {
    if (pem.label === "RSA PUBLIC KEY") {
      return {
        algorithm: "RSA",
        format: "PEM",
        detail: "PEM (PKCS#1) · RSA",
        spkiDer: wrapPkcs1PubToSpki(pem.bytes),
      };
    }
    if (pem.label === "PUBLIC KEY") {
      const isEd25519 = pem.bytes.length === 44 && bytesEqual(pem.bytes.subarray(0, 12), ED25519_SPKI_PREFIX);
      if (isEd25519) {
        return {
          algorithm: "Ed25519",
          format: "PEM",
          detail: "PEM · Ed25519",
          spkiDer: pem.bytes,
        };
      }
      if (containsSubsequence(pem.bytes, RSA_ALG_ID)) {
        return {
          algorithm: "RSA",
          format: "PEM",
          detail: "PEM · RSA",
          spkiDer: pem.bytes,
        };
      }
      throw new Error("Unsupported PEM public key algorithm (expected RSA or Ed25519)");
    }
  }

  throw new Error("Unrecognized public key format. Supported: PEM (SPKI/PKCS#1), SSH (ssh-rsa/ssh-ed25519), PGP.");
}

// ============================================================================
// Private Key Parser (PKCS#8 PEM, PKCS#1 RSA PEM, OpenSSH Private Key)
// ============================================================================

export function parsePrivateKey(input: string): ParsedPrivateKeyInfo {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Private key is empty");
  }

  const pem = parsePemBlock(trimmed);
  if (!pem) {
    throw new Error(
      "Invalid private key format. Supported: PEM (PKCS#8 / PKCS#1) and unencrypted OpenSSH private key.",
    );
  }

  if (pem.label === "PRIVATE KEY") {
    const isEd25519 = pem.bytes.length === 48 && bytesEqual(pem.bytes.subarray(0, 16), ED25519_PKCS8_PREFIX);
    if (isEd25519) {
      return {
        algorithm: "Ed25519",
        format: "PEM (PKCS#8)",
        detail: "PEM · Ed25519",
        pkcs8Der: pem.bytes,
      };
    }
    if (containsSubsequence(pem.bytes, RSA_ALG_ID)) {
      return {
        algorithm: "RSA",
        format: "PEM (PKCS#8)",
        detail: "PEM · RSA",
        pkcs8Der: pem.bytes,
      };
    }
    throw new Error("Unsupported PKCS#8 private key algorithm (expected RSA or Ed25519)");
  }

  if (pem.label === "RSA PRIVATE KEY") {
    return {
      algorithm: "RSA",
      format: "PEM (PKCS#1)",
      detail: "PEM (PKCS#1) · RSA",
      pkcs8Der: wrapPkcs1PrivToPkcs8(pem.bytes),
    };
  }

  if (pem.label === "OPENSSH PRIVATE KEY") {
    const magic = "openssh-key-v1\0";
    const header = new TextDecoder().decode(pem.bytes.subarray(0, magic.length));
    if (header !== magic) {
      throw new Error("Invalid OpenSSH private key header");
    }
    const reader = new SshReader(pem.bytes);
    reader.skip(magic.length);
    const ciphername = reader.readString();
    const kdfname = reader.readString();
    reader.readBytes(); // kdfoptions
    if (ciphername !== "none" || kdfname !== "none") {
      throw new Error("Passphrase-encrypted OpenSSH private keys are not supported");
    }
    const numKeys = reader.readUint32();
    if (numKeys < 1) throw new Error("No keys found in OpenSSH private key");
    reader.readBytes(); // public key blob
    const privBlob = reader.readBytes();
    const pr = new SshReader(privBlob);
    const check1 = pr.readUint32();
    const check2 = pr.readUint32();
    if (check1 !== check2) throw new Error("OpenSSH private key checksum mismatch");
    const keyType = pr.readString();
    if (keyType === "ssh-ed25519") {
      pr.readBytes(); // pub (32)
      const priv64 = pr.readBytes(); // seed (32) || pub (32)
      if (priv64.length < 32) throw new Error("Invalid OpenSSH Ed25519 private key");
      const seed = priv64.subarray(0, 32);
      return {
        algorithm: "Ed25519",
        format: "OpenSSH",
        detail: "OpenSSH · Ed25519",
        pkcs8Der: concatBytes(ED25519_PKCS8_PREFIX, seed),
      };
    }
    if (keyType === "ssh-rsa") {
      const n = pr.readMpintUnsigned();
      const e = pr.readMpintUnsigned();
      const d = pr.readMpintUnsigned();
      const qi = pr.readMpintUnsigned();
      const p = pr.readMpintUnsigned();
      const q = pr.readMpintUnsigned();
      const dBig = bytesToBigInt(d);
      const pBig = bytesToBigInt(p);
      const qBig = bytesToBigInt(q);
      const dp = bigIntToBytes(dBig % (pBig - 1n));
      const dq = bigIntToBytes(dBig % (qBig - 1n));
      return {
        algorithm: "RSA",
        format: "OpenSSH",
        detail: "OpenSSH · RSA",
        rsaJwk: {
          kty: "RSA",
          n: bytesToBase64Url(n),
          e: bytesToBase64Url(e),
          d: bytesToBase64Url(d),
          p: bytesToBase64Url(p),
          q: bytesToBase64Url(q),
          dp: bytesToBase64Url(dp),
          dq: bytesToBase64Url(dq),
          qi: bytesToBase64Url(qi),
          ext: true,
        },
      };
    }
    throw new Error(`Unsupported OpenSSH private key type: ${keyType}`);
  }

  throw new Error(`Unsupported PEM private key label: ${pem.label}`);
}

// ============================================================================
// Key Pair Generation (RSA / Ed25519)
// ============================================================================

export async function generateAsymmetricKeyPair(
  algorithm: AsymmetricAlgorithm,
  rsaKeySize: RsaKeySize = 2048,
): Promise<GeneratedKeyPair> {
  if (algorithm === "RSA") {
    const keyPair = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: rsaKeySize,
        publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey));
    const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);

    const e = base64UrlToBytes(jwk.e!);
    const n = base64UrlToBytes(jwk.n!);
    const sshBlob = concatBytes(sshString("ssh-rsa"), sshMpint(e), sshMpint(n));

    return {
      algorithm: "RSA",
      privateKeyPem: toPem("PRIVATE KEY", pkcs8),
      publicKeyPem: toPem("PUBLIC KEY", spki),
      publicKeySsh: `ssh-rsa ${bytesToBase64(sshBlob)} pwautil`,
      publicKeyPgp: exportRsaToPgp(jwk),
      detail: `RSA ${rsaKeySize}-bit`,
    };
  }

  // Ed25519
  const keyPair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey));
  const rawPub = spki.subarray(spki.length - 32);
  const sshBlob = concatBytes(sshString("ssh-ed25519"), sshString(rawPub));

  return {
    algorithm: "Ed25519",
    privateKeyPem: toPem("PRIVATE KEY", pkcs8),
    publicKeyPem: toPem("PUBLIC KEY", spki),
    publicKeySsh: `ssh-ed25519 ${bytesToBase64(sshBlob)} pwautil`,
    publicKeyPgp: exportEd25519ToPgp(rawPub),
    detail: "Ed25519",
  };
}

// ============================================================================
// Derive Public Key from Private Key (RSA / Ed25519)
// ============================================================================

export async function derivePublicKeyFromPrivateKey(privateKeyInput: string): Promise<DerivedPublicKey> {
  const keyInfo = parsePrivateKey(privateKeyInput);

  if (keyInfo.algorithm === "Ed25519") {
    const privKey = await crypto.subtle.importKey(
      "pkcs8",
      toArrayBuffer(keyInfo.pkcs8Der!),
      { name: "Ed25519" },
      true,
      ["sign"],
    );
    const jwk = await crypto.subtle.exportKey("jwk", privKey);
    if (!jwk.x) {
      throw new Error("Failed to derive Ed25519 public key from private key");
    }
    const rawPub = base64UrlToBytes(jwk.x);
    if (rawPub.length !== 32) {
      throw new Error(`Invalid derived Ed25519 public key length: ${rawPub.length} bytes`);
    }
    const spki = concatBytes(ED25519_SPKI_PREFIX, rawPub);
    const sshBlob = concatBytes(sshString("ssh-ed25519"), sshString(rawPub));
    return {
      algorithm: "Ed25519",
      sourceFormat: keyInfo.format,
      publicKeyPem: toPem("PUBLIC KEY", spki),
      publicKeySsh: `ssh-ed25519 ${bytesToBase64(sshBlob)} pwautil`,
      publicKeyPgp: exportEd25519ToPgp(rawPub),
      detail: `${keyInfo.format} · Ed25519`,
    };
  }

  // RSA
  let nB64Url: string;
  let eB64Url: string;
  if (keyInfo.rsaJwk?.n && keyInfo.rsaJwk?.e) {
    nB64Url = keyInfo.rsaJwk.n;
    eB64Url = keyInfo.rsaJwk.e;
  } else {
    const privKey = await crypto.subtle.importKey(
      "pkcs8",
      toArrayBuffer(keyInfo.pkcs8Der!),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      true,
      ["sign"],
    );
    const jwk = await crypto.subtle.exportKey("jwk", privKey);
    if (!jwk.n || !jwk.e) {
      throw new Error("Failed to extract RSA modulus/exponent from private key");
    }
    nB64Url = jwk.n;
    eB64Url = jwk.e;
  }

  const pubJwk: JsonWebKey = {
    kty: "RSA",
    n: nB64Url,
    e: eB64Url,
    ext: true,
  };
  const pubKey = await crypto.subtle.importKey(
    "jwk",
    pubJwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    true,
    ["verify"],
  );
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pubKey));
  const eBytes = stripLeadingZeros(base64UrlToBytes(eB64Url));
  const nBytes = stripLeadingZeros(base64UrlToBytes(nB64Url));
  const bitLen = (nBytes.length - 1) * 8 + (32 - Math.clz32(nBytes[0]));
  const sshBlob = concatBytes(sshString("ssh-rsa"), sshMpint(eBytes), sshMpint(nBytes));

  return {
    algorithm: "RSA",
    sourceFormat: keyInfo.format,
    publicKeyPem: toPem("PUBLIC KEY", spki),
    publicKeySsh: `ssh-rsa ${bytesToBase64(sshBlob)} pwautil`,
    publicKeyPgp: exportRsaToPgp(pubJwk),
    detail: `${keyInfo.format} · RSA ${bitLen}-bit`,
  };
}

// ============================================================================
// Sign & Verify
// ============================================================================

export interface SignVerifyOptions {
  rsaScheme?: RsaSignScheme;
  hash?: HashAlgorithm;
  pssSaltLength?: number;
}

function getHashByteLength(hash: HashAlgorithm): number {
  if (hash === "SHA-384") return 48;
  if (hash === "SHA-512") return 64;
  return 32;
}

export async function signData(
  privateKeyInput: string,
  data: Uint8Array,
  options: SignVerifyOptions = {},
): Promise<{ signature: Uint8Array<ArrayBuffer>; keyInfo: ParsedPrivateKeyInfo }> {
  const keyInfo = parsePrivateKey(privateKeyInput);
  const rsaScheme = options.rsaScheme ?? "RSASSA-PKCS1-v1_5";
  const hash = options.hash ?? "SHA-256";

  if (keyInfo.algorithm === "Ed25519") {
    const cryptoKey = await crypto.subtle.importKey(
      "pkcs8",
      toArrayBuffer(keyInfo.pkcs8Der!),
      { name: "Ed25519" },
      false,
      ["sign"],
    );
    const sig = await crypto.subtle.sign({ name: "Ed25519" }, cryptoKey, toArrayBuffer(data));
    return { signature: new Uint8Array(sig), keyInfo };
  }

  // RSA
  const importAlg = { name: rsaScheme, hash };
  const cryptoKey = keyInfo.rsaJwk
    ? await crypto.subtle.importKey("jwk", keyInfo.rsaJwk, importAlg, false, ["sign"])
    : await crypto.subtle.importKey("pkcs8", toArrayBuffer(keyInfo.pkcs8Der!), importAlg, false, ["sign"]);

  const signAlg: AlgorithmIdentifier | RsaPssParams =
    rsaScheme === "RSA-PSS"
      ? { name: "RSA-PSS", saltLength: options.pssSaltLength ?? getHashByteLength(hash) }
      : { name: "RSASSA-PKCS1-v1_5" };

  const sig = await crypto.subtle.sign(signAlg, cryptoKey, toArrayBuffer(data));
  return { signature: new Uint8Array(sig), keyInfo };
}

export async function verifySignature(
  publicKeyInput: string,
  data: Uint8Array,
  signature: Uint8Array,
  options: SignVerifyOptions = {},
): Promise<{ valid: boolean; keyInfo: ParsedPublicKeyInfo }> {
  const keyInfo = parsePublicKey(publicKeyInput);
  const rsaScheme = options.rsaScheme ?? "RSASSA-PKCS1-v1_5";
  const hash = options.hash ?? "SHA-256";

  if (keyInfo.algorithm === "Ed25519") {
    const cryptoKey = await crypto.subtle.importKey(
      "spki",
      toArrayBuffer(keyInfo.spkiDer!),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      { name: "Ed25519" },
      cryptoKey,
      toArrayBuffer(signature),
      toArrayBuffer(data),
    );
    return { valid, keyInfo };
  }

  // RSA
  const importAlg = { name: rsaScheme, hash };
  const cryptoKey = keyInfo.rsaJwk
    ? await crypto.subtle.importKey("jwk", keyInfo.rsaJwk, importAlg, false, ["verify"])
    : await crypto.subtle.importKey("spki", toArrayBuffer(keyInfo.spkiDer!), importAlg, false, ["verify"]);

  const verifyAlg: AlgorithmIdentifier | RsaPssParams =
    rsaScheme === "RSA-PSS"
      ? { name: "RSA-PSS", saltLength: options.pssSaltLength ?? getHashByteLength(hash) }
      : { name: "RSASSA-PKCS1-v1_5" };

  const valid = await crypto.subtle.verify(verifyAlg, cryptoKey, toArrayBuffer(signature), toArrayBuffer(data));
  return { valid, keyInfo };
}

// ============================================================================
// RSA Encryption & Decryption (RSA-OAEP & RSAES-PKCS1-v1_5)
// ============================================================================

export interface RsaEncryptDecryptOptions {
  scheme?: RsaEncryptScheme;
  hash?: RsaOaepHashAlgorithm;
  label?: Uint8Array;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  if (mod === 1n) return 0n;
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

function bigIntToFixedBytes(n: bigint, length: number): Uint8Array<ArrayBuffer> {
  const raw = bigIntToBytes(n);
  if (raw.length > length) {
    throw new Error("Integer too large for RSA modulus size");
  }
  const out = new Uint8Array(new ArrayBuffer(length));
  out.set(raw, length - raw.length);
  return out;
}

function randomNonZeroBytes(length: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(length));
  const tmp = new Uint8Array(Math.max(32, length));
  let filled = 0;
  while (filled < length) {
    crypto.getRandomValues(tmp);
    for (let i = 0; i < tmp.length && filled < length; i++) {
      if (tmp[i] !== 0) {
        out[filled++] = tmp[i];
      }
    }
  }
  return out;
}

async function extractRsaPublicJwk(keyInfo: ParsedPublicKeyInfo): Promise<JsonWebKey> {
  if (keyInfo.rsaJwk) return keyInfo.rsaJwk;
  const cryptoKey = await crypto.subtle.importKey(
    "spki",
    toArrayBuffer(keyInfo.spkiDer!),
    { name: "RSA-OAEP", hash: "SHA-256" },
    true,
    ["encrypt"],
  );
  return crypto.subtle.exportKey("jwk", cryptoKey);
}

async function extractRsaPrivateJwk(keyInfo: ParsedPrivateKeyInfo): Promise<JsonWebKey> {
  if (keyInfo.rsaJwk) return keyInfo.rsaJwk;
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    toArrayBuffer(keyInfo.pkcs8Der!),
    { name: "RSA-OAEP", hash: "SHA-256" },
    true,
    ["decrypt"],
  );
  return crypto.subtle.exportKey("jwk", cryptoKey);
}

function getOaepHashBytes(hash: RsaOaepHashAlgorithm): number {
  if (hash === "SHA-1") return 20;
  if (hash === "SHA-384") return 48;
  if (hash === "SHA-512") return 64;
  return 32;
}

export async function rsaEncrypt(
  publicKeyInput: string,
  plaintext: Uint8Array,
  options: RsaEncryptDecryptOptions = {},
): Promise<{ ciphertext: Uint8Array<ArrayBuffer>; keyInfo: ParsedPublicKeyInfo }> {
  const keyInfo = parsePublicKey(publicKeyInput);
  if (keyInfo.algorithm !== "RSA") {
    throw new Error("RSA encryption requires an RSA public key (Ed25519 keys only support signing/verification)");
  }

  const scheme = options.scheme ?? "RSA-OAEP";
  const hash = options.hash ?? "SHA-256";

  if (scheme === "RSA-OAEP") {
    const importAlg = { name: "RSA-OAEP", hash };
    const cryptoKey = keyInfo.rsaJwk
      ? await crypto.subtle.importKey("jwk", keyInfo.rsaJwk, importAlg, false, ["encrypt"])
      : await crypto.subtle.importKey("spki", toArrayBuffer(keyInfo.spkiDer!), importAlg, false, ["encrypt"]);

    const modBits = (cryptoKey.algorithm as RsaHashedKeyAlgorithm).modulusLength;
    const maxLen = Math.floor(modBits / 8) - 2 * getOaepHashBytes(hash) - 2;
    if (plaintext.length > maxLen) {
      throw new Error(
        `Plaintext too long for RSA-${modBits} OAEP (${hash}): ${plaintext.length} bytes > max ${maxLen} bytes`,
      );
    }

    const encryptAlg: RsaOaepParams = options.label
      ? { name: "RSA-OAEP", label: toArrayBuffer(options.label) }
      : { name: "RSA-OAEP" };

    const ct = await crypto.subtle.encrypt(encryptAlg, cryptoKey, toArrayBuffer(plaintext));
    return { ciphertext: new Uint8Array(ct), keyInfo };
  }

  // RSAES-PKCS1-v1_5 (RFC 8017 §7.2.1)
  const jwk = await extractRsaPublicJwk(keyInfo);
  const nBytes = stripLeadingZeros(base64UrlToBytes(jwk.n!));
  const eBytes = stripLeadingZeros(base64UrlToBytes(jwk.e!));
  const k = nBytes.length;
  const maxLen = k - 11;
  if (plaintext.length > maxLen) {
    throw new Error(
      `Plaintext too long for RSA-${k * 8} PKCS#1 v1.5: ${plaintext.length} bytes > max ${maxLen} bytes`,
    );
  }

  const ps = randomNonZeroBytes(k - plaintext.length - 3);
  const em = concatBytes(new Uint8Array([0x00, 0x02]), ps, new Uint8Array([0x00]), plaintext);
  const c = modPow(bytesToBigInt(em), bytesToBigInt(eBytes), bytesToBigInt(nBytes));
  return { ciphertext: bigIntToFixedBytes(c, k), keyInfo };
}

export async function rsaDecrypt(
  privateKeyInput: string,
  ciphertext: Uint8Array,
  options: RsaEncryptDecryptOptions = {},
): Promise<{ plaintext: Uint8Array<ArrayBuffer>; keyInfo: ParsedPrivateKeyInfo }> {
  const keyInfo = parsePrivateKey(privateKeyInput);
  if (keyInfo.algorithm !== "RSA") {
    throw new Error("RSA decryption requires an RSA private key (Ed25519 keys only support signing/verification)");
  }

  const scheme = options.scheme ?? "RSA-OAEP";
  const hash = options.hash ?? "SHA-256";

  if (scheme === "RSA-OAEP") {
    const importAlg = { name: "RSA-OAEP", hash };
    const cryptoKey = keyInfo.rsaJwk
      ? await crypto.subtle.importKey("jwk", keyInfo.rsaJwk, importAlg, false, ["decrypt"])
      : await crypto.subtle.importKey("pkcs8", toArrayBuffer(keyInfo.pkcs8Der!), importAlg, false, ["decrypt"]);

    const decryptAlg: RsaOaepParams = options.label
      ? { name: "RSA-OAEP", label: toArrayBuffer(options.label) }
      : { name: "RSA-OAEP" };

    const pt = await crypto.subtle.decrypt(decryptAlg, cryptoKey, toArrayBuffer(ciphertext));
    return { plaintext: new Uint8Array(pt), keyInfo };
  }

  // RSAES-PKCS1-v1_5 (RFC 8017 §7.2.2)
  const jwk = await extractRsaPrivateJwk(keyInfo);
  const nBytes = stripLeadingZeros(base64UrlToBytes(jwk.n!));
  const k = nBytes.length;
  if (ciphertext.length !== k) {
    throw new Error(`Invalid ciphertext length for RSA-${k * 8}: expected ${k} bytes, got ${ciphertext.length} bytes`);
  }

  const n = bytesToBigInt(nBytes);
  const c = bytesToBigInt(ciphertext);
  if (c >= n) {
    throw new Error("Ciphertext representative out of range");
  }

  let m: bigint;
  if (jwk.p && jwk.q && jwk.dp && jwk.dq && jwk.qi) {
    const p = bytesToBigInt(base64UrlToBytes(jwk.p));
    const q = bytesToBigInt(base64UrlToBytes(jwk.q));
    const dp = bytesToBigInt(base64UrlToBytes(jwk.dp));
    const dq = bytesToBigInt(base64UrlToBytes(jwk.dq));
    const qi = bytesToBigInt(base64UrlToBytes(jwk.qi));
    const m1 = modPow(c % p, dp, p);
    const m2 = modPow(c % q, dq, q);
    const diff = (((m1 - m2) % p) + p) % p;
    const h = (diff * qi) % p;
    m = m2 + h * q;
  } else {
    const d = bytesToBigInt(base64UrlToBytes(jwk.d!));
    m = modPow(c, d, n);
  }

  const em = bigIntToFixedBytes(m, k);
  if (em[0] !== 0x00 || em[1] !== 0x02) {
    throw new Error("RSA PKCS#1 v1.5 decryption failed (invalid padding)");
  }
  let sep = -1;
  for (let i = 2; i < em.length; i++) {
    if (em[i] === 0x00) {
      sep = i;
      break;
    }
  }
  if (sep < 10) {
    throw new Error("RSA PKCS#1 v1.5 decryption failed (invalid padding separator)");
  }

  const pt = new Uint8Array(new ArrayBuffer(em.length - sep - 1));
  pt.set(em.subarray(sep + 1));
  return { plaintext: pt, keyInfo };
}

// ============================================================================
// Public Key Fingerprint (SSH / OpenPGP / PEM)
// ============================================================================

function formatPgpFingerprint(hexUpper: string): string {
  const groups = hexUpper.match(/.{1,4}/g) ?? [hexUpper];
  if (groups.length === 10) {
    // Standard 40-char v4 GPG formatting: 5 groups + double space + 5 groups
    return `${groups.slice(0, 5).join(" ")}  ${groups.slice(5).join(" ")}`;
  }
  if (groups.length === 16) {
    // 64-char v6 formatting: 8 groups + double space + 8 groups
    return `${groups.slice(0, 8).join(" ")}  ${groups.slice(8).join(" ")}`;
  }
  return groups.join(" ");
}

function describePgpAlgorithm(body: Uint8Array): { version: number; algorithm: string; createdAt?: string } {
  if (body.length < 6) throw new Error("Truncated OpenPGP public key packet");
  const version = body[0];
  let offset = 1;
  let createdAt: string | undefined;
  if (version === 4 || version === 6 || version === 3) {
    const ts =
      ((body[offset] << 24) | (body[offset + 1] << 16) | (body[offset + 2] << 8) | body[offset + 3]) >>> 0;
    if (ts > 0) {
      createdAt = new Date(ts * 1000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
    }
    offset += version === 3 ? 6 : 4;
  } else {
    throw new Error(`Unsupported OpenPGP public key version: ${version}`);
  }

  const alg = body[offset++];
  if (version === 6) {
    offset += 4; // public key material octet count
  }

  const readBitLen = (): number | null => {
    try {
      return readPgpMpi(body, offset).bitLength;
    } catch {
      return null;
    }
  };

  let algorithm: string;
  switch (alg) {
    case 1:
    case 2:
    case 3: {
      const bits = readBitLen();
      algorithm = bits ? `RSA ${bits}-bit` : "RSA";
      break;
    }
    case 16: {
      const bits = readBitLen();
      algorithm = bits ? `ElGamal ${bits}-bit` : "ElGamal";
      break;
    }
    case 17: {
      const bits = readBitLen();
      algorithm = bits ? `DSA ${bits}-bit` : "DSA";
      break;
    }
    case 18:
      algorithm = "ECDH";
      break;
    case 19:
      algorithm = "ECDSA";
      break;
    case 22:
      algorithm = "EdDSA (Ed25519)";
      break;
    case 25:
      algorithm = "X25519";
      break;
    case 26:
      algorithm = "X448";
      break;
    case 27:
      algorithm = "Ed25519";
      break;
    case 28:
      algorithm = "Ed448";
      break;
    default:
      algorithm = `Algorithm #${alg}`;
      break;
  }

  return { version, algorithm, createdAt };
}

async function computePgpPacketFingerprint(
  body: Uint8Array,
  role: "primary" | "subkey",
): Promise<PgpKeyFingerprintEntry> {
  const { version, algorithm, createdAt } = describePgpAlgorithm(body);

  if (version === 4) {
    const header = new Uint8Array([0x99, (body.length >>> 8) & 0xff, body.length & 0xff]);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", toArrayBuffer(concatBytes(header, body))));
    const hex = bytesToHex(digest).toUpperCase();
    return {
      role,
      version,
      algorithm,
      createdAt,
      fingerprintHex: hex,
      fingerprintFormatted: formatPgpFingerprint(hex),
      longKeyId: hex.slice(-16),
      shortKeyId: hex.slice(-8),
      hashAlgorithm: "SHA-1",
    };
  }

  if (version === 6) {
    const header = new Uint8Array(5);
    header[0] = 0x9b;
    new DataView(header.buffer).setUint32(1, body.length, false);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(concatBytes(header, body))));
    const hex = bytesToHex(digest).toUpperCase();
    return {
      role,
      version,
      algorithm,
      createdAt,
      fingerprintHex: hex,
      fingerprintFormatted: formatPgpFingerprint(hex),
      longKeyId: hex.slice(0, 16),
      shortKeyId: hex.slice(0, 8),
      hashAlgorithm: "SHA-256",
    };
  }

  if (version === 3) {
    // RFC 4880 §12.2: MD5(n_body || e_body)
    const nMpi = readPgpMpi(body, 8);
    const eMpi = readPgpMpi(body, nMpi.nextOffset);
    const hex = (await md5(concatBytes(nMpi.bytes, eMpi.bytes))).toUpperCase();
    return {
      role,
      version,
      algorithm,
      createdAt,
      fingerprintHex: hex,
      fingerprintFormatted: formatPgpFingerprint(hex),
      longKeyId: hex.slice(-16),
      shortKeyId: hex.slice(-8),
      hashAlgorithm: "MD5",
    };
  }

  throw new Error(`Unsupported OpenPGP public key version: ${version}`);
}

function parseSshKeyDetail(keyType: string, blob: Uint8Array): string {
  try {
    const reader = new SshReader(blob);
    const wireType = reader.readString();
    if (wireType === "ssh-rsa") {
      reader.readMpintUnsigned(); // e
      const n = reader.readMpintUnsigned();
      const bitLen = (n.length - 1) * 8 + (32 - Math.clz32(n[0]));
      return `RSA ${bitLen}-bit`;
    }
    if (wireType === "ssh-ed25519" || wireType === "sk-ssh-ed25519@openssh.com") {
      return wireType.startsWith("sk-") ? "Ed25519-SK 256-bit" : "Ed25519 256-bit";
    }
    if (wireType === "ecdsa-sha2-nistp256" || wireType === "sk-ecdsa-sha2-nistp256@openssh.com") {
      return wireType.startsWith("sk-") ? "ECDSA-SK P-256" : "ECDSA P-256";
    }
    if (wireType === "ecdsa-sha2-nistp384") return "ECDSA P-384";
    if (wireType === "ecdsa-sha2-nistp521") return "ECDSA P-521";
    if (wireType === "ssh-dss") {
      const p = reader.readMpintUnsigned();
      const bitLen = (p.length - 1) * 8 + (32 - Math.clz32(p[0]));
      return `DSA ${bitLen}-bit`;
    }
    return wireType;
  } catch {
    return keyType;
  }
}

export async function computePublicKeyFingerprint(input: string): Promise<PublicKeyFingerprintResult> {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Public key is empty");
  }

  // 1. OpenPGP ASCII-armored public key
  if (trimmed.includes("-----BEGIN PGP PUBLIC KEY BLOCK-----")) {
    const raw = parsePgpArmor(trimmed);
    const packets = parsePgpPackets(raw);
    const userIds = packets
      .filter((p) => p.tag === 13)
      .map((p) => new TextDecoder().decode(p.body).trim())
      .filter(Boolean);

    const pgpKeys: PgpKeyFingerprintEntry[] = [];
    for (const pkt of packets) {
      if (pkt.tag === 6) {
        pgpKeys.push(await computePgpPacketFingerprint(pkt.body, "primary"));
      } else if (pkt.tag === 14) {
        pgpKeys.push(await computePgpPacketFingerprint(pkt.body, "subkey"));
      }
    }

    if (pgpKeys.length === 0) {
      throw new Error("No OpenPGP public key packets found");
    }

    const primary = pgpKeys[0];
    return {
      format: "PGP",
      keyType: primary.algorithm,
      detail: `OpenPGP v${primary.version} · ${primary.algorithm}`,
      pgpUserIds: userIds,
      pgpKeys,
    };
  }

  // 2. OpenSSH public key line (e.g. ssh-rsa, ssh-ed25519, ecdsa-sha2-nistp256, sk-*)
  const sshMatch = trimmed.match(
    /(?:^|\s)((?:ssh|ecdsa|sk-ssh|sk-ecdsa)-[a-z0-9@.-]+)\s+([A-Za-z0-9+/=]+)(?:\s+(.+))?$/,
  );
  if (sshMatch) {
    const [, keyType, b64, comment] = sshMatch;
    const blob = base64ToBytes(b64);
    const sha256Bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(blob)));
    const sha256B64 = bytesToBase64(sha256Bytes).replace(/=+$/, "");
    const md5Hex = await md5(blob);
    const md5Colon = md5Hex.match(/../g)!.join(":");
    const detailAlg = parseSshKeyDetail(keyType, blob);

    return {
      format: "SSH",
      keyType,
      detail: `SSH · ${detailAlg}`,
      comment: comment?.trim() || undefined,
      sshSha256: `SHA256:${sha256B64}`,
      sshMd5: `MD5:${md5Colon}`,
      sshSha256Hex: bytesToHex(sha256Bytes),
    };
  }

  // 3. PEM public key (SPKI or PKCS#1)
  const pem = parsePemBlock(trimmed);
  if (pem && (pem.label === "PUBLIC KEY" || pem.label === "RSA PUBLIC KEY")) {
    const spki = pem.label === "RSA PUBLIC KEY" ? wrapPkcs1PubToSpki(pem.bytes) : pem.bytes;
    const sha256Bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(spki)));
    const sha256B64 = bytesToBase64(sha256Bytes).replace(/=+$/, "");
    let keyType = "Public Key";
    try {
      keyType = parsePublicKey(trimmed).detail;
    } catch {
      keyType = `PEM (${pem.label})`;
    }
    return {
      format: "PEM",
      keyType,
      detail: keyType,
      spkiSha256Base64: `SHA256:${sha256B64}`,
      spkiSha256Hex: bytesToHex(sha256Bytes),
    };
  }

  throw new Error(
    "Unrecognized public key format. Supported: SSH (ssh-rsa / ssh-ed25519 / ecdsa-*), OpenPGP (PGP PUBLIC KEY BLOCK), PEM.",
  );
}
