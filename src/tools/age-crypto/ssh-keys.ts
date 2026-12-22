/**
 * SSH key parsing (ssh-ed25519 & ssh-rsa) and age-compatible SSH Recipient / Identity
 * implementations (100% compatible with filippo.io/age/agessh).
 */
import { Stanza, type Identity, type Recipient } from "age-encryption";
import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { cbc, ctr, gcm } from "@noble/ciphers/aes.js";
import { base64, base64nopad, base64urlnopad } from "@scure/base";
import { bcryptPbkdf } from "./bcrypt-pbkdf";

const ED25519_LABEL = new TextEncoder().encode("age-encryption.org/v1/ssh-ed25519");
const RSA_LABEL = new TextEncoder().encode("age-encryption.org/v1/ssh-rsa");
const ZERO_NONCE = new Uint8Array(12);
const OPENSSH_MAGIC = "openssh-key-v1\0";

export class SshPassphraseRequiredError extends Error {
  constructor(message = "SSH private key is encrypted and requires a passphrase") {
    super(message);
    this.name = "SshPassphraseRequiredError";
  }
}

// ============================================================================
// Binary / SSH Wire Format Helpers
// ============================================================================

class SshReader {
  offset = 0;
  constructor(private readonly data: Uint8Array) {}

  get remaining(): number {
    return this.data.length - this.offset;
  }

  readUint32(): number {
    if (this.remaining < 4) throw new Error("Unexpected end of SSH key data");
    const v =
      ((this.data[this.offset] << 24) |
        (this.data[this.offset + 1] << 16) |
        (this.data[this.offset + 2] << 8) |
        this.data[this.offset + 3]) >>>
      0;
    this.offset += 4;
    return v;
  }

  readBytes(len: number): Uint8Array {
    if (len < 0 || this.remaining < len) throw new Error("Unexpected end of SSH key data");
    const out = this.data.slice(this.offset, this.offset + len);
    this.offset += len;
    return out;
  }

  readStringBytes(): Uint8Array {
    const len = this.readUint32();
    return this.readBytes(len);
  }

  readString(): string {
    return new TextDecoder().decode(this.readStringBytes());
  }

  readMpint(): Uint8Array {
    const raw = this.readStringBytes();
    // Strip leading zero sign byte(s) for positive big integers
    let start = 0;
    while (start < raw.length - 1 && raw[start] === 0) {
      start++;
    }
    return raw.slice(start);
  }
}

function writeSshString(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + data.length);
  const len = data.length;
  out[0] = (len >>> 24) & 0xff;
  out[1] = (len >>> 16) & 0xff;
  out[2] = (len >>> 8) & 0xff;
  out[3] = len & 0xff;
  out.set(data, 4);
  return out;
}

function writeSshMpint(unsignedBigEndian: Uint8Array): Uint8Array {
  let start = 0;
  while (start < unsignedBigEndian.length && unsignedBigEndian[start] === 0) {
    start++;
  }
  const trimmed = unsignedBigEndian.slice(start);
  if (trimmed.length === 0) {
    return writeSshString(new Uint8Array(0));
  }
  if (trimmed[0] & 0x80) {
    const padded = new Uint8Array(trimmed.length + 1);
    padded[0] = 0;
    padded.set(trimmed, 1);
    return writeSshString(padded);
  }
  return writeSshString(trimmed);
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const a of arrays) {
    out.set(a, pos);
    pos += a.length;
  }
  return out;
}

function sshFingerprint(sshPubBlob: Uint8Array): string {
  return base64nopad.encode(sha256(sshPubBlob).slice(0, 4));
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let v = 0n;
  for (let i = 0; i < bytes.length; i++) {
    v = (v << 8n) | BigInt(bytes[i]);
  }
  return v;
}

