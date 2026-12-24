export type RuleFormat = "ublock" | "adguard" | "dnsmasq" | "smartdns" | "hosts";

export type RuleKind = "network" | "cosmetic" | "comment" | "raw";

export type NetworkMatchType = "domain" | "url-start" | "substring" | "regex";

export type CosmeticKind = "hide" | "scriptlet" | "html";

export type PartyOption = "" | "3p" | "1p";

export interface NetworkRuleOptions {
  /** Included resource types (e.g. script, image, xmlhttprequest) */
  types: string[];
  /** Negated resource types without leading ~ (e.g. document -> ~document) */
  negatedTypes: string[];
  /** Party restriction: '' (any), '3p' (third-party), '1p' (first-party) */
  party: PartyOption;
  /** Origin domains (domain=a.com|~b.com) */
  domains: string[];
  /** Destination domains (to=a.com|~b.com) */
  toDomains: string[];
  /** Exception domains for broad domain rules (denyallow=a.com|b.com) */
  denyallow: string[];
  /** Priority / behavior boolean flags */
  important: boolean;
  matchCase: boolean;
  badfilter: boolean;
  all: boolean;
  strict1p: boolean;
  strict3p: boolean;
  cname: boolean;
  ghide: boolean;
  ehide: boolean;
  shide: boolean;
  popunder: boolean;
  /** Key-value action / modifier options */
  redirect: string;
  redirectRule: string;
  removeparam: string;
  csp: string;
  permissions: string;
  replace: string;
  header: string;
  method: string;
  /** AdGuard Home DNS-specific modifiers */
  dnstype: string;
  dnsrewrite: string;
  client: string;
  /** Any extra/unrecognized modifiers preserved verbatim */
  customOptions: string[];
}

export interface NetworkRuleData {
  isException: boolean;
  matchType: NetworkMatchType;
  /** For 'domain': clean domain like 'ads.example.com'; for others: URL/pattern/regex body */
  pattern: string;
  /** Trailing separator '^' (usually true for domain rules) */
  separatorEnd: boolean;
  /** Trailing end-of-address anchor '|' */
  anchorEnd: boolean;
  options: NetworkRuleOptions;
}

export interface CosmeticRuleData {
  cosmeticKind: CosmeticKind;
  isException: boolean;
  /** Domains where rule applies; empty means all domains (generic) */
  domains: string[];
  /** CSS / procedural selector (for 'hide' and 'html') */
  selector: string;
  /** Scriptlet name (for 'scriptlet', e.g. 'abort-on-property-read') */
  scriptletName: string;
  /** Scriptlet arguments (for 'scriptlet') */
  scriptletArgs: string[];
}

export interface FilterRule {
  id: string;
  enabled: boolean;
  kind: RuleKind;
  /** Used when kind === 'network' */
  network?: NetworkRuleData;
  /** Used when kind === 'cosmetic' */
  cosmetic?: CosmeticRuleData;
  /** Used when kind === 'comment' */
  commentText?: string;
  /** Used when kind === 'raw' (e.g. preprocessor directives !#if) */
  rawText?: string;
  /** Optional user note attached to the rule */
  note?: string;
}

export type DnsmasqStyle = "nxdomain" | "zero-ip" | "local";
export type SmartdnsStyle = "soa" | "zero-ip" | "domain-rules";
export type HostsIpStyle = "0.0.0.0" | "127.0.0.1";

export interface ExportOptions {
  includeComments: boolean;
  deduplicate: boolean;
  skipDisabled: boolean;
  dnsmasqStyle: DnsmasqStyle;
  smartdnsStyle: SmartdnsStyle;
  hostsIp: HostsIpStyle;
}

export interface RuleSetDocument {
  name: string;
  description: string;
  sourceFormat: RuleFormat;
  targetFormat: RuleFormat;
  exportOptions: ExportOptions;
  rules: FilterRule[];
}

export interface FormatMeta {
  id: RuleFormat;
  label: string;
  shortLabel: string;
  domainOnly: boolean;
  defaultExt: string;
  defaultFileName: string;
  commentPrefix: string;
}

export const FORMAT_LIST: FormatMeta[] = [
  {
    id: "ublock",
    label: "uBlock Origin",
    shortLabel: "uBO",
    domainOnly: false,
    defaultExt: "txt",
    defaultFileName: "ublock-rules.txt",
    commentPrefix: "!",
  },
  {
    id: "adguard",
    label: "AdGuard Home",
    shortLabel: "AdGuard",
    domainOnly: true,
    defaultExt: "txt",
    defaultFileName: "adguard-rules.txt",
    commentPrefix: "!",
  },
  {
    id: "dnsmasq",
    label: "dnsmasq",
    shortLabel: "dnsmasq",
    domainOnly: true,
    defaultExt: "conf",
    defaultFileName: "adblock-dnsmasq.conf",
    commentPrefix: "#",
  },
  {
    id: "smartdns",
    label: "SmartDNS",
    shortLabel: "SmartDNS",
    domainOnly: true,
    defaultExt: "conf",
    defaultFileName: "adblock-smartdns.conf",
    commentPrefix: "#",
  },
  {
    id: "hosts",
    label: "hosts",
    shortLabel: "hosts",
    domainOnly: true,
    defaultExt: "txt",
    defaultFileName: "hosts",
    commentPrefix: "#",
  },
];

