/**
 * Pure TypeScript ASN.1 DER/BER parser & DER encoder, OID registry, and PEM utilities.
 * Supports definite-length DER and indefinite-length BER (used in OpenSSL PKCS#12 / PKCS#7).
 */

export interface Asn1Node {
  tagClass: number; // 0=Universal, 1=Application, 2=Context-specific, 3=Private
  constructed: boolean;
  tagNumber: number;
  tag: number; // raw first tag byte
  headerLen: number;
  contentStart: number;
  contentEnd: number;
  start: number;
  end: number;
  bytes: Uint8Array; // content bytes
  raw: Uint8Array; // full TLV bytes
  children?: Asn1Node[];
}

export const TAG = {
  BOOLEAN: 0x01,
  INTEGER: 0x02,
  BIT_STRING: 0x03,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  OID: 0x06,
  UTF8_STRING: 0x0c,
  PRINTABLE_STRING: 0x13,
  TELETEX_STRING: 0x14,
  IA5_STRING: 0x16,
  UTC_TIME: 0x17,
  GENERALIZED_TIME: 0x18,
  BMP_STRING: 0x1e,
  SEQUENCE: 0x30,
  SET: 0x31,
} as const;

export function concatBytes(...arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToHex(bytes: Uint8Array, sep = ""): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    parts.push(bytes[i].toString(16).padStart(2, "0"));
  }
  return parts.join(sep);
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.replace(/[^0-9a-fA-F]/g, "");
  if (clean.length % 2 !== 0) {
    throw new Error("Invalid hex string length");
  }
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const clean = b64.replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

// ============================================================================
// PEM Utilities
// ============================================================================

export interface PemBlock {
  type: string;
  headers: Record<string, string>;
  der: Uint8Array<ArrayBuffer>;
  raw: string;
}

const PEM_REGEX = /-----BEGIN ([A-Z0-9 \-]+)-----([\s\S]*?)-----END \1-----/g;

export function parsePemBlocks(input: string): PemBlock[] {
  const blocks: PemBlock[] = [];
  PEM_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PEM_REGEX.exec(input)) !== null) {
    const type = match[1].trim();
    const body = match[2];
    const headers: Record<string, string> = {};
    const b64Lines: string[] = [];

    const lines = body.split(/\r?\n/);
    let inHeaders = true;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        if (Object.keys(headers).length > 0) inHeaders = false;
        continue;
      }
      if (inHeaders && line.includes(":")) {
        const idx = line.indexOf(":");
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        headers[k] = v;
      } else {
        inHeaders = false;
        b64Lines.push(line);
      }
    }

    const b64 = b64Lines.join("");
    if (b64.length > 0) {
      blocks.push({
        type,
        headers,
        der: base64ToBytes(b64),
        raw: match[0],
      });
    }
  }
  return blocks;
}

export function encodePem(type: string, der: Uint8Array, headers?: Record<string, string>): string {
  const b64 = bytesToBase64(der);
  const lines: string[] = [`-----BEGIN ${type}-----`];
  if (headers && Object.keys(headers).length > 0) {
    for (const [k, v] of Object.entries(headers)) {
      lines.push(`${k}: ${v}`);
    }
    lines.push("");
  }
  for (let i = 0; i < b64.length; i += 64) {
    lines.push(b64.slice(i, i + 64));
  }
  lines.push(`-----END ${type}-----`);
  return lines.join("\n");
}

// ============================================================================
// ASN.1 BER/DER Parser
// ============================================================================

