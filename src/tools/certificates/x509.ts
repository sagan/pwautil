/**
 * X.509 v3 Certificate & PKCS#10 CSR parser, verifier, generator, and CA signer.
 */
import { md5 } from "hash-wasm";
import {
  bytesEqual,
  bytesToHex,
  concatBytes,
  decodeAsn1String,
  decodeAsn1Time,
  decodeIntegerHex,
  decodeOid,
  decodeSmallInt,
  derBitString,
  derBoolean,
  derExplicit,
  derIA5String,
  derImplicit,
  derInteger,
  derIntegerFromBytes,
  derOctetString,
  derOid,
  derPrintableString,
  derSequence,
  derSet,
  derTime,
  derUtf8String,
  DN_OID_NAMES,
  EKU_OID_NAMES,
  encodePem,
  EXT_OID_NAMES,
  getBitStringBytes,
  getOctetStringBytes,
  hexToBytes,
  OID,
  parseAsn1,
  parsePemBlocks,
  SIG_OID_NAMES,
  TAG,
  type Asn1Node,
} from "./asn1";
import {
  computeFingerprint,
  computeSubjectKeyIdentifier,
  encodeKeyUsageBitString,
  generateKeyPair,
  parsePrivateKeyInput,
  parseSpkiPublicKey,
  signTbs,
  verifyTbsSignature,
  type HashAlg,
  type KeyPreset,
  type KeyUsageFlag,
  type ParsedPrivateKey,
  type ParsedPublicKey,
} from "./keys";

export interface DnEntry {
  oid: string;
  shortName: string;
  value: string;
}

export interface DnFields {
  CN?: string;
  O?: string;
  OU?: string;
  C?: string;
  ST?: string;
  L?: string;
  emailAddress?: string;
}

export interface SanEntry {
  type: "DNS" | "IP" | "Email" | "URI";
  value: string;
}

export interface ParsedExtension {
  oid: string;
  name: string;
  critical: boolean;
  summary: string;
  rawHex: string;
}

export interface ParsedCertificate {
  version: number; // 1, 2, or 3
  serialHex: string;
  serialFormatted: string;
  signatureAlgorithmOid: string;
  signatureAlgorithm: string;
  issuer: DnEntry[];
  issuerString: string;
  issuerRawDer: Uint8Array<ArrayBuffer>;
  subject: DnEntry[];
  subjectString: string;
  subjectRawDer: Uint8Array<ArrayBuffer>;
  notBefore: Date;
  notAfter: Date;
  isSelfSignedName: boolean;
  isSelfSignedVerified?: boolean;
  publicKey: ParsedPublicKey;
  extensions: ParsedExtension[];
  basicConstraints?: { isCA: boolean; pathLen?: number };
  keyUsage?: string[];
  extKeyUsage?: string[];
  san?: SanEntry[];
  subjectKeyId?: string;
  authorityKeyId?: string;
  aia?: { method: string; location: string }[];
  crlDistributionPoints?: string[];
  fingerprintSha256: string;
  fingerprintSha1: string;
  fingerprintMd5: string;
  tbsRaw: Uint8Array;
  signatureBytes: Uint8Array;
  der: Uint8Array<ArrayBuffer>;
  pem: string;
}

export interface ParsedCsr {
  version: number;
  subject: DnEntry[];
  subjectString: string;
  subjectRawDer: Uint8Array<ArrayBuffer>;
  publicKey: ParsedPublicKey;
  signatureAlgorithmOid: string;
  signatureAlgorithm: string;
  signatureValid: boolean;
  extensions: ParsedExtension[];
  san?: SanEntry[];
  keyUsage?: string[];
  extKeyUsage?: string[];
  basicConstraints?: { isCA: boolean; pathLen?: number };
  fingerprintSha256: string;
  der: Uint8Array<ArrayBuffer>;
  pem: string;
}

// ============================================================================
// DN Parsing & Encoding
// ============================================================================

export function parseDistinguishedName(nameNode: Asn1Node): DnEntry[] {
  const entries: DnEntry[] = [];
  if (!nameNode.children) return entries;
  for (const rdnSet of nameNode.children) {
    if (!rdnSet.children) continue;
    for (const atv of rdnSet.children) {
      if (!atv.children || atv.children.length < 2) continue;
      const oid = decodeOid(atv.children[0].bytes);
      const value = decodeAsn1String(atv.children[1]);
      entries.push({
        oid,
        shortName: DN_OID_NAMES[oid] ?? oid,
        value,
      });
    }
  }
  return entries;
}

