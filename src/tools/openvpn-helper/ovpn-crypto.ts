/**
 * OpenVPN PKI & cryptographic helpers (100% local in browser via Web Crypto + ASN.1).
 * Reuses the X.509 / PKCS#8 engine from src/tools/certificates.
 */
import {
  derBitString,
  derInteger,
  derIntegerFromBytes,
  derSequence,
  derTime,
  encodePem,
  hexToBytes,
} from "../certificates/asn1";
import {
  generateKeyPair,
  parsePrivateKeyInput,
  signTbs,
  type KeyPreset,
} from "../certificates/keys";
import {
  generateCsr,
  generateSelfSignedCertificate,
  parseCertificatePem,
  signCsrWithCa,
  type SanEntry,
} from "../certificates/x509";

export type OvpnKeyPreset = "EC-P256" | "EC-P384" | "RSA-2048" | "RSA-4096";

export interface OpenVpnPkiBundle {
  caCertPem: string;
  caKeyPem: string;
  serverCertPem: string;
  serverKeyPem: string;
  tlsStaticKey: string;
  dhPem: string;
  keyPreset: OvpnKeyPreset;
  caCn: string;
  serverCn: string;
}

export interface CertSummary {
  cn: string;
  subject: string;
  issuer: string;
  notAfter: string;
  algorithm: string;
  isCA: boolean;
  expired: boolean;
}

/**
 * RFC 7919 Section A.1 - 2048-bit Finite Field Diffie-Hellman Ephemeral (ffdhe2048) prime.
 * Recommended by OpenVPN when DH parameters are required (e.g., RSA keys on OpenVPN 2.4).
 */
const RFC7919_FFDHE2048_PRIME_HEX =
  "FFFFFFFFFFFFFFFFADF85458A2BB4A9AAFDC5620273D3CF1" +
  "D8B9C583CE2D3695A9E13641146433FBCC939DCE249B3EF9" +
  "7D2FE363630C75D8F681B202AEC4617AD3DF1ED5D5FD6561" +
  "2433F51F5F066ED0856365553DED1AF3B557135E7F57C935" +
  "984F0C70E0E68B77E2A689DAF3EFE8721DF158A136ADE735" +
  "30ACCA4F483A797ABC0AB182B324FB61D108A94BB2C8E3FB" +
  "B96ADAB760D7F4681D4F42A3DE394DF4AE56EDE76372BB19" +
  "0B07A7C8EE0A6D709E02FCE1CDF7E2ECC03404CD28342F61" +
  "9172FE9CE98583FF8E4F1232EEF28183C3FE3B1B4C6FAD73" +
  "3BB5FCBC2EC22005C58EF1837D1683B2C6F34A26C1B2EFFA" +
  "886B423861285C97FFFFFFFFFFFFFFFF";

let cachedFfdhe2048Pem: string | null = null;

export function getFfdhe2048DhPem(): string {
  if (!cachedFfdhe2048Pem) {
    const pBytes = hexToBytes(RFC7919_FFDHE2048_PRIME_HEX);
    const dhDer = derSequence(derIntegerFromBytes(pBytes), derInteger(2));
    cachedFfdhe2048Pem = encodePem("DH PARAMETERS", dhDer);
  }
  return cachedFfdhe2048Pem;
}

/**
 * Generate a genuine 2048-bit OpenVPN Static key V1 for tls-crypt / tls-auth.
 */
export function generateOpenVpnStaticKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(256));
  const lines: string[] = [
    "#",
    "# 2048 bit OpenVPN static key",
    "#",
    "-----BEGIN OpenVPN Static key V1-----",
  ];
  for (let i = 0; i < 256; i += 16) {
    let hex = "";
    for (let j = 0; j < 16; j++) {
      hex += bytes[i + j].toString(16).padStart(2, "0");
    }
    lines.push(hex);
  }
  lines.push("-----END OpenVPN Static key V1-----");
  return lines.join("\n");
}

/**
 * Generate a full OpenVPN PKI bundle: Root CA + Server Cert/Key + Static TLS key.
 */
