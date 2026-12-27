import { derivePublicKey, generateKeyPair, generatePresharedKey } from "./wg-crypto";

export interface WgExtraField {
  key: string;
  value: string;
}

export interface WgInterface {
  privateKey: string;
  address: string;
  listenPort: string;
  dns: string;
  mtu: string;
  table: string;
  fwMark: string;
  preUp: string[];
  postUp: string[];
  preDown: string[];
  postDown: string[];
  saveConfig: boolean;
  extra: WgExtraField[];
}

export interface WgPeer {
  id: string;
  name: string;
  publicKey: string;
  presharedKey: string;
  allowedIPs: string;
  endpoint: string;
  persistentKeepalive: string;
  extra: WgExtraField[];
}

export interface WgConfig {
  headerComments: string[];
  iface: WgInterface;
  peers: WgPeer[];
}

export interface ParseWgResult {
  config: WgConfig;
  warnings: string[];
}

let peerSeq = 1;
export function createPeerId(): string {
  return `peer-${Date.now().toString(36)}-${peerSeq++}`;
}

export function createEmptyInterface(): WgInterface {
  return {
    privateKey: "",
    address: "",
    listenPort: "",
    dns: "",
    mtu: "",
    table: "",
    fwMark: "",
    preUp: [],
    postUp: [],
    preDown: [],
    postDown: [],
    saveConfig: false,
    extra: [],
  };
}

export function createEmptyPeer(name = ""): WgPeer {
  return {
    id: createPeerId(),
    name,
    publicKey: "",
    presharedKey: "",
    allowedIPs: "",
    endpoint: "",
    persistentKeepalive: "",
    extra: [],
  };
}

/**
 * Parse a WireGuard / wg-quick .conf file into structured data.
 */
