export type IpVersion = 4 | 6;

export interface ParsedCidr {
  version: IpVersion;
  bits: 32 | 128;
  rawInput: string;
  inputIp: bigint;
  inputIpStr: string;
  prefix: number;
  mask: bigint;
  wildcard: bigint;
  network: bigint;
  broadcast: bigint;
  canonicalCidr: string;
  hasHostBits: boolean;
  networkStr: string;
  broadcastStr: string;
  maskStr: string;
  wildcardStr: string;
  expandedNetworkStr?: string;
  expandedBroadcastStr?: string;
  expandedInputStr?: string;
  totalAddresses: bigint;
  hostBits: number;
  usableHostCount: bigint;
  firstUsableStr: string;
  lastUsableStr: string;
  ipDecimal: string;
  ipHex: string;
}

export interface ParseResult {
  ok: true;
  data: ParsedCidr;
}

export interface ParseError {
  ok: false;
  errorKey: string;
  errorParams?: Record<string, string | number>;
}

export type CidrParseResult = ParseResult | ParseError;

export type BadgeTone = "primary" | "success" | "warning" | "danger" | "neutral";

export interface NetworkTag {
  key: string;
  tone: BadgeTone;
  rfc?: string;
  extra?: string;
}

export interface NetworkClassification {
  addressTypeKey: string;
  addressTypeTone: BadgeTone;
  scopeKey: string;
  scopeTone: BadgeTone;
  routableKey: string;
  classfulClass?: string;
  multicastScopeKey?: string;
  tags: NetworkTag[];
  spansMultiple: boolean;
}

export interface BinaryGroup {
  bits: string; // 8 bits for IPv4, 16 bits for IPv6
  startBitIndex: number; // global bit index of bits[0]
  hex?: string; // 4-char hex for IPv6 hextet
  decimal?: number; // 0-255 for IPv4 octet
}

export type OverlapRelation =
  | "version-mismatch"
  | "identical"
  | "main-contains-ref"
  | "ref-contains-main"
  | "disjoint";

export interface OverlapResult {
  relation: OverlapRelation;
  overlaps: boolean;
  overlapStartStr?: string;
  overlapEndStr?: string;
  overlapCidr?: string;
  overlapCount?: bigint;
  overlapHostBits?: number;
  mainCoveragePct?: string;
  refCoveragePct?: string;
  adjacent?: boolean;
  canMergeSupernet?: string;
}

export interface SplitSubnet {
  index: number;
  cidr: string;
  networkStr: string;
  broadcastStr: string;
  firstUsableStr: string;
  lastUsableStr: string;
  totalAddresses: bigint;
  usableHostCount: bigint;
  prefix: number;
  hostBits: number;
}

export interface ExtendResult {
  supernet: ParsedCidr;
  oldPrefix: number;
  newPrefix: number;
  factor: 2 | 4 | 8;
  siblingCidrs: string[];
}

const MAX_IPV4 = 0xffffffffn;
const MAX_IPV6 = (1n << 128n) - 1n;

// --- Parsing ---

function parseIpv4Address(raw: string): bigint | null {
  const parts = raw.split(".");
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = (value << 8n) | BigInt(num);
  }
  return value;
}

