/**
 * Private & Public Key engine (RSA, ECDSA P-256/P-384/P-521, Ed25519):
 * - Key pair generation via Web Crypto API
 * - Parsing PKCS#8 (unencrypted & PBES2/PBES1 encrypted), PKCS#1 RSA, SEC1 EC (including legacy OpenSSL PEM encryption)
 * - Encrypting PKCS#8 (PBES2 PBKDF2-HMAC-SHA256 + AES-256-CBC)
 * - Format conversions (PKCS#8 <-> PKCS#1 / SEC1, SPKI public key derivation)
 * - Signing & verification (including ECDSA P1363 <-> ASN.1 DER conversion)
 */
import {
  bytesToHex,
  concatBytes,
  CURVE_OID_NAMES,
  decodeOid,
  decodeSmallInt,
  derBitString,
  derInteger,
  derIntegerFromBytes,
  derNull,
  derOctetString,
  derOid,
  derSequence,
  encodePem,
  getBitStringBytes,
  getOctetStringBytes,
  hexToBytes,
  OID,
  parseAsn1,
  parsePemBlocks,
  TAG,
  toArrayBuffer,
  type Asn1Node,
} from "./asn1";
import { evpBytesToKeyMd5, pkcs12Kdf, rc2CbcDecrypt, tripleDesCbcDecrypt } from "./legacy-ciphers";

export type KeyAlgorithmType = "RSA" | "ECDSA" | "Ed25519";
export type KeyPreset = "RSA-2048" | "RSA-3072" | "RSA-4096" | "EC-P256" | "EC-P384" | "Ed25519";
export type HashAlg = "SHA-256" | "SHA-384" | "SHA-512";

export class PassphraseRequiredError extends Error {
  constructor(message = "Passphrase is required to decrypt this file") {
    super(message);
    this.name = "PassphraseRequiredError";
  }
}

export interface ParsedPublicKey {
  algorithm: KeyAlgorithmType | "Unknown";
  algorithmOid: string;
  keySizeBits?: number;
  curve?: string;
  curveOid?: string;
  spkiDer: Uint8Array<ArrayBuffer>;
  spkiPem: string;
  fingerprintSha256: string;
  summary: string;
}

export interface ParsedPrivateKey {
  algorithm: KeyAlgorithmType;
  keySizeBits?: number;
  curve?: string;
  curveOid?: string;
  sourceFormat: "PKCS#8" | "PKCS#8 (Encrypted)" | "PKCS#1 (RSA)" | "SEC1 (EC)";
  encrypted: boolean;
  encryptionInfo?: string;
  pkcs8Der: Uint8Array<ArrayBuffer>;
  pkcs8Pem: string;
  publicKey: ParsedPublicKey;
  summary: string;
}

// ============================================================================
// PBES2 / PKCS#12 PBE Decrypt & Encrypt Helpers
// ============================================================================

