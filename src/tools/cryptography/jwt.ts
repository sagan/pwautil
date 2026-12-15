import {
  base64ToBytes,
  base64UrlToBytes,
  bytesToBase64,
  bytesToBase64Url,
  bytesToUtf8,
  decodeData,
  randomBytes,
  toArrayBuffer,
  utf8ToBytes,
  type TextDataFormat,
} from "./bytes";

export type JwtHmacAlg = "HS256" | "HS384" | "HS512";
export type JwtRsaAlg = "RS256" | "RS384" | "RS512";
export type JwtPssAlg = "PS256" | "PS384" | "PS512";
export type JwtEcAlg = "ES256" | "ES384" | "ES512";
export type JwtEdAlg = "EdDSA";
export type JwtAlgorithm = JwtHmacAlg | JwtRsaAlg | JwtPssAlg | JwtEcAlg | JwtEdAlg | "none";

export const JWT_ALGORITHMS: readonly JwtAlgorithm[] = [
  "HS256",
  "HS384",
  "HS512",
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
  "none",
] as const;

export type JwtAlgCategory = "hmac" | "rsa" | "pss" | "ec" | "eddsa" | "none";

export function getJwtAlgCategory(alg: string): JwtAlgCategory | null {
  switch (alg) {
    case "HS256":
    case "HS384":
    case "HS512":
      return "hmac";
    case "RS256":
    case "RS384":
    case "RS512":
      return "rsa";
    case "PS256":
    case "PS384":
    case "PS512":
      return "pss";
    case "ES256":
    case "ES384":
    case "ES512":
      return "ec";
    case "EdDSA":
      return "eddsa";
    case "none":
      return "none";
    default:
      return null;
  }
}

export function isSupportedJwtAlgorithm(alg: string): alg is JwtAlgorithm {
  return (JWT_ALGORITHMS as readonly string[]).includes(alg);
}

export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  headerJson: string;
  payloadJson: string;
  signature: string;
  signingInput: string;
  rawParts: [string, string, string];
  alg: string;
  typ: string;
  exp: number | null;
  iat: number | null;
  nbf: number | null;
  isExpired: boolean | null;
  isNotYetValid: boolean | null;
}

export const SAMPLE_JWT_SECRET = "pwautil-demo-secret-key";

export function createSampleHeader(alg: JwtAlgorithm = "HS256"): string {
  return JSON.stringify({ alg, typ: "JWT" }, null, 2);
}

export function createSamplePayload(): string {
  const now = Math.floor(Date.now() / 1000);
  return JSON.stringify(
    {
      sub: "user_12345",
      name: "PWAUtil User",
      role: "admin",
      iat: now,
      exp: now + 3600,
    },
    null,
    2,
  );
}

export function decodeJwt(token: string): DecodedJwt {
  const raw = token.trim().replace(/^Bearer\s+/i, "");
  const parts = raw.split(".");
  if (parts.length < 2 || parts.length > 3) {
    throw new Error("Invalid JWT format (expected header.payload.signature)");
  }

  let headerParsed: unknown;
  let payloadParsed: unknown;
  try {
    headerParsed = JSON.parse(bytesToUtf8(base64UrlToBytes(parts[0])));
  } catch (e) {
    throw new Error(`Invalid JWT header: ${e instanceof Error ? e.message : String(e)}`);
  }

  try {
    payloadParsed = JSON.parse(bytesToUtf8(base64UrlToBytes(parts[1])));
  } catch (e) {
    throw new Error(`Invalid JWT payload: ${e instanceof Error ? e.message : String(e)}`);
  }

  if (!headerParsed || typeof headerParsed !== "object" || Array.isArray(headerParsed)) {
    throw new Error("JWT header must be a JSON object");
  }
  if (!payloadParsed || typeof payloadParsed !== "object" || Array.isArray(payloadParsed)) {
    throw new Error("JWT payload must be a JSON object");
  }

  const header = headerParsed as Record<string, unknown>;
  const payload = payloadParsed as Record<string, unknown>;
  const signature = parts[2] ?? "";
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === "number" && Number.isFinite(payload.exp) ? payload.exp : null;
  const iat = typeof payload.iat === "number" && Number.isFinite(payload.iat) ? payload.iat : null;
  const nbf = typeof payload.nbf === "number" && Number.isFinite(payload.nbf) ? payload.nbf : null;

  return {
    header,
    payload,
    headerJson: JSON.stringify(header, null, 2),
    payloadJson: JSON.stringify(payload, null, 2),
    signature,
    signingInput: `${parts[0]}.${parts[1]}`,
    rawParts: [parts[0], parts[1], signature],
    alg: typeof header.alg === "string" ? header.alg : "",
    typ: typeof header.typ === "string" ? header.typ : "",
    exp,
    iat,
    nbf,
    isExpired: exp !== null ? exp < nowSec : null,
    isNotYetValid: nbf !== null ? nbf > nowSec : null,
  };
}

