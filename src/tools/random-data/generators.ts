import { WORDLISTS, type WordlistId } from "../uuid-password/wordlists";

/**
 * Generates a 64-bit random hex seed using crypto.getRandomValues().
 */
export function createCryptoSeed(): string {
  const buf = new Uint32Array(2);
  crypto.getRandomValues(buf);
  return buf[0].toString(16).padStart(8, "0") + buf[1].toString(16).padStart(8, "0");
}

/**
 * Non-cryptographic deterministic PRNG (xoshiro128**) seeded via SplitMix32.
 * Always initialized from a crypto.getRandomValues()-derived seed by default,
 * while remaining reproducible when restoring from history or sharing a URL.
 */
export interface Prng {
  nextUint32: () => number;
  nextInt: (max: number) => number;
  nextRange: (min: number, max: number) => number;
  nextFloat: () => number;
  nextBytes: (length: number) => Uint8Array;
  pick: <T>(items: readonly T[]) => T;
}

function hashSeedToUint32Pair(seed: string): [number, number] {
  const clean = seed.trim();
  if (/^[0-9a-fA-F]{16}$/.test(clean)) {
    return [parseInt(clean.slice(0, 8), 16) >>> 0, parseInt(clean.slice(8, 16), 16) >>> 0];
  }
  // FNV-1a 32-bit with two different offsets for arbitrary seed strings
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < clean.length; i++) {
    const c = clean.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return [h1 >>> 0, h2 >>> 0];
}

function splitmix32(a: number): () => number {
  let state = a >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
}

function rotl32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