export async function decryptAlgorithmAndData(
  algSeq: Asn1Node,
  encryptedBytes: Uint8Array,
  password: string,
): Promise<{ plaintext: Uint8Array<ArrayBuffer>; info: string }> {
  if (!algSeq.children || algSeq.children.length < 1) {
    throw new Error("Invalid encryption AlgorithmIdentifier");
  }
  const algOid = decodeOid(algSeq.children[0].bytes);

  // PBES2 (1.2.840.113549.1.5.13)
  if (algOid === OID.PBES2) {
    const params = algSeq.children[1];
    if (!params?.children || params.children.length < 2) {
      throw new Error("Invalid PBES2 parameters");
    }
    const kdfSeq = params.children[0];
    const encSeq = params.children[1];

    const kdfOid = decodeOid(kdfSeq.children![0].bytes);
    if (kdfOid !== OID.PBKDF2) {
      throw new Error(`Unsupported PBES2 KDF OID: ${kdfOid}`);
    }
    const kdfParams = kdfSeq.children![1];
    const salt = getOctetStringBytes(kdfParams.children![0]);
    const iterations = decodeSmallInt(kdfParams.children![1].bytes);

    let keyLenOverride: number | undefined;
    let prfOid: string = OID.HMAC_WITH_SHA1;
    for (let i = 2; i < kdfParams.children!.length; i++) {
      const child = kdfParams.children![i];
      if (child.tag === TAG.INTEGER) {
        keyLenOverride = decodeSmallInt(child.bytes);
      } else if (child.tag === TAG.SEQUENCE && child.children && child.children.length >= 1) {
        prfOid = decodeOid(child.children[0].bytes);
      }
    }

    const prfHash: "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512" =
      prfOid === OID.HMAC_WITH_SHA256
        ? "SHA-256"
        : prfOid === OID.HMAC_WITH_SHA384
          ? "SHA-384"
          : prfOid === OID.HMAC_WITH_SHA512
            ? "SHA-512"
            : "SHA-1";

    const encOid = decodeOid(encSeq.children![0].bytes);
    const iv = getOctetStringBytes(encSeq.children![1]);

    let keyLen = 32;
    let cipherName = "AES-256-CBC";
    if (encOid === OID.AES_128_CBC) {
      keyLen = 16;
      cipherName = "AES-128-CBC";
    } else if (encOid === OID.AES_192_CBC) {
      keyLen = 24;
      cipherName = "AES-192-CBC";
    } else if (encOid === OID.AES_256_CBC) {
      keyLen = 32;
      cipherName = "AES-256-CBC";
    } else if (encOid === OID.DES_EDE3_CBC) {
      keyLen = 24;
      cipherName = "3DES-CBC";
    } else {
      throw new Error(`Unsupported PBES2 encryption cipher OID: ${encOid}`);
    }
    if (keyLenOverride) keyLen = keyLenOverride;

    const passKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const derivedBits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: toArrayBuffer(salt), iterations, hash: prfHash },
      passKey,
      keyLen * 8,
    );
    const keyBytes = new Uint8Array(derivedBits);

    if (encOid === OID.DES_EDE3_CBC) {
      const plaintext = tripleDesCbcDecrypt(encryptedBytes, keyBytes, iv);
      return { plaintext, info: `PBES2 (PBKDF2-${prfHash}, ${iterations} iters, ${cipherName})` };
    }

    const aesKey = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-CBC" }, false, ["decrypt"]);
    try {
      const dec = await crypto.subtle.decrypt(
        { name: "AES-CBC", iv: toArrayBuffer(iv) },
        aesKey,
        toArrayBuffer(encryptedBytes),
      );
      return {
        plaintext: new Uint8Array(dec),
        info: `PBES2 (PBKDF2-${prfHash}, ${iterations} iters, ${cipherName})`,
      };
    } catch {
      throw new Error("Decryption failed: incorrect passphrase or corrupted data");
    }
  }

  // Legacy PKCS#12 PBE algorithms
  if (
    algOid === OID.PKCS12_PBE_SHA1_3DES ||
    algOid === OID.PKCS12_PBE_SHA1_RC2_40 ||
    algOid === OID.PKCS12_PBE_SHA1_RC2_128
  ) {
    const params = algSeq.children[1];
    if (!params?.children || params.children.length < 2) {
      throw new Error("Invalid PKCS#12 PBE parameters");
    }
    const salt = getOctetStringBytes(params.children[0]);
    const iterations = decodeSmallInt(params.children[1].bytes);

    if (algOid === OID.PKCS12_PBE_SHA1_3DES) {
      const key = await pkcs12Kdf(password, salt, iterations, 1, 24, "SHA-1");
      const iv = await pkcs12Kdf(password, salt, iterations, 2, 8, "SHA-1");
      const plaintext = tripleDesCbcDecrypt(encryptedBytes, key, iv);
      return { plaintext, info: `pbeWithSHA1And3-KeyTripleDES-CBC (${iterations} iters)` };
    }

    const bits = algOid === OID.PKCS12_PBE_SHA1_RC2_40 ? 40 : 128;
    const keyLen = bits / 8;
    const key = await pkcs12Kdf(password, salt, iterations, 1, keyLen, "SHA-1");
    const iv = await pkcs12Kdf(password, salt, iterations, 2, 8, "SHA-1");
    const plaintext = rc2CbcDecrypt(encryptedBytes, key, iv, bits);
    return { plaintext, info: `pbeWithSHA1And${bits}BitRC2-CBC (${iterations} iters)` };
  }

  throw new Error(`Unsupported PBE algorithm OID: ${algOid}`);
}