// ============================================================================
// Web Crypto Algorithm Mapping & Key Helpers
// ============================================================================

function getHashName(alg: JwtAlgorithm): "SHA-256" | "SHA-384" | "SHA-512" {
  if (alg.endsWith("384")) return "SHA-384";
  if (alg.endsWith("512")) return "SHA-512";
  return "SHA-256";
}

function getEcCurve(alg: JwtEcAlg): "P-256" | "P-384" | "P-521" {
  switch (alg) {
    case "ES256":
      return "P-256";
    case "ES384":
      return "P-384";
    case "ES512":
      return "P-521";
  }
}

function getPssSaltLength(alg: JwtPssAlg): number {
  switch (alg) {
    case "PS256":
      return 32;
    case "PS384":
      return 48;
    case "PS512":
      return 64;
  }
}

function getWebCryptoImportParams(
  alg: Exclude<JwtAlgorithm, "none">,
): AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams | HmacImportParams {
  const cat = getJwtAlgCategory(alg);
  switch (cat) {
    case "hmac":
      return { name: "HMAC", hash: { name: getHashName(alg) } };
    case "rsa":
      return { name: "RSASSA-PKCS1-v1_5", hash: { name: getHashName(alg) } };
    case "pss":
      return { name: "RSA-PSS", hash: { name: getHashName(alg) } };
    case "ec":
      return { name: "ECDSA", namedCurve: getEcCurve(alg as JwtEcAlg) };
    case "eddsa":
      return { name: "Ed25519" };
    default:
      throw new Error(`Unsupported algorithm: ${alg}`);
  }
}

function getWebCryptoSignParams(
  alg: Exclude<JwtAlgorithm, "none">,
): AlgorithmIdentifier | RsaPssParams | EcdsaParams {
  const cat = getJwtAlgCategory(alg);
  switch (cat) {
    case "hmac":
      return "HMAC";
    case "rsa":
      return "RSASSA-PKCS1-v1_5";
    case "pss":
      return { name: "RSA-PSS", saltLength: getPssSaltLength(alg as JwtPssAlg) };
    case "ec":
      return { name: "ECDSA", hash: { name: getHashName(alg) } };
    case "eddsa":
      return "Ed25519";
    default:
      throw new Error(`Unsupported algorithm: ${alg}`);
  }
}

function pemToDer(pem: string): { label: string; der: Uint8Array<ArrayBuffer> } {
  const trimmed = pem.trim();
  const match = trimmed.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/);
  if (!match) {
    throw new Error("Invalid PEM format (expected -----BEGIN ...----- block)");
  }
  const label = match[1].trim();
  const body = match[2].replace(/\s+/g, "");
  return { label, der: base64ToBytes(body) };
}

function derToPem(der: Uint8Array, label: string): string {
  const b64 = bytesToBase64(der);
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 64) {
    lines.push(b64.slice(i, i + 64));
  }
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
}

