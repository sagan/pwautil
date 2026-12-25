/**
 * Multi-format certificate container engine:
 * - PKCS#7 / CMS (.p7b / .p7c): SignedData cert-only bundle (parse & create, DER & PEM)
 * - PKCS#12 (.p12 / .pfx): Parse (PBES2 AES-CBC + legacy PBES1 3DES/RC2 + MAC check) & Create (PBES2 AES-256-CBC + HMAC-SHA256)
 * - Java KeyStore (.jks v2): Parse & Create (PrivateKeyEntry + TrustedCertificateEntry + Sun SHA-1 KeyProtector + Store Integrity Hash)
 * - Unified auto-detecting inspector
 */
import {
  bytesEqual,
  concatBytes,
  decodeOid,
  decodeSmallInt,
  derBmpString,
  derExplicit,
  derImplicit,
  derInteger,
  derNull,
  derOctetString,
  derOid,
  derSequence,
  derSet,
  encodePem,
  getOctetStringBytes,
  OID,
  parseAsn1,
  parsePemBlocks,
  TAG,
  toArrayBuffer,
  type Asn1Node,
} from "./asn1";
import {
  decryptAlgorithmAndData,
  encryptWithPbes2Aes256Cbc,
  parsePrivateKeyFromDer,
  parsePrivateKeyInput,
  PassphraseRequiredError,
  type ParsedPrivateKey,
} from "./keys";
import { pkcs12Kdf } from "./legacy-ciphers";
import {
  parseCertificateDer,
  parseCsrDer,
  type ParsedCertificate,
  type ParsedCsr,
} from "./x509";

// ============================================================================
// PKCS#7 / CMS (.p7b / .p7c)
// ============================================================================

export async function parsePkcs7Der(der: Uint8Array): Promise<ParsedCertificate[]> {
  const root = parseAsn1(der);
  if (root.tag !== TAG.SEQUENCE || !root.children || root.children.length < 2) {
    throw new Error("Invalid PKCS#7 ContentInfo");
  }
  const contentType = decodeOid(root.children[0].bytes);
  if (contentType !== OID.PKCS7_SIGNED_DATA) {
    throw new Error(`Expected PKCS#7 SignedData, got OID ${contentType}`);
  }
  const signedDataWrapper = root.children[1];
  const signedData = signedDataWrapper.children![0];
  if (!signedData.children) throw new Error("Empty PKCS#7 SignedData");

  const certs: ParsedCertificate[] = [];
  for (const child of signedData.children) {
    // [0] IMPLICIT ExtendedCertificatesAndCertificates
    if (child.tagClass === 2 && child.tagNumber === 0 && child.children) {
      for (const certNode of child.children) {
        certs.push(await parseCertificateDer(certNode.raw));
      }
    }
  }
  return certs;
}

export function createPkcs7Der(certs: ParsedCertificate[]): Uint8Array<ArrayBuffer> {
  if (certs.length === 0) throw new Error("At least one certificate is required for PKCS#7");
  const certBytes = concatBytes(...certs.map((c) => c.der));
  const signedData = derSequence(
    derInteger(1), // version = 1
    derSet(), // digestAlgorithms = empty SET
    derSequence(derOid(OID.PKCS7_DATA)), // encapContentInfo = { data }
    derImplicit(0, certBytes, true), // [0] IMPLICIT certificates
    derSet(), // signerInfos = empty SET
  );
  return derSequence(derOid(OID.PKCS7_SIGNED_DATA), derExplicit(0, signedData));
}

export function createPkcs7Pem(certs: ParsedCertificate[]): string {
  return encodePem("PKCS7", createPkcs7Der(certs));
}

// ============================================================================
// PKCS#12 (.p12 / .pfx)
// ============================================================================

export interface ParsedPkcs12 {
  certificates: ParsedCertificate[];
  privateKeys: ParsedPrivateKey[];
  friendlyNames: string[];
  macVerified?: boolean;
  macAlgorithm?: string;
}

