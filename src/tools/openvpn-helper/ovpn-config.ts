/**
 * OpenVPN server.conf / client.conf parser, serializer, version-aware generator,
 * CCD (client-config-dir) builder, and server-to-client config deriver.
 */
import type { OpenVpnPkiBundle } from "./ovpn-crypto";

export type OpenVpnVersion = "2.7" | "2.6" | "2.5" | "2.4";
export type OvpnProto = "udp" | "tcp" | "udp4" | "tcp4" | "udp6" | "tcp6";
export type OvpnDev = "tun" | "tap";
export type OvpnTopology = "subnet" | "net30" | "p2p";
export type OvpnTlsAuthMode = "tls-crypt" | "tls-auth" | "none";
export type OvpnDhMode = "none" | "inline-ffdhe2048";
export type OvpnRedirectMode = "none" | "def1" | "all";
export type OvpnConfigRole = "server" | "client";

export interface CcdClientEntry {
  id: string;
  commonName: string;
  staticIp: string;
  staticIpv6: string;
  iroutes: string; // comma or newline separated: "192.168.10.0/24" or "192.168.10.0 255.255.255.0"
  pushRoutes: string; // optional per-client push routes
  disabled: boolean;
  extraLines: string;
}

export interface ServerGenOptions {
  version: OpenVpnVersion;
  proto: OvpnProto;
  port: string;
  dev: OvpnDev;
  topology: OvpnTopology;
  subnetV4: string; // e.g. "10.8.0.0/24"
  enableIpv6: boolean;
  subnetV6: string; // e.g. "fd08:8::/64"
  tlsMode: OvpnTlsAuthMode;
  dhMode: OvpnDhMode;
  dataCiphers: string;
  authDigest: string;
  tlsVersionMin: string;
  redirectMode: OvpnRedirectMode;
  pushDns: string; // comma/newline separated
  pushRoutes: string; // comma/newline separated CIDR or "net mask"
  clientToClient: boolean;
  duplicateCn: boolean;
  remoteCertTlsClient: boolean;
  keepaliveInterval: string;
  keepaliveTimeout: string;
  maxClients: string;
  tunMtu: string;
  mssfix: string;
  persistKey: boolean;
  persistTun: boolean;
  explicitExitNotify: boolean;
  user: string;
  group: string;
  statusFile: string;
  verb: string;
  ccdDir: string;
  ccdExclusive: boolean;
  ccdClients: CcdClientEntry[];
}

export interface GeneratedFileItem {
  path: string; // e.g. "server.conf" or "ccd/alice"
  label: string;
  content: string;
  kind: "server" | "ccd" | "ca-key";
}

export interface GeneratedServerBundle {
  serverConf: string;
  ccdFiles: GeneratedFileItem[];
  allFiles: GeneratedFileItem[];
  hasCcd: boolean;
}

export interface OvpnRemote {
  host: string;
  port: string;
  proto: string;
}

export interface OvpnExtraDirective {
  key: string;
  value: string;
}

export type InlineBlockTag =
  | "ca"
  | "cert"
  | "key"
  | "dh"
  | "tls-crypt"
  | "tls-auth"
  | "tls-crypt-v2"
  | "crl-verify"
  | "extra-certs"
  | "secret";

export const INLINE_BLOCK_TAGS: readonly InlineBlockTag[] = [
  "ca",
  "cert",
  "key",
  "dh",
  "tls-crypt",
  "tls-auth",
  "tls-crypt-v2",
  "crl-verify",
  "extra-certs",
  "secret",
];

export interface OvpnConfig {
  role: OvpnConfigRole;
  headerComments: string[];
  // Basic / Network
  dev: string;
  proto: string;
  port: string;
  local: string;
  remotes: OvpnRemote[];
  topology: string;
  // Server-specific
  serverNetwork: string;
  serverNetmask: string;
  serverIpv6: string;
  ifconfigPoolPersist: string;
  clientConfigDir: string;
  ccdExclusive: boolean;
  clientToClient: boolean;
  duplicateCn: boolean;
  maxClients: string;
  // Client-specific
  nobind: boolean;
  resolvRetry: string;
  remoteRandom: boolean;
  authUserPass: boolean;
  authUserPassFile: string;
  // Routes & Push
  pushes: string[];
  routes: string[];
  routeNopull: boolean;
  redirectGateway: string;
  // Crypto & TLS
  dataCiphers: string;
  dataCiphersFallback: string;
  ncpCiphers: string;
  cipher: string;
  auth: string;
  tlsVersionMin: string;
  remoteCertTls: string;
  keyDirection: string;
  ecdhCurve: string;
  dh: string; // "none" or external file path (when not inline)
  // File references for certs/keys when not inline
  caFile: string;
  certFile: string;
  keyFile: string;
  tlsCryptFile: string;
  tlsAuthFile: string;
  tlsCryptV2File: string;
  crlVerifyFile: string;
  // Keepalive, Tuning & Runtime
  keepalive: string;
  tunMtu: string;
  mssfix: string;
  persistKey: boolean;
  persistTun: boolean;
  explicitExitNotify: string;
  allowCompression: string;
  compress: string;
  user: string;
  group: string;
  status: string;
  log: string;
  logAppend: string;
  verb: string;
  mute: string;
  // Inline XML-style PEM blocks
  inlineBlocks: Partial<Record<InlineBlockTag, string>>;
  // Preserved unknown/custom directives
  extra: OvpnExtraDirective[];
}

export interface ParseOvpnResult {
  config: OvpnConfig;
  warnings: string[];
  detectedVersion: OpenVpnVersion;
}

export interface ClientFromServerOptions {
  remoteHost: string;
  remotePort: string;
  version: OpenVpnVersion;
  clientName: string;
  certMode: "auto-sign" | "manual-inline" | "external-placeholder";
  manualCertPem?: string;
  manualKeyPem?: string;
  signedCertPem?: string;
  signedKeyPem?: string;
  nobind: boolean;
  persistKey: boolean;
  persistTun: boolean;
  remoteCertTlsServer: boolean;
  resolvRetry: string;
  redirectGateway: "" | "def1" | "all";
  authUserPass: boolean;
  verb: string;
  extraDirectives: string;
}