function parseIpv6Address(raw: string): bigint | null {
  let addr = raw;
  // Strip optional brackets [::1]
  if (addr.startsWith("[") && addr.endsWith("]")) {
    addr = addr.slice(1, -1);
  }
  if (!addr || addr.length > 45) return null;

  // Reject triple colons or more than one "::"
  if (addr.includes(":::")) return null;
  const doubleColonParts = addr.split("::");
  if (doubleColonParts.length > 2) return null;

  // Handle IPv4-embedded suffix like ::ffff:192.168.1.1
  let embeddedIpv4Groups: number[] | null = null;
  const lastColonIdx = addr.lastIndexOf(":");
  if (lastColonIdx !== -1 && addr.slice(lastColonIdx + 1).includes(".")) {
    const ipv4Part = addr.slice(lastColonIdx + 1);
    const v4 = parseIpv4Address(ipv4Part);
    if (v4 === null) return null;
    embeddedIpv4Groups = [Number((v4 >> 16n) & 0xffffn), Number(v4 & 0xffffn)];
    addr = addr.slice(0, lastColonIdx);
    // If addr ended with "::", e.g. "::192.0.2.1", addr is now ":" -> normalize back to "::"
    if (addr === ":") {
      addr = "::";
    } else if (addr.endsWith(":")) {
      // e.g. "2001:db8::192.0.2.1" -> addr is "2001:db8:" -> invalid unless it was "::"
      // Check original: if raw had "::" right before ipv4Part, original at lastColonIdx-1 was ':'
      if (raw[lastColonIdx - 1] === ":") {
        addr = addr + ":";
      } else {
        return null;
      }
    }
  }

  const sides = addr.split("::");
  if (sides.length > 2) return null;

  const parseGroups = (side: string): number[] | null => {
    if (side === "") return [];
    const tokens = side.split(":");
    const nums: number[] = [];
    for (const tok of tokens) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(tok)) return null;
      nums.push(parseInt(tok, 16));
    }
    return nums;
  };

  let groups: number[];
  const targetGroups = embeddedIpv4Groups ? 6 : 8;

  if (sides.length === 1) {
    const parsed = parseGroups(sides[0]);
    if (!parsed || parsed.length !== targetGroups) return null;
    groups = parsed;
  } else {
    const left = parseGroups(sides[0]);
    const right = parseGroups(sides[1]);
    if (!left || !right) return null;
    const missing = targetGroups - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...new Array<number>(missing).fill(0), ...right];
  }

  if (embeddedIpv4Groups) {
    groups = [...groups, ...embeddedIpv4Groups];
  }

  if (groups.length !== 8) return null;

  let value = 0n;
  for (const g of groups) {
    value = (value << 16n) | BigInt(g);
  }
  return value;
}

// --- Formatting ---

export function formatIpv4(val: bigint): string {
  const n = val & MAX_IPV4;
  return [
    Number((n >> 24n) & 0xffn),
    Number((n >> 16n) & 0xffn),
    Number((n >> 8n) & 0xffn),
    Number(n & 0xffn),
  ].join(".");
}

export function formatIpv6(val: bigint, expanded = false): string {
  const n = val & MAX_IPV6;
  const groups: number[] = [];
  for (let i = 7; i >= 0; i--) {
    groups.push(Number((n >> BigInt(i * 16)) & 0xffffn));
  }

  if (expanded) {
    return groups.map((g) => g.toString(16).padStart(4, "0")).join(":");
  }

  // RFC 5952 longest run of consecutive zeros (length >= 2)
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

  if (bestLen < 2) {
    return groups.map((g) => g.toString(16)).join(":");
  }

  const left = groups.slice(0, bestStart).map((g) => g.toString(16)).join(":");
  const right = groups
    .slice(bestStart + bestLen)
    .map((g) => g.toString(16))
    .join(":");

  return `${left}::${right}`;
}

export function formatIp(val: bigint, version: IpVersion, expanded = false): string {
  return version === 4 ? formatIpv4(val) : formatIpv6(val, expanded);
}

