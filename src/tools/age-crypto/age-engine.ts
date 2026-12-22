/**
 * High-level Age encryption/decryption/keygen engine.
 * Combines FiloSottile's official `age-encryption` (X25519, Hybrid Post-Quantum ML-KEM-768+X25519,
 * scrypt passphrase, ASCII armor) with `agessh`-compatible SSH Ed25519 & RSA support.
 */
import {
  Decrypter,
  Encrypter,
  armor,
  generateHybridIdentity,
  generateX25519Identity,
  identityToRecipient,
  type Identity,
  type Recipient,
} from "age-encryption";
import {
  SshPassphraseRequiredError,
  createSshIdentity,
  createSshRecipient,
  isEncryptedSshPrivateKey,
  parseSshPrivateKey,
} from "./ssh-keys";

export { SshPassphraseRequiredError };

export type RecipientKind = "age-pq" | "age-x25519" | "ssh-ed25519" | "ssh-rsa";

export interface ParsedRecipientEntry {
  line: number;
  raw: string;
  kind: RecipientKind;
  isPostQuantum: boolean;
  label: string;
  recipient: string | Recipient;
}

export interface RecipientParseResult {
  entries: ParsedRecipientEntry[];
  errors: { line: number; message: string }[];
  hasMixedPqAndClassic: boolean;
}

export interface InspectedStanza {
  type: string;
  args: string[];
  isPostQuantum: boolean;
  workFactor?: number;
  tag?: string;
}

export interface AgeInspectResult {
  valid: boolean;
  isArmored: boolean;
  stanzas: InspectedStanza[];
  isPostQuantum: boolean;
  isPassphrase: boolean;
  scryptWorkFactor?: number;
  headerSize: number;
  payloadSize: number;
  error?: string;
}

export interface DerivedPublicKey {
  kind: RecipientKind;
  isPostQuantum: boolean;
  publicKey: string;
  comment?: string;
  bits?: number;
  tag?: string;
}

export interface GeneratedKeyPair {
  kind: "pq" | "x25519";
  secretKey: string;
  publicKey: string;
  created: string;
  keyFileText: string;
}

const CLASSIC_STANZA_TYPES = new Set([
  "X25519",
  "ssh-ed25519",
  "ssh-rsa",
  "p256tagv2",
  "p256tag",
  "piv-p256",
  "tpm-ecc",
  "tlock",
  "ledger-k256",
  "gpg-v1",
  "resign-pkesk-v1",
]);

const ARMOR_BEGIN = "-----BEGIN AGE ENCRYPTED FILE-----";
const AGE_VERSION_LINE = "age-encryption.org/v1";

// ============================================================================
// Armor Detection & Header Inspection (age-inspect equivalent)
// ============================================================================

export function isArmoredAgeText(text: string): boolean {
  return text.trimStart().startsWith(ARMOR_BEGIN);
}

export function isArmoredAgeBytes(bytes: Uint8Array): boolean {
  // Check first 64 bytes (allowing leading ASCII whitespace)
  const prefix = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 64));
  return prefix.trimStart().startsWith(ARMOR_BEGIN);
}

export function decodeIfArmored(input: Uint8Array | string): {
  raw: Uint8Array;
  isArmored: boolean;
} {
  if (typeof input === "string") {
    if (isArmoredAgeText(input)) {
      return { raw: armor.decode(input), isArmored: true };
    }
    throw new Error("Input text is not ASCII-armored age data (missing -----BEGIN AGE ENCRYPTED FILE-----)");
  }

  if (isArmoredAgeBytes(input)) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(input);
    return { raw: armor.decode(text), isArmored: true };
  }
  return { raw: input, isArmored: false };
}