function bigIntToBytes(v: bigint, minLen = 0): Uint8Array {
  if (v < 0n) throw new Error("Negative BigInt");
  const hex = v.toString(16);
  const paddedHex = hex.length % 2 === 0 ? hex : "0" + hex;
  const raw = new Uint8Array(paddedHex.length / 2);
  for (let i = 0; i < raw.length; i++) {
    raw[i] = parseInt(paddedHex.slice(i * 2, i * 2 + 2), 16);
  }
  if (raw.length >= minLen) return raw;
  const out = new Uint8Array(minLen);
  out.set(raw, minLen - raw.length);
  return out;
}

function bitLength(unsignedBigEndian: Uint8Array): number {
  let i = 0;
  while (i < unsignedBigEndian.length && unsignedBigEndian[i] === 0) i++;
  if (i === unsignedBigEndian.length) return 0;
  const top = unsignedBigEndian[i];
  const topBits = 32 - Math.clz32(top);
  return (unsignedBigEndian.length - i - 1) * 8 + topBits;
}

function encodeSshEd25519PubBlob(pub32: Uint8Array): Uint8Array {
  return concatBytes(writeSshString(new TextEncoder().encode("ssh-ed25519")), writeSshString(pub32));
}

function encodeSshRsaPubBlob(e: Uint8Array, n: Uint8Array): Uint8Array {
  return concatBytes(
    writeSshString(new TextEncoder().encode("ssh-rsa")),
    writeSshMpint(e),
    writeSshMpint(n),
  );
}

// ============================================================================
// Parsed SSH Key Types
// ============================================================================

export type ParsedSshPublicKey =
  | {
      type: "ssh-ed25519";
      pubKey: Uint8Array; // 32 bytes
      blob: Uint8Array;
      tag: string;
      comment: string;
      authorizedKey: string;
    }
  | {
      type: "ssh-rsa";
      e: Uint8Array;
      n: Uint8Array;
      bits: number;
      blob: Uint8Array;
      tag: string;
      comment: string;
      authorizedKey: string;
    };

export type ParsedSshPrivateKey =
  | {
      type: "ssh-ed25519";
      seed: Uint8Array; // 32 bytes
      pubKey: Uint8Array; // 32 bytes
      blob: Uint8Array;
      tag: string;
      comment: string;
      authorizedKey: string;
    }
  | {
      type: "ssh-rsa";
      n: Uint8Array;
      e: Uint8Array;
      d: Uint8Array;
      p: Uint8Array;
      q: Uint8Array;
      dp: Uint8Array;
      dq: Uint8Array;
      qi: Uint8Array;
      bits: number;
      blob: Uint8Array;
      tag: string;
      comment: string;
      authorizedKey: string;
    };

// ============================================================================
// SSH Public Key Parser
// ============================================================================

export function parseSshPublicKey(line: string): ParsedSshPublicKey {
  const trimmed = line.trim();
  const parts = trimmed.split(/\s+/);
  if (parts.length < 2) {
    throw new Error("Invalid SSH public key format");
  }
  const [keyType, b64, ...commentParts] = parts;
  const comment = commentParts.join(" ");

  if (keyType !== "ssh-ed25519" && keyType !== "ssh-rsa") {
    throw new Error(`Unsupported SSH key type: ${keyType} (only ssh-ed25519 and ssh-rsa are supported by age)`);
  }

  let blob: Uint8Array;
  try {
    blob = base64.decode(b64);
  } catch {
    throw new Error("Invalid Base64 in SSH public key");
  }

  const reader = new SshReader(blob);
  const innerType = reader.readString();
  if (innerType !== keyType) {
    throw new Error(`SSH key type mismatch: header "${keyType}" vs blob "${innerType}"`);
  }

  if (keyType === "ssh-ed25519") {
    const pubKey = reader.readStringBytes();
    if (pubKey.length !== 32) {
      throw new Error(`Invalid ssh-ed25519 public key length: ${pubKey.length}`);
    }
    const canonicalBlob = encodeSshEd25519PubBlob(pubKey);
    const authorizedKey = `ssh-ed25519 ${base64.encode(canonicalBlob)}${comment ? " " + comment : ""}`;
    return {
      type: "ssh-ed25519",
      pubKey,
      blob: canonicalBlob,
      tag: sshFingerprint(canonicalBlob),
      comment,
      authorizedKey,
    };
  } else {
    const e = reader.readMpint();
    const n = reader.readMpint();
    const bits = bitLength(n);
    if (bits < 2048) {
      throw new Error(`RSA key size (${bits} bits) is too small; age requires at least 2048 bits`);
    }
    const canonicalBlob = encodeSshRsaPubBlob(e, n);
    const authorizedKey = `ssh-rsa ${base64.encode(canonicalBlob)}${comment ? " " + comment : ""}`;
    return {
      type: "ssh-rsa",
      e,
      n,
      bits,
      blob: canonicalBlob,
      tag: sshFingerprint(canonicalBlob),
      comment,
      authorizedKey,
    };
  }
}