function parseBagAttributes(attrSet?: Asn1Node): { friendlyName?: string; localKeyId?: Uint8Array } {
  let friendlyName: string | undefined;
  let localKeyId: Uint8Array | undefined;
  if (!attrSet?.children) return {};
  for (const attr of attrSet.children) {
    if (!attr.children || attr.children.length < 2) continue;
    const oid = decodeOid(attr.children[0].bytes);
    const valSet = attr.children[1];
    if (!valSet.children || valSet.children.length === 0) continue;
    if (oid === OID.FRIENDLY_NAME) {
      // BMPString (UTF-16BE)
      const node = valSet.children[0];
      if (node.tag === TAG.BMP_STRING) {
        let s = "";
        for (let i = 0; i + 1 < node.bytes.length; i += 2) {
          s += String.fromCharCode((node.bytes[i] << 8) | node.bytes[i + 1]);
        }
        friendlyName = s;
      } else {
        friendlyName = new TextDecoder().decode(node.bytes);
      }
    } else if (oid === OID.LOCAL_KEY_ID) {
      localKeyId = getOctetStringBytes(valSet.children[0]);
    }
  }
  return { friendlyName, localKeyId };
}

export async function parsePkcs12Der(der: Uint8Array, password = ""): Promise<ParsedPkcs12> {
  const root = parseAsn1(der);
  if (root.tag !== TAG.SEQUENCE || !root.children || root.children.length < 2) {
    throw new Error("Invalid PKCS#12 PFX structure");
  }
  const version = decodeSmallInt(root.children[0].bytes);
  if (version !== 3) {
    throw new Error(`Unsupported PKCS#12 version: ${version}`);
  }

  const authSafe = root.children[1];
  if (!authSafe.children || authSafe.children.length < 2) {
    throw new Error("Invalid PKCS#12 authSafe");
  }
  const authSafeType = decodeOid(authSafe.children[0].bytes);
  if (authSafeType !== OID.PKCS7_DATA) {
    throw new Error(`Unsupported PKCS#12 authSafe ContentType: ${authSafeType}`);
  }
  const authSafeContent = getOctetStringBytes(authSafe.children[1].children![0]);

  // Verify MAC if present
  let macVerified: boolean | undefined;
  let macAlgorithm: string | undefined;
  if (root.children.length >= 3) {
    try {
      const macData = root.children[2];
      const digestInfo = macData.children![0];
      const macSalt = getOctetStringBytes(macData.children![1]);
      const macIters = macData.children!.length >= 3 ? decodeSmallInt(macData.children![2].bytes) : 1;
      const hashOid = decodeOid(digestInfo.children![0].children![0].bytes);
      const expectedMac = getOctetStringBytes(digestInfo.children![1]);

      const hashMap: Record<string, { alg: "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512"; len: number }> = {
        [OID.SHA1]: { alg: "SHA-1", len: 20 },
        [OID.SHA256]: { alg: "SHA-256", len: 32 },
        [OID.SHA384]: { alg: "SHA-384", len: 48 },
        [OID.SHA512]: { alg: "SHA-512", len: 64 },
      };
      const hInfo = hashMap[hashOid];
      if (hInfo) {
        macAlgorithm = `HMAC-${hInfo.alg}`;
        const macKeyBytes = await pkcs12Kdf(password, macSalt, macIters, 3, hInfo.len, hInfo.alg);
        const hmacKey = await crypto.subtle.importKey(
          "raw",
          macKeyBytes,
          { name: "HMAC", hash: hInfo.alg },
          false,
          ["sign"],
        );
        const computed = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, toArrayBuffer(authSafeContent)));
        macVerified = bytesEqual(computed, expectedMac);
      }
    } catch {
      macVerified = false;
    }
  }

  const authenticatedSafe = parseAsn1(authSafeContent);
  const certificates: ParsedCertificate[] = [];
  const privateKeys: ParsedPrivateKey[] = [];
  const friendlyNames: string[] = [];

  const processSafeContents = async (safeContentsBytes: Uint8Array) => {
    const safeContents = parseAsn1(safeContentsBytes);
    for (const bag of safeContents.children ?? []) {
      if (!bag.children || bag.children.length < 2) continue;
      const bagOid = decodeOid(bag.children[0].bytes);
      const bagValue = bag.children[1].children![0];
      const attrs = parseBagAttributes(bag.children[2]);
      if (attrs.friendlyName && !friendlyNames.includes(attrs.friendlyName)) {
        friendlyNames.push(attrs.friendlyName);
      }

      if (bagOid === OID.PKCS12_CERT_BAG) {
        const certType = decodeOid(bagValue.children![0].bytes);
        if (certType === OID.PKCS12_X509_CERT) {
          const certDer = getOctetStringBytes(bagValue.children![1].children![0]);
          certificates.push(await parseCertificateDer(certDer));
        }
      } else if (bagOid === OID.PKCS12_KEY_BAG) {
        privateKeys.push(await parsePrivateKeyFromDer(bagValue.raw, undefined, "PKCS#8"));
      } else if (bagOid === OID.PKCS12_SHROUDED_KEY_BAG) {
        privateKeys.push(await parsePrivateKeyFromDer(bagValue.raw, password, "ENCRYPTED"));
      }
    }
  };

  for (const ci of authenticatedSafe.children ?? []) {
    if (!ci.children || ci.children.length < 2) continue;
    const ciType = decodeOid(ci.children[0].bytes);
    if (ciType === OID.PKCS7_DATA) {
      const content = getOctetStringBytes(ci.children[1].children![0]);
      await processSafeContents(content);
    } else if (ciType === OID.PKCS7_ENCRYPTED_DATA) {
      const encDataSeq = ci.children[1].children![0];
      // EncryptedData ::= SEQUENCE { version, encryptedContentInfo }
      const eci = encDataSeq.children![1];
      const encAlg = eci.children![1];
      const encContentNode = eci.children![2];
      // [0] IMPLICIT OCTET STRING (may be primitive or constructed)
      const encBytes = getOctetStringBytes(encContentNode);
      const { plaintext } = await decryptAlgorithmAndData(encAlg, encBytes, password);
      await processSafeContents(plaintext);
    }
  }

  return {
    certificates,
    privateKeys,
    friendlyNames,
    macVerified,
    macAlgorithm,
  };
}