export function formatDn(entries: DnEntry[]): string {
  return entries.map((e) => `${e.shortName}=${e.value}`).join(", ");
}

export function encodeDistinguishedName(fields: DnFields): Uint8Array<ArrayBuffer> {
  const rdns: Uint8Array[] = [];
  const addAttr = (oid: string, value: string | undefined, forcePrintable = false, forceIa5 = false) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    let valDer: Uint8Array;
    if (forceIa5) {
      valDer = derIA5String(trimmed);
    } else if (forcePrintable && /^[A-Za-z0-9 '()+,\-./:=?]+$/.test(trimmed)) {
      valDer = derPrintableString(trimmed);
    } else {
      valDer = derUtf8String(trimmed);
    }
    rdns.push(derSet(derSequence(derOid(oid), valDer)));
  };

  addAttr(OID.C, fields.C, true);
  addAttr(OID.ST, fields.ST);
  addAttr(OID.L, fields.L);
  addAttr(OID.O, fields.O);
  addAttr(OID.OU, fields.OU);
  addAttr(OID.CN, fields.CN);
  addAttr(OID.EMAIL, fields.emailAddress, false, true);

  return derSequence(...rdns);
}

// ============================================================================
// SAN Parsing & Encoding
// ============================================================================

function formatIpv4(bytes: Uint8Array): string {
  return `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`;
}

function formatIpv6(bytes: Uint8Array): string {
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) {
    groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16));
  }
  return groups.join(":");
}

function parseIpv4(ip: string): Uint8Array | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    if (!/^\d+$/.test(parts[i])) return null;
    const n = parseInt(parts[i], 10);
    if (n < 0 || n > 255) return null;
    out[i] = n;
  }
  return out;
}

function parseIpv6(ip: string): Uint8Array | null {
  if (!ip.includes(":")) return null;
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && missing < 0) return null;

  const groups = [...left, ...Array<string>(Math.max(0, missing)).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(groups[i])) return null;
    const val = parseInt(groups[i], 16);
    out[i * 2] = (val >>> 8) & 0xff;
    out[i * 2 + 1] = val & 0xff;
  }
  return out;
}

export function parseSanText(input: string): SanEntry[] {
  const entries: SanEntry[] = [];
  const tokens = input
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower.startsWith("dns:")) {
      const v = token.slice(4).trim();
      if (v) entries.push({ type: "DNS", value: v });
    } else if (lower.startsWith("ip:")) {
      const v = token.slice(3).trim();
      if (v) entries.push({ type: "IP", value: v });
    } else if (lower.startsWith("email:")) {
      const v = token.slice(6).trim();
      if (v) entries.push({ type: "Email", value: v });
    } else if (lower.startsWith("uri:") || lower.startsWith("url:")) {
      const v = token.slice(4).trim();
      if (v) entries.push({ type: "URI", value: v });
    } else if (/^https?:\/\//i.test(token) || /^urn:/i.test(token)) {
      entries.push({ type: "URI", value: token });
    } else if (token.includes("@")) {
      entries.push({ type: "Email", value: token });
    } else if (parseIpv4(token) || parseIpv6(token)) {
      entries.push({ type: "IP", value: token });
    } else {
      entries.push({ type: "DNS", value: token });
    }
  }
  return entries;
}

function encodeSanExtensionValue(sans: SanEntry[]): Uint8Array<ArrayBuffer> {
  const items: Uint8Array[] = [];
  const enc = new TextEncoder();
  for (const s of sans) {
    if (s.type === "Email") {
      items.push(derImplicit(1, enc.encode(s.value)));
    } else if (s.type === "DNS") {
      items.push(derImplicit(2, enc.encode(s.value)));
    } else if (s.type === "URI") {
      items.push(derImplicit(6, enc.encode(s.value)));
    } else if (s.type === "IP") {
      const ipBytes = parseIpv4(s.value) ?? parseIpv6(s.value);
      if (!ipBytes) throw new Error(`Invalid IP address in SAN: ${s.value}`);
      items.push(derImplicit(7, ipBytes));
    }
  }
  return derSequence(...items);
}

// ============================================================================
// X.509 Extension Parser
// ============================================================================

const KEY_USAGE_NAMES = [
  "Digital Signature",
  "Non Repudiation",
  "Key Encipherment",
  "Data Encipherment",
  "Key Agreement",
  "Certificate Sign",
  "CRL Sign",
  "Encipher Only",
  "Decipher Only",
];

