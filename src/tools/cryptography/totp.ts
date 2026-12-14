import { base32ToBytes, bytesToBase32, hexToBytes, randomBytes, toArrayBuffer, utf8ToBytes } from "./bytes";

export type TotpAlgorithm = "SHA-1" | "SHA-256" | "SHA-512";
export type TotpSecretFormat = "base32" | "hex" | "text";

export interface TotpOptions {
  secret: string;
  secretFormat?: TotpSecretFormat;
  algorithm?: TotpAlgorithm;
  digits?: number;
  period?: number;
  timestampMs?: number;
}

export interface TotpResult {
  code: string;
  prevCode: string;
  nextCode: string;
  counter: number;
  remainingSeconds: number;
  period: number;
  progress: number; // 0 to 1
  secretBytesLength: number;
}

export interface ParsedOtpAuthUri {
  secret: string;
  algorithm?: TotpAlgorithm;
  digits?: number;
  period?: number;
  issuer?: string;
  label?: string;
}

export function decodeTotpSecret(secret: string, format: TotpSecretFormat): Uint8Array<ArrayBuffer> {
  const trimmed = secret.trim();
  if (!trimmed) {
    throw new Error("TOTP secret is empty");
  }
  switch (format) {
    case "base32":
      return base32ToBytes(trimmed);
    case "hex":
      return hexToBytes(trimmed);
    case "text":
      return utf8ToBytes(secret);
  }
}

export function generateRandomTotpSecret(byteLength = 20): string {
  return bytesToBase32(randomBytes(byteLength));
}

export function parseOtpAuthUri(uri: string): ParsedOtpAuthUri | null {
  const trimmed = uri.trim();
  if (!trimmed.toLowerCase().startsWith("otpauth://totp/")) return null;
  try {
    const parsed = new URL(trimmed);
    const secret = parsed.searchParams.get("secret");
    if (!secret) return null;

    const algParam = parsed.searchParams.get("algorithm")?.toUpperCase();
    let algorithm: TotpAlgorithm | undefined;
    if (algParam === "SHA1" || algParam === "SHA-1") algorithm = "SHA-1";
    else if (algParam === "SHA256" || algParam === "SHA-256") algorithm = "SHA-256";
    else if (algParam === "SHA512" || algParam === "SHA-512") algorithm = "SHA-512";

    const digitsParam = parsed.searchParams.get("digits");
    const digits = digitsParam ? parseInt(digitsParam, 10) : undefined;

    const periodParam = parsed.searchParams.get("period");
    const period = periodParam ? parseInt(periodParam, 10) : undefined;

    const issuer = parsed.searchParams.get("issuer") ?? undefined;
    const label = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));

    return {
      secret,
      algorithm,
      digits: digits && digits >= 6 && digits <= 8 ? digits : undefined,
      period: period && period > 0 ? period : undefined,
      issuer,
      label,
    };
  } catch {
    return null;
  }
}

export function buildOtpAuthUri(opts: {
  secretBase32: string;
  algorithm: TotpAlgorithm;
  digits: number;
  period: number;
  issuer?: string;
  account?: string;
}): string {
  const issuer = opts.issuer?.trim() || "PWAUtil";
  const account = opts.account?.trim() || "user@example.com";
  const algName = opts.algorithm.replace("-", "");
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret: opts.secretBase32.replace(/[\s-]+/g, "").toUpperCase(),
    issuer,
    algorithm: algName,
    digits: String(opts.digits),
    period: String(opts.period),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

async function generateHotp(
  secretBytes: Uint8Array,
  counter: number,
  algorithm: TotpAlgorithm,
  digits: number,
): Promise<string> {
  if (secretBytes.length === 0) {
    throw new Error("TOTP secret must not be empty");
  }
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const bigCounter = BigInt(Math.max(0, Math.floor(counter)));
  view.setBigUint64(0, bigCounter, false);

  const key = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(secretBytes),
    { name: "HMAC", hash: algorithm },
    false,
    ["sign"],
  );
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBuf));

  // RFC 4226 Dynamic Truncation
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, "0");
}

export async function generateTotp(options: TotpOptions): Promise<TotpResult> {
  const secretFormat = options.secretFormat ?? "base32";
  const algorithm = options.algorithm ?? "SHA-1";
  const digits = options.digits ?? 6;
  const period = options.period ?? 30;
  const timestampMs = options.timestampMs ?? Date.now();

  if (!Number.isFinite(period) || period <= 0) {
    throw new Error("Period must be a positive number of seconds");
  }
  if (!Number.isInteger(digits) || digits < 4 || digits > 10) {
    throw new Error("Digits must be an integer between 4 and 10");
  }

  const secretBytes = decodeTotpSecret(options.secret, secretFormat);
  const epochSec = Math.floor(timestampMs / 1000);
  const counter = Math.floor(epochSec / period);
  const elapsedInPeriod = ((epochSec % period) + period) % period;
  const remainingSeconds = period - elapsedInPeriod;
  const progress = remainingSeconds / period;

  const [prevCode, code, nextCode] = await Promise.all([
    generateHotp(secretBytes, Math.max(0, counter - 1), algorithm, digits),
    generateHotp(secretBytes, counter, algorithm, digits),
    generateHotp(secretBytes, counter + 1, algorithm, digits),
  ]);

  return {
    code,
    prevCode,
    nextCode,
    counter,
    remainingSeconds,
    period,
    progress,
    secretBytesLength: secretBytes.length,
  };
}