export interface CreatePkcs12Options {
  certificates: ParsedCertificate[];
  privateKey?: ParsedPrivateKey;
  password: string;
  friendlyName?: string;
}

export async function createPkcs12Der(opts: CreatePkcs12Options): Promise<Uint8Array<ArrayBuffer>> {
  if (opts.certificates.length === 0 && !opts.privateKey) {
    throw new Error("At least one certificate or private key is required to create PKCS#12");
  }

  const localKeyId = crypto.getRandomValues(new Uint8Array(20));
  const friendlyName = opts.friendlyName?.trim() || "certificate";

  const makeAttrs = (includeFriendly: boolean, includeLocalKeyId: boolean): Uint8Array | null => {
    const attrs: Uint8Array[] = [];
    if (includeFriendly) {
      attrs.push(derSequence(derOid(OID.FRIENDLY_NAME), derSet(derBmpString(friendlyName))));
    }
    if (includeLocalKeyId) {
      attrs.push(derSequence(derOid(OID.LOCAL_KEY_ID), derSet(derOctetString(localKeyId))));
    }
    return attrs.length > 0 ? derSet(...attrs) : null;
  };

  const safeContentInfos: Uint8Array[] = [];

  // 1. Certificate bags (encrypted with PBES2 AES-256-CBC)
  if (opts.certificates.length > 0) {
    const certBags: Uint8Array[] = [];
    for (let i = 0; i < opts.certificates.length; i++) {
      const cert = opts.certificates[i];
      const isLeaf = i === 0;
      const certBagValue = derSequence(
        derOid(OID.PKCS12_X509_CERT),
        derExplicit(0, derOctetString(cert.der)),
      );
      const attrs = makeAttrs(isLeaf, isLeaf && Boolean(opts.privateKey));
      certBags.push(
        attrs
          ? derSequence(derOid(OID.PKCS12_CERT_BAG), derExplicit(0, certBagValue), attrs)
          : derSequence(derOid(OID.PKCS12_CERT_BAG), derExplicit(0, certBagValue)),
      );
    }
    const certSafeContents = derSequence(...certBags);
    const { algIdDer, ciphertext } = await encryptWithPbes2Aes256Cbc(certSafeContents, opts.password, 10000);
    const encryptedData = derSequence(
      derInteger(0),
      derSequence(derOid(OID.PKCS7_DATA), algIdDer, derImplicit(0, ciphertext, false)),
    );
    safeContentInfos.push(derSequence(derOid(OID.PKCS7_ENCRYPTED_DATA), derExplicit(0, encryptedData)));
  }

  // 2. Private key bag (pkcs8ShroudedKeyBag with PBES2 AES-256-CBC)
  if (opts.privateKey) {
    const { algIdDer, ciphertext } = await encryptWithPbes2Aes256Cbc(
      opts.privateKey.pkcs8Der,
      opts.password,
      10000,
    );
    const shroudedKeyInfo = derSequence(algIdDer, derOctetString(ciphertext));
    const attrs = makeAttrs(true, true)!;
    const keyBag = derSequence(derOid(OID.PKCS12_SHROUDED_KEY_BAG), derExplicit(0, shroudedKeyInfo), attrs);
    const keySafeContents = derSequence(keyBag);
    safeContentInfos.push(derSequence(derOid(OID.PKCS7_DATA), derExplicit(0, derOctetString(keySafeContents))));
  }

  const authSafeBytes = derSequence(...safeContentInfos);
  const authSafe = derSequence(derOid(OID.PKCS7_DATA), derExplicit(0, derOctetString(authSafeBytes)));

  // 3. MacData (HMAC-SHA256)
  const macSalt = crypto.getRandomValues(new Uint8Array(16));
  const macIterations = 10000;
  const macKeyBytes = await pkcs12Kdf(opts.password, macSalt, macIterations, 3, 32, "SHA-256");
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    macKeyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const macDigest = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, toArrayBuffer(authSafeBytes)));
  const macData = derSequence(
    derSequence(derSequence(derOid(OID.SHA256), derNull()), derOctetString(macDigest)),
    derOctetString(macSalt),
    derInteger(macIterations),
  );

  return derSequence(derInteger(3), authSafe, macData);
}