// ============================================================================
// Version Defaults & Helpers
// ============================================================================

export const VERSION_DEFAULTS: Record<
  OpenVpnVersion,
  {
    dataCiphers: string;
    fallbackCipher: string;
    tlsVersionMin: string;
    supportsDataCiphers: boolean;
    supportsAllowCompression: boolean;
    supportsChacha: boolean;
    supportsTls13: boolean;
  }
> = {
  "2.7": {
    dataCiphers: "AES-256-GCM:AES-128-GCM:CHACHA20-POLY1305",
    fallbackCipher: "",
    tlsVersionMin: "1.2",
    supportsDataCiphers: true,
    supportsAllowCompression: false,
    supportsChacha: true,
    supportsTls13: true,
  },
  "2.6": {
    dataCiphers: "AES-256-GCM:AES-128-GCM:CHACHA20-POLY1305",
    fallbackCipher: "AES-256-GCM",
    tlsVersionMin: "1.2",
    supportsDataCiphers: true,
    supportsAllowCompression: true,
    supportsChacha: true,
    supportsTls13: true,
  },
  "2.5": {
    dataCiphers: "AES-256-GCM:AES-128-GCM:CHACHA20-POLY1305",
    fallbackCipher: "AES-256-CBC",
    tlsVersionMin: "1.2",
    supportsDataCiphers: true,
    supportsAllowCompression: true,
    supportsChacha: true,
    supportsTls13: false,
  },
  "2.4": {
    dataCiphers: "AES-256-GCM:AES-128-GCM",
    fallbackCipher: "AES-256-CBC",
    tlsVersionMin: "1.2",
    supportsDataCiphers: false,
    supportsAllowCompression: false,
    supportsChacha: false,
    supportsTls13: false,
  },
};

let seqId = 1;
export function createCcdId(): string {
  return `ccd-${Date.now().toString(36)}-${seqId++}`;
}

export function sanitizeCnFilename(name: string): string {
  const cleaned = name.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned || "client";
}

// ============================================================================
// IPv4 / Subnet Helpers
// ============================================================================

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.trim().split(".");
  if (parts.length !== 4) return null;
  let val = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    val = (val << 8) | n;
  }
  return val >>> 0;
}

export function intToIpv4(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
}

export function prefixToIpv4Mask(prefix: number): string {
  const p = Math.max(0, Math.min(32, Math.floor(prefix)));
  const mask = p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0;
  return intToIpv4(mask);
}

export function parseIpv4Network(input: string): {
  network: string;
  netmask: string;
  prefix: number;
  netInt: number;
  broadcastInt: number;
} | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (trimmed.includes("/")) {
    const [ipStr, prefixStr] = trimmed.split("/");
    const ipInt = ipv4ToInt(ipStr);
    const prefix = Number(prefixStr);
    if (ipInt === null || !Number.isInteger(prefix) || prefix < 8 || prefix > 30) return null;
    const maskInt = (0xffffffff << (32 - prefix)) >>> 0;
    const netInt = (ipInt & maskInt) >>> 0;
    const broadcastInt = (netInt | (~maskInt >>> 0)) >>> 0;
    return {
      network: intToIpv4(netInt),
      netmask: intToIpv4(maskInt),
      prefix,
      netInt,
      broadcastInt,
    };
  }

  const parts = trimmed.split(/\s+/);
  if (parts.length === 2) {
    const ipInt = ipv4ToInt(parts[0]);
    const maskInt = ipv4ToInt(parts[1]);
    if (ipInt === null || maskInt === null) return null;
    let prefix = 0;
    for (let b = 31; b >= 0; b--) {
      if ((maskInt >>> b) & 1) prefix++;
      else break;
    }
    const netInt = (ipInt & maskInt) >>> 0;
    const broadcastInt = (netInt | (~maskInt >>> 0)) >>> 0;
    return {
      network: intToIpv4(netInt),
      netmask: parts[1],
      prefix,
      netInt,
      broadcastInt,
    };
  }

  return null;
}

/**
 * Normalize a route entry from CIDR ("192.168.1.0/24") or "net mask" into "net mask".
 */
export function normalizeRouteToNetMask(entry: string): string | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;
  const parsed = parseIpv4Network(trimmed);
  if (parsed) {
    return `${parsed.network} ${parsed.netmask}`;
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length >= 2 && ipv4ToInt(parts[0]) !== null && ipv4ToInt(parts[1]) !== null) {
    return `${parts[0]} ${parts[1]}`;
  }
  return null;
}

export function suggestNextCcdIp(subnetV4: string, existing: CcdClientEntry[]): string {
  const parsed = parseIpv4Network(subnetV4);
  if (!parsed) return "10.8.0.10";
  const used = new Set(existing.map((c) => c.staticIp.trim()));
  // Reserve .1 for server, start static pool at .10
  for (let offset = 10; offset < parsed.broadcastInt - parsed.netInt; offset++) {
    const candidate = intToIpv4((parsed.netInt + offset) >>> 0);
    if (!used.has(candidate)) return candidate;
  }
  for (let offset = 2; offset < 10; offset++) {
    const candidate = intToIpv4((parsed.netInt + offset) >>> 0);
    if (!used.has(candidate)) return candidate;
  }
  return intToIpv4((parsed.netInt + 2) >>> 0);
}