function parseExtensionsSequence(extSeq: Asn1Node): {
  extensions: ParsedExtension[];
  basicConstraints?: { isCA: boolean; pathLen?: number };
  keyUsage?: string[];
  extKeyUsage?: string[];
  san?: SanEntry[];
  subjectKeyId?: string;
  authorityKeyId?: string;
  aia?: { method: string; location: string }[];
  crlDistributionPoints?: string[];
} {
  const extensions: ParsedExtension[] = [];
  let basicConstraints: { isCA: boolean; pathLen?: number } | undefined;
  let keyUsage: string[] | undefined;
  let extKeyUsage: string[] | undefined;
  let san: SanEntry[] | undefined;
  let subjectKeyId: string | undefined;
  let authorityKeyId: string | undefined;
  let aia: { method: string; location: string }[] | undefined;
  let crlDistributionPoints: string[] | undefined;

  for (const extNode of extSeq.children ?? []) {
    if (!extNode.children || extNode.children.length < 2) continue;
    const oid = decodeOid(extNode.children[0].bytes);
    let critical = false;
    let valueNode: Asn1Node;
    if (extNode.children.length >= 3 && extNode.children[1].tag === TAG.BOOLEAN) {
      critical = extNode.children[1].bytes[0] !== 0;
      valueNode = extNode.children[2];
    } else {
      valueNode = extNode.children[1];
    }
    const extBytes = getOctetStringBytes(valueNode);
    const name = EXT_OID_NAMES[oid] ?? oid;
    let summary = bytesToHex(extBytes, ":").toUpperCase();

    try {
      if (oid === OID.EXT_BASIC_CONSTRAINTS) {
        const bc = parseAsn1(extBytes);
        let isCA = false;
        let pathLen: number | undefined;
        for (const c of bc.children ?? []) {
          if (c.tag === TAG.BOOLEAN) isCA = c.bytes[0] !== 0;
          else if (c.tag === TAG.INTEGER) pathLen = decodeSmallInt(c.bytes);
        }
        basicConstraints = { isCA, pathLen };
        summary = `CA:${isCA ? "TRUE" : "FALSE"}${pathLen !== undefined ? `, pathlen:${pathLen}` : ""}`;
      } else if (oid === OID.EXT_KEY_USAGE) {
        const kuNode = parseAsn1(extBytes);
        const { unusedBits, bytes } = getBitStringBytes(kuNode);
        const totalBits = bytes.length * 8 - unusedBits;
        const list: string[] = [];
        for (let b = 0; b < Math.min(totalBits, KEY_USAGE_NAMES.length); b++) {
          if ((bytes[b >>> 3] & (0x80 >>> (b & 7))) !== 0) {
            list.push(KEY_USAGE_NAMES[b]);
          }
        }
        keyUsage = list;
        summary = list.join(", ") || "(none)";
      } else if (oid === OID.EXT_EXTENDED_KEY_USAGE) {
        const ekuNode = parseAsn1(extBytes);
        const list: string[] = [];
        for (const c of ekuNode.children ?? []) {
          const ekuOid = decodeOid(c.bytes);
          list.push(EKU_OID_NAMES[ekuOid] ?? ekuOid);
        }
        extKeyUsage = list;
        summary = list.join(", ");
      } else if (oid === OID.EXT_SUBJECT_ALT_NAME) {
        const sanNode = parseAsn1(extBytes);
        const list: SanEntry[] = [];
        for (const c of sanNode.children ?? []) {
          if (c.tagClass === 2 && c.tagNumber === 1) {
            list.push({ type: "Email", value: new TextDecoder().decode(c.bytes) });
          } else if (c.tagClass === 2 && c.tagNumber === 2) {
            list.push({ type: "DNS", value: new TextDecoder().decode(c.bytes) });
          } else if (c.tagClass === 2 && c.tagNumber === 6) {
            list.push({ type: "URI", value: new TextDecoder().decode(c.bytes) });
          } else if (c.tagClass === 2 && c.tagNumber === 7) {
            const val =
              c.bytes.length === 4
                ? formatIpv4(c.bytes)
                : c.bytes.length === 16
                  ? formatIpv6(c.bytes)
                  : bytesToHex(c.bytes, ":");
            list.push({ type: "IP", value: val });
          }
        }
        san = list;
        summary = list.map((s) => `${s.type}:${s.value}`).join(", ");
      } else if (oid === OID.EXT_SUBJECT_KEY_ID) {
        const skiNode = parseAsn1(extBytes);
        subjectKeyId = bytesToHex(getOctetStringBytes(skiNode), ":").toUpperCase();
        summary = subjectKeyId;
      } else if (oid === OID.EXT_AUTHORITY_KEY_ID) {
        const akiNode = parseAsn1(extBytes);
        for (const c of akiNode.children ?? []) {
          if (c.tagClass === 2 && c.tagNumber === 0) {
            authorityKeyId = bytesToHex(c.bytes, ":").toUpperCase();
            summary = `keyid:${authorityKeyId}`;
          }
        }
      } else if (oid === OID.EXT_AUTHORITY_INFO_ACCESS) {
        const aiaNode = parseAsn1(extBytes);
        const list: { method: string; location: string }[] = [];
        for (const ad of aiaNode.children ?? []) {
          if (!ad.children || ad.children.length < 2) continue;
          const mOid = decodeOid(ad.children[0].bytes);
          const method = mOid === OID.AIA_OCSP ? "OCSP" : mOid === OID.AIA_CA_ISSUERS ? "CA Issuers" : mOid;
          const loc = new TextDecoder().decode(ad.children[1].bytes);
          list.push({ method, location: loc });
        }
        aia = list;
        summary = list.map((x) => `${x.method}: ${x.location}`).join("; ");
      } else if (oid === OID.EXT_CRL_DIST_POINTS) {
        const crlNode = parseAsn1(extBytes);
        const uris: string[] = [];
        const walk = (n: Asn1Node) => {
          if (n.tagClass === 2 && n.tagNumber === 6 && !n.constructed) {
            uris.push(new TextDecoder().decode(n.bytes));
          }
          for (const ch of n.children ?? []) walk(ch);
        };
        walk(crlNode);
        if (uris.length > 0) {
          crlDistributionPoints = uris;
          summary = uris.join(", ");
        }
      }
    } catch {
      // Keep rawHex summary on parse edge cases
    }

    extensions.push({
      oid,
      name,
      critical,
      summary,
      rawHex: bytesToHex(extBytes, ":").toUpperCase(),
    });
  }

  return {
    extensions,
    basicConstraints,
    keyUsage,
    extKeyUsage,
    san,
    subjectKeyId,
    authorityKeyId,
    aia,
    crlDistributionPoints,
  };
}