// ============================================================================
// ASN.1 DER Parser (for legacy PKCS#1 / PKCS#8 PEM private keys)
// ============================================================================

interface DerNode {
  tag: number;
  bytes: Uint8Array;
  children?: DerNode[];
}

function parseDer(data: Uint8Array, offset = 0): { node: DerNode; next: number } {
  if (offset >= data.length) throw new Error("Invalid ASN.1 DER");
  const tag = data[offset++];
  if (offset >= data.length) throw new Error("Invalid ASN.1 DER length");
  let len = data[offset++];
  if (len & 0x80) {
    const numBytes = len & 0x7f;
    if (numBytes === 0 || numBytes > 4 || offset + numBytes > data.length) {
      throw new Error("Unsupported ASN.1 DER length");
    }
    len = 0;
    for (let i = 0; i < numBytes; i++) {
      len = (len << 8) | data[offset++];
    }
  }
  if (offset + len > data.length) throw new Error("ASN.1 DER truncated");
  const bytes = data.slice(offset, offset + len);
  const isConstructed = (tag & 0x20) !== 0;
  let children: DerNode[] | undefined;
  if (isConstructed) {
    children = [];
    let pos = 0;
    while (pos < bytes.length) {
      const parsed = parseDer(bytes, pos);
      children.push(parsed.node);
      pos = parsed.next;
    }
  }
  return { node: { tag, bytes, children }, next: offset + len };
}

function derUnsignedInt(node: DerNode): Uint8Array {
  if (node.tag !== 0x02) throw new Error("Expected ASN.1 INTEGER");
  let start = 0;
  while (start < node.bytes.length - 1 && node.bytes[start] === 0) start++;
  return node.bytes.slice(start);
}

function parsePkcs1RsaPrivateKey(der: Uint8Array): ParsedSshPrivateKey {
  const { node } = parseDer(der);
  if (node.tag !== 0x30 || !node.children || node.children.length < 9) {
    throw new Error("Invalid PKCS#1 RSA private key");
  }
  const n = derUnsignedInt(node.children[1]);
  const e = derUnsignedInt(node.children[2]);
  const d = derUnsignedInt(node.children[3]);
  const p = derUnsignedInt(node.children[4]);
  const q = derUnsignedInt(node.children[5]);
  const dp = derUnsignedInt(node.children[6]);
  const dq = derUnsignedInt(node.children[7]);
  const qi = derUnsignedInt(node.children[8]);
  const bits = bitLength(n);
  if (bits < 2048) {
    throw new Error(`RSA key size (${bits} bits) is too small; age requires at least 2048 bits`);
  }
  const blob = encodeSshRsaPubBlob(e, n);
  return {
    type: "ssh-rsa",
    n,
    e,
    d,
    p,
    q,
    dp,
    dq,
    qi,
    bits,
    blob,
    tag: sshFingerprint(blob),
    comment: "",
    authorizedKey: `ssh-rsa ${base64.encode(blob)}`,
  };
}