export const RESOURCE_TYPES: { id: string; aliases: string[]; label: string }[] = [
  { id: "script", aliases: [], label: "script" },
  { id: "image", aliases: [], label: "image" },
  { id: "stylesheet", aliases: ["css"], label: "stylesheet" },
  { id: "xmlhttprequest", aliases: ["xhr"], label: "xhr" },
  { id: "subdocument", aliases: ["frame"], label: "subdocument" },
  { id: "media", aliases: [], label: "media" },
  { id: "font", aliases: [], label: "font" },
  { id: "websocket", aliases: [], label: "websocket" },
  { id: "popup", aliases: [], label: "popup" },
  { id: "document", aliases: ["doc"], label: "document" },
  { id: "object", aliases: [], label: "object" },
  { id: "ping", aliases: ["beacon"], label: "ping" },
  { id: "inline-script", aliases: [], label: "inline-script" },
  { id: "inline-font", aliases: [], label: "inline-font" },
  { id: "other", aliases: [], label: "other" },
];

export const POPULAR_SCRIPTLETS: string[] = [
  "abort-on-property-read",
  "abort-on-property-write",
  "abort-current-script",
  "set-constant",
  "no-setTimeout-if",
  "no-setInterval-if",
  "remove-attr",
  "remove-class",
  "json-prune",
  "window.open-defuser",
  "prevent-fetch",
  "no-xhr-if",
  "nowebrtc",
  "addEventListener-defuser",
  "cookie-remover",
];

export const POPULAR_REDIRECTS: string[] = [
  "noopjs",
  "nooptext",
  "noopcss",
  "noopframe",
  "1x1.gif",
  "2x2.png",
  "3x2.png",
  "empty",
  "noopmp3-0.1s",
  "noopmp4-1s",
  "google-analytics_analytics.js",
  "googletagmanager_gtm.js",
  "googlesyndication_adsbygoogle.js",
];

export function createRuleId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `r-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createEmptyNetworkOptions(): NetworkRuleOptions {
  return {
    types: [],
    negatedTypes: [],
    party: "",
    domains: [],
    toDomains: [],
    denyallow: [],
    important: false,
    matchCase: false,
    badfilter: false,
    all: false,
    strict1p: false,
    strict3p: false,
    cname: false,
    ghide: false,
    ehide: false,
    shide: false,
    popunder: false,
    redirect: "",
    redirectRule: "",
    removeparam: "",
    csp: "",
    permissions: "",
    replace: "",
    header: "",
    method: "",
    dnstype: "",
    dnsrewrite: "",
    client: "",
    customOptions: [],
  };
}

export function createDefaultDomainRule(domain = "ads.example.com"): FilterRule {
  return {
    id: createRuleId(),
    enabled: true,
    kind: "network",
    network: {
      isException: false,
      matchType: "domain",
      pattern: domain,
      separatorEnd: true,
      anchorEnd: false,
      options: createEmptyNetworkOptions(),
    },
  };
}

export function createDefaultCosmeticRule(
  cosmeticKind: CosmeticKind = "hide",
  domain = "example.com",
): FilterRule {
  return {
    id: createRuleId(),
    enabled: true,
    kind: "cosmetic",
    cosmetic: {
      cosmeticKind,
      isException: false,
      domains: domain ? [domain] : [],
      selector: cosmeticKind === "hide" ? ".ad-banner, #promo-popup" : "script:has-text(adblock)",
      scriptletName: cosmeticKind === "scriptlet" ? "set-constant" : "",
      scriptletArgs: cosmeticKind === "scriptlet" ? ["adblockDetected", "false"] : [],
    },
  };
}

export function createDefaultCommentRule(text = ""): FilterRule {
  return {
    id: createRuleId(),
    enabled: true,
    kind: "comment",
    commentText: text,
  };
}

export function createDefaultExportOptions(): ExportOptions {
  return {
    includeComments: true,
    deduplicate: true,
    skipDisabled: true,
    dnsmasqStyle: "nxdomain",
    smartdnsStyle: "soa",
    hostsIp: "0.0.0.0",
  };
}

export function createStarterRuleSet(name = "My Adblock Rules"): RuleSetDocument {
  return {
    name,
    description: "",
    sourceFormat: "ublock",
    targetFormat: "ublock",
    exportOptions: createDefaultExportOptions(),
    rules: [
      createDefaultCommentRule("Title: Custom Adblock Filter List"),
      createDefaultDomainRule("ads.example.com"),
      createDefaultDomainRule("tracker.example.net"),
      {
        id: createRuleId(),
        enabled: true,
        kind: "network",
        network: {
          isException: true,
          matchType: "domain",
          pattern: "analytics-safe.example.com",
          separatorEnd: true,
          anchorEnd: false,
          options: createEmptyNetworkOptions(),
        },
      },
      {
        id: createRuleId(),
        enabled: true,
        kind: "network",
        network: {
          isException: false,
          matchType: "domain",
          pattern: "cdn.adnetwork.example",
          separatorEnd: true,
          anchorEnd: false,
          options: {
            ...createEmptyNetworkOptions(),
            types: ["script", "xmlhttprequest"],
            party: "3p",
            domains: ["news.example.org", "~trusted.example.org"],
          },
        },
      },
      createDefaultCosmeticRule("hide", "example.com"),
      createDefaultCosmeticRule("scriptlet", "example.com"),
    ],
  };
}

export function createBlankRuleSet(name = "Untitled Rule Set"): RuleSetDocument {
  return {
    name,
    description: "",
    sourceFormat: "ublock",
    targetFormat: "ublock",
    exportOptions: createDefaultExportOptions(),
    rules: [],
  };
}