export function formatBigInt(val: bigint): string {
  const s = val.toString();
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function formatCountCompact(val: bigint, hostBits: number): string {
  if (val <= 1_000_000_000_000n) {
    return formatBigInt(val);
  }
  return `2^${hostBits}`;
}

// --- Core CIDR Construction ---

export function buildParsedCidr(
  inputIp: bigint,
  prefix: number,
  version: IpVersion,
  rawInput?: string,
): ParsedCidr {
  const bits: 32 | 128 = version === 4 ? 32 : 128;
  const maxVal = version === 4 ? MAX_IPV4 : MAX_IPV6;
  const hostBits = bits - prefix;
  const mask = prefix === 0 ? 0n : (((1n << BigInt(prefix)) - 1n) << BigInt(hostBits)) & maxVal;
  const wildcard = ~mask & maxVal;
  const network = inputIp & mask;
  const broadcast = network | wildcard;
  const totalAddresses = 1n << BigInt(hostBits);

  let usableHostCount: bigint;
  let firstUsable: bigint;
  let lastUsable: bigint;

  if (version === 4) {
    if (prefix === 32) {
      usableHostCount = 1n;
      firstUsable = network;
      lastUsable = network;
    } else if (prefix === 31) {
      // RFC 3021 Point-to-Point Links
      usableHostCount = 2n;
      firstUsable = network;
      lastUsable = broadcast;
    } else {
      usableHostCount = totalAddresses - 2n;
      firstUsable = network + 1n;
      lastUsable = broadcast - 1n;
    }
  } else {
    // IPv6 has no broadcast address
    usableHostCount = totalAddresses;
    firstUsable = network;
    lastUsable = broadcast;
  }

  const networkStr = formatIp(network, version);
  const broadcastStr = formatIp(broadcast, version);
  const inputIpStr = formatIp(inputIp, version);

  return {
    version,
    bits,
    rawInput: rawInput ?? `${inputIpStr}/${prefix}`,
    inputIp,
    inputIpStr,
    prefix,
    mask,
    wildcard,
    network,
    broadcast,
    canonicalCidr: `${networkStr}/${prefix}`,
    hasHostBits: inputIp !== network,
    networkStr,
    broadcastStr,
    maskStr: formatIp(mask, version),
    wildcardStr: formatIp(wildcard, version),
    expandedNetworkStr: version === 6 ? formatIpv6(network, true) : undefined,
    expandedBroadcastStr: version === 6 ? formatIpv6(broadcast, true) : undefined,
    expandedInputStr: version === 6 ? formatIpv6(inputIp, true) : undefined,
    totalAddresses,
    hostBits,
    usableHostCount,
    firstUsableStr: formatIp(firstUsable, version),
    lastUsableStr: formatIp(lastUsable, version),
    ipDecimal: network.toString(10),
    ipHex: "0x" + network.toString(16).padStart(version === 4 ? 8 : 32, "0"),
  };
}

export function parseCidr(raw: string): CidrParseResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, errorKey: "ip.errEmpty" };
  }

  const slashParts = trimmed.split("/");
  if (slashParts.length > 2) {
    return { ok: false, errorKey: "ip.errInvalidFormat" };
  }

  const ipPart = slashParts[0].trim();
  const prefixPart = slashParts.length === 2 ? slashParts[1].trim() : null;

  // Determine IPv4 vs IPv6
  const isV6Candidate = ipPart.includes(":");
  let version: IpVersion;
  let ipVal: bigint | null;

  if (isV6Candidate) {
    version = 6;
    ipVal = parseIpv6Address(ipPart);
  } else {
    version = 4;
    ipVal = parseIpv4Address(ipPart);
  }

  if (ipVal === null) {
    return {
      ok: false,
      errorKey: isV6Candidate ? "ip.errInvalidIpv6" : "ip.errInvalidIpv4",
    };
  }

  const maxPrefix = version === 4 ? 32 : 128;
  let prefix = maxPrefix;

  if (prefixPart !== null) {
    if (!/^\d{1,3}$/.test(prefixPart)) {
      return {
        ok: false,
        errorKey: "ip.errInvalidPrefix",
        errorParams: { max: maxPrefix },
      };
    }
    const parsedPrefix = Number(prefixPart);
    if (!Number.isInteger(parsedPrefix) || parsedPrefix < 0 || parsedPrefix > maxPrefix) {
      return {
        ok: false,
        errorKey: "ip.errInvalidPrefix",
        errorParams: { max: maxPrefix },
      };
    }
    prefix = parsedPrefix;
  }

  return {
    ok: true,
    data: buildParsedCidr(ipVal, prefix, version, trimmed),
  };
}

// --- Binary Representation ---

export function toBinaryGroups(val: bigint, version: IpVersion): BinaryGroup[] {
  const bits = version === 4 ? 32 : 128;
  const binStr = (val & (version === 4 ? MAX_IPV4 : MAX_IPV6)).toString(2).padStart(bits, "0");
  const groupSize = version === 4 ? 8 : 16;
  const groups: BinaryGroup[] = [];

  for (let i = 0; i < bits; i += groupSize) {
    const slice = binStr.slice(i, i + groupSize);
    const num = parseInt(slice, 2);
    groups.push({
      bits: slice,
      startBitIndex: i,
      decimal: version === 4 ? num : undefined,
      hex: version === 6 ? num.toString(16).padStart(4, "0") : undefined,
    });
  }
  return groups;
}

export function toBinaryString(val: bigint, version: IpVersion): string {
  return toBinaryGroups(val, version)
    .map((g) => g.bits)
    .join(" ");
}

// --- Network Classification ---