function parsePkcs8PrivateKey(der: Uint8Array): ParsedSshPrivateKey {
  const { node } = parseDer(der);
  if (node.tag !== 0x30 || !node.children || node.children.length < 3) {
    throw new Error("Invalid PKCS#8 private key");
  }
  const algSeq = node.children[1];
  const oidNode = algSeq.children?.[0];
  const keyOctet = node.children[2];
  if (!oidNode || oidNode.tag !== 0x06 || keyOctet.tag !== 0x04) {
    throw new Error("Invalid PKCS#8 structure");
  }
  const oidHex = Array.from(oidNode.bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  // rsaEncryption OID: 1.2.840.113549.1.1.1 -> 2a864886f70d010101
  if (oidHex === "2a864886f70d010101") {
    return parsePkcs1RsaPrivateKey(keyOctet.bytes);
  }
  // id-Ed25519 OID: 1.3.101.112 -> 2b6570
  if (oidHex === "2b6570") {
    const inner = parseDer(keyOctet.bytes).node;
    if (inner.tag !== 0x04 || inner.bytes.length !== 32) {
      throw new Error("Invalid PKCS#8 Ed25519 private key");
    }
    const seed = inner.bytes;
    const pubKey = ed25519.getPublicKey(seed);
    const blob = encodeSshEd25519PubBlob(pubKey);
    return {
      type: "ssh-ed25519",
      seed,
      pubKey,
      blob,
      tag: sshFingerprint(blob),
      comment: "",
      authorizedKey: `ssh-ed25519 ${base64.encode(blob)}`,
    };
  }
  throw new Error("Unsupported PKCS#8 key algorithm (only RSA and Ed25519 are supported)");
}

// ============================================================================
// OpenSSH Private Key Parser
// ============================================================================

export function isEncryptedSshPrivateKey(pem: string): boolean {
  const trimmed = pem.trim();
  if (trimmed.includes("-----BEGIN ENCRYPTED PRIVATE KEY-----")) return true;
  if (trimmed.includes("Proc-Type: 4,ENCRYPTED")) return true;
  const match = trimmed.match(/-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]*?)-----END OPENSSH PRIVATE KEY-----/);
  if (!match) return false;
  try {
    const raw = base64.decode(match[1].replace(/\s+/g, ""));
    const magic = new TextDecoder().decode(raw.slice(0, OPENSSH_MAGIC.length));
    if (magic !== OPENSSH_MAGIC) return false;
    const reader = new SshReader(raw.slice(OPENSSH_MAGIC.length));
    const cipherName = reader.readString();
    return cipherName !== "none";
  } catch {
    return false;
  }
}

function decryptOpenSshPrivateBlock(
  cipherName: string,
  kdfName: string,
  kdfOptions: Uint8Array,
  encrypted: Uint8Array,
  passphrase?: string,
): Uint8Array {
  if (cipherName === "none") {
    return encrypted;
  }

  if (passphrase === undefined || passphrase === "") {
    throw new SshPassphraseRequiredError();
  }

  if (kdfName !== "bcrypt") {
    throw new Error(`Unsupported OpenSSH KDF: ${kdfName}`);
  }

  const kdfReader = new SshReader(kdfOptions);
  const salt = kdfReader.readStringBytes();
  const rounds = kdfReader.readUint32();

  const passBytes = new TextEncoder().encode(passphrase);

  const cipherParams: Record<string, { keyLen: number; ivLen: number }> = {
    "aes128-ctr": { keyLen: 16, ivLen: 16 },
    "aes192-ctr": { keyLen: 24, ivLen: 16 },
    "aes256-ctr": { keyLen: 32, ivLen: 16 },
    "aes128-cbc": { keyLen: 16, ivLen: 16 },
    "aes256-cbc": { keyLen: 32, ivLen: 16 },
    "aes256-gcm@openssh.com": { keyLen: 32, ivLen: 12 },
  };

  const spec = cipherParams[cipherName];
  if (!spec) {
    throw new Error(`Unsupported OpenSSH cipher: ${cipherName}`);
  }

  const keyIv = bcryptPbkdf(passBytes, salt, rounds, spec.keyLen + spec.ivLen);
  const key = keyIv.slice(0, spec.keyLen);
  const iv = keyIv.slice(spec.keyLen);

  if (cipherName.endsWith("-ctr")) {
    return ctr(key, iv).decrypt(encrypted);
  }
  if (cipherName.endsWith("-cbc")) {
    return cbc(key, iv, { disablePadding: true }).decrypt(encrypted);
  }
  if (cipherName === "aes256-gcm@openssh.com") {
    return gcm(key, iv).decrypt(encrypted);
  }
  throw new Error(`Unsupported OpenSSH cipher: ${cipherName}`);
}