function splitList(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// ============================================================================
// Server Config & CCD Bundle Generator
// ============================================================================

export function createDefaultServerOptions(): ServerGenOptions {
  return {
    version: "2.6",
    proto: "udp",
    port: "1194",
    dev: "tun",
    topology: "subnet",
    subnetV4: "10.8.0.0/24",
    enableIpv6: false,
    subnetV6: "fd08:8::/64",
    tlsMode: "tls-crypt",
    dhMode: "none",
    dataCiphers: VERSION_DEFAULTS["2.6"].dataCiphers,
    authDigest: "SHA256",
    tlsVersionMin: "1.2",
    redirectMode: "def1",
    pushDns: "1.1.1.1, 8.8.8.8",
    pushRoutes: "",
    clientToClient: false,
    duplicateCn: false,
    remoteCertTlsClient: true,
    keepaliveInterval: "10",
    keepaliveTimeout: "120",
    maxClients: "",
    tunMtu: "",
    mssfix: "",
    persistKey: true,
    persistTun: true,
    explicitExitNotify: true,
    user: "nobody",
    group: "nogroup",
    statusFile: "openvpn-status.log",
    verb: "3",
    ccdDir: "ccd",
    ccdExclusive: false,
    ccdClients: [],
  };
}

export function generateServerBundle(
  opts: ServerGenOptions,
  pki: OpenVpnPkiBundle | null,
): GeneratedServerBundle {
  const net = parseIpv4Network(opts.subnetV4) ?? {
    network: "10.8.0.0",
    netmask: "255.255.255.0",
    prefix: 24,
    netInt: 0x0a080000,
    broadcastInt: 0x0a0800ff,
  };

  const verInfo = VERSION_DEFAULTS[opts.version];
  const lines: string[] = [];

  lines.push(`# OpenVPN Server Configuration (Target: OpenVPN ${opts.version})`);
  lines.push(`# Generated locally in browser — all certificates & keys are embedded inline.`);
  lines.push("");

  // Basic network
  const port = opts.port.trim() || "1194";
  lines.push(`port ${port}`);
  lines.push(`proto ${opts.proto}`);
  lines.push(`dev ${opts.dev}`);
  lines.push(`topology ${opts.topology}`);
  lines.push(`server ${net.network} ${net.netmask}`);
  if (opts.enableIpv6 && opts.subnetV6.trim()) {
    lines.push(`server-ipv6 ${opts.subnetV6.trim()}`);
  }
  lines.push("ifconfig-pool-persist ipp.txt");
  lines.push("");

  // Routing & DNS pushes
  if (opts.redirectMode === "def1") {
    lines.push('push "redirect-gateway def1 bypass-dhcp"');
    if (opts.enableIpv6) {
      lines.push('push "route-ipv6 2000::/3"');
    }
  } else if (opts.redirectMode === "all") {
    lines.push('push "redirect-gateway bypass-dhcp"');
    if (opts.enableIpv6) {
      lines.push('push "route-ipv6 2000::/3"');
    }
  }

  for (const dns of splitList(opts.pushDns)) {
    lines.push(`push "dhcp-option DNS ${dns}"`);
  }

  for (const r of splitList(opts.pushRoutes)) {
    const normalized = normalizeRouteToNetMask(r);
    if (normalized) {
      lines.push(`push "route ${normalized}"`);
    }
  }

  // CCD clients
  const activeCcdClients = opts.ccdClients.filter((c) => c.commonName.trim());
  const hasCcd = activeCcdClients.length > 0;
  const ccdDirName = opts.ccdDir.trim().replace(/^\/+|\/+$/g, "") || "ccd";
  const ccdFiles: GeneratedFileItem[] = [];
  const serverRoutesForIroute = new Set<string>();

  if (hasCcd) {
    lines.push("");
    lines.push(`# Per-client configuration directory`);
    lines.push(`client-config-dir ${ccdDirName}`);
    if (opts.ccdExclusive) {
      lines.push("ccd-exclusive");
    }

    for (const client of activeCcdClients) {
      const cn = sanitizeCnFilename(client.commonName);
      const ccdLines: string[] = [`# Client-specific config for CN: ${client.commonName.trim()}`];

      if (client.disabled) {
        ccdLines.push("disable");
      }
      if (client.staticIp.trim()) {
        if (opts.topology === "subnet") {
          ccdLines.push(`ifconfig-push ${client.staticIp.trim()} ${net.netmask}`);
        } else {
          ccdLines.push(`ifconfig-push ${client.staticIp.trim()} ${net.network}`);
        }
      }
      if (opts.enableIpv6 && client.staticIpv6.trim()) {
        ccdLines.push(`ifconfig-ipv6-push ${client.staticIpv6.trim()}`);
      }
      for (const ir of splitList(client.iroutes)) {
        const normalized = normalizeRouteToNetMask(ir);
        if (normalized) {
          ccdLines.push(`iroute ${normalized}`);
          serverRoutesForIroute.add(normalized);
        }
      }
      for (const pr of splitList(client.pushRoutes)) {
        const normalized = normalizeRouteToNetMask(pr);
        if (normalized) {
          ccdLines.push(`push "route ${normalized}"`);
        }
      }
      if (client.extraLines.trim()) {
        for (const extra of client.extraLines.split(/\r?\n/)) {
          const t = extra.trim();
          if (t) ccdLines.push(t);
        }
      }

      ccdFiles.push({
        path: `${ccdDirName}/${cn}`,
        label: `${ccdDirName}/${cn}`,
        content: ccdLines.join("\n") + "\n",
        kind: "ccd",
      });
    }

    if (serverRoutesForIroute.size > 0) {
      for (const sr of serverRoutesForIroute) {
        lines.push(`route ${sr}`);
      }
    }
  }

  lines.push("");

  // Client behavior
  if (opts.clientToClient) lines.push("client-to-client");
  if (opts.duplicateCn) lines.push("duplicate-cn");
  if (opts.maxClients.trim()) lines.push(`max-clients ${opts.maxClients.trim()}`);
  const kaInt = opts.keepaliveInterval.trim() || "10";
  const kaTo = opts.keepaliveTimeout.trim() || "120";
  lines.push(`keepalive ${kaInt} ${kaTo}`);

  if (opts.tunMtu.trim()) lines.push(`tun-mtu ${opts.tunMtu.trim()}`);
  if (opts.mssfix.trim()) lines.push(`mssfix ${opts.mssfix.trim()}`);
  lines.push("");

  // Cryptography & Version-specific cipher directives
  const ciphers = opts.dataCiphers.trim() || verInfo.dataCiphers;
  if (verInfo.supportsDataCiphers) {
    lines.push(`data-ciphers ${ciphers}`);
    if (opts.version === "2.5" || opts.version === "2.6") {
      if (verInfo.fallbackCipher) {
        lines.push(`data-ciphers-fallback ${verInfo.fallbackCipher}`);
      }
    }
  } else {
    // OpenVPN 2.4 uses ncp-ciphers + cipher
    const v24Ciphers = ciphers
      .split(":")
      .filter((c) => !c.toUpperCase().includes("CHACHA20"))
      .join(":") || "AES-256-GCM:AES-128-GCM";
    lines.push(`ncp-ciphers ${v24Ciphers}`);
    lines.push("cipher AES-256-CBC");
  }

  if (opts.authDigest.trim()) {
    lines.push(`auth ${opts.authDigest.trim()}`);
  }
  if (opts.tlsVersionMin.trim()) {
    lines.push(`tls-version-min ${opts.tlsVersionMin.trim()}`);
  }
  if (opts.remoteCertTlsClient) {
    lines.push("remote-cert-tls client");
  }

  if (opts.dhMode === "none") {
    lines.push("dh none");
    if (opts.version === "2.4") {
      const curve = pki?.keyPreset === "EC-P384" ? "secp384r1" : "prime256v1";
      lines.push(`ecdh-curve ${curve}`);
    }
  }

  if (opts.tlsMode === "tls-auth") {
    lines.push("key-direction 0");
  }

  // Compression policy by version
  if (verInfo.supportsAllowCompression) {
    lines.push("allow-compression no");
  }
  lines.push("");

  // Runtime & privileges
  if (opts.user.trim()) lines.push(`user ${opts.user.trim()}`);
  if (opts.group.trim()) lines.push(`group ${opts.group.trim()}`);
  if (opts.persistKey) lines.push("persist-key");
  if (opts.persistTun) lines.push("persist-tun");
  if (opts.statusFile.trim()) lines.push(`status ${opts.statusFile.trim()}`);
  lines.push(`verb ${opts.verb.trim() || "3"}`);

  const isUdp = opts.proto.startsWith("udp");
  if (opts.explicitExitNotify && isUdp) {
    lines.push("explicit-exit-notify 1");
  }

  // Inline certificates & keys
  lines.push("");
  if (pki) {
    lines.push("<ca>");
    lines.push(pki.caCertPem.trim());
    lines.push("</ca>");
    lines.push("");
    lines.push("<cert>");
    lines.push(pki.serverCertPem.trim());
    lines.push("</cert>");
    lines.push("");
    lines.push("<key>");
    lines.push(pki.serverKeyPem.trim());
    lines.push("</key>");

    if (opts.dhMode === "inline-ffdhe2048") {
      lines.push("");
      lines.push("<dh>");
      lines.push(pki.dhPem.trim());
      lines.push("</dh>");
    }

    if (opts.tlsMode === "tls-crypt") {
      lines.push("");
      lines.push("<tls-crypt>");
      lines.push(pki.tlsStaticKey.trim());
      lines.push("</tls-crypt>");
    } else if (opts.tlsMode === "tls-auth") {
      lines.push("");
      lines.push("<tls-auth>");
      lines.push(pki.tlsStaticKey.trim());
      lines.push("</tls-auth>");
    }
  }

  const serverConf = lines.join("\n") + "\n";
  const allFiles: GeneratedFileItem[] = [
    { path: "server.conf", label: "server.conf", content: serverConf, kind: "server" },
    ...ccdFiles,
  ];

  return {
    serverConf,
    ccdFiles,
    allFiles,
    hasCcd,
  };
}

// ============================================================================
// OpenVPN Config Parser & Serializer
// ============================================================================

export function createEmptyOvpnConfig(role: OvpnConfigRole = "server"): OvpnConfig {
  return {
    role,
    headerComments: [],
    dev: "tun",
    proto: "udp",
    port: role === "server" ? "1194" : "",
    local: "",
    remotes: role === "client" ? [{ host: "vpn.example.com", port: "1194", proto: "" }] : [],
    topology: role === "server" ? "subnet" : "",
    serverNetwork: role === "server" ? "10.8.0.0" : "",
    serverNetmask: role === "server" ? "255.255.255.0" : "",
    serverIpv6: "",
    ifconfigPoolPersist: "",
    clientConfigDir: "",
    ccdExclusive: false,
    clientToClient: false,
    duplicateCn: false,
    maxClients: "",
    nobind: role === "client",
    resolvRetry: role === "client" ? "infinite" : "",
    remoteRandom: false,
    authUserPass: false,
    authUserPassFile: "",
    pushes: [],
    routes: [],
    routeNopull: false,
    redirectGateway: "",
    dataCiphers: "",
    dataCiphersFallback: "",
    ncpCiphers: "",
    cipher: "",
    auth: "",
    tlsVersionMin: "",
    remoteCertTls: role === "client" ? "server" : "",
    keyDirection: "",
    ecdhCurve: "",
    dh: "",
    caFile: "",
    certFile: "",
    keyFile: "",
    tlsCryptFile: "",
    tlsAuthFile: "",
    tlsCryptV2File: "",
    crlVerifyFile: "",
    keepalive: "",
    tunMtu: "",
    mssfix: "",
    persistKey: false,
    persistTun: false,
    explicitExitNotify: "",
    allowCompression: "",
    compress: "",
    user: "",
    group: "",
    status: "",
    log: "",
    logAppend: "",
    verb: "",
    mute: "",
    inlineBlocks: {},
    extra: [],
  };
}

function tokenizeDirective(line: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  let escape = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" || ch === ";") {
      break;
    }
    if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

export function parseOvpnConfig(text: string): ParseOvpnResult {
  const lines = text.split(/\r?\n/);
  const cfg = createEmptyOvpnConfig("server");
  // Reset defaults so parsed file is authoritative
  cfg.dev = "";
  cfg.proto = "";
  cfg.port = "";
  cfg.topology = "";
  cfg.serverNetwork = "";
  cfg.serverNetmask = "";
  cfg.remotes = [];
  cfg.nobind = false;
  cfg.resolvRetry = "";
  cfg.remoteCertTls = "";

  const warnings: string[] = [];
  let sawDirective = false;
  let explicitServer = false;
  let explicitClient = false;

  let currentInlineTag: InlineBlockTag | null = null;
  let currentInlineLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (currentInlineTag) {
      const endMatch = trimmed.match(/^<\/([a-z0-9-]+)>$/i);
      if (endMatch && endMatch[1].toLowerCase() === currentInlineTag) {
        cfg.inlineBlocks[currentInlineTag] = currentInlineLines.join("\n").trim();
        currentInlineTag = null;
        currentInlineLines = [];
      } else {
        currentInlineLines.push(raw);
      }
      continue;
    }

    if (!trimmed) continue;

    if (trimmed.startsWith("#") || trimmed.startsWith(";")) {
      if (!sawDirective) {
        cfg.headerComments.push(trimmed.replace(/^[#;]\s?/, ""));
      }
      continue;
    }

    // Check inline block opening tag: <ca>, <cert>, <key>, <dh>, <tls-crypt>, etc.
    const openMatch = trimmed.match(/^<([a-z0-9-]+)>$/i);
    if (openMatch) {
      const tag = openMatch[1].toLowerCase() as InlineBlockTag;
      if ((INLINE_BLOCK_TAGS as readonly string[]).includes(tag)) {
        sawDirective = true;
        currentInlineTag = tag;
        currentInlineLines = [];
        continue;
      }
    }

    const tokens = tokenizeDirective(trimmed);
    if (tokens.length === 0) continue;
    sawDirective = true;

    const key = tokens[0].toLowerCase();
    const args = tokens.slice(1);
    const argStr = args.join(" ");

    switch (key) {
      case "client":
      case "tls-client":
        explicitClient = true;
        break;
      case "tls-server":
        explicitServer = true;
        break;
      case "mode":
        if (args[0]?.toLowerCase() === "server") explicitServer = true;
        else cfg.extra.push({ key: tokens[0], value: argStr });
        break;
      case "server":
        explicitServer = true;
        cfg.serverNetwork = args[0] ?? "";
        cfg.serverNetmask = args[1] ?? "";
        break;
      case "server-ipv6":
        explicitServer = true;
        cfg.serverIpv6 = argStr;
        break;
      case "dev":
        cfg.dev = args[0] ?? "";
        break;
      case "proto":
        cfg.proto = args[0] ?? "";
        break;
      case "port":
        cfg.port = args[0] ?? "";
        break;
      case "local":
        cfg.local = args[0] ?? "";
        break;
      case "remote":
        explicitClient = true;
        cfg.remotes.push({
          host: args[0] ?? "",
          port: args[1] ?? "",
          proto: args[2] ?? "",
        });
        break;
      case "topology":
        cfg.topology = args[0] ?? "";
        break;
      case "ifconfig-pool-persist":
        cfg.ifconfigPoolPersist = argStr;
        break;
      case "client-config-dir":
        cfg.clientConfigDir = argStr;
        break;
      case "ccd-exclusive":
        cfg.ccdExclusive = true;
        break;
      case "client-to-client":
        cfg.clientToClient = true;
        break;
      case "duplicate-cn":
        cfg.duplicateCn = true;
        break;
      case "max-clients":
        cfg.maxClients = args[0] ?? "";
        break;
      case "nobind":
        cfg.nobind = true;
        break;
      case "resolv-retry":
        cfg.resolvRetry = args[0] ?? "infinite";
        break;
      case "remote-random":
        cfg.remoteRandom = true;
        break;
      case "auth-user-pass":
        cfg.authUserPass = true;
        cfg.authUserPassFile = args[0] ?? "";
        break;
      case "push":
        if (argStr) cfg.pushes.push(argStr);
        break;
      case "route":
        if (argStr) cfg.routes.push(argStr);
        break;
      case "route-nopull":
        cfg.routeNopull = true;
        break;
      case "redirect-gateway":
        cfg.redirectGateway = argStr || "def1";
        break;
      case "data-ciphers":
        cfg.dataCiphers = args[0] ?? "";
        break;
      case "data-ciphers-fallback":
        cfg.dataCiphersFallback = args[0] ?? "";
        break;
      case "ncp-ciphers":
        cfg.ncpCiphers = args[0] ?? "";
        break;
      case "cipher":
        cfg.cipher = args[0] ?? "";
        break;
      case "auth":
        cfg.auth = args[0] ?? "";
        break;
      case "tls-version-min":
        cfg.tlsVersionMin = args[0] ?? "";
        break;
      case "remote-cert-tls":
        cfg.remoteCertTls = args[0] ?? "";
        break;
      case "key-direction":
        cfg.keyDirection = args[0] ?? "";
        break;
      case "ecdh-curve":
        cfg.ecdhCurve = args[0] ?? "";
        break;
      case "dh":
        cfg.dh = argStr;
        break;
      case "ca":
        cfg.caFile = argStr;
        break;
      case "cert":
        cfg.certFile = argStr;
        break;
      case "key":
        cfg.keyFile = argStr;
        break;
      case "tls-crypt":
        cfg.tlsCryptFile = argStr;
        break;
      case "tls-auth":
        cfg.tlsAuthFile = args[0] ?? "";
        if (args[1] !== undefined && !cfg.keyDirection) {
          cfg.keyDirection = args[1];
        }
        break;
      case "tls-crypt-v2":
        cfg.tlsCryptV2File = argStr;
        break;
      case "crl-verify":
        cfg.crlVerifyFile = argStr;
        break;
      case "keepalive":
        cfg.keepalive = argStr;
        break;
      case "tun-mtu":
        cfg.tunMtu = args[0] ?? "";
        break;
      case "mssfix":
        cfg.mssfix = args[0] ?? "";
        break;
      case "persist-key":
        cfg.persistKey = true;
        break;
      case "persist-tun":
        cfg.persistTun = true;
        break;
      case "explicit-exit-notify":
        cfg.explicitExitNotify = args[0] ?? "1";
        break;
      case "allow-compression":
        cfg.allowCompression = args[0] ?? "";
        break;
      case "compress":
        cfg.compress = argStr || "lz4-v2";
        break;
      case "comp-lzo":
        cfg.compress = argStr ? `lzo (${argStr})` : "lzo";
        break;
      case "user":
        cfg.user = args[0] ?? "";
        break;
      case "group":
        cfg.group = args[0] ?? "";
        break;
      case "status":
        cfg.status = argStr;
        break;
      case "log":
        cfg.log = argStr;
        break;
      case "log-append":
        cfg.logAppend = argStr;
        break;
      case "verb":
        cfg.verb = args[0] ?? "";
        break;
      case "mute":
        cfg.mute = args[0] ?? "";
        break;
      default:
        cfg.extra.push({ key: tokens[0], value: argStr });
        break;
    }
  }

  if (currentInlineTag) {
    warnings.push(`Unclosed inline block <${currentInlineTag}>`);
  }

  if (explicitClient && !explicitServer) {
    cfg.role = "client";
  } else if (explicitServer) {
    cfg.role = "server";
  } else {
    cfg.role = cfg.remotes.length > 0 ? "client" : "server";
  }

  // Detect probable OpenVPN version from directives
  let detectedVersion: OpenVpnVersion = "2.6";
  if (cfg.ncpCiphers || (cfg.cipher && !cfg.dataCiphers)) {
    detectedVersion = "2.4";
  } else if (cfg.dataCiphers && !cfg.allowCompression && !cfg.dataCiphersFallback) {
    detectedVersion = "2.7";
  } else if (cfg.dataCiphersFallback === "AES-256-CBC") {
    detectedVersion = "2.5";
  }

  return { config: cfg, warnings, detectedVersion };
}

function quoteIfNeeded(val: string): string {
  const t = val.trim();
  if (/\s/.test(t) && !t.startsWith('"')) {
    return `"${t}"`;
  }
  return t;
}

export function serializeOvpnConfig(cfg: OvpnConfig): string {
  const lines: string[] = [];

  for (const c of cfg.headerComments) {
    lines.push(c ? `# ${c}` : "#");
  }
  if (cfg.headerComments.length > 0) lines.push("");

  if (cfg.role === "client") {
    lines.push("client");
  }

  if (cfg.dev.trim()) lines.push(`dev ${cfg.dev.trim()}`);
  if (cfg.proto.trim()) lines.push(`proto ${cfg.proto.trim()}`);
  if (cfg.role === "server") {
    if (cfg.port.trim()) lines.push(`port ${cfg.port.trim()}`);
    if (cfg.local.trim()) lines.push(`local ${cfg.local.trim()}`);
    if (cfg.topology.trim()) lines.push(`topology ${cfg.topology.trim()}`);
    if (cfg.serverNetwork.trim() && cfg.serverNetmask.trim()) {
      lines.push(`server ${cfg.serverNetwork.trim()} ${cfg.serverNetmask.trim()}`);
    }
    if (cfg.serverIpv6.trim()) lines.push(`server-ipv6 ${cfg.serverIpv6.trim()}`);
    if (cfg.ifconfigPoolPersist.trim()) {
      lines.push(`ifconfig-pool-persist ${quoteIfNeeded(cfg.ifconfigPoolPersist)}`);
    }
    if (cfg.clientConfigDir.trim()) {
      lines.push(`client-config-dir ${quoteIfNeeded(cfg.clientConfigDir)}`);
    }
    if (cfg.ccdExclusive) lines.push("ccd-exclusive");
    if (cfg.clientToClient) lines.push("client-to-client");
    if (cfg.duplicateCn) lines.push("duplicate-cn");
    if (cfg.maxClients.trim()) lines.push(`max-clients ${cfg.maxClients.trim()}`);
  } else {
    for (const r of cfg.remotes) {
      if (!r.host.trim()) continue;
      const parts = ["remote", r.host.trim()];
      if (r.port.trim()) parts.push(r.port.trim());
      if (r.proto.trim()) parts.push(r.proto.trim());
      lines.push(parts.join(" "));
    }
    if (cfg.remoteRandom) lines.push("remote-random");
    if (cfg.resolvRetry.trim()) lines.push(`resolv-retry ${cfg.resolvRetry.trim()}`);
    if (cfg.nobind) lines.push("nobind");
    if (cfg.authUserPass) {
      lines.push(
        cfg.authUserPassFile.trim()
          ? `auth-user-pass ${quoteIfNeeded(cfg.authUserPassFile)}`
          : "auth-user-pass",
      );
    }
  }

  // Routes & Pushes
  if (cfg.pushes.length > 0 || cfg.routes.length > 0 || cfg.routeNopull || cfg.redirectGateway.trim()) {
    lines.push("");
    for (const p of cfg.pushes) {
      const t = p.trim();
      if (t) lines.push(`push "${t}"`);
    }
    for (const r of cfg.routes) {
      const t = r.trim();
      if (t) lines.push(`route ${t}`);
    }
    if (cfg.routeNopull) lines.push("route-nopull");
    if (cfg.redirectGateway.trim()) lines.push(`redirect-gateway ${cfg.redirectGateway.trim()}`);
  }

  // Crypto & TLS
  const cryptoLines: string[] = [];
  if (cfg.dataCiphers.trim()) cryptoLines.push(`data-ciphers ${cfg.dataCiphers.trim()}`);
  if (cfg.dataCiphersFallback.trim()) {
    cryptoLines.push(`data-ciphers-fallback ${cfg.dataCiphersFallback.trim()}`);
  }
  if (cfg.ncpCiphers.trim()) cryptoLines.push(`ncp-ciphers ${cfg.ncpCiphers.trim()}`);
  if (cfg.cipher.trim()) cryptoLines.push(`cipher ${cfg.cipher.trim()}`);
  if (cfg.auth.trim()) cryptoLines.push(`auth ${cfg.auth.trim()}`);
  if (cfg.tlsVersionMin.trim()) cryptoLines.push(`tls-version-min ${cfg.tlsVersionMin.trim()}`);
  if (cfg.remoteCertTls.trim()) cryptoLines.push(`remote-cert-tls ${cfg.remoteCertTls.trim()}`);
  if (cfg.ecdhCurve.trim()) cryptoLines.push(`ecdh-curve ${cfg.ecdhCurve.trim()}`);
  if (cfg.dh.trim() && !cfg.inlineBlocks.dh) cryptoLines.push(`dh ${quoteIfNeeded(cfg.dh)}`);
  if (cfg.keyDirection.trim()) cryptoLines.push(`key-direction ${cfg.keyDirection.trim()}`);

  // External file references (only when corresponding inline block is absent)
  if (cfg.caFile.trim() && !cfg.inlineBlocks.ca) cryptoLines.push(`ca ${quoteIfNeeded(cfg.caFile)}`);
  if (cfg.certFile.trim() && !cfg.inlineBlocks.cert) {
    cryptoLines.push(`cert ${quoteIfNeeded(cfg.certFile)}`);
  }
  if (cfg.keyFile.trim() && !cfg.inlineBlocks.key) {
    cryptoLines.push(`key ${quoteIfNeeded(cfg.keyFile)}`);
  }
  if (cfg.tlsCryptFile.trim() && !cfg.inlineBlocks["tls-crypt"]) {
    cryptoLines.push(`tls-crypt ${quoteIfNeeded(cfg.tlsCryptFile)}`);
  }
  if (cfg.tlsAuthFile.trim() && !cfg.inlineBlocks["tls-auth"]) {
    cryptoLines.push(`tls-auth ${quoteIfNeeded(cfg.tlsAuthFile)}`);
  }
  if (cfg.tlsCryptV2File.trim() && !cfg.inlineBlocks["tls-crypt-v2"]) {
    cryptoLines.push(`tls-crypt-v2 ${quoteIfNeeded(cfg.tlsCryptV2File)}`);
  }
  if (cfg.crlVerifyFile.trim() && !cfg.inlineBlocks["crl-verify"]) {
    cryptoLines.push(`crl-verify ${quoteIfNeeded(cfg.crlVerifyFile)}`);
  }

  if (cryptoLines.length > 0) {
    lines.push("");
    lines.push(...cryptoLines);
  }

  // Runtime & Keepalive
  const runtimeLines: string[] = [];
  if (cfg.keepalive.trim()) runtimeLines.push(`keepalive ${cfg.keepalive.trim()}`);
  if (cfg.tunMtu.trim()) runtimeLines.push(`tun-mtu ${cfg.tunMtu.trim()}`);
  if (cfg.mssfix.trim()) runtimeLines.push(`mssfix ${cfg.mssfix.trim()}`);
  if (cfg.allowCompression.trim()) runtimeLines.push(`allow-compression ${cfg.allowCompression.trim()}`);
  if (cfg.compress.trim()) runtimeLines.push(`compress ${cfg.compress.trim()}`);
  if (cfg.user.trim()) runtimeLines.push(`user ${cfg.user.trim()}`);
  if (cfg.group.trim()) runtimeLines.push(`group ${cfg.group.trim()}`);
  if (cfg.persistKey) runtimeLines.push("persist-key");
  if (cfg.persistTun) runtimeLines.push("persist-tun");
  if (cfg.status.trim()) runtimeLines.push(`status ${quoteIfNeeded(cfg.status)}`);
  if (cfg.log.trim()) runtimeLines.push(`log ${quoteIfNeeded(cfg.log)}`);
  if (cfg.logAppend.trim()) runtimeLines.push(`log-append ${quoteIfNeeded(cfg.logAppend)}`);
  if (cfg.verb.trim()) runtimeLines.push(`verb ${cfg.verb.trim()}`);
  if (cfg.mute.trim()) runtimeLines.push(`mute ${cfg.mute.trim()}`);
  if (cfg.explicitExitNotify.trim()) {
    runtimeLines.push(`explicit-exit-notify ${cfg.explicitExitNotify.trim()}`);
  }

  if (runtimeLines.length > 0) {
    lines.push("");
    lines.push(...runtimeLines);
  }

  // Extra directives
  const extraLines = cfg.extra.filter((e) => e.key.trim());
  if (extraLines.length > 0) {
    lines.push("");
    for (const e of extraLines) {
      lines.push(e.value.trim() ? `${e.key.trim()} ${e.value.trim()}` : e.key.trim());
    }
  }

  // Inline blocks
  for (const tag of INLINE_BLOCK_TAGS) {
    const content = cfg.inlineBlocks[tag]?.trim();
    if (content) {
      lines.push("");
      lines.push(`<${tag}>`);
      lines.push(content);
      lines.push(`</${tag}>`);
    }
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

// ============================================================================
// Derive client.conf from server.conf
// ============================================================================

function mapServerProtoToClient(serverProto: string): string {
  const p = serverProto.trim().toLowerCase() || "udp";
  if (p === "tcp" || p === "tcp-server") return "tcp-client";
  if (p === "tcp4" || p === "tcp4-server") return "tcp4-client";
  if (p === "tcp6" || p === "tcp6-server") return "tcp6-client";
  return p;
}

export function generateClientFromServer(
  server: OvpnConfig,
  opts: ClientFromServerOptions,
): string {
  const verInfo = VERSION_DEFAULTS[opts.version];
  const lines: string[] = [];
  const clientName = opts.clientName.trim() || "client";
  const host = opts.remoteHost.trim() || "vpn.example.com";
  const port = opts.remotePort.trim() || server.port.trim() || "1194";
  const clientProto = mapServerProtoToClient(server.proto);
  const dev = server.dev.trim() || "tun";

  lines.push(`# OpenVPN Client Configuration: ${clientName}`);
  lines.push(`# Derived from server.conf (Target: OpenVPN ${opts.version})`);
  lines.push("");
  lines.push("client");
  lines.push(`dev ${dev}`);
  lines.push(`proto ${clientProto}`);
  lines.push(`remote ${host} ${port}`);

  if (opts.resolvRetry.trim()) lines.push(`resolv-retry ${opts.resolvRetry.trim()}`);
  if (opts.nobind) lines.push("nobind");
  if (opts.persistKey) lines.push("persist-key");
  if (opts.persistTun) lines.push("persist-tun");
  if (opts.remoteCertTlsServer) lines.push("remote-cert-tls server");
  if (opts.authUserPass) lines.push("auth-user-pass");
  if (opts.redirectGateway === "def1") lines.push("redirect-gateway def1");
  else if (opts.redirectGateway === "all") lines.push("redirect-gateway");

  lines.push("");

  // Cipher compatibility matched to server + target client version
  const serverCiphers =
    server.dataCiphers.trim() || server.ncpCiphers.trim() || verInfo.dataCiphers;

  if (verInfo.supportsDataCiphers) {
    lines.push(`data-ciphers ${serverCiphers}`);
    if ((opts.version === "2.5" || opts.version === "2.6") && server.dataCiphersFallback.trim()) {
      lines.push(`data-ciphers-fallback ${server.dataCiphersFallback.trim()}`);
    }
  } else {
    const v24Ciphers =
      serverCiphers
        .split(":")
        .filter((c) => !c.toUpperCase().includes("CHACHA20"))
        .join(":") || "AES-256-GCM:AES-128-GCM";
    lines.push(`ncp-ciphers ${v24Ciphers}`);
    lines.push(`cipher ${server.cipher.trim() || "AES-256-CBC"}`);
  }

  if (server.auth.trim()) lines.push(`auth ${server.auth.trim()}`);
  if (server.tlsVersionMin.trim()) lines.push(`tls-version-min ${server.tlsVersionMin.trim()}`);
  if (server.tunMtu.trim()) lines.push(`tun-mtu ${server.tunMtu.trim()}`);
  if (server.mssfix.trim()) lines.push(`mssfix ${server.mssfix.trim()}`);

  if (server.allowCompression.trim() && verInfo.supportsAllowCompression) {
    lines.push(`allow-compression ${server.allowCompression.trim()}`);
  } else if (server.compress.trim() && opts.version === "2.4") {
    lines.push(`compress ${server.compress.trim()}`);
  }

  // Flip key-direction for tls-auth (server 0 -> client 1, server 1 -> client 0)
  const hasTlsAuth = Boolean(server.inlineBlocks["tls-auth"] || server.tlsAuthFile);
  if (hasTlsAuth) {
    const srvDir = server.keyDirection.trim();
    const clientDir = srvDir === "1" ? "0" : "1";
    lines.push(`key-direction ${clientDir}`);
  }

  lines.push(`verb ${opts.verb.trim() || "3"}`);

  if (opts.extraDirectives.trim()) {
    lines.push("");
    for (const raw of opts.extraDirectives.split(/\r?\n/)) {
      const t = raw.trim();
      if (t) lines.push(t);
    }
  }

  // Certificates & Keys
  lines.push("");
  if (server.inlineBlocks.ca?.trim()) {
    lines.push("<ca>");
    lines.push(server.inlineBlocks.ca.trim());
    lines.push("</ca>");
  } else if (server.caFile.trim()) {
    lines.push(`ca ${quoteIfNeeded(server.caFile)}`);
  } else {
    lines.push("# <ca> ... paste CA certificate here ... </ca>");
  }

  lines.push("");
  if (opts.certMode === "auto-sign" && opts.signedCertPem && opts.signedKeyPem) {
    lines.push("<cert>");
    lines.push(opts.signedCertPem.trim());
    lines.push("</cert>");
    lines.push("");
    lines.push("<key>");
    lines.push(opts.signedKeyPem.trim());
    lines.push("</key>");
  } else if (opts.certMode === "manual-inline") {
    lines.push("<cert>");
    lines.push(opts.manualCertPem?.trim() || "# Paste client certificate PEM here");
    lines.push("</cert>");
    lines.push("");
    lines.push("<key>");
    lines.push(opts.manualKeyPem?.trim() || "# Paste client private key PEM here");
    lines.push("</key>");
  } else {
    const safeName = sanitizeCnFilename(clientName);
    lines.push(`cert ${safeName}.crt`);
    lines.push(`key ${safeName}.key`);
  }

  // TLS static key
  if (server.inlineBlocks["tls-crypt"]?.trim()) {
    lines.push("");
    lines.push("<tls-crypt>");
    lines.push(server.inlineBlocks["tls-crypt"].trim());
    lines.push("</tls-crypt>");
  } else if (server.tlsCryptFile.trim()) {
    lines.push(`tls-crypt ${quoteIfNeeded(server.tlsCryptFile)}`);
  } else if (server.inlineBlocks["tls-auth"]?.trim()) {
    lines.push("");
    lines.push("<tls-auth>");
    lines.push(server.inlineBlocks["tls-auth"].trim());
    lines.push("</tls-auth>");
  } else if (server.tlsAuthFile.trim()) {
    lines.push(`tls-auth ${quoteIfNeeded(server.tlsAuthFile)}`);
  }

  return lines.join("\n") + "\n";
}

// ============================================================================
// Sample Configs for Visual Editor
// ============================================================================

export function createSampleServerConf(): string {
  return `# Sample OpenVPN 2.6 Server Configuration
port 1194
proto udp
dev tun
topology subnet
server 10.8.0.0 255.255.255.0
ifconfig-pool-persist ipp.txt

push "redirect-gateway def1 bypass-dhcp"
push "dhcp-option DNS 1.1.1.1"
push "dhcp-option DNS 8.8.8.8"

client-config-dir ccd
keepalive 10 120

data-ciphers AES-256-GCM:AES-128-GCM:CHACHA20-POLY1305
data-ciphers-fallback AES-256-GCM
auth SHA256
tls-version-min 1.2
remote-cert-tls client
dh none
allow-compression no

user nobody
group nogroup
persist-key
persist-tun
status openvpn-status.log
verb 3
explicit-exit-notify 1

ca ca.crt
cert server.crt
key server.key
tls-crypt ta.key
`;
}

export function createSampleClientConf(): string {
  return `# Sample OpenVPN 2.6 Client Configuration
client
dev tun
proto udp
remote vpn.example.com 1194
resolv-retry infinite
nobind
persist-key
persist-tun
remote-cert-tls server

data-ciphers AES-256-GCM:AES-128-GCM:CHACHA20-POLY1305
auth SHA256
tls-version-min 1.2
verb 3

ca ca.crt
cert client1.crt
key client1.key
tls-crypt ta.key
`;
}