export function createPrng(seed: string): Prng {
  const [h1, h2] = hashSeedToUint32Pair(seed || createCryptoSeed());
  const sm1 = splitmix32(h1);
  const sm2 = splitmix32(h2 ^ 0x243f6a88);

  let s0 = sm1();
  let s1 = sm2();
  let s2 = sm1();
  let s3 = sm2();
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 0x9e3779b9;
  }

  function nextUint32(): number {
    const result = Math.imul(rotl32(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl32(s3, 11);
    return result;
  }

  function nextInt(max: number): number {
    if (max <= 1) return 0;
    const m = Math.floor(max);
    if (m <= 0xffffffff) {
      const limit = Math.floor(0x100000000 / m) * m;
      let val = 0;
      do {
        val = nextUint32();
      } while (val >= limit);
      return val % m;
    }
    // For ranges exceeding 2^32, combine two 32-bit outputs into 53-bit float
    return Math.floor(nextFloat() * m);
  }

  function nextRange(min: number, max: number): number {
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    const span = hi - lo + 1;
    if (span <= 1) return lo;
    return lo + nextInt(span);
  }

  function nextFloat(): number {
    // 53-bit uniform float in [0, 1)
    const a = nextUint32() >>> 5; // 27 bits
    const b = nextUint32() >>> 6; // 26 bits
    return (a * 67108864 + b) / 9007199254740992;
  }

  function nextBytes(length: number): Uint8Array {
    const out = new Uint8Array(length);
    let i = 0;
    while (i < length) {
      const r = nextUint32();
      if (i < length) out[i++] = (r >>> 24) & 0xff;
      if (i < length) out[i++] = (r >>> 16) & 0xff;
      if (i < length) out[i++] = (r >>> 8) & 0xff;
      if (i < length) out[i++] = r & 0xff;
    }
    return out;
  }

  function pick<T>(items: readonly T[]): T {
    return items[nextInt(items.length)];
  }

  return { nextUint32, nextInt, nextRange, nextFloat, nextBytes, pick };
}

// ============================================================================
// 1. MAC Address Generator
// ============================================================================

export type MacPresetId =
  | "laa"
  | "random"
  | "kvm"
  | "virtualbox"
  | "hyperv"
  | "vmware-esxi"
  | "vmware-workstation"
  | "xen"
  | "proxmox"
  | "parallels"
  | "docker"
  | "custom";

export type MacSeparator = "colon" | "hyphen" | "dot" | "none";

export interface MacPreset {
  id: MacPresetId;
  prefix: string; // hex digits without separators, empty for random/laa/custom
  labelKey?: string;
  label?: string;
}

export const MAC_PRESETS: readonly MacPreset[] = [
  { id: "laa", prefix: "", labelKey: "rand.macPresetLaa" },
  { id: "random", prefix: "", labelKey: "rand.macPresetRandom" },
  { id: "kvm", prefix: "525400", label: "KVM / QEMU (52:54:00)" },
  { id: "virtualbox", prefix: "080027", label: "VirtualBox (08:00:27)" },
  { id: "hyperv", prefix: "00155d", label: "Hyper-V (00:15:5D)" },
  { id: "vmware-esxi", prefix: "005056", label: "VMware ESXi (00:50:56)" },
  { id: "vmware-workstation", prefix: "000c29", label: "VMware Workstation (00:0C:29)" },
  { id: "xen", prefix: "00163e", label: "Xen (00:16:3E)" },
  { id: "proxmox", prefix: "bc2411", label: "Proxmox VE (BC:24:11)" },
  { id: "parallels", prefix: "001c42", label: "Parallels (00:1C:42)" },
  { id: "docker", prefix: "0242ac", label: "Docker (02:42:AC)" },
  { id: "custom", prefix: "", labelKey: "rand.macPresetCustom" },
];

export interface MacOptions {
  preset: MacPresetId;
  customPrefix: string;
  separator: MacSeparator;
  upper: boolean;
}

export function parseMacPrefix(input: string): { hex: string; error?: "invalid" | "tooLong" } {
  const trimmed = input.trim();
  if (!trimmed) return { hex: "" };
  const stripped = trimmed.replace(/[:\-.\s]/g, "");
  if (!/^[0-9a-fA-F]+$/.test(stripped)) {
    return { hex: "", error: "invalid" };
  }
  if (stripped.length > 11) {
    return { hex: "", error: "tooLong" };
  }
  return { hex: stripped.toLowerCase() };
}

export function formatMacHex(hex12: string, separator: MacSeparator, upper: boolean): string {
  const h = upper ? hex12.toUpperCase() : hex12.toLowerCase();
  if (separator === "none") return h;
  if (separator === "dot") {
    return `${h.slice(0, 4)}.${h.slice(4, 8)}.${h.slice(8, 12)}`;
  }
  const sep = separator === "hyphen" ? "-" : ":";
  return `${h.slice(0, 2)}${sep}${h.slice(2, 4)}${sep}${h.slice(4, 6)}${sep}${h.slice(6, 8)}${sep}${h.slice(8, 10)}${sep}${h.slice(10, 12)}`;
}

export function generateMac(prng: Prng, opts: MacOptions): string {
  const bytes = prng.nextBytes(6);

  if (opts.preset === "laa") {
    // Locally Administered (bit 1 = 1), Unicast (bit 0 = 0)
    bytes[0] = (bytes[0] & 0xfc) | 0x02;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return formatMacHex(hex, opts.separator, opts.upper);
  }

  if (opts.preset === "random") {
    // Globally Unique (bit 1 = 0), Unicast (bit 0 = 0)
    bytes[0] = bytes[0] & 0xfc;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return formatMacHex(hex, opts.separator, opts.upper);
  }

  let prefixHex = "";
  if (opts.preset === "custom") {
    const parsed = parseMacPrefix(opts.customPrefix);
    prefixHex = parsed.hex;
  } else {
    const found = MAC_PRESETS.find((p) => p.id === opts.preset);
    prefixHex = found?.prefix ?? "";
  }

  let fullHex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  if (prefixHex.length > 0) {
    fullHex = prefixHex + fullHex.slice(prefixHex.length);
  } else {
    // Fallback to LAA unicast when custom prefix is empty
    bytes[0] = (bytes[0] & 0xfc) | 0x02;
    fullHex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  return formatMacHex(fullHex, opts.separator, opts.upper);
}

// ============================================================================
// 2. IPv6 Address Generator (LLA / ULA)
// ============================================================================

export type Ipv6Mode = "ula" | "lla";
export type Ipv6UlaScope = "prefix48" | "subnet64" | "host";
export type Ipv6LlaIidMode = "random" | "eui64";

export interface Ipv6Options {
  mode: Ipv6Mode;
  ulaScope: Ipv6UlaScope;
  llaIidMode: Ipv6LlaIidMode;
  compressed: boolean;
  includeCidr: boolean;
}

/**
 * Formats 8 16-bit hextets into either RFC 5952 canonical compressed form
 * or full 8-group expanded form.
 */
export function formatIpv6Groups(groups: readonly number[], compressed: boolean): string {
  if (!compressed) {
    return groups.map((g) => g.toString(16).padStart(4, "0")).join(":");
  }

  // RFC 5952: find longest consecutive run of 0s (length >= 2)
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;

  for (let i = 0; i < 8; i++) {
    if (groups[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  const hex = groups.map((g) => g.toString(16));
  if (bestLen < 2) {
    return hex.join(":");
  }

  const left = hex.slice(0, bestStart).join(":");
  const right = hex.slice(bestStart + bestLen).join(":");
  return `${left}::${right}`;
}

function bytesToGroups(bytes: Uint8Array): number[] {
  const groups: number[] = [];
  for (let i = 0; i < 16; i += 2) {
    groups.push((bytes[i] << 8) | bytes[i + 1]);
  }
  return groups;
}

export function generateIpv6(prng: Prng, opts: Ipv6Options): string {
  const bytes = new Uint8Array(16);

  if (opts.mode === "ula") {
    // RFC 4193: fd00::/8 + 40-bit random Global ID
    const rand = prng.nextBytes(15);
    bytes[0] = 0xfd;
    bytes[1] = rand[0];
    bytes[2] = rand[1];
    bytes[3] = rand[2];
    bytes[4] = rand[3];
    bytes[5] = rand[4];

    if (opts.ulaScope === "prefix48") {
      return `${formatIpv6Groups(bytesToGroups(bytes), opts.compressed)}/48`;
    }

    // 16-bit Subnet ID
    bytes[6] = rand[5];
    bytes[7] = rand[6];
    if (opts.ulaScope === "subnet64") {
      return `${formatIpv6Groups(bytesToGroups(bytes), opts.compressed)}/64`;
    }

    // 64-bit Interface ID
    for (let i = 8; i < 16; i++) {
      bytes[i] = rand[i - 1];
    }
    const addr = formatIpv6Groups(bytesToGroups(bytes), opts.compressed);
    return opts.includeCidr ? `${addr}/64` : addr;
  }

  // Link-Local Address: fe80::/64
  bytes[0] = 0xfe;
  bytes[1] = 0x80;
  // bytes[2..7] = 0

  if (opts.llaIidMode === "eui64") {
    // Generate a random unicast MAC (locally administered) and derive Modified EUI-64
    const mac = prng.nextBytes(6);
    mac[0] = (mac[0] & 0xfc) | 0x02;
    bytes[8] = mac[0] ^ 0x02; // Flip U/L bit per RFC 4291 Appendix A
    bytes[9] = mac[1];
    bytes[10] = mac[2];
    bytes[11] = 0xff;
    bytes[12] = 0xfe;
    bytes[13] = mac[3];
    bytes[14] = mac[4];
    bytes[15] = mac[5];
  } else {
    const iid = prng.nextBytes(8);
    // Avoid all-zero IID
    if (iid.every((b) => b === 0)) iid[7] = 1;
    bytes.set(iid, 8);
  }

  const addr = formatIpv6Groups(bytesToGroups(bytes), opts.compressed);
  return opts.includeCidr ? `${addr}/64` : addr;
}

// ============================================================================
// 3. Username Generator (Bitwarden-style)
// ============================================================================

export type UsernameSeparator = "none" | "hyphen" | "underscore" | "dot";

export interface UsernameOptions {
  wordlist: WordlistId;
  wordCount: number;
  capitalize: boolean;
  includeNumber: boolean;
  numberDigits: number;
  separator: UsernameSeparator;
}

const USERNAME_SEPS: Record<UsernameSeparator, string> = {
  none: "",
  hyphen: "-",
  underscore: "_",
  dot: ".",
};

// Cache sanitized alphabetic-only wordlists so usernames never contain stray punctuation
const cleanWordlistCache = new Map<WordlistId, string[]>();

function getCleanWords(id: WordlistId): readonly string[] {
  let cached = cleanWordlistCache.get(id);
  if (!cached) {
    cached = WORDLISTS[id].map((w) => w.replace(/[^a-zA-Z]/g, "").toLowerCase()).filter((w) => w.length >= 3);
    cleanWordlistCache.set(id, cached);
  }
  return cached;
}

export function generateUsername(prng: Prng, opts: UsernameOptions): string {
  const words = getCleanWords(opts.wordlist);
  const count = Math.max(1, Math.min(3, Math.floor(opts.wordCount) || 1));
  const sep = USERNAME_SEPS[opts.separator] ?? "";

  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    let w = prng.pick(words);
    if (opts.capitalize) {
      w = w.charAt(0).toUpperCase() + w.slice(1);
    }
    parts.push(w);
  }

  if (opts.includeNumber) {
    const digits = Math.max(1, Math.min(6, Math.floor(opts.numberDigits) || 4));
    const maxVal = Math.pow(10, digits);
    const numStr = String(prng.nextInt(maxVal)).padStart(digits, "0");
    if (sep) {
      parts.push(numStr);
    } else {
      parts[parts.length - 1] += numStr;
    }
  }

  return parts.join(sep);
}

// ============================================================================
// 4. Private IPv4 / Subnet Generator
// ============================================================================

export type Ipv4RangeId = "rfc1918-10" | "rfc1918-172" | "rfc1918-192" | "cgnat" | "link-local" | "testnet";
export type Ipv4OutputMode = "host" | "subnet24" | "subnet16";

export interface Ipv4Options {
  range: Ipv4RangeId;
  mode: Ipv4OutputMode;
}

export function generatePrivateIpv4(prng: Prng, opts: Ipv4Options): string {
  let o1 = 10;
  let o2 = 0;
  let o3 = 0;
  let o4 = prng.nextRange(1, 254);

  switch (opts.range) {
    case "rfc1918-10":
      o1 = 10;
      o2 = prng.nextInt(256);
      o3 = prng.nextInt(256);
      break;
    case "rfc1918-172":
      o1 = 172;
      o2 = prng.nextRange(16, 31);
      o3 = prng.nextInt(256);
      break;
    case "rfc1918-192":
      o1 = 192;
      o2 = 168;
      o3 = prng.nextInt(256);
      break;
    case "cgnat":
      o1 = 100;
      o2 = prng.nextRange(64, 127);
      o3 = prng.nextInt(256);
      break;
    case "link-local":
      o1 = 169;
      o2 = 254;
      // RFC 3927 avoids 169.254.0.x and 169.254.255.x
      o3 = prng.nextRange(1, 254);
      break;
    case "testnet": {
      const blocks: [number, number, number][] = [
        [192, 0, 2],
        [198, 51, 100],
        [203, 0, 113],
      ];
      const [a, b, c] = prng.pick(blocks);
      o1 = a;
      o2 = b;
      o3 = c;
      break;
    }
  }

  if (opts.mode === "subnet16") {
    if (opts.range === "testnet") {
      return `${o1}.${o2}.${o3}.0/24`;
    }
    return `${o1}.${o2}.0.0/16`;
  }

  if (opts.mode === "subnet24") {
    return `${o1}.${o2}.${o3}.0/24`;
  }

  return `${o1}.${o2}.${o3}.${o4}`;
}

// ============================================================================
// 5. Random Number / Port Generator
// ============================================================================

export type NumberPresetId =
  | "custom"
  | "port-dynamic"
  | "port-registered"
  | "port-non-priv"
  | "dice-d6"
  | "dice-d20"
  | "percent";

export interface NumberOptions {
  min: number;
  max: number;
  isFloat: boolean;
  decimals: number;
  unique: boolean;
  hex: boolean;
}

export const NUMBER_PRESETS: Record<Exclude<NumberPresetId, "custom">, { min: number; max: number }> = {
  "port-dynamic": { min: 49152, max: 65535 },
  "port-registered": { min: 1024, max: 49151 },
  "port-non-priv": { min: 1024, max: 65535 },
  "dice-d6": { min: 1, max: 6 },
  "dice-d20": { min: 1, max: 20 },
  percent: { min: 0, max: 100 },
};

export function generateNumbers(prng: Prng, count: number, opts: NumberOptions): string[] {
  const lo = Number.isFinite(opts.min) ? opts.min : 0;
  const hi = Number.isFinite(opts.max) ? opts.max : 100;
  const minVal = Math.min(lo, hi);
  const maxVal = Math.max(lo, hi);

  if (opts.isFloat) {
    const dec = Math.max(1, Math.min(8, Math.floor(opts.decimals) || 2));
    const list: string[] = [];
    for (let i = 0; i < count; i++) {
      const val = minVal + prng.nextFloat() * (maxVal - minVal);
      list.push(val.toFixed(dec));
    }
    return list;
  }

  const intMin = Math.ceil(minVal);
  const intMax = Math.floor(maxVal);
  const formatInt = (n: number) => (opts.hex ? (n < 0 ? `-0x${(-n).toString(16)}` : `0x${n.toString(16)}`) : String(n));

  if (intMin > intMax) {
    return [formatInt(Math.round(minVal))];
  }

  const span = intMax - intMin + 1;
  if (opts.unique && span <= 100000) {
    const targetCount = Math.min(count, span);
    if (targetCount > span / 2) {
      // Partial Fisher-Yates shuffle
      const pool = Array.from({ length: span }, (_, idx) => intMin + idx);
      for (let i = 0; i < targetCount; i++) {
        const j = i + prng.nextInt(span - i);
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
      }
      return pool.slice(0, targetCount).map(formatInt);
    }
    const seen = new Set<number>();
    const result: string[] = [];
    while (seen.size < targetCount) {
      const val = prng.nextRange(intMin, intMax);
      if (!seen.has(val)) {
        seen.add(val);
        result.push(formatInt(val));
      }
    }
    return result;
  }

  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    result.push(formatInt(prng.nextRange(intMin, intMax)));
  }
  return result;
}

// ============================================================================
// 6. Hostname / Slug Generator
// ============================================================================

export type HostnameSuffix = "none" | "hex4" | "digits4";
export type HostnameSeparator = "hyphen" | "underscore" | "dot";

export interface HostnameOptions {
  prefix: string;
  wordCount: number;
  suffix: HostnameSuffix;
  separator: HostnameSeparator;
}

const HOST_SEPS: Record<HostnameSeparator, string> = {
  hyphen: "-",
  underscore: "_",
  dot: ".",
};

export function generateHostname(prng: Prng, opts: HostnameOptions): string {
  const words = getCleanWords("eff-short");
  const count = Math.max(1, Math.min(3, Math.floor(opts.wordCount) || 2));
  const sep = HOST_SEPS[opts.separator] ?? "-";
  const parts: string[] = [];

  const cleanPrefix = opts.prefix.trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (cleanPrefix) {
    parts.push(cleanPrefix);
  }

  for (let i = 0; i < count; i++) {
    parts.push(prng.pick(words));
  }

  if (opts.suffix === "hex4") {
    const b = prng.nextBytes(2);
    parts.push(b[0].toString(16).padStart(2, "0") + b[1].toString(16).padStart(2, "0"));
  } else if (opts.suffix === "digits4") {
    parts.push(String(prng.nextInt(10000)).padStart(4, "0"));
  }

  return parts.join(sep);
}