export async function encryptWithPbes2Aes256Cbc(
  plaintext: Uint8Array,
  password: string,
  iterations = 100000,
): Promise<{ algIdDer: Uint8Array<ArrayBuffer>; ciphertext: Uint8Array<ArrayBuffer> }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(16));

  const passKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const aesKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    passKey,
    { name: "AES-CBC", length: 256 },
    false,
    ["encrypt"],
  );

  const encBuf = await crypto.subtle.encrypt({ name: "AES-CBC", iv }, aesKey, toArrayBuffer(plaintext));
  const ciphertext = new Uint8Array(encBuf);

  const kdfAlgId = derSequence(
    derOid(OID.PBKDF2),
    derSequence(
      derOctetString(salt),
      derInteger(iterations),
      derSequence(derOid(OID.HMAC_WITH_SHA256), derNull()),
    ),
  );
  const encAlgId = derSequence(derOid(OID.AES_256_CBC), derOctetString(iv));
  const algIdDer = derSequence(derOid(OID.PBES2), derSequence(kdfAlgId, encAlgId));

  return { algIdDer, ciphertext };
}

export async function encryptPkcs8PrivateKey(
  pkcs8Der: Uint8Array,
  password: string,
  iterations = 100000,
): Promise<{ der: Uint8Array<ArrayBuffer>; pem: string }> {
  const { algIdDer, ciphertext } = await encryptWithPbes2Aes256Cbc(pkcs8Der, password, iterations);
  const der = derSequence(algIdDer, derOctetString(ciphertext));
  return { der, pem: encodePem("ENCRYPTED PRIVATE KEY", der) };
}

// ============================================================================
// Public Key Parsing & Fingerprinting
// ============================================================================

export async function computeFingerprint(der: Uint8Array, alg: "SHA-256" | "SHA-1" = "SHA-256"): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest(alg, toArrayBuffer(der)));
  return bytesToHex(digest, ":").toUpperCase();
}

export async function parseSpkiPublicKey(spkiDer: Uint8Array): Promise<ParsedPublicKey> {
  const copy = new Uint8Array(new ArrayBuffer(spkiDer.length));
  copy.set(spkiDer);
  const root = parseAsn1(copy);
  if (root.tag !== TAG.SEQUENCE || !root.children || root.children.length < 2) {
    throw new Error("Invalid SubjectPublicKeyInfo ASN.1 structure");
  }
  const algSeq = root.children[0];
  const pubKeyBits = getBitStringBytes(root.children[1]).bytes;
  const algOid = decodeOid(algSeq.children![0].bytes);
  const fp = await computeFingerprint(copy, "SHA-256");

  if (algOid === OID.RSA_ENCRYPTION) {
    let keySizeBits: number | undefined;
    try {
      const rsaSeq = parseAsn1(pubKeyBits);
      const modulus = rsaSeq.children![0].bytes;
      let start = 0;
      while (start < modulus.length && modulus[start] === 0) start++;
      keySizeBits = (modulus.length - start) * 8;
    } catch {
      // ignore
    }
    return {
      algorithm: "RSA",
      algorithmOid: algOid,
      keySizeBits,
      spkiDer: copy,
      spkiPem: encodePem("PUBLIC KEY", copy),
      fingerprintSha256: fp,
      summary: keySizeBits ? `RSA ${keySizeBits}-bit` : "RSA",
    };
  }

  if (algOid === OID.EC_PUBLIC_KEY) {
    const curveOid = algSeq.children!.length > 1 ? decodeOid(algSeq.children![1].bytes) : "";
    const curve = CURVE_OID_NAMES[curveOid] ?? (curveOid || "Unknown");
    const keySizeBits =
      curveOid === OID.SECP256R1 || curveOid === OID.SECP256K1
        ? 256
        : curveOid === OID.SECP384R1
          ? 384
          : curveOid === OID.SECP521R1
            ? 521
            : undefined;
    return {
      algorithm: "ECDSA",
      algorithmOid: algOid,
      keySizeBits,
      curve,
      curveOid,
      spkiDer: copy,
      spkiPem: encodePem("PUBLIC KEY", copy),
      fingerprintSha256: fp,
      summary: `ECDSA ${curve}`,
    };
  }

  if (algOid === OID.ED25519) {
    return {
      algorithm: "Ed25519",
      algorithmOid: algOid,
      keySizeBits: 256,
      curve: "Ed25519",
      spkiDer: copy,
      spkiPem: encodePem("PUBLIC KEY", copy),
      fingerprintSha256: fp,
      summary: "Ed25519 (256-bit)",
    };
  }

  return {
    algorithm: "Unknown",
    algorithmOid: algOid,
    spkiDer: copy,
    spkiPem: encodePem("PUBLIC KEY", copy),
    fingerprintSha256: fp,
    summary: `OID ${algOid}`,
  };
}