export function parseAsn1(data: Uint8Array, offset = 0): Asn1Node {
  if (offset >= data.length) {
    throw new Error("Unexpected end of ASN.1 data");
  }
  const start = offset;
  const firstTag = data[offset++];
  const tagClass = (firstTag >>> 6) & 0x03;
  const constructed = (firstTag & 0x20) !== 0;
  let tagNumber = firstTag & 0x1f;

  if (tagNumber === 0x1f) {
    tagNumber = 0;
    let b: number;
    do {
      if (offset >= data.length) throw new Error("Truncated ASN.1 high-tag number");
      b = data[offset++];
      tagNumber = (tagNumber << 7) | (b & 0x7f);
    } while (b & 0x80);
  }

  if (offset >= data.length) {
    throw new Error("Truncated ASN.1 length");
  }

  const lenByte = data[offset++];
  let length = 0;
  let indefinite = false;

  if (lenByte === 0x80) {
    if (!constructed) {
      throw new Error("Indefinite length is only allowed for constructed ASN.1 types");
    }
    indefinite = true;
  } else if ((lenByte & 0x80) === 0) {
    length = lenByte;
  } else {
    const numBytes = lenByte & 0x7f;
    if (numBytes > 6 || offset + numBytes > data.length) {
      throw new Error("Invalid ASN.1 length encoding");
    }
    for (let i = 0; i < numBytes; i++) {
      length = length * 256 + data[offset++];
    }
  }

  const contentStart = offset;
  const headerLen = contentStart - start;

  if (indefinite) {
    const children: Asn1Node[] = [];
    let pos = contentStart;
    while (pos + 1 < data.length) {
      if (data[pos] === 0x00 && data[pos + 1] === 0x00) {
        const contentEnd = pos;
        const end = pos + 2;
        return {
          tagClass,
          constructed,
          tagNumber,
          tag: firstTag,
          headerLen,
          contentStart,
          contentEnd,
          start,
          end,
          bytes: data.subarray(contentStart, contentEnd),
          raw: data.subarray(start, end),
          children,
        };
      }
      const child = parseAsn1(data, pos);
      children.push(child);
      pos = child.end;
    }
    throw new Error("Unterminated indefinite-length ASN.1 element");
  }

  const contentEnd = contentStart + length;
  if (contentEnd > data.length) {
    throw new Error(`ASN.1 element extends past end of buffer (${contentEnd} > ${data.length})`);
  }

  let children: Asn1Node[] | undefined;
  if (constructed) {
    children = [];
    let pos = contentStart;
    while (pos < contentEnd) {
      const child = parseAsn1(data, pos);
      children.push(child);
      pos = child.end;
    }
  }

  return {
    tagClass,
    constructed,
    tagNumber,
    tag: firstTag,
    headerLen,
    contentStart,
    contentEnd,
    start,
    end: contentEnd,
    bytes: data.subarray(contentStart, contentEnd),
    raw: data.subarray(start, contentEnd),
    children,
  };
}

/**
 * Extracts raw octet bytes from an OCTET STRING node (handling constructed BER octet strings).
 */
export function getOctetStringBytes(node: Asn1Node): Uint8Array<ArrayBuffer> {
  if (!node.constructed) {
    const out = new Uint8Array(new ArrayBuffer(node.bytes.length));
    out.set(node.bytes);
    return out;
  }
  const chunks: Uint8Array[] = [];
  for (const child of node.children ?? []) {
    chunks.push(getOctetStringBytes(child));
  }
  return concatBytes(...chunks);
}

/**
 * Extracts bit string payload (stripping the leading unused-bits byte).
 */
export function getBitStringBytes(node: Asn1Node): { unusedBits: number; bytes: Uint8Array } {
  if (node.bytes.length < 1) {
    throw new Error("Invalid BIT STRING");
  }
  return {
    unusedBits: node.bytes[0],
    bytes: node.bytes.subarray(1),
  };
}

export function decodeOid(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  const first = Math.floor(bytes[0] / 40);
  const second = bytes[0] % 40;
  const parts: number[] = [first, second];
  let val = 0;
  for (let i = 1; i < bytes.length; i++) {
    val = val * 128 + (bytes[i] & 0x7f);
    if ((bytes[i] & 0x80) === 0) {
      parts.push(val);
      val = 0;
    }
  }
  return parts.join(".");
}

export function decodeIntegerHex(bytes: Uint8Array): string {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0x00) {
    start++;
  }
  return bytesToHex(bytes.subarray(start));
}