export function inspectAgeData(input: Uint8Array | string): AgeInspectResult {
  let raw: Uint8Array;
  let isArmored: boolean;
  try {
    const decoded = decodeIfArmored(input);
    raw = decoded.raw;
    isArmored = decoded.isArmored;
  } catch (e) {
    return {
      valid: false,
      isArmored: false,
      stanzas: [],
      isPostQuantum: false,
      isPassphrase: false,
      headerSize: 0,
      payloadSize: 0,
      error: e instanceof Error ? e.message : String(e),
    };
  }

  // Find header end (`--- <mac>\n`) by scanning lines
  // Read at most 256 KiB for header inspection
  const scanLimit = Math.min(raw.length, 256 * 1024);
  const decoder = new TextDecoder("utf-8", { fatal: false });

  let pos = 0;
  function nextLine(): string | null {
    if (pos >= scanLimit) return null;
    let nl = -1;
    for (let i = pos; i < scanLimit; i++) {
      if (raw[i] === 0x0a) {
        nl = i;
        break;
      }
    }
    if (nl === -1) return null;
    const line = decoder.decode(raw.subarray(pos, nl));
    pos = nl + 1;
    return line;
  }

  const version = nextLine();
  if (version !== AGE_VERSION_LINE) {
    return {
      valid: false,
      isArmored,
      stanzas: [],
      isPostQuantum: false,
      isPassphrase: false,
      headerSize: 0,
      payloadSize: 0,
      error: "Not a valid age v1 file (missing age-encryption.org/v1 header)",
    };
  }

  const stanzas: InspectedStanza[] = [];
  let foundFooter = false;

  while (true) {
    const line = nextLine();
    if (line === null) break;
    if (line.startsWith("--- ")) {
      foundFooter = true;
      break;
    }
    if (line.startsWith("-> ")) {
      const parts = line.slice(3).split(" ");
      const type = parts[0] || "";
      const args = parts.slice(1);
      const isPq = type !== "scrypt" && !CLASSIC_STANZA_TYPES.has(type);
      const info: InspectedStanza = { type, args, isPostQuantum: isPq };
      if (type === "scrypt" && args.length >= 2) {
        const wf = parseInt(args[1], 10);
        if (Number.isFinite(wf)) info.workFactor = wf;
      } else if ((type === "ssh-ed25519" || type === "ssh-rsa") && args.length >= 1) {
        info.tag = args[0];
      }
      stanzas.push(info);
    }
  }

  if (!foundFooter || stanzas.length === 0) {
    return {
      valid: false,
      isArmored,
      stanzas: [],
      isPostQuantum: false,
      isPassphrase: false,
      headerSize: 0,
      payloadSize: 0,
      error: "Incomplete or malformed age header",
    };
  }

  const isPassphrase = stanzas.some((s) => s.type === "scrypt");
  const scryptWorkFactor = stanzas.find((s) => s.type === "scrypt")?.workFactor;
  const isPostQuantum = !isPassphrase && stanzas.every((s) => s.isPostQuantum);

  return {
    valid: true,
    isArmored,
    stanzas,
    isPostQuantum,
    isPassphrase,
    scryptWorkFactor,
    headerSize: pos,
    payloadSize: Math.max(0, raw.length - pos),
  };
}

// ============================================================================
// Recipient Parsing (Multi-Recipient Support)
// ============================================================================

function validateNativeRecipient(line: string): void {
  const probe = new Encrypter();
  probe.addRecipient(line);
}

