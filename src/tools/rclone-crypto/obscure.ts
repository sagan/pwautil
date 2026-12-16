// Rclone password obscure / reveal (deobscure) implementation.
// Matches rclone/fs/config/obscure/obscure.go (AES-256-CTR + RawURL Base64).

const OBSCURE_KEY = new Uint8Array([
  0x9c, 0x93, 0x5b, 0x48, 0x73, 0x0a, 0x55, 0x4d,
  0x6b, 0xfd, 0x7c, 0x63, 0xc8, 0x86, 0xa9, 0x2b,
  0xd3, 0x90, 0x19, 0x8e, 0xb8, 0x12, 0x8a, 0xfb,
  0xf4, 0xde, 0x16, 0x2b, 0x8b, 0x95, 0xf6, 0x38,
]);

const AES_BLOCK_SIZE = 16;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

let cachedCryptoKey: Promise<CryptoKey> | null = null;

function getObscureKey(): Promise<CryptoKey> {
  if (!cachedCryptoKey) {
    cachedCryptoKey = crypto.subtle.importKey(
      "raw",
      OBSCURE_KEY,
      { name: "AES-CTR" },
      false,
      ["encrypt", "decrypt"],
    );
  }
  return cachedCryptoKey;
}

export function encodeBase64RawUrl(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeBase64RawUrl(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input.trim();
  if (!cleaned) {
    throw new Error("Empty input");
  }
  if (!/^[A-Za-z0-9\-_]+={0,2}$/.test(cleaned)) {
    throw new Error("Invalid Base64URL characters");
  }
  let std = cleaned.replace(/-/g, "+").replace(/_/g, "/");
  const mod = std.length % 4;
  if (mod === 1) {
    throw new Error("Invalid Base64URL length");
  }
  if (mod === 2) std += "==";
  else if (mod === 3) std += "=";

  const binary = atob(std);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Obscure a plaintext password in rclone.conf format (same as `rclone obscure`).
 */
export async function rcloneObscure(plaintext: string): Promise<string> {
  const plainBytes = textEncoder.encode(plaintext);
  const iv = new Uint8Array(AES_BLOCK_SIZE);
  crypto.getRandomValues(iv);

  const key = await getObscureKey();
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-CTR", counter: iv, length: 128 },
    key,
    plainBytes,
  );

  const cipherBytes = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(AES_BLOCK_SIZE + cipherBytes.length);
  combined.set(iv, 0);
  combined.set(cipherBytes, AES_BLOCK_SIZE);
  return encodeBase64RawUrl(combined);
}

/**
 * Reveal (deobscure) an obscured password from rclone.conf.
 */
export async function rcloneReveal(obscured: string): Promise<string> {
  const buf = decodeBase64RawUrl(obscured);
  if (buf.length < AES_BLOCK_SIZE) {
    throw new Error("Input too short when revealing password — is it already cleartext?");
  }
  const iv = buf.subarray(0, AES_BLOCK_SIZE);
  const cipherBytes = buf.subarray(AES_BLOCK_SIZE);

  const key = await getObscureKey();
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-CTR", counter: iv, length: 128 },
    key,
    cipherBytes,
  );
  return textDecoder.decode(new Uint8Array(plainBuf));
}

export interface ParsedRcloneCryptConf {
  sectionName?: string;
  password?: string;
  password2?: string;
  filenameEncryption?: "standard" | "obfuscate" | "off";
  filenameEncoding?: "base32" | "base64" | "base32768";
  directoryNameEncryption?: boolean;
  suffix?: string;
}

/**
 * Parse a pasted rclone.conf section for crypt remote settings.
 */
export function parseRcloneCryptConf(text: string): ParsedRcloneCryptConf {
  const result: ParsedRcloneCryptConf = {};
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const secMatch = line.match(/^\[(.+)\]$/);
    if (secMatch) {
      if (!result.sectionName) result.sectionName = secMatch[1].trim();
      continue;
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const k = line.slice(0, eqIdx).trim().toLowerCase();
    const v = line.slice(eqIdx + 1).trim();
    switch (k) {
      case "password":
        result.password = v;
        break;
      case "password2":
        result.password2 = v;
        break;
      case "filename_encryption":
        if (v === "standard" || v === "obfuscate" || v === "off") {
          result.filenameEncryption = v;
        }
        break;
      case "filename_encoding":
        if (v === "base32" || v === "base64" || v === "base32768") {
          result.filenameEncoding = v;
        }
        break;
      case "directory_name_encryption":
        if (v === "true" || v === "1") result.directoryNameEncryption = true;
        else if (v === "false" || v === "0") result.directoryNameEncryption = false;
        break;
      case "suffix":
        result.suffix = v;
        break;
    }
  }
  return result;
}