// ============================================================================
// Certificate Parser & Verifier
// ============================================================================

export async function parseCertificateDer(der: Uint8Array): Promise<ParsedCertificate> {
  const copy = new Uint8Array(new ArrayBuffer(der.length));
  copy.set(der);
  const root = parseAsn1(copy);
  if (root.tag !== TAG.SEQUENCE || !root.children || root.children.length < 3) {
    throw new Error("Invalid X.509 Certificate ASN.1 structure");
  }

  const tbs = root.children[0];
  const sigAlgSeq = root.children[1];
  const sigBitString = root.children[2];
  if (!tbs.children || tbs.children.length < 6) {
    throw new Error("Invalid X.509 TBSCertificate structure");
  }

  let idx = 0;
  let version = 1;
  if (tbs.children[0].tagClass === 2 && tbs.children[0].tagNumber === 0) {
    version = decodeSmallInt(tbs.children[0].children![0].bytes) + 1;
    idx = 1;
  }

  const serialNode = tbs.children[idx++];
  const serialHex = decodeIntegerHex(serialNode.bytes).toUpperCase();
  const serialFormatted = (serialHex.length % 2 === 1 ? "0" + serialHex : serialHex)
    .match(/.{2}/g)
    ?.join(":") ?? serialHex;

  // tbs signature algorithm (skip, use outer sigAlgSeq)
  idx++;
  const issuerNode = tbs.children[idx++];
  const validityNode = tbs.children[idx++];
  const subjectNode = tbs.children[idx++];
  const spkiNode = tbs.children[idx++];

  const issuer = parseDistinguishedName(issuerNode);
  const subject = parseDistinguishedName(subjectNode);
  const notBefore = decodeAsn1Time(validityNode.children![0]);
  const notAfter = decodeAsn1Time(validityNode.children![1]);
  const publicKey = await parseSpkiPublicKey(spkiNode.raw);

  const sigAlgOid = decodeOid(sigAlgSeq.children![0].bytes);
  const signatureAlgorithm = SIG_OID_NAMES[sigAlgOid] ?? sigAlgOid;
  const signatureBytes = getBitStringBytes(sigBitString).bytes;

  let extParsed: ReturnType<typeof parseExtensionsSequence> = { extensions: [] };
  for (let i = idx; i < tbs.children.length; i++) {
    const child = tbs.children[i];
    if (child.tagClass === 2 && child.tagNumber === 3 && child.children && child.children.length >= 1) {
      extParsed = parseExtensionsSequence(child.children[0]);
    }
  }

  const issuerRawDer = new Uint8Array(new ArrayBuffer(issuerNode.raw.length));
  issuerRawDer.set(issuerNode.raw);
  const subjectRawDer = new Uint8Array(new ArrayBuffer(subjectNode.raw.length));
  subjectRawDer.set(subjectNode.raw);

  const isSelfSignedName = bytesEqual(issuerRawDer, subjectRawDer);
  let isSelfSignedVerified: boolean | undefined;
  if (isSelfSignedName) {
    isSelfSignedVerified = await verifyTbsSignature(tbs.raw, signatureBytes, sigAlgOid, publicKey.spkiDer);
  }

  const [fingerprintSha256, fingerprintSha1, md5Hex] = await Promise.all([
    computeFingerprint(copy, "SHA-256"),
    computeFingerprint(copy, "SHA-1"),
    md5(copy),
  ]);
  const fingerprintMd5 = md5Hex
    .toUpperCase()
    .match(/.{2}/g)
    ?.join(":") ?? md5Hex.toUpperCase();

  return {
    version,
    serialHex,
    serialFormatted,
    signatureAlgorithmOid: sigAlgOid,
    signatureAlgorithm,
    issuer,
    issuerString: formatDn(issuer),
    issuerRawDer,
    subject,
    subjectString: formatDn(subject),
    subjectRawDer,
    notBefore,
    notAfter,
    isSelfSignedName,
    isSelfSignedVerified,
    publicKey,
    ...extParsed,
    fingerprintSha256,
    fingerprintSha1,
    fingerprintMd5,
    tbsRaw: tbs.raw,
    signatureBytes,
    der: copy,
    pem: encodePem("CERTIFICATE", copy),
  };
}