function parseOpenSshPrivateKey(b64Body: string, passphrase?: string): ParsedSshPrivateKey {
  const raw = base64.decode(b64Body.replace(/\s+/g, ""));
  const magic = new TextDecoder().decode(raw.slice(0, OPENSSH_MAGIC.length));
  if (magic !== OPENSSH_MAGIC) {
    throw new Error("Invalid OpenSSH private key header");
  }

  const reader = new SshReader(raw.slice(OPENSSH_MAGIC.length));
  const cipherName = reader.readString();
  const kdfName = reader.readString();
  const kdfOptions = reader.readStringBytes();
  const numKeys = reader.readUint32();
  if (numKeys !== 1) {
    throw new Error(`Expected 1 key in OpenSSH private key, found ${numKeys}`);
  }

  // Public key blob (unused directly, we rebuild from private material)
  reader.readStringBytes();

  // Private key block
  const encryptedPriv = reader.readStringBytes();
  const decryptedPriv = decryptOpenSshPrivateBlock(cipherName, kdfName, kdfOptions, encryptedPriv, passphrase);

  const privReader = new SshReader(decryptedPriv);
  const check1 = privReader.readUint32();
  const check2 = privReader.readUint32();
  if (check1 !== check2) {
    throw new Error("Incorrect SSH private key passphrase (checksum mismatch)");
  }

  const keyType = privReader.readString();
  if (keyType === "ssh-ed25519") {
    const pubKey = privReader.readStringBytes();
    const privKey64 = privReader.readStringBytes();
    const comment = privReader.readString();
    if (pubKey.length !== 32 || privKey64.length !== 64) {
      throw new Error("Invalid ssh-ed25519 private key length");
    }
    const seed = privKey64.slice(0, 32);
    const blob = encodeSshEd25519PubBlob(pubKey);
    const authorizedKey = `ssh-ed25519 ${base64.encode(blob)}${comment ? " " + comment : ""}`;
    return {
      type: "ssh-ed25519",
      seed,
      pubKey,
      blob,
      tag: sshFingerprint(blob),
      comment,
      authorizedKey,
    };
  }

  if (keyType === "ssh-rsa") {
    const n = privReader.readMpint();
    const e = privReader.readMpint();
    const d = privReader.readMpint();
    const iqmp = privReader.readMpint();
    const p = privReader.readMpint();
    const q = privReader.readMpint();
    const comment = privReader.readString();

    const bits = bitLength(n);
    if (bits < 2048) {
      throw new Error(`RSA key size (${bits} bits) is too small; age requires at least 2048 bits`);
    }

    // Compute CRT exponents dp = d mod (p - 1), dq = d mod (q - 1)
    const dBig = bytesToBigInt(d);
    const pBig = bytesToBigInt(p);
    const qBig = bytesToBigInt(q);
    const dp = bigIntToBytes(dBig % (pBig - 1n));
    const dq = bigIntToBytes(dBig % (qBig - 1n));

    const blob = encodeSshRsaPubBlob(e, n);
    const authorizedKey = `ssh-rsa ${base64.encode(blob)}${comment ? " " + comment : ""}`;
    return {
      type: "ssh-rsa",
      n,
      e,
      d,
      p,
      q,
      dp,
      dq,
      qi: iqmp,
      bits,
      blob,
      tag: sshFingerprint(blob),
      comment,
      authorizedKey,
    };
  }

  throw new Error(`Unsupported SSH key type: ${keyType} (only ssh-ed25519 and ssh-rsa are supported by age)`);
}