// ============================================================================
// Private Key Parsing (PKCS#8, Encrypted PKCS#8, PKCS#1 RSA, SEC1 EC)
// ============================================================================

function wrapPkcs1RsaToPkcs8(pkcs1Der: Uint8Array): Uint8Array<ArrayBuffer> {
  const algId = derSequence(derOid(OID.RSA_ENCRYPTION), derNull());
  return derSequence(derInteger(0), algId, derOctetString(pkcs1Der));
}

function wrapSec1EcToPkcs8(sec1Der: Uint8Array): Uint8Array<ArrayBuffer> {
  const root = parseAsn1(sec1Der);
  if (root.tag !== TAG.SEQUENCE || !root.children || root.children.length < 2) {
    throw new Error("Invalid SEC1 ECPrivateKey structure");
  }
  let curveOid = "";
  const rebuiltChildren: Uint8Array[] = [];
  for (const child of root.children) {
    if (child.tagClass === 2 && child.tagNumber === 0 && child.children && child.children.length >= 1) {
      curveOid = decodeOid(child.children[0].bytes);
      // Omit [0] parameters inside inner ECPrivateKey when moving it to PKCS#8 AlgorithmIdentifier
      continue;
    }
    rebuiltChildren.push(child.raw);
  }
  if (!curveOid) {
    // Infer from private key octet length
    const privLen = root.children[1].bytes.length;
    if (privLen <= 32) curveOid = OID.SECP256R1;
    else if (privLen <= 48) curveOid = OID.SECP384R1;
    else curveOid = OID.SECP521R1;
  }
  const innerEcKey = derSequence(...rebuiltChildren);
  const algId = derSequence(derOid(OID.EC_PUBLIC_KEY), derOid(curveOid));
  return derSequence(derInteger(0), algId, derOctetString(innerEcKey));
}

export function extractPkcs1FromPkcs8(pkcs8Der: Uint8Array): Uint8Array<ArrayBuffer> {
  const root = parseAsn1(pkcs8Der);
  const algOid = decodeOid(root.children![1].children![0].bytes);
  if (algOid !== OID.RSA_ENCRYPTION) {
    throw new Error("Only RSA keys can be exported in PKCS#1 format");
  }
  return getOctetStringBytes(root.children![2]);
}

export function extractSec1FromPkcs8(pkcs8Der: Uint8Array): Uint8Array<ArrayBuffer> {
  const root = parseAsn1(pkcs8Der);
  const algSeq = root.children![1];
  const algOid = decodeOid(algSeq.children![0].bytes);
  if (algOid !== OID.EC_PUBLIC_KEY) {
    throw new Error("Only EC keys can be exported in SEC1 format");
  }
  const curveOid = decodeOid(algSeq.children![1].bytes);
  const innerBytes = getOctetStringBytes(root.children![2]);
  const inner = parseAsn1(innerBytes);
  const hasParams = inner.children!.some((c) => c.tagClass === 2 && c.tagNumber === 0);
  if (hasParams) return innerBytes;
  // Insert [0] curveOid right after privateKey OCTET STRING
  const children = inner.children!;
  const outChildren: Uint8Array[] = [children[0].raw, children[1].raw];
  outChildren.push(derTag0ExplicitOid(curveOid));
  for (let i = 2; i < children.length; i++) {
    outChildren.push(children[i].raw);
  }
  return derSequence(...outChildren);
}

function derTag0ExplicitOid(oid: string): Uint8Array<ArrayBuffer> {
  const inner = derOid(oid);
  return concatBytes(new Uint8Array([0xa0, inner.length]), inner);
}