function encodeAsn1Length(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  const bytes: number[] = [];
  let rem = len;
  while (rem > 0) {
    bytes.unshift(rem & 0xff);
    rem >>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function wrapAsn1(tag: number, content: Uint8Array): Uint8Array<ArrayBuffer> {
  const lenBytes = encodeAsn1Length(content.length);
  const out = new Uint8Array(new ArrayBuffer(1 + lenBytes.length + content.length));
  out[0] = tag;
  out.set(lenBytes, 1);
  out.set(content, 1 + lenBytes.length);
  return out;
}

/**
 * Wrap a PKCS#1 RSAPrivateKey DER into a PKCS#8 PrivateKeyInfo DER so Web Crypto can import it.
 */
function wrapRsaPkcs1ToPkcs8(pkcs1Der: Uint8Array): Uint8Array<ArrayBuffer> {
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const rsaAlgId = new Uint8Array([
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
  ]);
  const privateKeyOctet = wrapAsn1(0x04, pkcs1Der);
  const body = new Uint8Array(version.length + rsaAlgId.length + privateKeyOctet.length);
  body.set(version, 0);
  body.set(rsaAlgId, version.length);
  body.set(privateKeyOctet, version.length + rsaAlgId.length);
  return wrapAsn1(0x30, body);
}

async function importHmacKey(
  secret: string,
  format: TextDataFormat,
  alg: JwtHmacAlg,
  usage: "sign" | "verify",
): Promise<CryptoKey> {
  const keyBytes = decodeData(secret, format);
  if (keyBytes.length === 0) {
    throw new Error("Secret key cannot be empty");
  }
  return crypto.subtle.importKey("raw", toArrayBuffer(keyBytes), getWebCryptoImportParams(alg), false, [usage]);
}

async function importAsymmetricKey(
  keyInput: string,
  alg: Exclude<JwtAlgorithm, JwtHmacAlg | "none">,
  usage: "sign" | "verify",
): Promise<CryptoKey> {
  const trimmed = keyInput.trim();
  if (!trimmed) {
    throw new Error(usage === "sign" ? "Private key cannot be empty" : "Public key cannot be empty");
  }
  const importParams = getWebCryptoImportParams(alg);

  if (trimmed.startsWith("{")) {
    let jwk: JsonWebKey;
    try {
      jwk = JSON.parse(trimmed) as JsonWebKey;
    } catch {
      throw new Error("Invalid JWK JSON");
    }
    // Strip key_ops/ext that might conflict with single-usage import
    const cleaned: JsonWebKey = { ...jwk };
    delete cleaned.key_ops;
    return crypto.subtle.importKey("jwk", cleaned, importParams, false, [usage]);
  }

  const { label, der } = pemToDer(trimmed);
  if (usage === "sign") {
    let pkcs8 = der;
    if (label === "RSA PRIVATE KEY") {
      pkcs8 = wrapRsaPkcs1ToPkcs8(der);
    } else if (label !== "PRIVATE KEY") {
      throw new Error(`Expected PKCS#8 PRIVATE KEY (or JWK), got "${label}"`);
    }
    return crypto.subtle.importKey("pkcs8", toArrayBuffer(pkcs8), importParams, false, ["sign"]);
  } else {
    if (label !== "PUBLIC KEY") {
      throw new Error(`Expected SPKI PUBLIC KEY (or JWK), got "${label}"`);
    }
    return crypto.subtle.importKey("spki", toArrayBuffer(der), importParams, false, ["verify"]);
  }
}

export async function encodeJwt(options: {
  headerJson: string;
  payloadJson: string;
  algorithm: JwtAlgorithm;
  secretOrPrivateKey: string;
  secretFormat?: TextDataFormat;
}): Promise<string> {
  let headerObj: unknown;
  let payloadObj: unknown;
  try {
    headerObj = JSON.parse(options.headerJson);
  } catch (e) {
    throw new Error(`Invalid Header JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    payloadObj = JSON.parse(options.payloadJson);
  } catch (e) {
    throw new Error(`Invalid Payload JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!headerObj || typeof headerObj !== "object" || Array.isArray(headerObj)) {
    throw new Error("Header must be a JSON object");
  }
  if (!payloadObj || typeof payloadObj !== "object" || Array.isArray(payloadObj)) {
    throw new Error("Payload must be a JSON object");
  }

  const headerPart = bytesToBase64Url(utf8ToBytes(JSON.stringify(headerObj)));
  const payloadPart = bytesToBase64Url(utf8ToBytes(JSON.stringify(payloadObj)));
  const signingInput = `${headerPart}.${payloadPart}`;

  if (options.algorithm === "none") {
    return `${signingInput}.`;
  }

  const cat = getJwtAlgCategory(options.algorithm);
  const key =
    cat === "hmac"
      ? await importHmacKey(
          options.secretOrPrivateKey,
          options.secretFormat ?? "text",
          options.algorithm as JwtHmacAlg,
          "sign",
        )
      : await importAsymmetricKey(
          options.secretOrPrivateKey,
          options.algorithm as Exclude<JwtAlgorithm, JwtHmacAlg | "none">,
          "sign",
        );

  const signatureBuffer = await crypto.subtle.sign(
    getWebCryptoSignParams(options.algorithm),
    key,
    toArrayBuffer(utf8ToBytes(signingInput)),
  );
  const sigPart = bytesToBase64Url(new Uint8Array(signatureBuffer));
  return `${signingInput}.${sigPart}`;
}

export async function verifyJwtSignature(options: {
  token: string;
  secretOrPublicKey: string;
  secretFormat?: TextDataFormat;
}): Promise<{ valid: boolean; alg: string; unsigned?: boolean }> {
  const decoded = decodeJwt(options.token);
  const alg = decoded.alg;
  if (!alg) {
    throw new Error("JWT header is missing the 'alg' field");
  }
  if (alg === "none") {
    return { valid: decoded.signature === "", alg, unsigned: true };
  }
  if (!isSupportedJwtAlgorithm(alg) || alg === "none") {
    throw new Error(`Unsupported JWT algorithm: ${alg}`);
  }
  if (!decoded.signature) {
    return { valid: false, alg };
  }

  const sigBytes = base64UrlToBytes(decoded.signature);
  const cat = getJwtAlgCategory(alg);
  const key =
    cat === "hmac"
      ? await importHmacKey(options.secretOrPublicKey, options.secretFormat ?? "text", alg as JwtHmacAlg, "verify")
      : await importAsymmetricKey(
          options.secretOrPublicKey,
          alg as Exclude<JwtAlgorithm, JwtHmacAlg | "none">,
          "verify",
        );

  const valid = await crypto.subtle.verify(
    getWebCryptoSignParams(alg),
    key,
    toArrayBuffer(sigBytes),
    toArrayBuffer(utf8ToBytes(decoded.signingInput)),
  );
  return { valid, alg };
}

export async function generateJwtKeyPair(
  alg: Exclude<JwtAlgorithm, JwtHmacAlg | "none">,
): Promise<{ privateKeyPem: string; publicKeyPem: string }> {
  const cat = getJwtAlgCategory(alg);
  let keyGenParams: RsaHashedKeyGenParams | EcKeyGenParams | AlgorithmIdentifier;
  switch (cat) {
    case "rsa":
      keyGenParams = {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: { name: getHashName(alg) },
      };
      break;
    case "pss":
      keyGenParams = {
        name: "RSA-PSS",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: { name: getHashName(alg) },
      };
      break;
    case "ec":
      keyGenParams = {
        name: "ECDSA",
        namedCurve: getEcCurve(alg as JwtEcAlg),
      };
      break;
    case "eddsa":
      keyGenParams = { name: "Ed25519" };
      break;
    default:
      throw new Error(`Cannot generate asymmetric keypair for ${alg}`);
  }

  const pair = (await crypto.subtle.generateKey(keyGenParams, true, ["sign", "verify"])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  return {
    privateKeyPem: derToPem(pkcs8, "PRIVATE KEY"),
    publicKeyPem: derToPem(spki, "PUBLIC KEY"),
  };
}

export function generateRandomHmacSecret(byteLength = 32): string {
  return bytesToBase64Url(randomBytes(byteLength));
}