export function parseWgConfig(text: string): ParseWgResult {
  const lines = text.split(/\r?\n/);
  const config: WgConfig = {
    headerComments: [],
    iface: createEmptyInterface(),
    peers: [],
  };
  const warnings: string[] = [];

  type Section = "none" | "interface" | "peer";
  let section: Section = "none";
  let currentPeer: WgPeer | null = null;
  let pendingComments: string[] = [];
  let seenInterface = false;

  const appendCsv = (existing: string, added: string): string => {
    const a = existing.trim();
    const b = added.trim();
    if (!a) return b;
    if (!b) return a;
    return `${a}, ${b}`;
  };

  const extractPeerName = (comment: string): string => {
    const m = comment.match(/^Name\s*=\s*(.+)$/i);
    return m ? m[1].trim() : comment.trim();
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      if (section === "none" && pendingComments.length > 0) {
        config.headerComments.push(...pendingComments);
        pendingComments = [];
      }
      continue;
    }

    if (trimmed.startsWith("#") || trimmed.startsWith(";")) {
      const commentBody = trimmed.replace(/^[#;]+\s*/, "").trim();
      if (section === "none") {
        pendingComments.push(commentBody);
      } else {
        // Comments inside or before next [Peer]
        pendingComments.push(commentBody);
      }
      continue;
    }

    const secMatch = trimmed.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      const secName = secMatch[1].trim().toLowerCase();
      if (secName === "interface") {
        if (pendingComments.length > 0 && !seenInterface) {
          config.headerComments.push(...pendingComments);
        }
        pendingComments = [];
        section = "interface";
        seenInterface = true;
        currentPeer = null;
      } else if (secName === "peer") {
        const peerName =
          pendingComments.length > 0
            ? extractPeerName(pendingComments[pendingComments.length - 1])
            : "";
        pendingComments = [];
        currentPeer = createEmptyPeer(peerName);
        config.peers.push(currentPeer);
        section = "peer";
      } else {
        warnings.push(`Line ${i + 1}: Unknown section [${secMatch[1]}]`);
        pendingComments = [];
        section = "none";
        currentPeer = null;
      }
      continue;
    }

    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) {
      warnings.push(`Line ${i + 1}: Ignored unrecognized line "${trimmed}"`);
      continue;
    }

    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();
    const lowerKey = key.toLowerCase();

    if (section === "interface") {
      // If a comment was inside [Interface], discard or keep in header
      pendingComments = [];
      switch (lowerKey) {
        case "privatekey":
          config.iface.privateKey = value;
          break;
        case "address":
          config.iface.address = appendCsv(config.iface.address, value);
          break;
        case "listenport":
          config.iface.listenPort = value;
          break;
        case "dns":
          config.iface.dns = appendCsv(config.iface.dns, value);
          break;
        case "mtu":
          config.iface.mtu = value;
          break;
        case "table":
          config.iface.table = value;
          break;
        case "fwmark":
          config.iface.fwMark = value;
          break;
        case "preup":
          if (value) config.iface.preUp.push(value);
          break;
        case "postup":
          if (value) config.iface.postUp.push(value);
          break;
        case "predown":
          if (value) config.iface.preDown.push(value);
          break;
        case "postdown":
          if (value) config.iface.postDown.push(value);
          break;
        case "saveconfig":
          config.iface.saveConfig = value.toLowerCase() === "true";
          break;
        default:
          config.iface.extra.push({ key, value });
          break;
      }
    } else if (section === "peer" && currentPeer) {
      // If a comment appeared right after [Peer] before keys and peer has no name yet, use it as name
      if (!currentPeer.name && pendingComments.length > 0) {
        currentPeer.name = extractPeerName(pendingComments[pendingComments.length - 1]);
      }
      pendingComments = [];
      switch (lowerKey) {
        case "publickey":
          currentPeer.publicKey = value;
          break;
        case "presharedkey":
          currentPeer.presharedKey = value;
          break;
        case "allowedips":
          currentPeer.allowedIPs = appendCsv(currentPeer.allowedIPs, value);
          break;
        case "endpoint":
          currentPeer.endpoint = value;
          break;
        case "persistentkeepalive":
          currentPeer.persistentKeepalive = value;
          break;
        default:
          currentPeer.extra.push({ key, value });
          break;
      }
    } else {
      warnings.push(`Line ${i + 1}: Directive "${key}" outside [Interface] or [Peer]`);
    }
  }

  if (!seenInterface && config.peers.length === 0 && text.trim()) {
    warnings.push("No [Interface] or [Peer] section found.");
  }

  return { config, warnings };
}

/**
 * Serialize a structured WgConfig back into wg-quick .conf text.
 */
export function serializeWgConfig(config: WgConfig): string {
  const out: string[] = [];

  for (const comment of config.headerComments) {
    if (comment.trim()) {
      out.push(`# ${comment.trim()}`);
    }
  }

  out.push("[Interface]");
  const iface = config.iface;
  if (iface.privateKey.trim()) out.push(`PrivateKey = ${iface.privateKey.trim()}`);
  if (iface.address.trim()) out.push(`Address = ${iface.address.trim()}`);
  if (iface.listenPort.trim()) out.push(`ListenPort = ${iface.listenPort.trim()}`);
  if (iface.dns.trim()) out.push(`DNS = ${iface.dns.trim()}`);
  if (iface.mtu.trim()) out.push(`MTU = ${iface.mtu.trim()}`);
  if (iface.table.trim()) out.push(`Table = ${iface.table.trim()}`);
  if (iface.fwMark.trim()) out.push(`FwMark = ${iface.fwMark.trim()}`);
  for (const cmd of iface.preUp) {
    if (cmd.trim()) out.push(`PreUp = ${cmd.trim()}`);
  }
  for (const cmd of iface.postUp) {
    if (cmd.trim()) out.push(`PostUp = ${cmd.trim()}`);
  }
  for (const cmd of iface.preDown) {
    if (cmd.trim()) out.push(`PreDown = ${cmd.trim()}`);
  }
  for (const cmd of iface.postDown) {
    if (cmd.trim()) out.push(`PostDown = ${cmd.trim()}`);
  }
  if (iface.saveConfig) out.push("SaveConfig = true");
  for (const extra of iface.extra) {
    if (extra.key.trim() && extra.value.trim()) {
      out.push(`${extra.key.trim()} = ${extra.value.trim()}`);
    }
  }

  for (const peer of config.peers) {
    out.push("");
    out.push("[Peer]");
    if (peer.name.trim()) {
      out.push(`#Name = ${peer.name.trim()}`);
    }
    if (peer.publicKey.trim()) out.push(`PublicKey = ${peer.publicKey.trim()}`);
    if (peer.presharedKey.trim()) out.push(`PresharedKey = ${peer.presharedKey.trim()}`);
    if (peer.allowedIPs.trim()) out.push(`AllowedIPs = ${peer.allowedIPs.trim()}`);
    if (peer.endpoint.trim()) out.push(`Endpoint = ${peer.endpoint.trim()}`);
    if (peer.persistentKeepalive.trim()) {
      out.push(`PersistentKeepalive = ${peer.persistentKeepalive.trim()}`);
    }
    for (const extra of peer.extra) {
      if (extra.key.trim() && extra.value.trim()) {
        out.push(`${extra.key.trim()} = ${extra.value.trim()}`);
      }
    }
  }

  return out.join("\n") + "\n";
}