export async function parseCertificatePem(pem: string): Promise<ParsedCertificate[]> {
  const blocks = parsePemBlocks(pem).filter(
    (b) => b.type === "CERTIFICATE" || b.type === "TRUSTED CERTIFICATE" || b.type === "X509 CERTIFICATE",
  );
  if (blocks.length === 0) {
    throw new Error("No PEM CERTIFICATE block found");
  }
  return Promise.all(blocks.map((b) => parseCertificateDer(b.der)));
}

export async function verifyCertIssuedBy(
  cert: ParsedCertificate,
  issuerCert: ParsedCertificate,
): Promise<boolean> {
  if (!bytesEqual(cert.issuerRawDer, issuerCert.subjectRawDer)) {
    return false;
  }
  return verifyTbsSignature(
    cert.tbsRaw,
    cert.signatureBytes,
    cert.signatureAlgorithmOid,
    issuerCert.publicKey.spkiDer,
  );
}

// ============================================================================
// CSR (PKCS#10) Parser
// ============================================================================

export async function parseCsrDer(der: Uint8Array): Promise<ParsedCsr> {
  const copy = new Uint8Array(new ArrayBuffer(der.length));
  copy.set(der);
  const root = parseAsn1(copy);
  if (root.tag !== TAG.SEQUENCE || !root.children || root.children.length < 3) {
    throw new Error("Invalid PKCS#10 CSR ASN.1 structure");
  }

  const cri = root.children[0];
  const sigAlgSeq = root.children[1];
  const sigBitString = root.children[2];
  if (!cri.children || cri.children.length < 3) {
    throw new Error("Invalid CertificationRequestInfo structure");
  }

  const version = decodeSmallInt(cri.children[0].bytes);
  const subjectNode = cri.children[1];
  const spkiNode = cri.children[2];
  const subject = parseDistinguishedName(subjectNode);
  const publicKey = await parseSpkiPublicKey(spkiNode.raw);

  const sigAlgOid = decodeOid(sigAlgSeq.children![0].bytes);
  const signatureAlgorithm = SIG_OID_NAMES[sigAlgOid] ?? sigAlgOid;
  const signatureBytes = getBitStringBytes(sigBitString).bytes;
  const signatureValid = await verifyTbsSignature(cri.raw, signatureBytes, sigAlgOid, publicKey.spkiDer);

  let extParsed: ReturnType<typeof parseExtensionsSequence> = { extensions: [] };
  if (cri.children.length >= 4 && cri.children[3].tagClass === 2 && cri.children[3].tagNumber === 0) {
    for (const attr of cri.children[3].children ?? []) {
      if (!attr.children || attr.children.length < 2) continue;
      const attrOid = decodeOid(attr.children[0].bytes);
      if (attrOid === OID.EXTENSION_REQUEST) {
        const valSet = attr.children[1];
        if (valSet.children && valSet.children.length >= 1) {
          extParsed = parseExtensionsSequence(valSet.children[0]);
        }
      }
    }
  }

  const subjectRawDer = new Uint8Array(new ArrayBuffer(subjectNode.raw.length));
  subjectRawDer.set(subjectNode.raw);
  const fingerprintSha256 = await computeFingerprint(copy, "SHA-256");

  return {
    version,
    subject,
    subjectString: formatDn(subject),
    subjectRawDer,
    publicKey,
    signatureAlgorithmOid: sigAlgOid,
    signatureAlgorithm,
    signatureValid,
    extensions: extParsed.extensions,
    san: extParsed.san,
    keyUsage: extParsed.keyUsage,
    extKeyUsage: extParsed.extKeyUsage,
    basicConstraints: extParsed.basicConstraints,
    fingerprintSha256,
    der: copy,
    pem: encodePem("CERTIFICATE REQUEST", copy),
  };
}