// ============================================================================
// Java KeyStore (JKS v2)
// ============================================================================

const JKS_MAGIC = 0xfeedfeed;
const JKS_WHITENER = new TextEncoder().encode("Mighty Aphrodite");

function encodePasswordUtf16Be(password: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(password.length * 2));
  for (let i = 0; i < password.length; i++) {
    const code = password.charCodeAt(i);
    out[i * 2] = (code >>> 8) & 0xff;
    out[i * 2 + 1] = code & 0xff;
  }
  return out;
}

async function jksProtectKey(pkcs8Der: Uint8Array, password: string): Promise<Uint8Array<ArrayBuffer>> {
  const passBytes = encodePasswordUtf16Be(password);
  const salt = crypto.getRandomValues(new Uint8Array(20));
  const encKey = new Uint8Array(pkcs8Der.length);

  let digest = salt;
  let offset = 0;
  while (offset < pkcs8Der.length) {
    digest = new Uint8Array(await crypto.subtle.digest("SHA-1", toArrayBuffer(concatBytes(passBytes, digest))));
    for (let i = 0; i < 20 && offset < pkcs8Der.length; i++, offset++) {
      encKey[offset] = pkcs8Der[offset] ^ digest[i];
    }
  }

  const check = new Uint8Array(await crypto.subtle.digest("SHA-1", toArrayBuffer(concatBytes(passBytes, pkcs8Der))));
  const payload = concatBytes(salt, encKey, check);
  // Wrap in EncryptedPrivateKeyInfo with Sun JKS OID 1.3.6.1.4.1.42.2.17.1.1
  return derSequence(derSequence(derOid(OID.SUN_JKS_KEY_PROTECTOR), derNull()), derOctetString(payload));
}

async function jksRecoverKey(protectedKeyDer: Uint8Array, password: string): Promise<Uint8Array<ArrayBuffer>> {
  const root = parseAsn1(protectedKeyDer);
  const algOid = decodeOid(root.children![0].children![0].bytes);
  if (algOid !== OID.SUN_JKS_KEY_PROTECTOR) {
    throw new Error(`Unsupported JKS key protector OID: ${algOid}`);
  }
  const payload = getOctetStringBytes(root.children![1]);
  if (payload.length < 41) throw new Error("Invalid JKS protected key payload");

  const salt = payload.subarray(0, 20);
  const encKey = payload.subarray(20, payload.length - 20);
  const expectedCheck = payload.subarray(payload.length - 20);

  const passBytes = encodePasswordUtf16Be(password);
  const plain = new Uint8Array(new ArrayBuffer(encKey.length));
  let digest: Uint8Array = salt;
  let offset = 0;
  while (offset < encKey.length) {
    digest = new Uint8Array(await crypto.subtle.digest("SHA-1", toArrayBuffer(concatBytes(passBytes, digest))));
    for (let i = 0; i < 20 && offset < encKey.length; i++, offset++) {
      plain[offset] = encKey[offset] ^ digest[i];
    }
  }

  const actualCheck = new Uint8Array(await crypto.subtle.digest("SHA-1", toArrayBuffer(concatBytes(passBytes, plain))));
  if (!bytesEqual(actualCheck, expectedCheck)) {
    throw new Error("JKS private key decryption failed: incorrect key password");
  }
  return plain;
}