export function parseSshPrivateKey(pem: string, passphrase?: string): ParsedSshPrivateKey {
  const trimmed = pem.trim();

  const opensshMatch = trimmed.match(
    /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]*?)-----END OPENSSH PRIVATE KEY-----/,
  );
  if (opensshMatch) {
    return parseOpenSshPrivateKey(opensshMatch[1], passphrase);
  }

  const pkcs1Match = trimmed.match(
    /-----BEGIN RSA PRIVATE KEY-----([\s\S]*?)-----END RSA PRIVATE KEY-----/,
  );
  if (pkcs1Match) {
    if (pkcs1Match[1].includes("ENCRYPTED")) {
      throw new Error("Legacy encrypted PKCS#1 PEM keys are not supported; please convert to OpenSSH format (`ssh-keygen -p -o -f key`)");
    }
    const der = base64.decode(pkcs1Match[1].replace(/\s+/g, ""));
    return parsePkcs1RsaPrivateKey(der);
  }

  const pkcs8Match = trimmed.match(
    /-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/,
  );
  if (pkcs8Match) {
    const der = base64.decode(pkcs8Match[1].replace(/\s+/g, ""));
    return parsePkcs8PrivateKey(der);
  }

  if (trimmed.includes("-----BEGIN ENCRYPTED PRIVATE KEY-----")) {
    throw new Error("Encrypted PKCS#8 PEM keys are not supported; please use OpenSSH format");
  }

  throw new Error("Unrecognized SSH private key format");
}

// ============================================================================
// age-compatible SSH Recipients & Identities
// ============================================================================

export class SshEd25519Recipient implements Recipient {
  readonly theirX25519Pub: Uint8Array;
  readonly tweak: Uint8Array;
  readonly tag: string;

  constructor(parsed: Extract<ParsedSshPublicKey, { type: "ssh-ed25519" }>) {
    this.theirX25519Pub = ed25519.utils.toMontgomery(parsed.pubKey);
    this.tweak = hkdf(sha256, new Uint8Array(0), parsed.blob, ED25519_LABEL, 32);
    this.tag = parsed.tag;
  }

  wrapFileKey(fileKey: Uint8Array): Stanza[] {
    const ephemeral = randomBytes(32);
    const ourShare = x25519.getPublicKey(ephemeral);

    const rawShared = x25519.getSharedSecret(ephemeral, this.theirX25519Pub);
    const sharedSecret = x25519.getSharedSecret(this.tweak, rawShared);

    const salt = concatBytes(ourShare, this.theirX25519Pub);
    const wrappingKey = hkdf(sha256, sharedSecret, salt, ED25519_LABEL, 32);
    const wrappedFileKey = chacha20poly1305(wrappingKey, ZERO_NONCE).encrypt(fileKey);

    return [new Stanza(["ssh-ed25519", this.tag, base64nopad.encode(ourShare)], wrappedFileKey)];
  }
}

export class SshEd25519Identity implements Identity {
  readonly ourX25519Priv: Uint8Array;
  readonly ourX25519Pub: Uint8Array;
  readonly tweak: Uint8Array;
  readonly tag: string;

  constructor(parsed: Extract<ParsedSshPrivateKey, { type: "ssh-ed25519" }>) {
    this.ourX25519Priv = ed25519.utils.toMontgomerySecret(parsed.seed);
    this.ourX25519Pub = ed25519.utils.toMontgomery(parsed.pubKey);
    this.tweak = hkdf(sha256, new Uint8Array(0), parsed.blob, ED25519_LABEL, 32);
    this.tag = parsed.tag;
  }