export async function parseCsrInput(input: string | Uint8Array): Promise<ParsedCsr> {
  if (input instanceof Uint8Array) {
    return parseCsrDer(input);
  }
  const blocks = parsePemBlocks(input).filter(
    (b) => b.type === "CERTIFICATE REQUEST" || b.type === "NEW CERTIFICATE REQUEST",
  );
  if (blocks.length === 0) {
    throw new Error("No PEM CERTIFICATE REQUEST block found");
  }
  return parseCsrDer(blocks[0].der);
}

// ============================================================================
// Certificate & CSR Builders
// ============================================================================

export type EkuFlag =
  | "serverAuth"
  | "clientAuth"
  | "codeSigning"
  | "emailProtection"
  | "timeStamping"
  | "OCSPSigning";

const EKU_FLAG_TO_OID: Record<EkuFlag, string> = {
  serverAuth: OID.EKU_SERVER_AUTH,
  clientAuth: OID.EKU_CLIENT_AUTH,
  codeSigning: OID.EKU_CODE_SIGNING,
  emailProtection: OID.EKU_EMAIL_PROTECTION,
  timeStamping: OID.EKU_TIME_STAMPING,
  OCSPSigning: OID.EKU_OCSP_SIGNING,
};

export interface CertExtensionsOptions {
  isCA?: boolean;
  pathLen?: number;
  keyUsage?: KeyUsageFlag[];
  extKeyUsage?: EkuFlag[];
  san?: SanEntry[];
  subjectKeyId?: Uint8Array;
  authorityKeyId?: Uint8Array;
}

function buildExtension(oid: string, critical: boolean, valueDer: Uint8Array): Uint8Array<ArrayBuffer> {
  return critical
    ? derSequence(derOid(oid), derBoolean(true), derOctetString(valueDer))
    : derSequence(derOid(oid), derOctetString(valueDer));
}

function buildExtensionsDer(opts: CertExtensionsOptions): Uint8Array<ArrayBuffer> | null {
  const exts: Uint8Array[] = [];

  if (opts.isCA !== undefined) {
    const bcItems: Uint8Array[] = [];
    if (opts.isCA) {
      bcItems.push(derBoolean(true));
      if (opts.pathLen !== undefined && opts.pathLen >= 0) {
        bcItems.push(derInteger(opts.pathLen));
      }
    }
    exts.push(buildExtension(OID.EXT_BASIC_CONSTRAINTS, true, derSequence(...bcItems)));
  }

  if (opts.keyUsage && opts.keyUsage.length > 0) {
    exts.push(buildExtension(OID.EXT_KEY_USAGE, true, encodeKeyUsageBitString(opts.keyUsage)));
  }

  if (opts.extKeyUsage && opts.extKeyUsage.length > 0) {
    const ekuOids = opts.extKeyUsage.map((f) => derOid(EKU_FLAG_TO_OID[f]));
    exts.push(buildExtension(OID.EXT_EXTENDED_KEY_USAGE, false, derSequence(...ekuOids)));
  }

  if (opts.san && opts.san.length > 0) {
    exts.push(buildExtension(OID.EXT_SUBJECT_ALT_NAME, false, encodeSanExtensionValue(opts.san)));
  }

  if (opts.subjectKeyId && opts.subjectKeyId.length > 0) {
    exts.push(buildExtension(OID.EXT_SUBJECT_KEY_ID, false, derOctetString(opts.subjectKeyId)));
  }

  if (opts.authorityKeyId && opts.authorityKeyId.length > 0) {
    // AuthorityKeyIdentifier ::= SEQUENCE { keyIdentifier [0] IMPLICIT KeyIdentifier OPTIONAL }
    exts.push(buildExtension(OID.EXT_AUTHORITY_KEY_ID, false, derSequence(derImplicit(0, opts.authorityKeyId))));
  }

  if (exts.length === 0) return null;
  return derSequence(...exts);
}