interface SpecialRange {
  cidr: string;
  start: bigint;
  end: bigint;
  tagKey: string;
  tone: BadgeTone;
  rfc: string;
  addressTypeKey: string;
  addressTypeTone: BadgeTone;
  scopeKey: string;
  scopeTone: BadgeTone;
  routableKey: string;
}

function makeRange(
  cidr: string,
  tagKey: string,
  tone: BadgeTone,
  rfc: string,
  addressTypeKey: string,
  addressTypeTone: BadgeTone,
  scopeKey: string,
  scopeTone: BadgeTone,
  routableKey: string,
): SpecialRange {
  const res = parseCidr(cidr);
  if (!res.ok) throw new Error(`Invalid builtin range: ${cidr}`);
  return {
    cidr,
    start: res.data.network,
    end: res.data.broadcast,
    tagKey,
    tone,
    rfc,
    addressTypeKey,
    addressTypeTone,
    scopeKey,
    scopeTone,
    routableKey,
  };
}

const IPV4_RANGES: SpecialRange[] = [
  makeRange("255.255.255.255/32", "ip.prop.limitedBroadcast", "warning", "RFC 919", "ip.type.broadcast", "warning", "ip.scope.local", "warning", "ip.routable.no"),
  makeRange("0.0.0.0/8", "ip.prop.unspecified", "neutral", "RFC 1122", "ip.type.special", "neutral", "ip.scope.local", "neutral", "ip.routable.no"),
  makeRange("10.0.0.0/8", "ip.prop.private", "success", "RFC 1918", "ip.type.unicast", "primary", "ip.scope.private", "success", "ip.routable.private"),
  makeRange("100.64.0.0/10", "ip.prop.cgnat", "warning", "RFC 6598", "ip.type.unicast", "primary", "ip.scope.shared", "warning", "ip.routable.private"),
  makeRange("127.0.0.0/8", "ip.prop.loopback", "warning", "RFC 1122", "ip.type.loopback", "warning", "ip.scope.host", "warning", "ip.routable.no"),
  makeRange("169.254.0.0/16", "ip.prop.linkLocal", "warning", "RFC 3927", "ip.type.unicast", "primary", "ip.scope.linkLocal", "warning", "ip.routable.no"),
  makeRange("172.16.0.0/12", "ip.prop.private", "success", "RFC 1918", "ip.type.unicast", "primary", "ip.scope.private", "success", "ip.routable.private"),
  makeRange("192.0.0.0/24", "ip.prop.ietfProtocol", "neutral", "RFC 6890", "ip.type.special", "neutral", "ip.scope.reserved", "neutral", "ip.routable.no"),
  makeRange("192.0.2.0/24", "ip.prop.documentation", "neutral", "RFC 5737", "ip.type.unicast", "primary", "ip.scope.documentation", "neutral", "ip.routable.no"),
  makeRange("192.88.99.0/24", "ip.prop.6to4Relay", "neutral", "RFC 7526", "ip.type.anycast", "neutral", "ip.scope.reserved", "neutral", "ip.routable.no"),
  makeRange("192.168.0.0/16", "ip.prop.private", "success", "RFC 1918", "ip.type.unicast", "primary", "ip.scope.private", "success", "ip.routable.private"),
  makeRange("198.18.0.0/15", "ip.prop.benchmarking", "neutral", "RFC 2544", "ip.type.unicast", "primary", "ip.scope.reserved", "neutral", "ip.routable.no"),
  makeRange("198.51.100.0/24", "ip.prop.documentation", "neutral", "RFC 5737", "ip.type.unicast", "primary", "ip.scope.documentation", "neutral", "ip.routable.no"),
  makeRange("203.0.113.0/24", "ip.prop.documentation", "neutral", "RFC 5737", "ip.type.unicast", "primary", "ip.scope.documentation", "neutral", "ip.routable.no"),
  makeRange("224.0.0.0/4", "ip.prop.multicast", "primary", "RFC 5771", "ip.type.multicast", "primary", "ip.scope.multicast", "primary", "ip.routable.multicast"),
  makeRange("240.0.0.0/4", "ip.prop.reserved", "danger", "RFC 1112", "ip.type.reserved", "danger", "ip.scope.reserved", "danger", "ip.routable.no"),
];

