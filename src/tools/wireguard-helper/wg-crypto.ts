import { x25519 } from "@noble/curves/ed25519.js";

const WG_KEY_BYTE_LENGTH = 32;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const trimmed = b64.trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) {
    throw new Error("Invalid WireGuard key format (expected 44-char Base64 encoding 32 bytes)");
  }
  const binary = atob(trimmed);
  if (binary.length !== WG_KEY_BYTE_LENGTH) {
    throw new Error("Invalid WireGuard key length (expected 32 bytes)");
  }
  const out = new Uint8Array(WG_KEY_BYTE_LENGTH);
  for (let i = 0; i < WG_KEY_BYTE_LENGTH; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Validate whether a string is a valid 32-byte Base64 WireGuard key.
 */
export function isValidWgKey(key: string): boolean {
  try {
    base64ToBytes(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Generate a WireGuard X25519 private key (equivalent to `wg genkey`).
 * Applies standard Curve25519 clamping so the output matches `wg genkey`.
 */
export function generatePrivateKey(): string {
  const bytes = new Uint8Array(WG_KEY_BYTE_LENGTH);
  crypto.getRandomValues(bytes);
  bytes[0] &= 248;
  bytes[31] = (bytes[31] & 127) | 64;
  return bytesToBase64(bytes);
}

/**
 * Derive a WireGuard X25519 public key from a Base64 private key (equivalent to `wg pubkey`).
 */
export function derivePublicKey(privateKeyB64: string): string {
  const privBytes = base64ToBytes(privateKeyB64);
  const pubBytes = x25519.getPublicKey(privBytes);
  return bytesToBase64(pubBytes);
}

/**
 * Safely derive public key, returning null if input is invalid or empty.
 */
export function tryDerivePublicKey(privateKeyB64: string): string | null {
  if (!privateKeyB64.trim()) return null;
  try {
    return derivePublicKey(privateKeyB64);
  } catch {
    return null;
  }
}

/**
 * Generate a WireGuard X25519 key pair.
 */
export function generateKeyPair(): { privateKey: string; publicKey: string } {
  const privateKey = generatePrivateKey();
  const publicKey = derivePublicKey(privateKey);
  return { privateKey, publicKey };
}

/**
 * Generate a 32-byte WireGuard PresharedKey (equivalent to `wg genpsk`).
 */
export function generatePresharedKey(): string {
  const bytes = new Uint8Array(WG_KEY_BYTE_LENGTH);
  crypto.getRandomValues(bytes);
  return bytesToBase64(bytes);
}

export interface DerivedWgKeyEntry {
  lineNumber: number;
  label?: string;
  privateKey: string;
  publicKey?: string;
  error?: string;
}

/**
 * Parse one or more private keys from free-form text (raw keys, `PrivateKey = ...` lines, or full wg.conf).
 */
export function derivePublicKeysFromText(input: string): DerivedWgKeyEntry[] {
  const lines = input.split(/\r?\n/);
  const results: DerivedWgKeyEntry[] = [];
  let hasConfigSections = false;

  for (const raw of lines) {
    if (/^\s*\[(Interface|Peer)\]\s*$/i.test(raw)) {
      hasConfigSections = true;
      break;
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;

    // Match `PrivateKey = <key>`
    const kvMatch = trimmed.match(/^PrivateKey\s*=\s*(.+)$/i);
    if (kvMatch) {
      const candidate = kvMatch[1].trim();
      try {
        results.push({
          lineNumber: i + 1,
          label: "PrivateKey",
          privateKey: candidate,
          publicKey: derivePublicKey(candidate),
        });
      } catch (e) {
        results.push({
          lineNumber: i + 1,
          label: "PrivateKey",
          privateKey: candidate,
          error: e instanceof Error ? e.message : String(e),
        });
      }
      continue;
    }

    // If user pasted a full wg.conf, ignore non-PrivateKey directives
    if (hasConfigSections) continue;

    // Support optional `label: <key>` or bare key
    let label: string | undefined;
    let candidate = trimmed;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx > 0 && colonIdx < trimmed.length - 1) {
      label = trimmed.slice(0, colonIdx).trim();
      candidate = trimmed.slice(colonIdx + 1).trim();
    }

    try {
      results.push({
        lineNumber: i + 1,
        label,
        privateKey: candidate,
        publicKey: derivePublicKey(candidate),
      });
    } catch (e) {
      results.push({
        lineNumber: i + 1,
        label,
        privateKey: candidate,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return results;
}