function generateSerialNumber(customHex?: string): Uint8Array<ArrayBuffer> {
  if (customHex && customHex.trim()) {
    const bytes = hexToBytes(customHex.trim());
    if (bytes.length === 0) throw new Error("Serial number cannot be empty");
    return derIntegerFromBytes(bytes);
  }
  // RFC 5280: positive integer up to 20 octets; 16 random bytes with top bit cleared -> 127-bit positive
  const rnd = crypto.getRandomValues(new Uint8Array(16));
  rnd[0] = (rnd[0] & 0x7f) | 0x01; // positive and non-zero leading byte
  return derIntegerFromBytes(rnd);
}

export interface GenerateSelfSignedOptions {
  subject: DnFields;
  keyPreset?: KeyPreset;
  existingPrivateKey?: ParsedPrivateKey;
  hashAlg?: HashAlg;
  validityDays: number;
  serialHex?: string;
  isCA: boolean;
  pathLen?: number;
  keyUsage: KeyUsageFlag[];
  extKeyUsage: EkuFlag[];
  san: SanEntry[];
}

export async function generateSelfSignedCertificate(
  opts: GenerateSelfSignedOptions,
): Promise<{ cert: ParsedCertificate; privateKey: ParsedPrivateKey }> {
  const privateKey = opts.existingPrivateKey ?? (await generateKeyPair(opts.keyPreset ?? "EC-P256"));
  const hashAlg: HashAlg = opts.hashAlg ?? "SHA-256";

  const subjectDer = encodeDistinguishedName(opts.subject);
  const now = new Date();
  const notBefore = new Date(now.getTime() - 5 * 60 * 1000); // 5 min clock skew grace
  const notAfter = new Date(now.getTime() + Math.max(1, opts.validityDays) * 86400 * 1000);

  const ski = await computeSubjectKeyIdentifier(privateKey.publicKey.spkiDer);
  const extsDer = buildExtensionsDer({
    isCA: opts.isCA,
    pathLen: opts.pathLen,
    keyUsage: opts.keyUsage,
    extKeyUsage: opts.extKeyUsage,
    san: opts.san,
    subjectKeyId: ski,
    authorityKeyId: ski,
  });

  // Compute signature algorithm ID first (must match outer signatureAlgorithm)
  const { sigAlgIdDer } = await signTbs(new Uint8Array(0), privateKey.pkcs8Der, hashAlg);

  const tbsParts: Uint8Array[] = [
    derExplicit(0, derInteger(2)), // v3 = 2
    generateSerialNumber(opts.serialHex),
    sigAlgIdDer,
    subjectDer, // issuer = subject
    derSequence(derTime(notBefore), derTime(notAfter)),
    subjectDer, // subject
    privateKey.publicKey.spkiDer,
  ];
  if (extsDer) {
    tbsParts.push(derExplicit(3, extsDer));
  }
  const tbsDer = derSequence(...tbsParts);

  const { signatureBytes } = await signTbs(tbsDer, privateKey.pkcs8Der, hashAlg);
  const certDer = derSequence(tbsDer, sigAlgIdDer, derBitString(signatureBytes, 0));
  const cert = await parseCertificateDer(certDer);
  return { cert, privateKey };
}

export interface GenerateCsrOptions {
  subject: DnFields;
  keyPreset?: KeyPreset;
  existingPrivateKey?: ParsedPrivateKey;
  hashAlg?: HashAlg;
  san?: SanEntry[];
  keyUsage?: KeyUsageFlag[];
  extKeyUsage?: EkuFlag[];
}

export async function generateCsr(
  opts: GenerateCsrOptions,
): Promise<{ csr: ParsedCsr; privateKey: ParsedPrivateKey }> {
  const privateKey = opts.existingPrivateKey ?? (await generateKeyPair(opts.keyPreset ?? "EC-P256"));
  const hashAlg: HashAlg = opts.hashAlg ?? "SHA-256";

  const subjectDer = encodeDistinguishedName(opts.subject);
  const extsDer = buildExtensionsDer({
    san: opts.san,
    keyUsage: opts.keyUsage,
    extKeyUsage: opts.extKeyUsage,
  });

  const attrs = extsDer
    ? derExplicit(0, derSequence(derOid(OID.EXTENSION_REQUEST), derSet(extsDer)))
    : derImplicit(0, new Uint8Array(0), true);

  const criDer = derSequence(derInteger(0), subjectDer, privateKey.publicKey.spkiDer, attrs);
  const { signatureBytes, sigAlgIdDer } = await signTbs(criDer, privateKey.pkcs8Der, hashAlg);
  const csrDer = derSequence(criDer, sigAlgIdDer, derBitString(signatureBytes, 0));
  const csr = await parseCsrDer(csrDer);
  return { csr, privateKey };
}