export function decodeSmallInt(bytes: Uint8Array): number {
  let v = 0;
  for (let i = 0; i < bytes.length; i++) {
    v = v * 256 + bytes[i];
  }
  return v;
}

export function decodeAsn1String(node: Asn1Node): string {
  if (node.tag === TAG.BMP_STRING) {
    // UTF-16BE
    let s = "";
    for (let i = 0; i + 1 < node.bytes.length; i += 2) {
      s += String.fromCharCode((node.bytes[i] << 8) | node.bytes[i + 1]);
    }
    return s;
  }
  if (node.tag === TAG.TELETEX_STRING) {
    return new TextDecoder("latin1").decode(node.bytes);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(node.bytes);
}

export function decodeAsn1Time(node: Asn1Node): Date {
  const s = new TextDecoder("ascii").decode(node.bytes);
  if (node.tag === TAG.UTC_TIME) {
    // YYMMDDHHMMSSZ
    const m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/.exec(s);
    if (!m) throw new Error(`Invalid UTCTime: ${s}`);
    let year = parseInt(m[1], 10);
    year += year >= 50 ? 1900 : 2000;
    return new Date(
      Date.UTC(
        year,
        parseInt(m[2], 10) - 1,
        parseInt(m[3], 10),
        parseInt(m[4], 10),
        parseInt(m[5], 10),
        m[6] ? parseInt(m[6], 10) : 0,
      ),
    );
  }
  if (node.tag === TAG.GENERALIZED_TIME) {
    // YYYYMMDDHHMMSSZ
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\.\d+)?Z$/.exec(s);
    if (!m) throw new Error(`Invalid GeneralizedTime: ${s}`);
    return new Date(
      Date.UTC(
        parseInt(m[1], 10),
        parseInt(m[2], 10) - 1,
        parseInt(m[3], 10),
        parseInt(m[4], 10),
        parseInt(m[5], 10),
        m[6] ? parseInt(m[6], 10) : 0,
      ),
    );
  }
  throw new Error(`Unexpected ASN.1 time tag: 0x${node.tag.toString(16)}`);
}

// ============================================================================
// ASN.1 DER Encoder
// ============================================================================

export function encodeLength(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

export function derTag(tag: number, content: Uint8Array): Uint8Array<ArrayBuffer> {
  return concatBytes(new Uint8Array([tag]), encodeLength(content.length), content);
}

export function derSequence(...items: Uint8Array[]): Uint8Array<ArrayBuffer> {
  return derTag(TAG.SEQUENCE, concatBytes(...items));
}

export function derSet(...items: Uint8Array[]): Uint8Array<ArrayBuffer> {
  return derTag(TAG.SET, concatBytes(...items));
}

export function derExplicit(tagNum: number, ...items: Uint8Array[]): Uint8Array<ArrayBuffer> {
  return derTag(0xa0 | tagNum, concatBytes(...items));
}

export function derImplicit(tagNum: number, content: Uint8Array, constructed = false): Uint8Array<ArrayBuffer> {
  return derTag((constructed ? 0xa0 : 0x80) | tagNum, content);
}

export function derNull(): Uint8Array<ArrayBuffer> {
  return new Uint8Array([TAG.NULL, 0x00]);
}

export function derBoolean(value: boolean): Uint8Array<ArrayBuffer> {
  return new Uint8Array([TAG.BOOLEAN, 0x01, value ? 0xff : 0x00]);
}

export function derIntegerFromBytes(unsignedBigEndian: Uint8Array): Uint8Array<ArrayBuffer> {
  let start = 0;
  while (start < unsignedBigEndian.length - 1 && unsignedBigEndian[start] === 0) {
    start++;
  }
  const trimmed = unsignedBigEndian.subarray(start);
  if (trimmed.length === 0) {
    return derTag(TAG.INTEGER, new Uint8Array([0x00]));
  }
  if (trimmed[0] & 0x80) {
    return derTag(TAG.INTEGER, concatBytes(new Uint8Array([0x00]), trimmed));
  }
  return derTag(TAG.INTEGER, trimmed);
}

export function derInteger(n: number): Uint8Array<ArrayBuffer> {
  if (n === 0) return derTag(TAG.INTEGER, new Uint8Array([0x00]));
  const bytes: number[] = [];
  let v = n;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return derIntegerFromBytes(new Uint8Array(bytes));
}

export function derBitString(bytes: Uint8Array, unusedBits = 0): Uint8Array<ArrayBuffer> {
  return derTag(TAG.BIT_STRING, concatBytes(new Uint8Array([unusedBits]), bytes));
}

export function derOctetString(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return derTag(TAG.OCTET_STRING, bytes);
}

export function derOid(oid: string): Uint8Array<ArrayBuffer> {
  const parts = oid.split(".").map((p) => parseInt(p, 10));
  if (parts.length < 2) throw new Error(`Invalid OID: ${oid}`);
  const out: number[] = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    if (val === 0) {
      out.push(0);
    } else {
      const encoded: number[] = [];
      encoded.unshift(val & 0x7f);
      val = Math.floor(val / 128);
      while (val > 0) {
        encoded.unshift((val & 0x7f) | 0x80);
        val = Math.floor(val / 128);
      }
      out.push(...encoded);
    }
  }
  return derTag(TAG.OID, new Uint8Array(out));
}