export interface JksEntry {
  type: "PrivateKeyEntry" | "TrustedCertificateEntry";
  alias: string;
  timestamp: Date;
  privateKey?: ParsedPrivateKey;
  certificates: ParsedCertificate[];
  keyError?: string;
}

export interface ParsedJks {
  version: number;
  entries: JksEntry[];
  integrityVerified?: boolean;
}

export function isJksBytes(data: Uint8Array): boolean {
  if (data.length < 12) return false;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return view.getUint32(0, false) === JKS_MAGIC;
}

export async function parseJksBytes(
  data: Uint8Array,
  storePassword?: string,
  keyPassword?: string,
): Promise<ParsedJks> {
  if (!isJksBytes(data)) throw new Error("Invalid JKS magic header");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let pos = 4;

  const readUint16 = () => {
    const v = view.getUint16(pos, false);
    pos += 2;
    return v;
  };
  const readInt32 = () => {
    const v = view.getInt32(pos, false);
    pos += 4;
    return v;
  };
  const readInt64Ms = () => {
    const hi = view.getUint32(pos, false);
    const lo = view.getUint32(pos + 4, false);
    pos += 8;
    return hi * 4294967296 + lo;
  };
  const readUtf = () => {
    const len = readUint16();
    const s = new TextDecoder().decode(data.subarray(pos, pos + len));
    pos += len;
    return s;
  };
  const readBytes = (len: number) => {
    const b = data.subarray(pos, pos + len);
    pos += len;
    return b;
  };

  const version = readInt32();
  if (version !== 1 && version !== 2) {
    throw new Error(`Unsupported JKS version: ${version}`);
  }
  const count = readInt32();
  const entries: JksEntry[] = [];
  const effectiveKeyPass = keyPassword !== undefined && keyPassword !== "" ? keyPassword : storePassword;

  for (let i = 0; i < count; i++) {
    const tag = readInt32();
    const alias = readUtf();
    const timestamp = new Date(readInt64Ms());

    if (tag === 1) {
      // PrivateKeyEntry
      const keyLen = readInt32();
      const protectedKey = readBytes(keyLen);
      const chainLen = readInt32();
      const certs: ParsedCertificate[] = [];
      for (let c = 0; c < chainLen; c++) {
        if (version === 2) readUtf(); // certType ("X.509")
        const certLen = readInt32();
        const certBytes = readBytes(certLen);
        certs.push(await parseCertificateDer(certBytes));
      }

      let privateKey: ParsedPrivateKey | undefined;
      let keyError: string | undefined;
      if (effectiveKeyPass !== undefined) {
        try {
          const pkcs8 = await jksRecoverKey(protectedKey, effectiveKeyPass);
          privateKey = await parsePrivateKeyFromDer(pkcs8, undefined, "PKCS#8");
        } catch (err) {
          keyError = err instanceof Error ? err.message : String(err);
        }
      } else {
        keyError = "Password required to decrypt private key";
      }

      entries.push({
        type: "PrivateKeyEntry",
        alias,
        timestamp,
        privateKey,
        certificates: certs,
        keyError,
      });
    } else if (tag === 2) {
      // TrustedCertificateEntry
      if (version === 2) readUtf();
      const certLen = readInt32();
      const certBytes = readBytes(certLen);
      const cert = await parseCertificateDer(certBytes);
      entries.push({
        type: "TrustedCertificateEntry",
        alias,
        timestamp,
        certificates: [cert],
      });
    } else {
      throw new Error(`Unknown JKS entry tag: ${tag}`);
    }
  }

  let integrityVerified: boolean | undefined;
  if (storePassword !== undefined && pos + 20 <= data.length) {
    const storedDigest = data.subarray(pos, pos + 20);
    const body = data.subarray(0, pos);
    const passBytes = encodePasswordUtf16Be(storePassword);
    const computed = new Uint8Array(
      await crypto.subtle.digest("SHA-1", toArrayBuffer(concatBytes(passBytes, JKS_WHITENER, body))),
    );
    integrityVerified = bytesEqual(computed, storedDigest);
  }

  return { version, entries, integrityVerified };
}

export interface CreateJksOptions {
  alias: string;
  certificates: ParsedCertificate[];
  privateKey?: ParsedPrivateKey;
  storePassword: string;
  keyPassword?: string;
}