export async function generateOpenVpnPki(options?: {
  caCn?: string;
  serverCn?: string;
  keyPreset?: OvpnKeyPreset;
  validityDays?: number;
  serverSanHost?: string;
}): Promise<OpenVpnPkiBundle> {
  const caCn = options?.caCn?.trim() || "OpenVPN-CA";
  const serverCn = options?.serverCn?.trim() || "openvpn-server";
  const keyPreset: OvpnKeyPreset = options?.keyPreset ?? "EC-P256";
  const validityDays = options?.validityDays ?? 3650;

  const { cert: caCert, privateKey: caPrivateKey } = await generateSelfSignedCertificate({
    subject: { CN: caCn, O: "OpenVPN" },
    keyPreset: keyPreset as KeyPreset,
    hashAlg: "SHA-256",
    validityDays,
    isCA: true,
    pathLen: 0,
    keyUsage: ["keyCertSign", "cRLSign"],
    extKeyUsage: [],
    san: [],
  });

  const san: SanEntry[] = [];
  const host = options?.serverSanHost?.trim();
  if (host) {
    const isIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(":");
    san.push({ type: isIp ? "IP" : "DNS", value: host });
  } else {
    san.push({ type: "DNS", value: serverCn });
  }

  const { csr: serverCsr, privateKey: serverPrivateKey } = await generateCsr({
    subject: { CN: serverCn, O: "OpenVPN" },
    keyPreset: keyPreset as KeyPreset,
    hashAlg: "SHA-256",
    san,
  });

  const serverKeyUsage = keyPreset.startsWith("RSA")
    ? (["digitalSignature", "keyEncipherment"] as const)
    : (["digitalSignature"] as const);

  const { cert: serverCert } = await signCsrWithCa({
    csr: serverCsr,
    caCert,
    caPrivateKey,
    hashAlg: "SHA-256",
    validityDays,
    isCA: false,
    keyUsage: [...serverKeyUsage],
    extKeyUsage: ["serverAuth"],
    san,
  });

  return {
    caCertPem: caCert.pem,
    caKeyPem: caPrivateKey.pkcs8Pem,
    serverCertPem: serverCert.pem,
    serverKeyPem: serverPrivateKey.pkcs8Pem,
    tlsStaticKey: generateOpenVpnStaticKey(),
    dhPem: getFfdhe2048DhPem(),
    keyPreset,
    caCn,
    serverCn,
  };
}

/**
 * Generate a client keypair + CSR and sign it using the CA certificate and CA private key.
 */
export async function generateOpenVpnClientCert(options: {
  clientCn: string;
  caCertPem: string;
  caKeyPem: string;
  caKeyPassword?: string;
  keyPreset?: OvpnKeyPreset;
  validityDays?: number;
}): Promise<{ clientCertPem: string; clientKeyPem: string }> {
  const clientCn = options.clientCn.trim();
  if (!clientCn) {
    throw new Error("Client Common Name (CN) is required");
  }
  const caCerts = await parseCertificatePem(options.caCertPem);
  if (caCerts.length === 0) {
    throw new Error("Invalid CA certificate PEM");
  }
  const caCert = caCerts[0];
  const caPrivateKey = await parsePrivateKeyInput(options.caKeyPem, options.caKeyPassword);

  // Match CA key family by default if not explicitly specified
  let preset: OvpnKeyPreset = options.keyPreset ?? "EC-P256";
  if (!options.keyPreset) {
    if (caCert.publicKey.algorithm === "RSA") {
      preset = (caCert.publicKey.keySizeBits ?? 2048) >= 4096 ? "RSA-4096" : "RSA-2048";
    } else if (caCert.publicKey.curve === "P-384") {
      preset = "EC-P384";
    } else {
      preset = "EC-P256";
    }
  }

  const validityDays = options.validityDays ?? 1825;

  const { csr, privateKey: clientPrivateKey } = await generateCsr({
    subject: { CN: clientCn, O: "OpenVPN" },
    keyPreset: preset as KeyPreset,
    hashAlg: "SHA-256",
  });

  const { cert: clientCert } = await signCsrWithCa({
    csr,
    caCert,
    caPrivateKey,
    hashAlg: "SHA-256",
    validityDays,
    isCA: false,
    keyUsage: ["digitalSignature"],
    extKeyUsage: ["clientAuth"],
    san: [],
  });

  return {
    clientCertPem: clientCert.pem,
    clientKeyPem: clientPrivateKey.pkcs8Pem,
  };
}

/**
 * Parse a PEM certificate and return a concise summary for UI display.
 */
export async function inspectCertPem(pem: string): Promise<CertSummary | null> {
  if (!pem || !pem.includes("BEGIN CERTIFICATE")) return null;
  try {
    const certs = await parseCertificatePem(pem);
    if (certs.length === 0) return null;
    const c = certs[0];
    const cnEntry = c.subject.find((e) => e.shortName === "CN");
    return {
      cn: cnEntry?.value ?? c.subjectString,
      subject: c.subjectString,
      issuer: c.issuerString,
      notAfter: c.notAfter.toISOString().slice(0, 10),
      algorithm: c.publicKey.summary,
      isCA: Boolean(c.basicConstraints?.isCA),
      expired: c.notAfter.getTime() < Date.now(),
    };
  } catch {
    return null;
  }
}

/**
 * Generate a standalone self-signed CA certificate + private key.
 */