export function derUtf8String(str: string): Uint8Array<ArrayBuffer> {
  return derTag(TAG.UTF8_STRING, new TextEncoder().encode(str));
}

export function derPrintableString(str: string): Uint8Array<ArrayBuffer> {
  return derTag(TAG.PRINTABLE_STRING, new TextEncoder().encode(str));
}

export function derIA5String(str: string): Uint8Array<ArrayBuffer> {
  return derTag(TAG.IA5_STRING, new TextEncoder().encode(str));
}

export function derBmpString(str: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    out[i * 2] = (code >>> 8) & 0xff;
    out[i * 2 + 1] = code & 0xff;
  }
  return derTag(TAG.BMP_STRING, out);
}

export function derTime(date: Date): Uint8Array<ArrayBuffer> {
  const pad = (n: number) => String(n).padStart(2, "0");
  const year = date.getUTCFullYear();
  const rest =
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    "Z";
  if (year >= 1950 && year <= 2049) {
    const str = pad(year % 100) + rest;
    return derTag(TAG.UTC_TIME, new TextEncoder().encode(str));
  }
  const str = String(year).padStart(4, "0") + rest;
  return derTag(TAG.GENERALIZED_TIME, new TextEncoder().encode(str));
}

// ============================================================================
// OID Registry
// ============================================================================