export async function createJksBytes(opts: CreateJksOptions): Promise<Uint8Array<ArrayBuffer>> {
  if (opts.certificates.length === 0) {
    throw new Error("At least one certificate is required for JKS");
  }
  const chunks: Uint8Array[] = [];
  const enc = new TextEncoder();

  const writeUint16 = (v: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, false);
    chunks.push(b);
  };
  const writeInt32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, false);
    chunks.push(b);
  };
  const writeUint32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, false);
    chunks.push(b);
  };
  const writeInt64Ms = (ms: number) => {
    const b = new Uint8Array(8);
    const view = new DataView(b.buffer);
    view.setUint32(0, Math.floor(ms / 4294967296), false);
    view.setUint32(4, ms >>> 0, false);
    chunks.push(b);
  };
  const writeUtf = (s: string) => {
    const bytes = enc.encode(s);
    writeUint16(bytes.length);
    chunks.push(bytes);
  };

  writeUint32(JKS_MAGIC);
  writeInt32(2); // version 2

  const alias = (opts.alias.trim() || "mykey").toLowerCase();
  const now = Date.now();

  if (opts.privateKey) {
    // 1 PrivateKeyEntry with full cert chain
    writeInt32(1);
    writeInt32(1); // tag = PrivateKeyEntry
    writeUtf(alias);
    writeInt64Ms(now);

    const kPass = opts.keyPassword && opts.keyPassword.length > 0 ? opts.keyPassword : opts.storePassword;
    const protectedKey = await jksProtectKey(opts.privateKey.pkcs8Der, kPass);
    writeInt32(protectedKey.length);
    chunks.push(protectedKey);

    writeInt32(opts.certificates.length);
    for (const cert of opts.certificates) {
      writeUtf("X.509");
      writeInt32(cert.der.length);
      chunks.push(cert.der);
    }
  } else {
    // TrustedCertificateEntry for each certificate
    writeInt32(opts.certificates.length);
    for (let i = 0; i < opts.certificates.length; i++) {
      const cert = opts.certificates[i];
      writeInt32(2); // tag = TrustedCertificateEntry
      writeUtf(opts.certificates.length === 1 ? alias : `${alias}-${i + 1}`);
      writeInt64Ms(now);
      writeUtf("X.509");
      writeInt32(cert.der.length);
      chunks.push(cert.der);
    }
  }

  const body = concatBytes(...chunks);
  const passBytes = encodePasswordUtf16Be(opts.storePassword);
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-1", toArrayBuffer(concatBytes(passBytes, JKS_WHITENER, body))),
  );
  return concatBytes(body, digest);
}

// ============================================================================
// Unified Auto-Detecting Inspector
// ============================================================================

export type DetectedFormat =
  | "PEM"
  | "DER Certificate"
  | "DER CSR"
  | "DER Private Key"
  | "PKCS#7 (.p7b)"
  | "PKCS#12 (.p12/.pfx)"
  | "JKS (.jks)";

export interface InspectionResult {
  format: DetectedFormat;
  certificates: ParsedCertificate[];
  csrs: ParsedCsr[];
  privateKeys: ParsedPrivateKey[];
  jks?: ParsedJks;
  pkcs12?: ParsedPkcs12;
  warnings: string[];
}