async function decryptLegacyOpenSslPem(
  der: Uint8Array,
  dekInfo: string,
  password: string,
): Promise<{ plaintext: Uint8Array<ArrayBuffer>; info: string }> {
  const parts = dekInfo.split(",");
  if (parts.length !== 2) throw new Error(`Invalid DEK-Info header: ${dekInfo}`);
  const cipher = parts[0].trim().toUpperCase();
  const iv = hexToBytes(parts[1].trim());
  const salt8 = iv.subarray(0, 8);

  if (cipher === "DES-EDE3-CBC") {
    const key = await evpBytesToKeyMd5(password, salt8, 24);
    const plaintext = tripleDesCbcDecrypt(der, key, iv);
    return { plaintext, info: `OpenSSL Legacy PEM (${cipher})` };
  }

  let keyLen = 0;
  if (cipher === "AES-128-CBC") keyLen = 16;
  else if (cipher === "AES-192-CBC") keyLen = 24;
  else if (cipher === "AES-256-CBC") keyLen = 32;
  else throw new Error(`Unsupported legacy PEM cipher: ${cipher}`);

  const keyBytes = await evpBytesToKeyMd5(password, salt8, keyLen);
  const aesKey = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-CBC" }, false, ["decrypt"]);
  try {
    const dec = await crypto.subtle.decrypt(
      { name: "AES-CBC", iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(der),
    );
    return { plaintext: new Uint8Array(dec), info: `OpenSSL Legacy PEM (${cipher})` };
  } catch {
    throw new Error("Decryption failed: incorrect passphrase or corrupted PEM key");
  }
}

export function getWebCryptoImportAlgorithm(pkcs8Der: Uint8Array): {
  algorithm: KeyAlgorithmType;
  curveOid?: string;
  curveName?: "P-256" | "P-384" | "P-521";
  importAlg: RsaHashedImportParams | EcKeyImportParams | { name: "Ed25519" };
} {
  const root = parseAsn1(pkcs8Der);
  if (root.tag !== TAG.SEQUENCE || !root.children || root.children.length < 3) {
    throw new Error("Invalid PKCS#8 PrivateKeyInfo structure");
  }
  const algSeq = root.children[1];
  const algOid = decodeOid(algSeq.children![0].bytes);

  if (algOid === OID.RSA_ENCRYPTION) {
    return {
      algorithm: "RSA",
      importAlg: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    };
  }
  if (algOid === OID.EC_PUBLIC_KEY) {
    const curveOid = decodeOid(algSeq.children![1].bytes);
    const curveName =
      curveOid === OID.SECP256R1
        ? "P-256"
        : curveOid === OID.SECP384R1
          ? "P-384"
          : curveOid === OID.SECP521R1
            ? "P-521"
            : undefined;
    if (!curveName) {
      throw new Error(`Unsupported EC curve OID for Web Crypto: ${curveOid}`);
    }
    return {
      algorithm: "ECDSA",
      curveOid,
      curveName,
      importAlg: { name: "ECDSA", namedCurve: curveName },
    };
  }
  if (algOid === OID.ED25519) {
    return {
      algorithm: "Ed25519",
      importAlg: { name: "Ed25519" },
    };
  }
  throw new Error(`Unsupported private key algorithm OID: ${algOid}`);
}

export async function deriveSpkiFromPkcs8(pkcs8Der: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const info = getWebCryptoImportAlgorithm(pkcs8Der);
  const privKey = await crypto.subtle.importKey(
    "pkcs8",
    toArrayBuffer(pkcs8Der),
    info.importAlg,
    true,
    ["sign"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", privKey);
  const pubJwk: JsonWebKey = { ...jwk };
  delete pubJwk.d;
  delete pubJwk.p;
  delete pubJwk.q;
  delete pubJwk.dp;
  delete pubJwk.dq;
  delete pubJwk.qi;
  delete pubJwk.oth;
  pubJwk.key_ops = ["verify"];

  const pubKey = await crypto.subtle.importKey("jwk", pubJwk, info.importAlg, true, ["verify"]);
  const spki = await crypto.subtle.exportKey("spki", pubKey);
  return new Uint8Array(spki);
}

export async function parsePrivateKeyFromDer(
  der: Uint8Array,
  password?: string,
  hint?: "PKCS#8" | "ENCRYPTED" | "PKCS#1" | "SEC1",
): Promise<ParsedPrivateKey> {
  const root = parseAsn1(der);
  if (root.tag !== TAG.SEQUENCE || !root.children || root.children.length < 2) {
    throw new Error("Invalid ASN.1 private key structure");
  }

  let pkcs8Der: Uint8Array<ArrayBuffer>;
  let sourceFormat: ParsedPrivateKey["sourceFormat"] = "PKCS#8";
  let encrypted = false;
  let encryptionInfo: string | undefined;

  // Detect EncryptedPrivateKeyInfo: SEQUENCE { AlgorithmIdentifier (SEQUENCE), encryptedData (OCTET STRING) }
  const isEncryptedPkcs8 =
    hint === "ENCRYPTED" ||
    (root.children.length === 2 &&
      root.children[0].tag === TAG.SEQUENCE &&
      root.children[1].tag === TAG.OCTET_STRING);

  if (isEncryptedPkcs8) {
    if (password === undefined) {
      throw new PassphraseRequiredError("Private key is encrypted (PKCS#8 PBES2/PBE); passphrase required");
    }
    const encData = getOctetStringBytes(root.children[1]);
    const res = await decryptAlgorithmAndData(root.children[0], encData, password);
    pkcs8Der = res.plaintext;
    sourceFormat = "PKCS#8 (Encrypted)";
    encrypted = true;
    encryptionInfo = res.info;
  } else if (hint === "PKCS#1" || (root.children.length >= 9 && root.children[0].tag === TAG.INTEGER && root.children[1].tag === TAG.INTEGER)) {
    pkcs8Der = wrapPkcs1RsaToPkcs8(der);
    sourceFormat = "PKCS#1 (RSA)";
  } else if (hint === "SEC1" || (root.children[0].tag === TAG.INTEGER && root.children[1].tag === TAG.OCTET_STRING)) {
    pkcs8Der = wrapSec1EcToPkcs8(der);
    sourceFormat = "SEC1 (EC)";
  } else {
    pkcs8Der = new Uint8Array(new ArrayBuffer(der.length));
    pkcs8Der.set(der);
    sourceFormat = "PKCS#8";
  }

  const spkiDer = await deriveSpkiFromPkcs8(pkcs8Der);
  const publicKey = await parseSpkiPublicKey(spkiDer);
  const info = getWebCryptoImportAlgorithm(pkcs8Der);

  return {
    algorithm: info.algorithm,
    keySizeBits: publicKey.keySizeBits,
    curve: publicKey.curve,
    curveOid: info.curveOid,
    sourceFormat,
    encrypted,
    encryptionInfo,
    pkcs8Der,
    pkcs8Pem: encodePem("PRIVATE KEY", pkcs8Der),
    publicKey,
    summary: publicKey.summary,
  };
}

export async function parsePrivateKeyInput(
  input: string | Uint8Array,
  password?: string,
): Promise<ParsedPrivateKey> {
  if (input instanceof Uint8Array) {
    return parsePrivateKeyFromDer(input, password);
  }
  const blocks = parsePemBlocks(input);
  const keyBlock = blocks.find((b) => b.type.includes("PRIVATE KEY"));
  if (!keyBlock) {
    throw new Error("No PEM private key block found");
  }

  if (keyBlock.headers["DEK-Info"]) {
    if (password === undefined) {
      throw new PassphraseRequiredError(`Legacy encrypted PEM key (${keyBlock.headers["DEK-Info"]}); passphrase required`);
    }
    const { plaintext, info } = await decryptLegacyOpenSslPem(keyBlock.der, keyBlock.headers["DEK-Info"], password);
    const hint = keyBlock.type === "RSA PRIVATE KEY" ? "PKCS#1" : keyBlock.type === "EC PRIVATE KEY" ? "SEC1" : undefined;
    const parsed = await parsePrivateKeyFromDer(plaintext, undefined, hint);
    return {
      ...parsed,
      encrypted: true,
      encryptionInfo: info,
    };
  }

  const hint =
    keyBlock.type === "ENCRYPTED PRIVATE KEY"
      ? "ENCRYPTED"
      : keyBlock.type === "RSA PRIVATE KEY"
        ? "PKCS#1"
        : keyBlock.type === "EC PRIVATE KEY"
          ? "SEC1"
          : "PKCS#8";
  return parsePrivateKeyFromDer(keyBlock.der, password, hint);
}

// ============================================================================
// Key Generation
// ============================================================================

export async function generateKeyPair(preset: KeyPreset): Promise<ParsedPrivateKey> {
  let pair: CryptoKeyPair;
  if (preset.startsWith("RSA-")) {
    const modulusLength = parseInt(preset.split("-")[1], 10);
    pair = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
  } else if (preset === "EC-P256" || preset === "EC-P384") {
    const namedCurve = preset === "EC-P256" ? "P-256" : "P-384";
    pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve },
      true,
      ["sign", "verify"],
    );
  } else {
    pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  }

  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  return parsePrivateKeyFromDer(pkcs8, undefined, "PKCS#8");
}

// ============================================================================
// Signing & Verification (with ECDSA P1363 <-> ASN.1 DER conversion)
// ============================================================================

export function getSignatureAlgIdDer(keyAlg: KeyAlgorithmType, hashAlg: HashAlg): Uint8Array<ArrayBuffer> {
  if (keyAlg === "Ed25519") {
    // RFC 8410: Ed25519 AlgorithmIdentifier MUST omit parameters (no NULL!)
    return derSequence(derOid(OID.ED25519));
  }
  if (keyAlg === "RSA") {
    const oid =
      hashAlg === "SHA-384"
        ? OID.SHA384_WITH_RSA
        : hashAlg === "SHA-512"
          ? OID.SHA512_WITH_RSA
          : OID.SHA256_WITH_RSA;
    return derSequence(derOid(oid), derNull());
  }
  // ECDSA: RFC 5758 omits parameters
  const oid =
    hashAlg === "SHA-384"
      ? OID.ECDSA_WITH_SHA384
      : hashAlg === "SHA-512"
        ? OID.ECDSA_WITH_SHA512
        : OID.ECDSA_WITH_SHA256;
  return derSequence(derOid(oid));
}

function ecdsaP1363ToDer(rawSig: Uint8Array): Uint8Array<ArrayBuffer> {
  const half = rawSig.length / 2;
  const r = rawSig.subarray(0, half);
  const s = rawSig.subarray(half);
  return derSequence(derIntegerFromBytes(r), derIntegerFromBytes(s));
}

function ecdsaDerToP1363(derSig: Uint8Array, coordLen: number): Uint8Array<ArrayBuffer> {
  const seq = parseAsn1(derSig);
  if (seq.tag !== TAG.SEQUENCE || !seq.children || seq.children.length !== 2) {
    throw new Error("Invalid DER ECDSA signature");
  }
  const padCoord = (bytes: Uint8Array): Uint8Array => {
    let start = 0;
    while (start < bytes.length && bytes[start] === 0) start++;
    const trimmed = bytes.subarray(start);
    if (trimmed.length > coordLen) throw new Error("ECDSA coordinate exceeds curve size");
    const out = new Uint8Array(coordLen);
    out.set(trimmed, coordLen - trimmed.length);
    return out;
  };
  return concatBytes(padCoord(seq.children[0].bytes), padCoord(seq.children[1].bytes));
}

export async function signTbs(
  tbsBytes: Uint8Array,
  pkcs8Der: Uint8Array,
  hashAlg: HashAlg,
): Promise<{ signatureBytes: Uint8Array<ArrayBuffer>; sigAlgIdDer: Uint8Array<ArrayBuffer> }> {
  const info = getWebCryptoImportAlgorithm(pkcs8Der);
  const sigAlgIdDer = getSignatureAlgIdDer(info.algorithm, hashAlg);

  if (info.algorithm === "RSA") {
    const key = await crypto.subtle.importKey(
      "pkcs8",
      toArrayBuffer(pkcs8Der),
      { name: "RSASSA-PKCS1-v1_5", hash: hashAlg },
      false,
      ["sign"],
    );
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, toArrayBuffer(tbsBytes)));
    return { signatureBytes: sig, sigAlgIdDer };
  }

  if (info.algorithm === "ECDSA") {
    const key = await crypto.subtle.importKey(
      "pkcs8",
      toArrayBuffer(pkcs8Der),
      { name: "ECDSA", namedCurve: info.curveName! },
      false,
      ["sign"],
    );
    const rawSig = new Uint8Array(
      await crypto.subtle.sign({ name: "ECDSA", hash: hashAlg }, key, toArrayBuffer(tbsBytes)),
    );
    return { signatureBytes: ecdsaP1363ToDer(rawSig), sigAlgIdDer };
  }

  // Ed25519
  const key = await crypto.subtle.importKey("pkcs8", toArrayBuffer(pkcs8Der), "Ed25519", false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", key, toArrayBuffer(tbsBytes)));
  return { signatureBytes: sig, sigAlgIdDer };
}