// ============================================================================
// IPv4 / IPv6 CIDR Helpers
// ============================================================================

export function parseIPv4(ip: string): number | null {
  const parts = ip.trim().split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    num = ((num << 8) | n) >>> 0;
  }
  return num;
}

export function formatIPv4(num: number): string {
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join(".");
}

export interface ParsedIPv4Cidr {
  ip: number;
  prefix: number;
  network: number;
  broadcast: number;
}

export function parseIPv4Cidr(cidr: string): ParsedIPv4Cidr | null {
  const trimmed = cidr.trim();
  const [ipPart, prefixPart] = trimmed.split("/");
  const ip = parseIPv4(ipPart);
  if (ip === null) return null;
  const prefix = prefixPart !== undefined ? Number(prefixPart) : 32;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (ip & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  return { ip, prefix, network, broadcast };
}

export function formatIPv4Subnet(cidr: string): string | null {
  const parsed = parseIPv4Cidr(cidr);
  if (!parsed) return null;
  return `${formatIPv4(parsed.network)}/${parsed.prefix}`;
}

export function parseIPv6(ip: string): bigint | null {
  const trimmed = ip.trim().toLowerCase();
  if (!trimmed || trimmed.includes(".")) return null;
  const halves = trimmed.split("::");
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (!part) return [];
    const segs = part.split(":");
    const nums: number[] = [];
    for (const s of segs) {
      if (!/^[0-9a-f]{1,4}$/.test(s)) return null;
      nums.push(parseInt(s, 16));
    }
    return nums;
  };

  const left = parseGroups(halves[0]);
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (!left || !right) return null;

  let groups: number[];
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...new Array(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  let val = 0n;
  for (const g of groups) {
    val = (val << 16n) | BigInt(g);
  }
  return val;
}

export function formatIPv6(val: bigint): string {
  const groups: number[] = [];
  for (let i = 7; i >= 0; i--) {
    groups.push(Number((val >> BigInt(i * 16)) & 0xffffn));
  }
  // Find longest run of zeros for :: compression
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
  const before = groups.slice(0, bestStart).map((g) => g.toString(16)).join(":");
  const after = groups.slice(bestStart + bestLen).map((g) => g.toString(16)).join(":");
  return `${before}::${after}`;
}

export interface ParsedIPv6Cidr {
  ip: bigint;
  prefix: number;
  network: bigint;
}

export function parseIPv6Cidr(cidr: string): ParsedIPv6Cidr | null {
  const trimmed = cidr.trim();
  const [ipPart, prefixPart] = trimmed.split("/");
  const ip = parseIPv6(ipPart);
  if (ip === null) return null;
  const prefix = prefixPart !== undefined ? Number(prefixPart) : 128;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 128) return null;
  const shift = BigInt(128 - prefix);
  const mask = prefix === 0 ? 0n : (((1n << 128n) - 1n) >> shift) << shift;
  return { ip, prefix, network: ip & mask };
}