const IPV6_RANGES: SpecialRange[] = [
  makeRange("::/128", "ip.prop.unspecified", "neutral", "RFC 4291", "ip.type.special", "neutral", "ip.scope.local", "neutral", "ip.routable.no"),
  makeRange("::1/128", "ip.prop.loopback", "warning", "RFC 4291", "ip.type.loopback", "warning", "ip.scope.host", "warning", "ip.routable.no"),
  makeRange("::ffff:0:0/96", "ip.prop.ipv4Mapped", "neutral", "RFC 4291", "ip.type.unicast", "primary", "ip.scope.mapped", "neutral", "ip.routable.no"),
  makeRange("64:ff9b::/96", "ip.prop.nat64", "neutral", "RFC 6052", "ip.type.unicast", "primary", "ip.scope.global", "primary", "ip.routable.yes"),
  makeRange("100::/64", "ip.prop.discardOnly", "neutral", "RFC 6666", "ip.type.special", "neutral", "ip.scope.reserved", "neutral", "ip.routable.no"),
  makeRange("2001:db8::/32", "ip.prop.documentation", "neutral", "RFC 3849", "ip.type.unicast", "primary", "ip.scope.documentation", "neutral", "ip.routable.no"),
  makeRange("2001::/32", "ip.prop.teredo", "neutral", "RFC 4380", "ip.type.unicast", "primary", "ip.scope.global", "primary", "ip.routable.yes"),
  makeRange("2002::/16", "ip.prop.6to4", "neutral", "RFC 3056", "ip.type.unicast", "primary", "ip.scope.global", "primary", "ip.routable.yes"),
  makeRange("2000::/3", "ip.prop.globalUnicast", "primary", "RFC 4291", "ip.type.unicast", "primary", "ip.scope.global", "primary", "ip.routable.yes"),
  makeRange("fc00::/7", "ip.prop.ula", "success", "RFC 4193", "ip.type.unicast", "primary", "ip.scope.private", "success", "ip.routable.private"),
  makeRange("fe80::/10", "ip.prop.linkLocal", "warning", "RFC 4291", "ip.type.unicast", "primary", "ip.scope.linkLocal", "warning", "ip.routable.no"),
  makeRange("ff00::/8", "ip.prop.multicast", "primary", "RFC 4291", "ip.type.multicast", "primary", "ip.scope.multicast", "primary", "ip.routable.multicast"),
];

function getIpv4Class(start: bigint, end: bigint): string | undefined {
  const firstOctetStart = Number((start >> 24n) & 0xffn);
  const firstOctetEnd = Number((end >> 24n) & 0xffn);
  const classOf = (o: number) => {
    if (o < 128) return "Class A";
    if (o < 192) return "Class B";
    if (o < 224) return "Class C";
    if (o < 240) return "Class D";
    return "Class E";
  };
  const c1 = classOf(firstOctetStart);
  const c2 = classOf(firstOctetEnd);
  return c1 === c2 ? c1 : undefined;
}

function getIpv6MulticastScopeKey(cidr: ParsedCidr): string | undefined {
  // Valid only if prefix >= 16 (so the scope nibble at bits 12..15 is fixed)
  if (cidr.version !== 6 || cidr.prefix < 16) return undefined;
  const firstByte = Number((cidr.network >> 120n) & 0xffn);
  if (firstByte !== 0xff) return undefined;
  const scopeNibble = Number((cidr.network >> 112n) & 0xfn);
  switch (scopeNibble) {
    case 0x1:
      return "ip.mcastScope.interfaceLocal";
    case 0x2:
      return "ip.mcastScope.linkLocal";
    case 0x4:
      return "ip.mcastScope.adminLocal";
    case 0x5:
      return "ip.mcastScope.siteLocal";
    case 0x8:
      return "ip.mcastScope.orgLocal";
    case 0xe:
      return "ip.mcastScope.global";
    default:
      return undefined;
  }
}