export const OID = {
  // DN Attributes
  CN: "2.5.4.3",
  SERIAL_NUMBER: "2.5.4.5",
  C: "2.5.4.6",
  L: "2.5.4.7",
  ST: "2.5.4.8",
  STREET: "2.5.4.9",
  O: "2.5.4.10",
  OU: "2.5.4.11",
  TITLE: "2.5.4.12",
  EMAIL: "1.2.840.113549.1.9.1",
  DC: "0.9.2342.19200300.100.1.25",

  // Public Key Algorithms
  RSA_ENCRYPTION: "1.2.840.113549.1.1.1",
  EC_PUBLIC_KEY: "1.2.840.10045.2.1",
  ED25519: "1.3.101.112",
  ED448: "1.3.101.113",
  X25519: "1.3.101.110",

  // EC Curves
  SECP256R1: "1.2.840.10045.3.1.7",
  SECP384R1: "1.3.132.0.34",
  SECP521R1: "1.3.132.0.35",
  SECP256K1: "1.3.132.0.10",

  // Signature Algorithms
  MD5_WITH_RSA: "1.2.840.113549.1.1.4",
  SHA1_WITH_RSA: "1.2.840.113549.1.1.5",
  SHA256_WITH_RSA: "1.2.840.113549.1.1.11",
  SHA384_WITH_RSA: "1.2.840.113549.1.1.12",
  SHA512_WITH_RSA: "1.2.840.113549.1.1.13",
  RSA_PSS: "1.2.840.113549.1.1.10",
  ECDSA_WITH_SHA1: "1.2.840.10045.4.1",
  ECDSA_WITH_SHA256: "1.2.840.10045.4.3.2",
  ECDSA_WITH_SHA384: "1.2.840.10045.4.3.3",
  ECDSA_WITH_SHA512: "1.2.840.10045.4.3.4",

  // Hash Algorithms
  SHA1: "1.3.14.3.2.26",
  SHA256: "2.16.840.1.101.3.4.2.1",
  SHA384: "2.16.840.1.101.3.4.2.2",
  SHA512: "2.16.840.1.101.3.4.2.3",

  // X.509 v3 Extensions
  EXT_SUBJECT_KEY_ID: "2.5.29.14",
  EXT_KEY_USAGE: "2.5.29.15",
  EXT_SUBJECT_ALT_NAME: "2.5.29.17",
  EXT_ISSUER_ALT_NAME: "2.5.29.18",
  EXT_BASIC_CONSTRAINTS: "2.5.29.19",
  EXT_CRL_DIST_POINTS: "2.5.29.31",
  EXT_CERT_POLICIES: "2.5.29.32",
  EXT_AUTHORITY_KEY_ID: "2.5.29.35",
  EXT_EXTENDED_KEY_USAGE: "2.5.29.37",
  EXT_AUTHORITY_INFO_ACCESS: "1.3.6.1.5.5.7.1.1",

  // AIA Access Methods
  AIA_OCSP: "1.3.6.1.5.5.7.48.1",
  AIA_CA_ISSUERS: "1.3.6.1.5.5.7.48.2",

  // Extended Key Usage
  EKU_SERVER_AUTH: "1.3.6.1.5.5.7.3.1",
  EKU_CLIENT_AUTH: "1.3.6.1.5.5.7.3.2",
  EKU_CODE_SIGNING: "1.3.6.1.5.5.7.3.3",
  EKU_EMAIL_PROTECTION: "1.3.6.1.5.5.7.3.4",
  EKU_TIME_STAMPING: "1.3.6.1.5.5.7.3.8",
  EKU_OCSP_SIGNING: "1.3.6.1.5.5.7.3.9",

  // PKCS#9 / CSR
  EXTENSION_REQUEST: "1.2.840.113549.1.9.14",
  FRIENDLY_NAME: "1.2.840.113549.1.9.20",
  LOCAL_KEY_ID: "1.2.840.113549.1.9.21",

  // PKCS#7 / CMS
  PKCS7_DATA: "1.2.840.113549.1.7.1",
  PKCS7_SIGNED_DATA: "1.2.840.113549.1.7.2",
  PKCS7_ENCRYPTED_DATA: "1.2.840.113549.1.7.6",

  // PKCS#12
  PKCS12_KEY_BAG: "1.2.840.113549.1.12.10.1.1",
  PKCS12_SHROUDED_KEY_BAG: "1.2.840.113549.1.12.10.1.2",
  PKCS12_CERT_BAG: "1.2.840.113549.1.12.10.1.3",
  PKCS12_X509_CERT: "1.2.840.113549.1.9.22.1",
  PKCS12_PBE_SHA1_3DES: "1.2.840.113549.1.12.1.3",
  PKCS12_PBE_SHA1_RC2_40: "1.2.840.113549.1.12.1.6",
  PKCS12_PBE_SHA1_RC2_128: "1.2.840.113549.1.12.1.5",

  // PBES2 / PBKDF2 / Ciphers
  PBES2: "1.2.840.113549.1.5.13",
  PBKDF2: "1.2.840.113549.1.5.12",
  HMAC_WITH_SHA1: "1.2.840.113549.2.7",
  HMAC_WITH_SHA256: "1.2.840.113549.2.9",
  HMAC_WITH_SHA384: "1.2.840.113549.2.10",
  HMAC_WITH_SHA512: "1.2.840.113549.2.11",
  AES_128_CBC: "2.16.840.1.101.3.4.1.2",
  AES_192_CBC: "2.16.840.1.101.3.4.1.22",
  AES_256_CBC: "2.16.840.1.101.3.4.1.42",
  DES_EDE3_CBC: "1.2.840.113549.3.7",

  // Sun JKS Key Protector
  SUN_JKS_KEY_PROTECTOR: "1.3.6.1.4.1.42.2.17.1.1",
} as const;