export async function inspectCertificateData(
  input: string | Uint8Array,
  password?: string,
  keyPassword?: string,
): Promise<InspectionResult> {
  const warnings: string[] = [];

  // 1. Check if text PEM
  let textToCheck: string | null = null;
  if (typeof input === "string") {
    textToCheck = input;
  } else if (input.length > 0 && input[0] !== 0x30 && !isJksBytes(input)) {
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(input);
    if (decoded.includes("-----BEGIN ")) {
      textToCheck = decoded;
    }
  }

  if (textToCheck !== null) {
    const blocks = parsePemBlocks(textToCheck);
    if (blocks.length === 0) {
      throw new Error("No valid PEM blocks found (expected -----BEGIN ...-----)");
    }
    const certificates: ParsedCertificate[] = [];
    const csrs: ParsedCsr[] = [];
    const privateKeys: ParsedPrivateKey[] = [];

    for (const block of blocks) {
      if (block.type === "CERTIFICATE" || block.type === "TRUSTED CERTIFICATE" || block.type === "X509 CERTIFICATE") {
        certificates.push(await parseCertificateDer(block.der));
      } else if (block.type === "CERTIFICATE REQUEST" || block.type === "NEW CERTIFICATE REQUEST") {
        csrs.push(await parseCsrDer(block.der));
      } else if (block.type === "PKCS7") {
        const p7Certs = await parsePkcs7Der(block.der);
        certificates.push(...p7Certs);
      } else if (block.type.includes("PRIVATE KEY")) {
        const parsedKey = await parsePrivateKeyInput(block.raw, password);
        privateKeys.push(parsedKey);
      } else {
        warnings.push(`Skipped unrecognized PEM block: ${block.type}`);
      }
    }

    return {
      format: "PEM",
      certificates,
      csrs,
      privateKeys,
      warnings,
    };
  }

  // 2. Binary formats
  const bytes = input as Uint8Array;
  if (bytes.length === 0) {
    throw new Error("Empty input");
  }

  // 2a. JKS
  if (isJksBytes(bytes)) {
    const jks = await parseJksBytes(bytes, password, keyPassword);
    const certificates: ParsedCertificate[] = [];
    const privateKeys: ParsedPrivateKey[] = [];
    for (const entry of jks.entries) {
      certificates.push(...entry.certificates);
      if (entry.privateKey) privateKeys.push(entry.privateKey);
      if (entry.keyError) warnings.push(`[${entry.alias}] ${entry.keyError}`);
    }
    return {
      format: "JKS (.jks)",
      certificates,
      csrs: [],
      privateKeys,
      jks,
      warnings,
    };
  }

  // 2b. ASN.1 DER/BER binary — distinguish PKCS#12, PKCS#7, X.509 Cert, CSR, Private Key
  const root = parseAsn1(bytes);
  if (root.tag !== TAG.SEQUENCE || !root.children || root.children.length < 2) {
    throw new Error("Unrecognized binary format (not JKS or ASN.1 DER/BER)");
  }

  // PKCS#12: version INTEGER 3 + ContentInfo (SEQUENCE starting with OID 1.2.840.113549.1.7.1)
  if (
    root.children[0].tag === TAG.INTEGER &&
    decodeSmallInt(root.children[0].bytes) === 3 &&
    root.children[1].tag === TAG.SEQUENCE &&
    root.children[1].children?.[0]?.tag === TAG.OID &&
    decodeOid(root.children[1].children[0].bytes) === OID.PKCS7_DATA
  ) {
    if (password === undefined) {
      // Try empty password first; if it fails, prompt for password
      try {
        const p12 = await parsePkcs12Der(bytes, "");
        return {
          format: "PKCS#12 (.p12/.pfx)",
          certificates: p12.certificates,
          csrs: [],
          privateKeys: p12.privateKeys,
          pkcs12: p12,
          warnings,
        };
      } catch {
        throw new PassphraseRequiredError("PKCS#12 (.p12/.pfx) file requires a password");
      }
    }
    const p12 = await parsePkcs12Der(bytes, password);
    return {
      format: "PKCS#12 (.p12/.pfx)",
      certificates: p12.certificates,
      csrs: [],
      privateKeys: p12.privateKeys,
      pkcs12: p12,
      warnings,
    };
  }

  // PKCS#7 SignedData: SEQUENCE { OID 1.2.840.113549.1.7.2, [0] ... }
  if (root.children[0].tag === TAG.OID && decodeOid(root.children[0].bytes) === OID.PKCS7_SIGNED_DATA) {
    const certificates = await parsePkcs7Der(bytes);
    return {
      format: "PKCS#7 (.p7b)",
      certificates,
      csrs: [],
      privateKeys: [],
      warnings,
    };
  }

  // Try X.509 Certificate
  try {
    const cert = await parseCertificateDer(bytes);
    return {
      format: "DER Certificate",
      certificates: [cert],
      csrs: [],
      privateKeys: [],
      warnings,
    };
  } catch {
    // not a cert
  }

  // Try CSR
  try {
    const csr = await parseCsrDer(bytes);
    return {
      format: "DER CSR",
      certificates: [],
      csrs: [csr],
      privateKeys: [],
      warnings,
    };
  } catch {
    // not a CSR
  }

  // Try Private Key (unencrypted or encrypted DER)
  const priv = await parsePrivateKeyFromDer(bytes, password);
  return {
    format: "DER Private Key",
    certificates: [],
    csrs: [],
    privateKeys: [priv],
    warnings,
  };
}