export function parseRecipientsText(text: string): RecipientParseResult {
  const lines = text.split(/\r?\n/);
  const entries: ParsedRecipientEntry[] = [];
  const errors: { line: number; message: string }[] = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    try {
      if (trimmed.startsWith("age1pq1") || trimmed.startsWith("age1tagpq1")) {
        validateNativeRecipient(trimmed);
        entries.push({
          line: lineNum,
          raw: trimmed,
          kind: "age-pq",
          isPostQuantum: true,
          label: `${trimmed.slice(0, 14)}…${trimmed.slice(-8)}`,
          recipient: trimmed,
        });
      } else if (trimmed.startsWith("age1")) {
        validateNativeRecipient(trimmed);
        entries.push({
          line: lineNum,
          raw: trimmed,
          kind: "age-x25519",
          isPostQuantum: false,
          label: `${trimmed.slice(0, 12)}…${trimmed.slice(-8)}`,
          recipient: trimmed,
        });
      } else if (trimmed.startsWith("ssh-ed25519 ") || trimmed.startsWith("ssh-rsa ")) {
        const { recipient, parsed } = createSshRecipient(trimmed);
        const label = parsed.comment
          ? `${parsed.type} (${parsed.comment})`
          : parsed.type === "ssh-rsa"
            ? `ssh-rsa ${parsed.bits}b [${parsed.tag}]`
            : `ssh-ed25519 [${parsed.tag}]`;
        entries.push({
          line: lineNum,
          raw: trimmed,
          kind: parsed.type,
          isPostQuantum: false,
          label,
          recipient,
        });
      } else {
        errors.push({
          line: lineNum,
          message: `Unrecognized recipient format (expected age1pq1..., age1..., ssh-ed25519, or ssh-rsa)`,
        });
      }
    } catch (e) {
      errors.push({
        line: lineNum,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  const hasPq = entries.some((e) => e.isPostQuantum);
  const hasClassic = entries.some((e) => !e.isPostQuantum);

  return {
    entries,
    errors,
    hasMixedPqAndClassic: hasPq && hasClassic,
  };
}

// ============================================================================
// Identity Parsing (age PQ / X25519 + SSH Private Keys)
// ============================================================================

const PEM_BLOCK_RE =
  /-----BEGIN (?:OPENSSH PRIVATE KEY|RSA PRIVATE KEY|PRIVATE KEY|ENCRYPTED PRIVATE KEY)-----[\s\S]*?-----END (?:OPENSSH PRIVATE KEY|RSA PRIVATE KEY|PRIVATE KEY|ENCRYPTED PRIVATE KEY)-----/g;

export interface ExtractedIdentityBlocks {
  ageSecretKeys: string[];
  sshPemBlocks: string[];
}

export function extractIdentityBlocks(text: string): ExtractedIdentityBlocks {
  const sshPemBlocks: string[] = [];
  const remainder = text.replace(PEM_BLOCK_RE, (block) => {
    sshPemBlocks.push(block.trim());
    return "\n";
  });

  const ageSecretKeys: string[] = [];
  for (const rawLine of remainder.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed.startsWith("AGE-SECRET-KEY-PQ-1") || trimmed.startsWith("AGE-SECRET-KEY-1")) {
      ageSecretKeys.push(trimmed);
    }
  }

  return { ageSecretKeys, sshPemBlocks };
}

export function hasEncryptedSshKey(text: string): boolean {
  const { sshPemBlocks } = extractIdentityBlocks(text);
  return sshPemBlocks.some((block) => isEncryptedSshPrivateKey(block));
}

export function countIdentitiesInText(text: string): {
  total: number;
  agePq: number;
  ageX25519: number;
  ssh: number;
  encryptedSsh: number;
} {
  const { ageSecretKeys, sshPemBlocks } = extractIdentityBlocks(text);
  let agePq = 0;
  let ageX25519 = 0;
  for (const k of ageSecretKeys) {
    if (k.startsWith("AGE-SECRET-KEY-PQ-1")) agePq++;
    else ageX25519++;
  }
  const encryptedSsh = sshPemBlocks.filter((b) => isEncryptedSshPrivateKey(b)).length;
  return {
    total: ageSecretKeys.length + sshPemBlocks.length,
    agePq,
    ageX25519,
    ssh: sshPemBlocks.length,
    encryptedSsh,
  };
}

// ============================================================================
// Encrypt & Decrypt
// ============================================================================

export interface EncryptOptions {
  mode: "recipients" | "passphrase";
  recipientsText?: string;
  passphrase?: string;
  scryptWorkFactor?: number;
  armorOutput?: boolean;
}

export async function encryptAge(
  data: Uint8Array,
  options: EncryptOptions,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; armoredText?: string }> {
  const encrypter = new Encrypter();

  if (options.mode === "passphrase") {
    if (!options.passphrase) {
      throw new Error("Passphrase cannot be empty");
    }
    encrypter.setPassphrase(options.passphrase);
    if (options.scryptWorkFactor !== undefined) {
      encrypter.setScryptWorkFactor(options.scryptWorkFactor);
    }
  } else {
    const parsed = parseRecipientsText(options.recipientsText || "");
    if (parsed.errors.length > 0) {
      const first = parsed.errors[0];
      throw new Error(`Line ${first.line}: ${first.message}`);
    }
    if (parsed.entries.length === 0) {
      throw new Error("Please provide at least one recipient public key");
    }
    if (parsed.hasMixedPqAndClassic) {
      throw new Error(
        "Cannot mix post-quantum (age1pq1...) and classic (age1... / ssh-*) recipients in the same file",
      );
    }
    for (const entry of parsed.entries) {
      encrypter.addRecipient(entry.recipient);
    }
  }

  const rawCiphertext = await encrypter.encrypt(data);

  if (options.armorOutput) {
    const armoredText = armor.encode(rawCiphertext);
    const encoded = new TextEncoder().encode(armoredText);
    return { bytes: new Uint8Array(encoded), armoredText };
  }

  return { bytes: new Uint8Array(rawCiphertext) };
}

export interface DecryptOptions {
  identitiesText?: string;
  sshPassphrase?: string;
  passphrase?: string;
}

export async function decryptAge(
  input: Uint8Array | string,
  options: DecryptOptions,
): Promise<Uint8Array<ArrayBuffer>> {
  const { raw } = decodeIfArmored(input);
  const decrypter = new Decrypter();
  let credentialCount = 0;

  if (options.passphrase) {
    decrypter.addPassphrase(options.passphrase);
    credentialCount++;
  }

  if (options.identitiesText && options.identitiesText.trim()) {
    const { ageSecretKeys, sshPemBlocks } = extractIdentityBlocks(options.identitiesText);
    for (const key of ageSecretKeys) {
      decrypter.addIdentity(key);
      credentialCount++;
    }
    for (const pem of sshPemBlocks) {
      const { identity } = createSshIdentity(pem, options.sshPassphrase);
      decrypter.addIdentity(identity as Identity);
      credentialCount++;
    }
    if (ageSecretKeys.length === 0 && sshPemBlocks.length === 0) {
      throw new Error("No valid age or SSH private keys found in input");
    }
  }

  if (credentialCount === 0) {
    throw new Error("Please provide a passphrase or at least one private key");
  }

  const plaintext = await decrypter.decrypt(raw, "uint8array");
  return new Uint8Array(plaintext);
}

// ============================================================================
// Key Generation & Identity-to-Recipient Derivation
// ============================================================================

export async function generateAgeKeyPair(kind: "pq" | "x25519"): Promise<GeneratedKeyPair> {
  const secretKey =
    kind === "pq" ? await generateHybridIdentity() : await generateX25519Identity();
  const publicKey = await identityToRecipient(secretKey);
  const created = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const keyFileText = `# created: ${created}\n# public key: ${publicKey}\n${secretKey}\n`;
  return { kind, secretKey, publicKey, created, keyFileText };
}

export async function derivePublicKeys(
  identitiesText: string,
  sshPassphrase?: string,
): Promise<DerivedPublicKey[]> {
  const { ageSecretKeys, sshPemBlocks } = extractIdentityBlocks(identitiesText);
  if (ageSecretKeys.length === 0 && sshPemBlocks.length === 0) {
    throw new Error("No valid age or SSH private keys found");
  }

  const results: DerivedPublicKey[] = [];

  for (const key of ageSecretKeys) {
    const pub = await identityToRecipient(key);
    const isPq = key.startsWith("AGE-SECRET-KEY-PQ-1");
    results.push({
      kind: isPq ? "age-pq" : "age-x25519",
      isPostQuantum: isPq,
      publicKey: pub,
    });
  }

  for (const pem of sshPemBlocks) {
    const parsed = parseSshPrivateKey(pem, sshPassphrase);
    results.push({
      kind: parsed.type,
      isPostQuantum: false,
      publicKey: parsed.authorizedKey,
      comment: parsed.comment || undefined,
      bits: parsed.type === "ssh-rsa" ? parsed.bits : undefined,
      tag: parsed.tag,
    });
  }

  return results;
}