  unwrapFileKey(stanzas: Stanza[]): Uint8Array | null {
    for (const s of stanzas) {
      if (s.args.length !== 3 || s.args[0] !== "ssh-ed25519") continue;
      if (s.args[1] !== this.tag) continue;

      let theirShare: Uint8Array;
      try {
        theirShare = base64nopad.decode(s.args[2]);
      } catch {
        throw new Error("Invalid ssh-ed25519 stanza share encoding");
      }
      if (theirShare.length !== 32) {
        throw new Error("Invalid ssh-ed25519 stanza share length");
      }

      const rawShared = x25519.getSharedSecret(this.ourX25519Priv, theirShare);
      const sharedSecret = x25519.getSharedSecret(this.tweak, rawShared);

      const salt = concatBytes(theirShare, this.ourX25519Pub);
      const wrappingKey = hkdf(sha256, sharedSecret, salt, ED25519_LABEL, 32);

      try {
        const fileKey = chacha20poly1305(wrappingKey, ZERO_NONCE).decrypt(s.body);
        if (fileKey.length !== 16) {
          throw new Error("Decrypted file key has invalid length");
        }
        return fileKey;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export class SshRsaRecipient implements Recipient {
  readonly tag: string;
  private readonly n: Uint8Array;
  private readonly e: Uint8Array;

  constructor(parsed: Extract<ParsedSshPublicKey, { type: "ssh-rsa" }>) {
    this.tag = parsed.tag;
    this.n = parsed.n;
    this.e = parsed.e;
  }

  async wrapFileKey(fileKey: Uint8Array): Promise<Stanza[]> {
    const key = await crypto.subtle.importKey(
      "jwk",
      {
        kty: "RSA",
        n: base64urlnopad.encode(this.n),
        e: base64urlnopad.encode(this.e),
      },
      { name: "RSA-OAEP", hash: "SHA-256" },
      false,
      ["encrypt"],
    );

    const encrypted = await crypto.subtle.encrypt(
      { name: "RSA-OAEP", label: RSA_LABEL },
      key,
      fileKey as Uint8Array<ArrayBuffer>,
    );
    return [new Stanza(["ssh-rsa", this.tag], new Uint8Array(encrypted))];
  }
}

export class SshRsaIdentity implements Identity {
  readonly tag: string;
  private readonly parsed: Extract<ParsedSshPrivateKey, { type: "ssh-rsa" }>;

  constructor(parsed: Extract<ParsedSshPrivateKey, { type: "ssh-rsa" }>) {
    this.tag = parsed.tag;
    this.parsed = parsed;
  }

  async unwrapFileKey(stanzas: Stanza[]): Promise<Uint8Array | null> {
    for (const s of stanzas) {
      if (s.args.length !== 2 || s.args[0] !== "ssh-rsa") continue;
      if (s.args[1] !== this.tag) continue;

      const key = await crypto.subtle.importKey(
        "jwk",
        {
          kty: "RSA",
          n: base64urlnopad.encode(this.parsed.n),
          e: base64urlnopad.encode(this.parsed.e),
          d: base64urlnopad.encode(this.parsed.d),
          p: base64urlnopad.encode(this.parsed.p),
          q: base64urlnopad.encode(this.parsed.q),
          dp: base64urlnopad.encode(this.parsed.dp),
          dq: base64urlnopad.encode(this.parsed.dq),
          qi: base64urlnopad.encode(this.parsed.qi),
        },
        { name: "RSA-OAEP", hash: "SHA-256" },
        false,
        ["decrypt"],
      );

      try {
        const decrypted = await crypto.subtle.decrypt(
          { name: "RSA-OAEP", label: RSA_LABEL },
          key,
          s.body as Uint8Array<ArrayBuffer>,
        );
        const fileKey = new Uint8Array(decrypted);
        if (fileKey.length !== 16) {
          throw new Error("Decrypted file key has invalid length");
        }
        return fileKey;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function createSshRecipient(line: string): {
  recipient: Recipient;
  parsed: ParsedSshPublicKey;
} {
  const parsed = parseSshPublicKey(line);
  if (parsed.type === "ssh-ed25519") {
    return { recipient: new SshEd25519Recipient(parsed), parsed };
  }
  return { recipient: new SshRsaRecipient(parsed), parsed };
}

export function createSshIdentity(
  pem: string,
  passphrase?: string,
): {
  identity: Identity;
  parsed: ParsedSshPrivateKey;
} {
  const parsed = parseSshPrivateKey(pem, passphrase);
  if (parsed.type === "ssh-ed25519") {
    return { identity: new SshEd25519Identity(parsed), parsed };
  }
  return { identity: new SshRsaIdentity(parsed), parsed };
}