export function formatIPv6Subnet(cidr: string): string | null {
  const parsed = parseIPv6Cidr(cidr);
  if (!parsed) return null;
  return `${formatIPv6(parsed.network)}/${parsed.prefix}`;
}

export function splitAddressList(csv: string): string[] {
  return csv
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Given a WireGuard server config, compute the next available client IPv4 (and IPv6 if present)
 * based on `[Interface].Address` and all existing `[Peer].AllowedIPs`.
 */
export function suggestNextClientAddresses(config: WgConfig): {
  ipv4?: string;
  ipv4Subnet?: string;
  ipv6?: string;
  ipv6Subnet?: string;
} {
  const ifaceAddrs = splitAddressList(config.iface.address);
  let v4Base: ParsedIPv4Cidr | null = null;
  let v6Base: ParsedIPv6Cidr | null = null;

  for (const addr of ifaceAddrs) {
    if (!v4Base) {
      const p4 = parseIPv4Cidr(addr);
      if (p4) v4Base = p4;
    }
    if (!v6Base) {
      const p6 = parseIPv6Cidr(addr);
      if (p6) v6Base = p6;
    }
  }

  const usedV4 = new Set<number>();
  const usedV6 = new Set<bigint>();

  if (v4Base) {
    usedV4.add(v4Base.ip);
    usedV4.add(v4Base.network);
    if (v4Base.prefix <= 30) usedV4.add(v4Base.broadcast);
  }
  if (v6Base) {
    usedV6.add(v6Base.ip);
    usedV6.add(v6Base.network);
  }

  for (const peer of config.peers) {
    for (const allowed of splitAddressList(peer.allowedIPs)) {
      const p4 = parseIPv4Cidr(allowed);
      if (p4) usedV4.add(p4.ip);
      const p6 = parseIPv6Cidr(allowed);
      if (p6) usedV6.add(p6.ip);
    }
  }

  const result: {
    ipv4?: string;
    ipv4Subnet?: string;
    ipv6?: string;
    ipv6Subnet?: string;
  } = {};

  if (v4Base) {
    result.ipv4Subnet = `${formatIPv4(v4Base.network)}/${v4Base.prefix}`;
    const start = v4Base.network + 1;
    const end = v4Base.prefix <= 30 ? v4Base.broadcast - 1 : v4Base.broadcast;
    const limit = Math.min(end, start + 4096);
    for (let candidate = start; candidate <= limit; candidate++) {
      if (!usedV4.has(candidate >>> 0)) {
        result.ipv4 = `${formatIPv4(candidate >>> 0)}/32`;
        break;
      }
    }
  }

  if (v6Base) {
    result.ipv6Subnet = `${formatIPv6(v6Base.network)}/${v6Base.prefix}`;
    for (let offset = 1n; offset <= 4096n; offset++) {
      const candidate = v6Base.network + offset;
      if (!usedV6.has(candidate)) {
        result.ipv6 = `${formatIPv6(candidate)}/128`;
        break;
      }
    }
  }

  return result;
}

/**
 * Derive the host address with /32 (IPv4) or /128 (IPv6) for AllowedIPs.
 */
export function toHostAllowedIps(addressCsv: string): string {
  const parts = splitAddressList(addressCsv);
  const out: string[] = [];
  for (const part of parts) {
    const p4 = parseIPv4Cidr(part);
    if (p4) {
      out.push(`${formatIPv4(p4.ip)}/32`);
      continue;
    }
    const p6 = parseIPv6Cidr(part);
    if (p6) {
      out.push(`${formatIPv6(p6.ip)}/128`);
      continue;
    }
    out.push(part);
  }
  return out.join(", ");
}

/**
 * Derive address with subnet prefix (e.g. from server Address `10.10.0.1/24` + client `10.10.0.2/32` -> `10.10.0.2/24`).
 */
export function withSubnetPrefix(hostCsv: string, referenceSubnetCsv: string): string {
  const refParts = splitAddressList(referenceSubnetCsv);
  let v4Prefix = 24;
  let v6Prefix = 64;
  for (const r of refParts) {
    const p4 = parseIPv4Cidr(r);
    if (p4) v4Prefix = p4.prefix;
    const p6 = parseIPv6Cidr(r);
    if (p6) v6Prefix = p6.prefix;
  }

  return splitAddressList(hostCsv)
    .map((h) => {
      const p4 = parseIPv4Cidr(h);
      if (p4) return `${formatIPv4(p4.ip)}/${v4Prefix}`;
      const p6 = parseIPv6Cidr(h);
      if (p6) return `${formatIPv6(p6.ip)}/${v6Prefix}`;
      return h;
    })
    .join(", ");
}

// ============================================================================
// Topology Generators (Point-to-Point & Hub-and-Spoke)
// ============================================================================

export type NatPreset = "none" | "iptables" | "nftables";
export type ClientRouteMode = "full" | "subnet" | "custom";

export interface GeneratedConfFile {
  id: string;
  name: string;
  filename: string;
  role: "hub" | "spoke" | "peer";
  address: string;
  publicKey: string;
  content: string;
}

export interface P2pPeerInput {
  name: string;
  privateKey: string;
  addressV4: string;
  addressV6: string;
  listenPort: string;
  endpointHost: string;
  extraSubnets: string;
  dns: string;
  natPreset: NatPreset;
  wanInterface: string;
}

export interface P2pTopologyInput {
  peerA: P2pPeerInput;
  peerB: P2pPeerInput;
  enableIPv6: boolean;
  usePresharedKey: boolean;
  presharedKey: string;
  mtu: string;
  persistentKeepalive: string;
}

export interface HubInput {
  name: string;
  privateKey: string;
  endpointHost: string;
  listenPort: string;
  addressV4: string;
  addressV6: string;
  enableIPv6: boolean;
  dns: string;
  mtu: string;
  natPreset: NatPreset;
  wanInterface: string;
  extraServerSubnets: string;
}

export interface SpokeInput {
  id: string;
  name: string;
  privateKey: string;
  presharedKey: string;
  addressV4: string;
  addressV6: string;
  routeMode: ClientRouteMode;
  customAllowedIPs: string;
  extraSubnets: string;
  dnsOverride: string;
  persistentKeepalive: string;
}

export function sanitizeFilename(name: string, fallback: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${cleaned || fallback}.conf`;
}

function buildNatHooks(
  preset: NatPreset,
  wanIface: string,
  enableIPv6: boolean,
): { postUp: string[]; postDown: string[] } {
  const wan = wanIface.trim() || "eth0";
  if (preset === "iptables") {
    const postUp = [
      `iptables -A FORWARD -i %i -j ACCEPT; iptables -A FORWARD -o %i -j ACCEPT; iptables -t nat -A POSTROUTING -o ${wan} -j MASQUERADE`,
    ];
    const postDown = [
      `iptables -D FORWARD -i %i -j ACCEPT; iptables -D FORWARD -o %i -j ACCEPT; iptables -t nat -D POSTROUTING -o ${wan} -j MASQUERADE`,
    ];
    if (enableIPv6) {
      postUp.push(
        `ip6tables -A FORWARD -i %i -j ACCEPT; ip6tables -A FORWARD -o %i -j ACCEPT; ip6tables -t nat -A POSTROUTING -o ${wan} -j MASQUERADE`,
      );
      postDown.push(
        `ip6tables -D FORWARD -i %i -j ACCEPT; ip6tables -D FORWARD -o %i -j ACCEPT; ip6tables -t nat -D POSTROUTING -o ${wan} -j MASQUERADE`,
      );
    }
    return { postUp, postDown };
  }
  if (preset === "nftables") {
    const postUp = [
      `nft add table inet wg_nat; nft add chain inet wg_nat postrouting '{ type nat hook postrouting priority srcnat; policy accept; }'; nft add rule inet wg_nat postrouting oifname "${wan}" masquerade`,
    ];
    const postDown = [`nft delete table inet wg_nat`];
    return { postUp, postDown };
  }
  return { postUp: [], postDown: [] };
}

function formatEndpoint(host: string, port: string): string {
  const h = host.trim();
  const p = port.trim();
  if (!h) return "";
  // If user already included :port (and not a bare IPv6 without brackets)
  if (/^\[.+\]:\d+$/.test(h) || (/^[^:]+:\d+$/.test(h))) {
    return h;
  }
  const hostFormatted = h.includes(":") && !h.startsWith("[") ? `[${h}]` : h;
  return p ? `${hostFormatted}:${p}` : hostFormatted;
}

function combineAddresses(v4: string, v6: string, enableIPv6: boolean): string {
  const parts: string[] = [];
  if (v4.trim()) parts.push(v4.trim());
  if (enableIPv6 && v6.trim()) parts.push(v6.trim());
  return parts.join(", ");
}

function combineCsv(...values: string[]): string {
  const items: string[] = [];
  for (const v of values) {
    for (const part of splitAddressList(v)) {
      if (!items.includes(part)) items.push(part);
    }
  }
  return items.join(", ");
}

/**
 * Generate both Peer A and Peer B wg.conf files for a Point-to-Point tunnel.
 */
export function generateP2pConfigs(input: P2pTopologyInput): GeneratedConfFile[] {
  const pubA = derivePublicKey(input.peerA.privateKey);
  const pubB = derivePublicKey(input.peerB.privateKey);

  const buildSide = (
    local: P2pPeerInput,
    localPub: string,
    remote: P2pPeerInput,
    remotePub: string,
    fallbackName: string,
  ): GeneratedConfFile => {
    const localAddr = combineAddresses(local.addressV4, local.addressV6, input.enableIPv6);
    const remoteAddr = combineAddresses(remote.addressV4, remote.addressV6, input.enableIPv6);
    const remoteHostAllowed = toHostAllowedIps(remoteAddr);
    const allowedIPs = combineCsv(remoteHostAllowed, remote.extraSubnets);
    const hooks = buildNatHooks(local.natPreset, local.wanInterface, input.enableIPv6);
    const remoteEndpoint = formatEndpoint(remote.endpointHost, remote.listenPort);

    const cfg: WgConfig = {
      headerComments: [`WireGuard Point-to-Point: ${local.name || fallbackName}`],
      iface: {
        ...createEmptyInterface(),
        privateKey: local.privateKey.trim(),
        address: localAddr,
        listenPort: local.listenPort.trim(),
        dns: local.dns.trim(),
        mtu: input.mtu.trim(),
        postUp: hooks.postUp,
        postDown: hooks.postDown,
      },
      peers: [
        {
          id: createPeerId(),
          name: remote.name || "Remote Peer",
          publicKey: remotePub,
          presharedKey: input.usePresharedKey ? input.presharedKey.trim() : "",
          allowedIPs,
          endpoint: remoteEndpoint,
          persistentKeepalive: remoteEndpoint ? input.persistentKeepalive.trim() : "",
          extra: [],
        },
      ],
    };

    const displayName = local.name.trim() || fallbackName;
    return {
      id: fallbackName,
      name: displayName,
      filename: sanitizeFilename(displayName, fallbackName),
      role: "peer",
      address: localAddr,
      publicKey: localPub,
      content: serializeWgConfig(cfg),
    };
  };

  return [
    buildSide(input.peerA, pubA, input.peerB, pubB, "peer-a"),
    buildSide(input.peerB, pubB, input.peerA, pubA, "peer-b"),
  ];
}

/**
 * Generate Hub (Server) and all Spoke (Client) wg.conf files for a Hub-and-Spoke topology.
 */
export function generateHubSpokeConfigs(
  hub: HubInput,
  spokes: SpokeInput[],
  usePresharedKey: boolean,
): GeneratedConfFile[] {
  const hubPub = derivePublicKey(hub.privateKey);
  const hubAddr = combineAddresses(hub.addressV4, hub.addressV6, hub.enableIPv6);
  const hubEndpoint = formatEndpoint(hub.endpointHost, hub.listenPort);
  const hooks = buildNatHooks(hub.natPreset, hub.wanInterface, hub.enableIPv6);

  const v4Subnet = formatIPv4Subnet(hub.addressV4) ?? "";
  const v6Subnet = hub.enableIPv6 ? (formatIPv6Subnet(hub.addressV6) ?? "") : "";
  const vpnSubnets = combineCsv(v4Subnet, v6Subnet, hub.extraServerSubnets);

  const hubPeers: WgPeer[] = [];
  const spokeFiles: GeneratedConfFile[] = [];

  for (let idx = 0; idx < spokes.length; idx++) {
    const spoke = spokes[idx];
    const spokePub = derivePublicKey(spoke.privateKey);
    const spokeName = spoke.name.trim() || `client-${idx + 1}`;
    const spokeAddr = combineAddresses(spoke.addressV4, spoke.addressV6, hub.enableIPv6);
    const spokeAllowedOnHub = combineCsv(toHostAllowedIps(spokeAddr), spoke.extraSubnets);
    const psk = usePresharedKey ? spoke.presharedKey.trim() : "";

    hubPeers.push({
      id: spoke.id,
      name: spokeName,
      publicKey: spokePub,
      presharedKey: psk,
      allowedIPs: spokeAllowedOnHub,
      endpoint: "",
      persistentKeepalive: "",
      extra: [],
    });

    let clientAllowedIPs: string;
    if (spoke.routeMode === "full") {
      clientAllowedIPs = hub.enableIPv6 ? "0.0.0.0/0, ::/0" : "0.0.0.0/0";
    } else if (spoke.routeMode === "subnet") {
      clientAllowedIPs = vpnSubnets || toHostAllowedIps(hubAddr);
    } else {
      clientAllowedIPs = spoke.customAllowedIPs.trim() || vpnSubnets || "0.0.0.0/0";
    }

    const spokeCfg: WgConfig = {
      headerComments: [`WireGuard Client: ${spokeName}`],
      iface: {
        ...createEmptyInterface(),
        privateKey: spoke.privateKey.trim(),
        address: spokeAddr,
        dns: (spoke.dnsOverride.trim() || hub.dns.trim()),
        mtu: hub.mtu.trim(),
      },
      peers: [
        {
          id: createPeerId(),
          name: hub.name.trim() || "Hub Server",
          publicKey: hubPub,
          presharedKey: psk,
          allowedIPs: clientAllowedIPs,
          endpoint: hubEndpoint,
          persistentKeepalive: spoke.persistentKeepalive.trim(),
          extra: [],
        },
      ],
    };

    spokeFiles.push({
      id: spoke.id,
      name: spokeName,
      filename: sanitizeFilename(spokeName, `client-${idx + 1}`),
      role: "spoke",
      address: spokeAddr,
      publicKey: spokePub,
      content: serializeWgConfig(spokeCfg),
    });
  }

  const hubName = hub.name.trim() || "server";
  const hubCfg: WgConfig = {
    headerComments: [`WireGuard Hub Server: ${hubName}`],
    iface: {
      ...createEmptyInterface(),
      privateKey: hub.privateKey.trim(),
      address: hubAddr,
      listenPort: hub.listenPort.trim(),
      mtu: hub.mtu.trim(),
      postUp: hooks.postUp,
      postDown: hooks.postDown,
    },
    peers: hubPeers,
  };

  const hubFile: GeneratedConfFile = {
    id: "hub",
    name: hubName,
    filename: sanitizeFilename(hubName, "wg0"),
    role: "hub",
    address: hubAddr,
    publicKey: hubPub,
    content: serializeWgConfig(hubCfg),
  };

  return [hubFile, ...spokeFiles];
}

/**
 * Create a fresh default Spoke entry with auto-assigned next IP in hub subnet.
 */
export function createDefaultSpoke(
  index: number,
  hubAddressV4: string,
  hubAddressV6: string,
  existingSpokes: SpokeInput[],
): SpokeInput {
  const { privateKey } = generateKeyPair();
  const presharedKey = generatePresharedKey();

  const tempCfg: WgConfig = {
    headerComments: [],
    iface: {
      ...createEmptyInterface(),
      address: combineAddresses(hubAddressV4, hubAddressV6, true),
    },
    peers: existingSpokes.map((s) => ({
      ...createEmptyPeer(s.name),
      allowedIPs: combineAddresses(s.addressV4, s.addressV6, true),
    })),
  };

  const next = suggestNextClientAddresses(tempCfg);
  const v4Prefix = parseIPv4Cidr(hubAddressV4)?.prefix ?? 24;
  const v6Prefix = parseIPv6Cidr(hubAddressV6)?.prefix ?? 64;

  const addressV4 = next.ipv4
    ? `${next.ipv4.split("/")[0]}/${v4Prefix}`
    : `10.10.0.${index + 2}/24`;
  const addressV6 = next.ipv6
    ? `${next.ipv6.split("/")[0]}/${v6Prefix}`
    : `fd10:10::${index + 2}/64`;

  return {
    id: createPeerId(),
    name: `client-${index + 1}`,
    privateKey,
    presharedKey,
    addressV4,
    addressV6,
    routeMode: "full",
    customAllowedIPs: "",
    extraSubnets: "",
    dnsOverride: "",
    persistentKeepalive: "25",
  };
}

/**
 * Build a sample WireGuard Server wg.conf for the Editor tab.
 */
export function createSampleServerConfig(): string {
  const server = generateKeyPair();
  const c1 = generateKeyPair();
  const c2 = generateKeyPair();
  const psk = generatePresharedKey();

  const cfg: WgConfig = {
    headerComments: ["WireGuard Server (wg0)"],
    iface: {
      ...createEmptyInterface(),
      privateKey: server.privateKey,
      address: "10.8.0.1/24, fd08:8::1/64",
      listenPort: "51820",
      postUp: [
        'nft add table inet wg_nat; nft add chain inet wg_nat postrouting \'{ type nat hook postrouting priority srcnat; policy accept; }\'; nft add rule inet wg_nat postrouting oifname "eth0" masquerade',
      ],
      postDown: ["nft delete table inet wg_nat"],
    },
    peers: [
      {
        id: createPeerId(),
        name: "laptop",
        publicKey: c1.publicKey,
        presharedKey: psk,
        allowedIPs: "10.8.0.2/32, fd08:8::2/128",
        endpoint: "",
        persistentKeepalive: "",
        extra: [],
      },
      {
        id: createPeerId(),
        name: "phone",
        publicKey: c2.publicKey,
        presharedKey: "",
        allowedIPs: "10.8.0.3/32, fd08:8::3/128",
        endpoint: "",
        persistentKeepalive: "",
        extra: [],
      },
    ],
  };

  return serializeWgConfig(cfg);
}

// ============================================================================
// Lightweight Store-Only ZIP Builder (for "Download All .zip")
// ============================================================================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildZipArchive(files: { filename: string; content: string }[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.filename);
    const dataBytes = encoder.encode(file.content);
    const crc = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // store
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + endRecord.length;
  const result = new Uint8Array(totalSize);
  let pos = 0;
  for (const p of localParts) {
    result.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    result.set(p, pos);
    pos += p.length;
  }
  result.set(endRecord, pos);
  return result;
}