export async function verifyTbsSignature(
  tbsBytes: Uint8Array,
  signatureBytes: Uint8Array,
  sigAlgOid: string,
  issuerSpkiDer: Uint8Array,
): Promise<boolean> {
  try {
    if (sigAlgOid === OID.ED25519) {
      const pub = await crypto.subtle.importKey("spki", toArrayBuffer(issuerSpkiDer), "Ed25519", false, ["verify"]);
      return await crypto.subtle.verify("Ed25519", pub, toArrayBuffer(signatureBytes), toArrayBuffer(tbsBytes));
    }

    const rsaHashMap: Record<string, "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512"> = {
      [OID.SHA1_WITH_RSA]: "SHA-1",
      [OID.SHA256_WITH_RSA]: "SHA-256",
      [OID.SHA384_WITH_RSA]: "SHA-384",
      [OID.SHA512_WITH_RSA]: "SHA-512",
    };
    if (rsaHashMap[sigAlgOid]) {
      const hash = rsaHashMap[sigAlgOid];
      const pub = await crypto.subtle.importKey(
        "spki",
        toArrayBuffer(issuerSpkiDer),
        { name: "RSASSA-PKCS1-v1_5", hash },
        false,
        ["verify"],
      );
      return await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        pub,
        toArrayBuffer(signatureBytes),
        toArrayBuffer(tbsBytes),
      );
    }

    const ecHashMap: Record<string, "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512"> = {
      [OID.ECDSA_WITH_SHA1]: "SHA-1",
      [OID.ECDSA_WITH_SHA256]: "SHA-256",
      [OID.ECDSA_WITH_SHA384]: "SHA-384",
      [OID.ECDSA_WITH_SHA512]: "SHA-512",
    };
    if (ecHashMap[sigAlgOid]) {
      const pubInfo = await parseSpkiPublicKey(issuerSpkiDer);
      const namedCurve =
        pubInfo.curveOid === OID.SECP256R1
          ? "P-256"
          : pubInfo.curveOid === OID.SECP384R1
            ? "P-384"
            : pubInfo.curveOid === OID.SECP521R1
              ? "P-521"
              : undefined;
      if (!namedCurve) return false;
      const coordLen = namedCurve === "P-256" ? 32 : namedCurve === "P-384" ? 48 : 66;
      const p1363 = ecdsaDerToP1363(signatureBytes, coordLen);
      const pub = await crypto.subtle.importKey(
        "spki",
        toArrayBuffer(issuerSpkiDer),
        { name: "ECDSA", namedCurve },
        false,
        ["verify"],
      );
      return await crypto.subtle.verify(
        { name: "ECDSA", hash: ecHashMap[sigAlgOid] },
        pub,
        toArrayBuffer(p1363),
        toArrayBuffer(tbsBytes),
      );
    }

    return false;
  } catch {
    return false;
  }
}