export interface SignCsrOptions {
  csr: ParsedCsr;
  caCert: ParsedCertificate;
  caPrivateKey: ParsedPrivateKey;
  hashAlg?: HashAlg;
  validityDays: number;
  serialHex?: string;
  isCA: boolean;
  pathLen?: number;
  keyUsage: KeyUsageFlag[];
  extKeyUsage: EkuFlag[];
  san: SanEntry[];
}

export async function signCsrWithCa(
  opts: SignCsrOptions,
): Promise<{ cert: ParsedCertificate; fullChainPem: string }> {
  // Verify CA private key matches CA certificate
  if (opts.caPrivateKey.publicKey.fingerprintSha256 !== opts.caCert.publicKey.fingerprintSha256) {
    throw new Error("CA private key does not match the CA certificate's public key");
  }

  const hashAlg: HashAlg = opts.hashAlg ?? "SHA-256";
  const now = new Date();
  const notBefore = new Date(now.getTime() - 5 * 60 * 1000);
  const notAfter = new Date(now.getTime() + Math.max(1, opts.validityDays) * 86400 * 1000);

  const ski = await computeSubjectKeyIdentifier(opts.csr.publicKey.spkiDer);
  const aki = opts.caCert.subjectKeyId
    ? hexToBytes(opts.caCert.subjectKeyId)
    : await computeSubjectKeyIdentifier(opts.caCert.publicKey.spkiDer);

  const extsDer = buildExtensionsDer({
    isCA: opts.isCA,
    pathLen: opts.pathLen,
    keyUsage: opts.keyUsage,
    extKeyUsage: opts.extKeyUsage,
    san: opts.san,
    subjectKeyId: ski,
    authorityKeyId: aki,
  });

  const { sigAlgIdDer } = await signTbs(new Uint8Array(0), opts.caPrivateKey.pkcs8Der, hashAlg);

  const tbsParts: Uint8Array[] = [
    derExplicit(0, derInteger(2)), // v3
    generateSerialNumber(opts.serialHex),
    sigAlgIdDer,
    opts.caCert.subjectRawDer, // Issuer = CA's Subject
    derSequence(derTime(notBefore), derTime(notAfter)),
    opts.csr.subjectRawDer, // Subject = CSR's Subject
    opts.csr.publicKey.spkiDer,
  ];
  if (extsDer) {
    tbsParts.push(derExplicit(3, extsDer));
  }
  const tbsDer = derSequence(...tbsParts);

  const { signatureBytes } = await signTbs(tbsDer, opts.caPrivateKey.pkcs8Der, hashAlg);
  const certDer = derSequence(tbsDer, sigAlgIdDer, derBitString(signatureBytes, 0));
  const cert = await parseCertificateDer(certDer);
  const fullChainPem = `${cert.pem}\n${opts.caCert.pem}`;

  return { cert, fullChainPem };
}

export async function checkKeyMatchesCertOrCsr(
  privateKeyInput: string | Uint8Array,
  targetInput: string | Uint8Array,
  keyPassword?: string,
): Promise<{
  matches: boolean;
  keyFingerprint: string;
  targetFingerprint: string;
  targetType: "certificate" | "csr";
  keySummary: string;
  targetSummary: string;
}> {
  const priv = await parsePrivateKeyInput(privateKeyInput, keyPassword);
  let targetFp = "";
  let targetType: "certificate" | "csr" = "certificate";
  let targetSummary = "";

  try {
    const certs =
      typeof targetInput === "string"
        ? await parseCertificatePem(targetInput)
        : [await parseCertificateDer(targetInput)];
    targetFp = certs[0].publicKey.fingerprintSha256;
    targetType = "certificate";
    targetSummary = `${certs[0].subjectString || "(No Subject)"} (${certs[0].publicKey.summary})`;
  } catch {
    const csr = await parseCsrInput(targetInput);
    targetFp = csr.publicKey.fingerprintSha256;
    targetType = "csr";
    targetSummary = `${csr.subjectString || "(No Subject)"} (${csr.publicKey.summary})`;
  }

  return {
    matches: priv.publicKey.fingerprintSha256 === targetFp,
    keyFingerprint: priv.publicKey.fingerprintSha256,
    targetFingerprint: targetFp,
    targetType,
    keySummary: priv.summary,
    targetSummary,
  };
}