export function classifyCidr(cidr: ParsedCidr): NetworkClassification {
  const ranges = cidr.version === 4 ? IPV4_RANGES : IPV6_RANGES;
  const classfulClass = cidr.version === 4 ? getIpv4Class(cidr.network, cidr.broadcast) : undefined;
  const multicastScopeKey = getIpv6MulticastScopeKey(cidr);

  // Check if completely contained in a special range (most specific first due to array order)
  const containing = ranges.find((r) => cidr.network >= r.start && cidr.broadcast <= r.end);
  if (containing) {
    const tags: NetworkTag[] = [
      {
        key: containing.tagKey,
        tone: containing.tone,
        rfc: containing.rfc,
        extra: containing.cidr,
      },
    ];
    if (cidr.version === 4 && cidr.prefix === 32) {
      tags.push({ key: "ip.prop.singleHost", tone: "neutral" });
    } else if (cidr.version === 4 && cidr.prefix === 31) {
      tags.push({ key: "ip.prop.pointToPoint", tone: "neutral", rfc: "RFC 3021" });
    } else if (cidr.version === 6 && cidr.prefix === 128) {
      tags.push({ key: "ip.prop.singleHost", tone: "neutral" });
    }
    return {
      addressTypeKey: containing.addressTypeKey,
      addressTypeTone: containing.addressTypeTone,
      scopeKey: containing.scopeKey,
      scopeTone: containing.scopeTone,
      routableKey: containing.routableKey,
      classfulClass,
      multicastScopeKey,
      tags,
      spansMultiple: false,
    };
  }

  // Check if the CIDR overlaps any special ranges (i.e. it's a broad block spanning multiple ranges)
  const overlapping = ranges.filter((r) => cidr.network <= r.end && cidr.broadcast >= r.start);

  if (overlapping.length > 0) {
    // Deduplicate tags by tagKey + rfc
    const seen = new Set<string>();
    const tags: NetworkTag[] = [];
    for (const r of overlapping) {
      const id = `${r.tagKey}:${r.rfc}`;
      if (!seen.has(id)) {
        seen.add(id);
        tags.push({ key: r.tagKey, tone: r.tone, rfc: r.rfc, extra: r.cidr });
      }
    }
    return {
      addressTypeKey: "ip.type.mixed",
      addressTypeTone: "warning",
      scopeKey: "ip.scope.mixed",
      scopeTone: "warning",
      routableKey: "ip.routable.mixed",
      classfulClass,
      tags,
      spansMultiple: true,
    };
  }

  // No special range matched
  if (cidr.version === 4) {
    const tags: NetworkTag[] = [{ key: "ip.prop.publicUnicast", tone: "primary" }];
    if (cidr.prefix === 32) {
      tags.push({ key: "ip.prop.singleHost", tone: "neutral" });
    } else if (cidr.prefix === 31) {
      tags.push({ key: "ip.prop.pointToPoint", tone: "neutral", rfc: "RFC 3021" });
    }
    return {
      addressTypeKey: "ip.type.unicast",
      addressTypeTone: "primary",
      scopeKey: "ip.scope.global",
      scopeTone: "primary",
      routableKey: "ip.routable.yes",
      classfulClass,
      tags,
      spansMultiple: false,
    };
  } else {
    // IPv6 outside all allocated ranges -> IETF Reserved
    const tags: NetworkTag[] = [{ key: "ip.prop.reserved", tone: "neutral", rfc: "RFC 4291" }];
    if (cidr.prefix === 128) {
      tags.push({ key: "ip.prop.singleHost", tone: "neutral" });
    }
    return {
      addressTypeKey: "ip.type.reserved",
      addressTypeTone: "neutral",
      scopeKey: "ip.scope.reserved",
      scopeTone: "neutral",
      routableKey: "ip.routable.no",
      tags,
      spansMultiple: false,
    };
  }
}

// --- Overlap Comparison ---

function formatPowerOfTwoCoverage(overlapHostBits: number, targetHostBits: number): string {
  const diff = targetHostBits - overlapHostBits;
  if (diff <= 0) return "100%";
  if (diff <= 20) {
    const pct = (100 / Math.pow(2, diff));
    if (pct >= 0.01) {
      return `${Number(pct.toFixed(4))}%`;
    }
    return `${pct.toFixed(6)}%`;
  }
  return `< 0.0001% (1 / 2^${diff})`;
}