export const DN_OID_NAMES: Record<string, string> = {
  [OID.CN]: "CN",
  [OID.O]: "O",
  [OID.OU]: "OU",
  [OID.C]: "C",
  [OID.ST]: "ST",
  [OID.L]: "L",
  [OID.STREET]: "STREET",
  [OID.EMAIL]: "emailAddress",
  [OID.SERIAL_NUMBER]: "serialNumber",
  [OID.TITLE]: "title",
  [OID.DC]: "DC",
};

export const SIG_OID_NAMES: Record<string, string> = {
  [OID.MD5_WITH_RSA]: "MD5withRSA",
  [OID.SHA1_WITH_RSA]: "SHA1withRSA",
  [OID.SHA256_WITH_RSA]: "SHA256withRSA",
  [OID.SHA384_WITH_RSA]: "SHA384withRSA",
  [OID.SHA512_WITH_RSA]: "SHA512withRSA",
  [OID.RSA_PSS]: "RSA-PSS",
  [OID.ECDSA_WITH_SHA1]: "ECDSA-SHA1",
  [OID.ECDSA_WITH_SHA256]: "ECDSA-SHA256",
  [OID.ECDSA_WITH_SHA384]: "ECDSA-SHA384",
  [OID.ECDSA_WITH_SHA512]: "ECDSA-SHA512",
  [OID.ED25519]: "Ed25519",
  [OID.ED448]: "Ed448",
};

export const CURVE_OID_NAMES: Record<string, string> = {
  [OID.SECP256R1]: "P-256 (secp256r1)",
  [OID.SECP384R1]: "P-384 (secp384r1)",
  [OID.SECP521R1]: "P-521 (secp521r1)",
  [OID.SECP256K1]: "secp256k1",
};

export const EKU_OID_NAMES: Record<string, string> = {
  [OID.EKU_SERVER_AUTH]: "TLS Web Server Authentication (serverAuth)",
  [OID.EKU_CLIENT_AUTH]: "TLS Web Client Authentication (clientAuth)",
  [OID.EKU_CODE_SIGNING]: "Code Signing (codeSigning)",
  [OID.EKU_EMAIL_PROTECTION]: "Email Protection (emailProtection)",
  [OID.EKU_TIME_STAMPING]: "Time Stamping (timeStamping)",
  [OID.EKU_OCSP_SIGNING]: "OCSP Signing (OCSPSigning)",
};

export const EXT_OID_NAMES: Record<string, string> = {
  [OID.EXT_SUBJECT_KEY_ID]: "Subject Key Identifier",
  [OID.EXT_KEY_USAGE]: "Key Usage",
  [OID.EXT_SUBJECT_ALT_NAME]: "Subject Alternative Name",
  [OID.EXT_ISSUER_ALT_NAME]: "Issuer Alternative Name",
  [OID.EXT_BASIC_CONSTRAINTS]: "Basic Constraints",
  [OID.EXT_CRL_DIST_POINTS]: "CRL Distribution Points",
  [OID.EXT_CERT_POLICIES]: "Certificate Policies",
  [OID.EXT_AUTHORITY_KEY_ID]: "Authority Key Identifier",
  [OID.EXT_EXTENDED_KEY_USAGE]: "Extended Key Usage",
  [OID.EXT_AUTHORITY_INFO_ACCESS]: "Authority Information Access",
};