export async function generateStandaloneCa(options?: {
  cn?: string;
  keyPreset?: OvpnKeyPreset;
  validityDays?: number;
}): Promise<{ caCertPem: string; caKeyPem: string }> {
  const { cert, privateKey } = await generateSelfSignedCertificate({
    subject: { CN: options?.cn?.trim() || "OpenVPN-CA", O: "OpenVPN" },
    keyPreset: (options?.keyPreset ?? "EC-P256") as KeyPreset,
    hashAlg: "SHA-256",
    validityDays: options?.validityDays ?? 3650,
    isCA: true,
    pathLen: 0,
    keyUsage: ["keyCertSign", "cRLSign"],
    extKeyUsage: [],
    san: [],
  });
  return { caCertPem: cert.pem, caKeyPem: privateKey.pkcs8Pem };
}

/**
 * Generate a standalone PKCS#8 private key PEM.
 */
export async function generateStandaloneKeyPem(
  keyPreset: OvpnKeyPreset = "EC-P256",
): Promise<string> {
  const kp = await generateKeyPair(keyPreset as KeyPreset);
  return kp.pkcs8Pem;
}

/**
 * Generate a certificate + matching private key for server or client.
 * Signs with CA if matching caCertPem + caKeyPem are provided; otherwise self-signs.
 */
export async function generateStandaloneCertAndKey(options: {
  role: "server" | "client";
  cn?: string;
  keyPreset?: OvpnKeyPreset;
  validityDays?: number;
  caCertPem?: string;
  caKeyPem?: string;
}): Promise<{ certPem: string; keyPem: string; signedByCa: boolean }> {
  const keyPreset: OvpnKeyPreset = options.keyPreset ?? "EC-P256";
  const cn = options.cn?.trim() || (options.role === "server" ? "openvpn-server" : "openvpn-client");
  const validityDays = options.validityDays ?? 1825;
  const eku = options.role === "server" ? (["serverAuth"] as const) : (["clientAuth"] as const);
  const keyUsage =
    options.role === "server" && keyPreset.startsWith("RSA")
      ? (["digitalSignature", "keyEncipherment"] as const)
      : (["digitalSignature"] as const);

  if (options.caCertPem?.trim() && options.caKeyPem?.trim()) {
    try {
      const caCerts = await parseCertificatePem(options.caCertPem);
      const caPriv = await parsePrivateKeyInput(options.caKeyPem);
      if (
        caCerts.length > 0 &&
        caCerts[0].publicKey.fingerprintSha256 === caPriv.publicKey.fingerprintSha256
      ) {
        const { csr, privateKey } = await generateCsr({
          subject: { CN: cn, O: "OpenVPN" },
          keyPreset: keyPreset as KeyPreset,
          hashAlg: "SHA-256",
        });
        const { cert } = await signCsrWithCa({
          csr,
          caCert: caCerts[0],
          caPrivateKey: caPriv,
          hashAlg: "SHA-256",
          validityDays,
          isCA: false,
          keyUsage: [...keyUsage],
          extKeyUsage: [...eku],
          san: [],
        });
        return { certPem: cert.pem, keyPem: privateKey.pkcs8Pem, signedByCa: true };
      }
    } catch {
      // Fall through to self-signed if CA cert/key cannot be paired
    }
  }

  const { cert, privateKey } = await generateSelfSignedCertificate({
    subject: { CN: cn, O: "OpenVPN" },
    keyPreset: keyPreset as KeyPreset,
    hashAlg: "SHA-256",
    validityDays,
    isCA: false,
    keyUsage: [...keyUsage],
    extKeyUsage: [...eku],
    san: [],
  });
  return { certPem: cert.pem, keyPem: privateKey.pkcs8Pem, signedByCa: false };
}

/**
 * Generate a valid empty RFC 5280 X.509 v2 CRL PEM signed by the given CA.
 */
export async function generateEmptyCrlPem(options: {
  caCertPem: string;
  caKeyPem: string;
  validityDays?: number;
}): Promise<string> {
  const caCerts = await parseCertificatePem(options.caCertPem);
  if (caCerts.length === 0) {
    throw new Error("Invalid CA certificate PEM");
  }
  const caCert = caCerts[0];
  const caPriv = await parsePrivateKeyInput(options.caKeyPem);
  const { sigAlgIdDer } = await signTbs(new Uint8Array(0), caPriv.pkcs8Der, "SHA-256");

  const now = new Date();
  const thisUpdate = new Date(now.getTime() - 60 * 1000);
  const nextUpdate = new Date(now.getTime() + (options.validityDays ?? 365) * 86400 * 1000);

  // TBSCertList ::= SEQUENCE { version INTEGER (1), signature AlgorithmIdentifier, issuer Name, thisUpdate Time, nextUpdate Time }
  const tbsCertList = derSequence(
    derInteger(1), // v2 CRL
    sigAlgIdDer,
    caCert.subjectRawDer,
    derTime(thisUpdate),
    derTime(nextUpdate),
  );
  const { signatureBytes } = await signTbs(tbsCertList, caPriv.pkcs8Der, "SHA-256");
  const crlDer = derSequence(tbsCertList, sigAlgIdDer, derBitString(signatureBytes, 0));
  return encodePem("X509 CRL", crlDer);
}