export async function computeSubjectKeyIdentifier(spkiDer: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  // RFC 5280 Section 4.2.1.2: SHA-1 of subjectPublicKey BIT STRING value (excluding unused-bits byte)
  const root = parseAsn1(spkiDer);
  const pubKeyBits = getBitStringBytes(root.children![1]).bytes;
  return new Uint8Array(await crypto.subtle.digest("SHA-1", toArrayBuffer(pubKeyBits)));
}

export function encodeKeyUsageBitString(usages: KeyUsageFlag[]): Uint8Array<ArrayBuffer> {
  // RFC 5280 KeyUsage bit positions:
  // 0: digitalSignature, 1: nonRepudiation, 2: keyEncipherment, 3: dataEncipherment,
  // 4: keyAgreement, 5: keyCertSign, 6: cRLSign, 7: encipherOnly, 8: decipherOnly
  const bitMap: Record<KeyUsageFlag, number> = {
    digitalSignature: 0,
    nonRepudiation: 1,
    keyEncipherment: 2,
    dataEncipherment: 3,
    keyAgreement: 4,
    keyCertSign: 5,
    cRLSign: 6,
    encipherOnly: 7,
    decipherOnly: 8,
  };
  let maxBit = -1;
  let mask = 0;
  for (const u of usages) {
    const pos = bitMap[u];
    if (pos !== undefined) {
      mask |= 1 << pos;
      if (pos > maxBit) maxBit = pos;
    }
  }
  if (maxBit < 0) {
    return derBitString(new Uint8Array([0]), 0);
  }
  const numBytes = maxBit >= 8 ? 2 : 1;
  const bytes = new Uint8Array(numBytes);
  for (let b = 0; b <= maxBit; b++) {
    if (mask & (1 << b)) {
      bytes[b >>> 3] |= 0x80 >>> (b & 7);
    }
  }
  const unusedBits = numBytes * 8 - (maxBit + 1);
  return derBitString(bytes, unusedBits);
}

export type KeyUsageFlag =
  | "digitalSignature"
  | "nonRepudiation"
  | "keyEncipherment"
  | "dataEncipherment"
  | "keyAgreement"
  | "keyCertSign"
  | "cRLSign"
  | "encipherOnly"
  | "decipherOnly";