export function compareCidrs(main: ParsedCidr, ref: ParsedCidr): OverlapResult {
  if (main.version !== ref.version) {
    return {
      relation: "version-mismatch",
      overlaps: false,
    };
  }

  const version = main.version;
  const overlapStart = main.network > ref.network ? main.network : ref.network;
  const overlapEnd = main.broadcast < ref.broadcast ? main.broadcast : ref.broadcast;

  if (overlapStart > overlapEnd) {
    // Disjoint: check adjacency and supernet mergeability
    const adjacent = main.broadcast + 1n === ref.network || ref.broadcast + 1n === main.network;
    let canMergeSupernet: string | undefined;

    if (adjacent && main.prefix === ref.prefix && main.prefix > 0) {
      const parentPrefix = main.prefix - 1;
      const lower = main.network < ref.network ? main.network : ref.network;
      const parent = buildParsedCidr(lower, parentPrefix, version);
      // Mergeable iff lower is aligned to parent boundary
      if (parent.network === lower) {
        canMergeSupernet = parent.canonicalCidr;
      }
    }

    return {
      relation: "disjoint",
      overlaps: false,
      adjacent,
      canMergeSupernet,
    };
  }

  let relation: OverlapRelation;
  let overlapCidrObj: ParsedCidr;

  if (main.network === ref.network && main.broadcast === ref.broadcast) {
    relation = "identical";
    overlapCidrObj = main;
  } else if (main.network <= ref.network && main.broadcast >= ref.broadcast) {
    relation = "main-contains-ref";
    overlapCidrObj = ref;
  } else {
    relation = "ref-contains-main";
    overlapCidrObj = main;
  }

  const overlapCount = overlapEnd - overlapStart + 1n;

  return {
    relation,
    overlaps: true,
    overlapStartStr: formatIp(overlapStart, version),
    overlapEndStr: formatIp(overlapEnd, version),
    overlapCidr: overlapCidrObj.canonicalCidr,
    overlapCount,
    overlapHostBits: overlapCidrObj.hostBits,
    mainCoveragePct: formatPowerOfTwoCoverage(overlapCidrObj.hostBits, main.hostBits),
    refCoveragePct: formatPowerOfTwoCoverage(overlapCidrObj.hostBits, ref.hostBits),
  };
}

// --- Split Functionality ---

export function splitCidr(
  cidr: ParsedCidr,
  parts: 2 | 4 | 8,
): { ok: true; subnets: SplitSubnet[]; newPrefix: number } | { ok: false; neededBits: number } {
  const extraBits = parts === 2 ? 1 : parts === 4 ? 2 : 3;
  const newPrefix = cidr.prefix + extraBits;
  if (newPrefix > cidr.bits) {
    return { ok: false, neededBits: extraBits };
  }

  const step = 1n << BigInt(cidr.bits - newPrefix);
  const subnets: SplitSubnet[] = [];

  for (let i = 0; i < parts; i++) {
    const net = cidr.network + BigInt(i) * step;
    const sub = buildParsedCidr(net, newPrefix, cidr.version);
    subnets.push({
      index: i + 1,
      cidr: sub.canonicalCidr,
      networkStr: sub.networkStr,
      broadcastStr: sub.broadcastStr,
      firstUsableStr: sub.firstUsableStr,
      lastUsableStr: sub.lastUsableStr,
      totalAddresses: sub.totalAddresses,
      usableHostCount: sub.usableHostCount,
      prefix: newPrefix,
      hostBits: sub.hostBits,
    });
  }

  return { ok: true, subnets, newPrefix };
}

// --- Extend (Supernet) Functionality ---

export function extendCidr(
  cidr: ParsedCidr,
  factor: 2 | 4 | 8 = 2,
): { ok: true; data: ExtendResult } | { ok: false; neededBits: number } {
  const shiftBits = factor === 2 ? 1 : factor === 4 ? 2 : 3;
  const newPrefix = cidr.prefix - shiftBits;
  if (newPrefix < 0) {
    return { ok: false, neededBits: shiftBits };
  }

  const supernet = buildParsedCidr(cidr.network, newPrefix, cidr.version);
  const step = 1n << BigInt(cidr.bits - cidr.prefix);
  const siblingCidrs: string[] = [];

  for (let i = 0; i < factor; i++) {
    const net = supernet.network + BigInt(i) * step;
    if (net !== cidr.network) {
      siblingCidrs.push(`${formatIp(net, cidr.version)}/${cidr.prefix}`);
    }
  }

  return {
    ok: true,
    data: {
      supernet,
      oldPrefix: cidr.prefix,
      newPrefix,
      factor,
      siblingCidrs,
    },
  };
}
