import {
  RESOURCE_TYPES,
  createEmptyNetworkOptions,
  createRuleId,
  type CosmeticKind,
  type ExportOptions,
  type FilterRule,
  type NetworkRuleData,
  type NetworkRuleOptions,
  type RuleFormat,
} from "./types";

const HOST_LOOPBACK_IGNORE = new Set([
  "localhost",
  "localhost.localdomain",
  "local",
  "broadcasthost",
  "ip6-localhost",
  "ip6-loopback",
  "ip6-localnet",
  "ip6-mcastprefix",
  "ip6-allnodes",
  "ip6-allrouters",
  "ip6-allhosts",
]);

const DOMAIN_REGEX = /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const RESOURCE_ALIAS_MAP = new Map<string, string>();
for (const rt of RESOURCE_TYPES) {
  RESOURCE_ALIAS_MAP.set(rt.id, rt.id);
  for (const alias of rt.aliases) {
    RESOURCE_ALIAS_MAP.set(alias, rt.id);
  }
}

export function isValidDomain(raw: string): boolean {
  const s = raw.trim().toLowerCase().replace(/^\.+|\.+$/g, "");
  if (!s || s.length > 253) return false;
  return DOMAIN_REGEX.test(s);
}

export function cleanDomain(raw: string): string {
  return raw.trim().toLowerCase().replace(/^\.+|\.+$/g, "");
}

/**
 * Split a string by comma while respecting /regex/ and quoted segments.
 */
function splitByCommaRespectingDelimiters(input: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inRegex = false;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      current += ch;
      escaped = true;
      continue;
    }
    if (!inSingleQuote && !inDoubleQuote && ch === "/") {
      // Only treat '/' as regex delimiter when it starts after '=' or ',' or is closing an open regex
      if (inRegex) {
        inRegex = false;
      } else {
        const prev = i > 0 ? input[i - 1] : "";
        if (prev === "=" || prev === "" || prev === ",") {
          inRegex = true;
        }
      }
      current += ch;
      continue;
    }
    if (!inRegex && !inDoubleQuote && ch === "'") {
      inSingleQuote = !inSingleQuote;
      current += ch;
      continue;
    }
    if (!inRegex && !inSingleQuote && ch === '"') {
      inDoubleQuote = !inDoubleQuote;
      current += ch;
      continue;
    }
    if (!inRegex && !inSingleQuote && !inDoubleQuote && ch === ",") {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current !== "" || input.endsWith(",")) {
    parts.push(current);
  }
  return parts;
}

/**
 * Find the index of the `$` that separates a network rule pattern from its `$options`.
 * Returns -1 if no options section exists.
 */
function findOptionsSeparator(body: string): number {
  if (!body) return -1;
  let startSearch = 0;
  // If pattern is a regex literal `/.../`, skip past the closing `/`
  if (body.startsWith("/")) {
    let escaped = false;
    for (let i = 1; i < body.length; i++) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (body[i] === "\\") {
        escaped = true;
        continue;
      }
      if (body[i] === "/") {
        startSearch = i + 1;
        break;
      }
    }
  }

  for (let i = startSearch; i < body.length; i++) {
    if (body[i] === "$" && (i === 0 || body[i - 1] !== "\\")) {
      return i;
    }
  }
  return -1;
}

function parseNetworkOptions(rawOptions: string): NetworkRuleOptions {
  const opts = createEmptyNetworkOptions();
  if (!rawOptions.trim()) return opts;

  const tokens = splitByCommaRespectingDelimiters(rawOptions);
  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (!token) continue;

    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      const key = token.slice(0, eqIdx).trim().toLowerCase();
      const val = token.slice(eqIdx + 1).trim();
      switch (key) {
        case "domain":
        case "from":
          opts.domains = val
            .split("|")
            .map((d) => d.trim())
            .filter(Boolean);
          break;
        case "to":
          opts.toDomains = val
            .split("|")
            .map((d) => d.trim())
            .filter(Boolean);
          break;
        case "denyallow":
          opts.denyallow = val
            .split("|")
            .map((d) => d.trim())
            .filter(Boolean);
          break;
        case "redirect":
          opts.redirect = val;
          break;
        case "redirect-rule":
          opts.redirectRule = val;
          break;
        case "removeparam":
          opts.removeparam = val;
          break;
        case "csp":
          opts.csp = val;
          break;
        case "permissions":
          opts.permissions = val;
          break;
        case "replace":
          opts.replace = val;
          break;
        case "header":
          opts.header = val;
          break;
        case "method":
          opts.method = val;
          break;
        case "dnstype":
          opts.dnstype = val;
          break;
        case "dnsrewrite":
          opts.dnsrewrite = val;
          break;
        case "client":
          opts.client = val;
          break;
        default:
          opts.customOptions.push(token);
          break;
      }
      continue;
    }

    const lower = token.toLowerCase();
    const isNegated = lower.startsWith("~");
    const base = isNegated ? lower.slice(1) : lower;

    // Resource types
    const canonicalType = RESOURCE_ALIAS_MAP.get(base);
    if (canonicalType) {
      if (isNegated) {
        if (!opts.negatedTypes.includes(canonicalType)) opts.negatedTypes.push(canonicalType);
      } else {
        if (!opts.types.includes(canonicalType)) opts.types.push(canonicalType);
      }
      continue;
    }

    // Party options
    if (lower === "3p" || lower === "third-party" || lower === "~1p" || lower === "~first-party") {
      opts.party = "3p";
      continue;
    }
    if (lower === "1p" || lower === "first-party" || lower === "~3p" || lower === "~third-party") {
      opts.party = "1p";
      continue;
    }

    // Boolean flags
    switch (lower) {
      case "important":
        opts.important = true;
        break;
      case "match-case":
        opts.matchCase = true;
        break;
      case "badfilter":
        opts.badfilter = true;
        break;
      case "all":
        opts.all = true;
        break;
      case "strict1p":
        opts.strict1p = true;
        break;
      case "strict3p":
        opts.strict3p = true;
        break;
      case "cname":
        opts.cname = true;
        break;
      case "ghide":
      case "generichide":
        opts.ghide = true;
        break;
      case "ehide":
      case "elemhide":
        opts.ehide = true;
        break;
      case "shide":
      case "specifichide":
        opts.shide = true;
        break;
      case "popunder":
        opts.popunder = true;
        break;
      default:
        opts.customOptions.push(token);
        break;
    }
  }

  return opts;
}

function serializeNetworkOptions(opts: NetworkRuleOptions, forAdguard = false): string {
  const parts: string[] = [];

  if (!forAdguard) {
    for (const t of opts.types) parts.push(t);
    for (const nt of opts.negatedTypes) parts.push(`~${nt}`);
    if (opts.party === "3p") parts.push("3p");
    else if (opts.party === "1p") parts.push("1p");
    if (opts.domains.length > 0) parts.push(`domain=${opts.domains.join("|")}`);
    if (opts.toDomains.length > 0) parts.push(`to=${opts.toDomains.join("|")}`);
    if (opts.matchCase) parts.push("match-case");
    if (opts.all) parts.push("all");
    if (opts.strict1p) parts.push("strict1p");
    if (opts.strict3p) parts.push("strict3p");
    if (opts.cname) parts.push("cname");
    if (opts.ghide) parts.push("ghide");
    if (opts.ehide) parts.push("ehide");
    if (opts.shide) parts.push("shide");
    if (opts.popunder) parts.push("popunder");
    if (opts.redirect.trim()) parts.push(`redirect=${opts.redirect.trim()}`);
    if (opts.redirectRule.trim()) parts.push(`redirect-rule=${opts.redirectRule.trim()}`);
    if (opts.removeparam.trim()) parts.push(`removeparam=${opts.removeparam.trim()}`);
    if (opts.csp.trim()) parts.push(`csp=${opts.csp.trim()}`);
    if (opts.permissions.trim()) parts.push(`permissions=${opts.permissions.trim()}`);
    if (opts.replace.trim()) parts.push(`replace=${opts.replace.trim()}`);
    if (opts.header.trim()) parts.push(`header=${opts.header.trim()}`);
    if (opts.method.trim()) parts.push(`method=${opts.method.trim()}`);
  }

  if (opts.important) parts.push("important");
  if (opts.badfilter) parts.push("badfilter");
  if (opts.denyallow.length > 0) parts.push(`denyallow=${opts.denyallow.join("|")}`);
  if (opts.dnstype.trim()) parts.push(`dnstype=${opts.dnstype.trim()}`);
  if (opts.dnsrewrite.trim()) parts.push(`dnsrewrite=${opts.dnsrewrite.trim()}`);
  if (opts.client.trim()) parts.push(`client=${opts.client.trim()}`);

  if (!forAdguard) {
    for (const c of opts.customOptions) {
      if (c.trim()) parts.push(c.trim());
    }
  }

  return parts.join(",");
}

/**
 * Parse a single uBlock Origin / ABP line into a FilterRule.
 */
export function parseUblockLine(rawLine: string): FilterRule | null {
  const line = rawLine.trim();
  if (!line) return null;

  // Preprocessor directives
  if (line.startsWith("!#")) {
    return {
      id: createRuleId(),
      enabled: true,
      kind: "raw",
      rawText: line,
    };
  }

  // Comments or ABP header
  if (line.startsWith("!") || (line.startsWith("[") && line.endsWith("]"))) {
    return {
      id: createRuleId(),
      enabled: true,
      kind: "comment",
      commentText: line.startsWith("!") ? line.slice(1).trimStart() : line,
    };
  }

  // Check cosmetic rules: ##, #@#, ##+js(, #@#+js(, ##^, #@#^
  // Network rules starting with @@, ||, |, / are never cosmetic
  if (!line.startsWith("@@") && !line.startsWith("||") && !line.startsWith("|") && !line.startsWith("/")) {
    const cosmeticMatch = line.match(/^([^$]*?)(#@#|##)(.+)$/);
    if (cosmeticMatch) {
      const domainPart = cosmeticMatch[1].trim();
      const marker = cosmeticMatch[2];
      const body = cosmeticMatch[3].trim();

      // Ensure domainPart looks like a valid cosmetic domain list (empty or comma-separated domains/wildcards)
      const validDomainPrefix =
        domainPart === "" ||
        domainPart.split(",").every((d) => {
          const item = d.trim();
          return item.length > 0 && !item.includes(" ") && !item.includes("?") && !item.includes("://");
        });

      if (validDomainPrefix) {
        const isException = marker === "#@#";
        const domains = domainPart
          ? domainPart
              .split(",")
              .map((d) => d.trim())
              .filter(Boolean)
          : [];

        let cosmeticKind: CosmeticKind = "hide";
        let selector = body;
        let scriptletName = "";
        let scriptletArgs: string[] = [];

        if (body.startsWith("+js(") && body.endsWith(")")) {
          cosmeticKind = "scriptlet";
          const inner = body.slice(4, -1).trim();
          const args = splitByCommaRespectingDelimiters(inner).map((a) => a.trim());
          scriptletName = args[0] ?? "";
          scriptletArgs = args.slice(1);
          selector = "";
        } else if (body.startsWith("^")) {
          cosmeticKind = "html";
          selector = body.slice(1);
        }

        return {
          id: createRuleId(),
          enabled: true,
          kind: "cosmetic",
          cosmetic: {
            cosmeticKind,
            isException,
            domains,
            selector,
            scriptletName,
            scriptletArgs,
          },
        };
      }
    }
  }

  // Network rule
  let work = line;
  let isException = false;
  if (work.startsWith("@@")) {
    isException = true;
    work = work.slice(2);
  }

  const optIdx = findOptionsSeparator(work);
  const patternPart = optIdx !== -1 ? work.slice(0, optIdx) : work;
  const optionsPart = optIdx !== -1 ? work.slice(optIdx + 1) : "";
  const options = parseNetworkOptions(optionsPart);

  let matchType: NetworkRuleData["matchType"] = "substring";
  let pattern = patternPart;
  let separatorEnd = false;
  let anchorEnd = false;

  if (pattern.startsWith("/") && pattern.endsWith("/") && pattern.length >= 2) {
    matchType = "regex";
    pattern = pattern.slice(1, -1);
  } else if (pattern.startsWith("||")) {
    let inner = pattern.slice(2);
    if (inner.endsWith("|")) {
      anchorEnd = true;
      inner = inner.slice(0, -1);
    }
    if (inner.endsWith("^")) {
      separatorEnd = true;
      inner = inner.slice(0, -1);
    }
    matchType = "domain";
    pattern = inner;
  } else if (pattern.startsWith("|")) {
    let inner = pattern.slice(1);
    if (inner.endsWith("|")) {
      anchorEnd = true;
      inner = inner.slice(0, -1);
    }
    if (inner.endsWith("^")) {
      separatorEnd = true;
      inner = inner.slice(0, -1);
    }
    matchType = "url-start";
    pattern = inner;
  } else {
    let inner = pattern;
    if (inner.endsWith("|")) {
      anchorEnd = true;
      inner = inner.slice(0, -1);
    }
    if (inner.endsWith("^")) {
      separatorEnd = true;
      inner = inner.slice(0, -1);
    }
    matchType = "substring";
    pattern = inner;
  }

  return {
    id: createRuleId(),
    enabled: true,
    kind: "network",
    network: {
      isException,
      matchType,
      pattern,
      separatorEnd,
      anchorEnd,
      options,
    },
  };
}

function parseAdguardLine(rawLine: string): FilterRule | null {
  const line = rawLine.trim();
  if (!line) return null;
  if (line.startsWith("#")) {
    return {
      id: createRuleId(),
      enabled: true,
      kind: "comment",
      commentText: line.slice(1).trimStart(),
    };
  }
  return parseUblockLine(line);
}

function parseDnsmasqLine(rawLine: string): FilterRule[] {
  const line = rawLine.trim();
  if (!line) return [];
  if (line.startsWith("#")) {
    return [
      {
        id: createRuleId(),
        enabled: true,
        kind: "comment",
        commentText: line.slice(1).trimStart(),
      },
    ];
  }

  // Strip inline comment
  const hashIdx = line.indexOf("#");
  const code = hashIdx !== -1 ? line.slice(0, hashIdx).trim() : line;
  const note = hashIdx !== -1 ? line.slice(hashIdx + 1).trim() : undefined;

  // Match address=/domain1/domain2/[target], local=/domain/, server=/domain/[target]
  const m = code.match(/^(address|local|server)\s*=\s*\/(.+)\/([^/]*)$/i);
  if (m) {
    const directive = m[1].toLowerCase();
    const domainsPart = m[2];
    const target = m[3].trim();
    const isException = directive === "server" && target === "#";
    const domains = domainsPart
      .split("/")
      .map((d) => cleanDomain(d))
      .filter(Boolean);

    return domains.map((domain) => ({
      id: createRuleId(),
      enabled: true,
      kind: "network",
      network: {
        isException,
        matchType: "domain",
        pattern: domain,
        separatorEnd: true,
        anchorEnd: false,
        options: createEmptyNetworkOptions(),
      },
      note,
    }));
  }

  return [
    {
      id: createRuleId(),
      enabled: true,
      kind: "raw",
      rawText: line,
    },
  ];
}

function parseSmartdnsLine(rawLine: string): FilterRule[] {
  const line = rawLine.trim();
  if (!line) return [];
  if (line.startsWith("#")) {
    return [
      {
        id: createRuleId(),
        enabled: true,
        kind: "comment",
        commentText: line.slice(1).trimStart(),
      },
    ];
  }

  // SmartDNS: address /example.com/# | #4 | #6 | 0.0.0.0 | 127.0.0.1 | :: | -
  const addrMatch = line.match(/^address\s+\/([^/]+)\/\s*([^\s]+)(?:\s+#\s*(.*))?$/i);
  if (addrMatch) {
    const domain = cleanDomain(addrMatch[1]);
    const target = addrMatch[2].trim();
    const note = addrMatch[3]?.trim() || undefined;
    const isException = target === "-";
    if (domain) {
      return [
        {
          id: createRuleId(),
          enabled: true,
          kind: "network",
          network: {
            isException,
            matchType: "domain",
            pattern: domain,
            separatorEnd: true,
            anchorEnd: false,
            options: createEmptyNetworkOptions(),
          },
          note,
        },
      ];
    }
  }

  // SmartDNS: domain-rules /example.com/ -address # (or -address -)
  const drMatch = line.match(/^domain-rules\s+\/([^/]+)\/\s+(.*)$/i);
  if (drMatch) {
    const domain = cleanDomain(drMatch[1]);
    const rest = drMatch[2];
    const isException = /-address\s+-(\s|$)/.test(rest);
    if (domain) {
      return [
        {
          id: createRuleId(),
          enabled: true,
          kind: "network",
          network: {
            isException,
            matchType: "domain",
            pattern: domain,
            separatorEnd: true,
            anchorEnd: false,
            options: createEmptyNetworkOptions(),
          },
        },
      ];
    }
  }

  // Bare domain line (domain-set file)
  if (isValidDomain(line)) {
    return [
      {
        id: createRuleId(),
        enabled: true,
        kind: "network",
        network: {
          isException: false,
          matchType: "domain",
          pattern: cleanDomain(line),
          separatorEnd: true,
          anchorEnd: false,
          options: createEmptyNetworkOptions(),
        },
      },
    ];
  }

  return [
    {
      id: createRuleId(),
      enabled: true,
      kind: "raw",
      rawText: line,
    },
  ];
}

function parseHostsLine(rawLine: string): FilterRule[] {
  const line = rawLine.trim();
  if (!line) return [];
  if (line.startsWith("#")) {
    return [
      {
        id: createRuleId(),
        enabled: true,
        kind: "comment",
        commentText: line.slice(1).trimStart(),
      },
    ];
  }

  const hashIdx = line.indexOf("#");
  const code = hashIdx !== -1 ? line.slice(0, hashIdx).trim() : line;
  const note = hashIdx !== -1 ? line.slice(hashIdx + 1).trim() : undefined;

  const tokens = code.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    const ip = tokens[0];
    // Validate IPv4 or IPv6
    const looksLikeIp = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) || ip.includes(":");
    if (looksLikeIp) {
      const rules: FilterRule[] = [];
      for (const rawHost of tokens.slice(1)) {
        const host = cleanDomain(rawHost);
        if (!host || HOST_LOOPBACK_IGNORE.has(host)) continue;
        rules.push({
          id: createRuleId(),
          enabled: true,
          kind: "network",
          network: {
            isException: false,
            matchType: "domain",
            pattern: host,
            separatorEnd: true,
            anchorEnd: false,
            options: createEmptyNetworkOptions(),
          },
          note,
        });
      }
      return rules;
    }
  }

  // Fallback: bare domain per line
  if (tokens.length === 1 && isValidDomain(tokens[0])) {
    return [
      {
        id: createRuleId(),
        enabled: true,
        kind: "network",
        network: {
          isException: false,
          matchType: "domain",
          pattern: cleanDomain(tokens[0]),
          separatorEnd: true,
          anchorEnd: false,
          options: createEmptyNetworkOptions(),
        },
        note,
      },
    ];
  }

  return [
    {
      id: createRuleId(),
      enabled: true,
      kind: "raw",
      rawText: line,
    },
  ];
}

/**
 * Auto-detect the most likely rule format from raw text content.
 */
export function detectRuleFormat(text: string): RuleFormat {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("!"));

  const sample = lines.slice(0, 200);
  if (sample.length === 0) return "ublock";

  const scores: Record<RuleFormat, number> = {
    ublock: 0,
    adguard: 0,
    dnsmasq: 0,
    smartdns: 0,
    hosts: 0,
  };

  for (const line of sample) {
    if (/^(address|local|server)\s*=\s*\//i.test(line)) {
      scores.dnsmasq += 5;
    } else if (/^(address|domain-rules)\s+\//i.test(line)) {
      scores.smartdns += 5;
    } else if (/^(?:0\.0\.0\.0|127\.0\.0\.1|::1?|::)\s+\S+/.test(line)) {
      scores.hosts += 5;
    } else if (line.includes("##") || line.includes("#@#")) {
      scores.ublock += 6;
    } else if (/\$(?:dnstype|dnsrewrite|client|ctag)=/i.test(line)) {
      scores.adguard += 6;
    } else if (/^(?:@@)?\|\|[^/$]+\^(?:\$(?:important|badfilter|denyallow=.*))?$/i.test(line)) {
      scores.adguard += 2;
      scores.ublock += 2;
    } else if (line.includes("$") || line.startsWith("||") || line.startsWith("@@") || line.startsWith("|")) {
      scores.ublock += 4;
    }
  }

  let best: RuleFormat = "ublock";
  let bestScore = -1;
  for (const fmt of ["smartdns", "dnsmasq", "hosts", "ublock", "adguard"] as RuleFormat[]) {
    if (scores[fmt] > bestScore) {
      bestScore = scores[fmt];
      best = fmt;
    }
  }
  return best;
}

/**
 * Parse a complete rule text into FilterRule[].
 */
export function parseRules(text: string, format: RuleFormat): FilterRule[] {
  const lines = text.split(/\r?\n/);
  const result: FilterRule[] = [];

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    switch (format) {
      case "ublock": {
        const r = parseUblockLine(rawLine);
        if (r) result.push(r);
        break;
      }
      case "adguard": {
        const r = parseAdguardLine(rawLine);
        if (r) result.push(r);
        break;
      }
      case "dnsmasq":
        result.push(...parseDnsmasqLine(rawLine));
        break;
      case "smartdns":
        result.push(...parseSmartdnsLine(rawLine));
        break;
      case "hosts":
        result.push(...parseHostsLine(rawLine));
        break;
    }
  }

  return result;
}

/**
 * Check if a network rule has any non-DNS uBlock Origin modifiers
 * (resource types, party, page domain scope, redirect, csp, etc.).
 */
export function hasNonDnsOptions(opts: NetworkRuleOptions): boolean {
  return (
    opts.types.length > 0 ||
    opts.negatedTypes.length > 0 ||
    opts.party !== "" ||
    opts.domains.length > 0 ||
    opts.toDomains.length > 0 ||
    opts.matchCase ||
    opts.all ||
    opts.strict1p ||
    opts.strict3p ||
    opts.cname ||
    opts.ghide ||
    opts.ehide ||
    opts.shide ||
    opts.popunder ||
    opts.redirect.trim() !== "" ||
    opts.redirectRule.trim() !== "" ||
    opts.removeparam.trim() !== "" ||
    opts.csp.trim() !== "" ||
    opts.permissions.trim() !== "" ||
    opts.replace.trim() !== "" ||
    opts.header.trim() !== "" ||
    opts.method.trim() !== "" ||
    opts.customOptions.length > 0
  );
}

/**
 * Extract a pure domain name if this rule represents a pure domain-level rule.
 */
export function extractPureDomain(rule: FilterRule): string | null {
  if (rule.kind !== "network" || !rule.network) return null;
  const net = rule.network;
  if (net.matchType !== "domain") return null;
  const candidate = cleanDomain(net.pattern);
  if (!candidate || candidate.includes("/") || candidate.includes("*") || candidate.includes("?")) {
    return null;
  }
  if (!isValidDomain(candidate)) return null;
  return candidate;
}

/**
 * Determine which formats can faithfully represent this rule.
 */
export function getRuleFormatCompatibility(rule: FilterRule): Record<RuleFormat, boolean> {
  if (rule.kind === "comment") {
    return { ublock: true, adguard: true, dnsmasq: true, smartdns: true, hosts: true };
  }
  if (rule.kind === "raw") {
    return { ublock: true, adguard: false, dnsmasq: false, smartdns: false, hosts: false };
  }
  if (rule.kind === "cosmetic") {
    return { ublock: true, adguard: false, dnsmasq: false, smartdns: false, hosts: false };
  }

  // Network rule
  const net = rule.network;
  if (!net) {
    return { ublock: false, adguard: false, dnsmasq: false, smartdns: false, hosts: false };
  }

  const domain = extractPureDomain(rule);
  const nonDns = hasNonDnsOptions(net.options);
  const isPureDomain = domain !== null && !nonDns;

  return {
    ublock: true,
    adguard: isPureDomain,
    dnsmasq: isPureDomain && !net.isException,
    smartdns: isPureDomain,
    hosts: isPureDomain && !net.isException,
  };
}

/**
 * Serialize a single FilterRule to uBlock Origin syntax.
 */
export function serializeRuleToUblock(rule: FilterRule): string {
  if (rule.kind === "comment") {
    const text = (rule.commentText ?? "").trim();
    if (text.startsWith("[") && text.endsWith("]")) return text;
    return text ? `! ${text}` : "!";
  }
  if (rule.kind === "raw") {
    return rule.rawText ?? "";
  }
  if (rule.kind === "cosmetic" && rule.cosmetic) {
    const c = rule.cosmetic;
    const prefix = c.domains.filter(Boolean).join(",");
    const marker = c.isException ? "#@#" : "##";
    if (c.cosmeticKind === "scriptlet") {
      const args = [c.scriptletName.trim(), ...c.scriptletArgs.map((a) => a.trim()).filter(Boolean)].filter(Boolean);
      return `${prefix}${marker}+js(${args.join(", ")})`;
    }
    if (c.cosmeticKind === "html") {
      return `${prefix}${marker}^${c.selector.trim()}`;
    }
    return `${prefix}${marker}${c.selector.trim()}`;
  }
  if (rule.kind === "network" && rule.network) {
    const n = rule.network;
    let out = n.isException ? "@@" : "";
    const pat = n.pattern.trim();
    if (n.matchType === "regex") {
      out += `/${pat}/`;
    } else if (n.matchType === "domain") {
      out += `||${pat}`;
      if (n.separatorEnd) out += "^";
      if (n.anchorEnd) out += "|";
    } else if (n.matchType === "url-start") {
      out += `|${pat}`;
      if (n.separatorEnd) out += "^";
      if (n.anchorEnd) out += "|";
    } else {
      out += pat;
      if (n.separatorEnd) out += "^";
      if (n.anchorEnd) out += "|";
    }

    const optStr = serializeNetworkOptions(n.options, false);
    if (optStr) out += `$${optStr}`;
    return out;
  }
  return "";
}

/**
 * Serialize a single FilterRule to the specified target format.
 * Returns null if the rule is not compatible with the target format.
 */
export function serializeRule(
  rule: FilterRule,
  format: RuleFormat,
  exportOpts: ExportOptions,
): string | null {
  if (rule.kind === "comment") {
    if (!exportOpts.includeComments) return null;
    const text = (rule.commentText ?? "").trim();
    if (format === "ublock" || format === "adguard") {
      if (text.startsWith("[") && text.endsWith("]")) return format === "ublock" ? text : `! ${text}`;
      return text ? `! ${text}` : "!";
    }
    return text ? `# ${text}` : "#";
  }

  if (format === "ublock") {
    const line = serializeRuleToUblock(rule);
    if (!line) return null;
    if (!rule.enabled) {
      return exportOpts.skipDisabled ? null : `! [disabled] ${line}`;
    }
    return line;
  }

  // Domain-only formats: adguard, dnsmasq, smartdns, hosts
  if (!rule.enabled && exportOpts.skipDisabled) return null;
  if (rule.kind !== "network" || !rule.network) return null;

  const domain = extractPureDomain(rule);
  if (!domain || hasNonDnsOptions(rule.network.options)) return null;

  const isException = rule.network.isException;
  let line: string | null = null;

  switch (format) {
    case "adguard": {
      const prefix = isException ? "@@" : "";
      const optStr = serializeNetworkOptions(rule.network.options, true);
      line = `${prefix}||${domain}^${optStr ? `$${optStr}` : ""}`;
      break;
    }
    case "dnsmasq": {
      if (isException) return null;
      if (exportOpts.dnsmasqStyle === "zero-ip") {
        line = `address=/${domain}/0.0.0.0`;
      } else if (exportOpts.dnsmasqStyle === "local") {
        line = `local=/${domain}/`;
      } else {
        line = `address=/${domain}/`;
      }
      break;
    }
    case "smartdns": {
      if (isException) {
        line =
          exportOpts.smartdnsStyle === "domain-rules"
            ? `domain-rules /${domain}/ -address -`
            : `address /${domain}/-`;
      } else if (exportOpts.smartdnsStyle === "zero-ip") {
        line = `address /${domain}/0.0.0.0`;
      } else if (exportOpts.smartdnsStyle === "domain-rules") {
        line = `domain-rules /${domain}/ -address #`;
      } else {
        line = `address /${domain}/#`;
      }
      break;
    }
    case "hosts": {
      if (isException) return null;
      line = `${exportOpts.hostsIp} ${domain}`;
      break;
    }
  }

  if (!line) return null;
  if (!rule.enabled) {
    const commentPrefix = format === "adguard" ? "!" : "#";
    return `${commentPrefix} [disabled] ${line}`;
  }
  return line;
}

export interface ExportResult {
  text: string;
  totalRules: number;
  exportedRules: number;
  exportedComments: number;
  skippedIncompatible: number;
  skippedDisabled: number;
  skippedDuplicate: number;
}

/**
 * Export an entire FilterRule list to any target format with detailed stats.
 */
export function exportRules(
  rules: FilterRule[],
  format: RuleFormat,
  exportOpts: ExportOptions,
): ExportResult {
  const lines: string[] = [];
  const seen = new Set<string>();

  let totalRules = 0;
  let exportedRules = 0;
  let exportedComments = 0;
  let skippedIncompatible = 0;
  let skippedDisabled = 0;
  let skippedDuplicate = 0;

  for (const rule of rules) {
    if (rule.kind === "comment") {
      const serialized = serializeRule(rule, format, exportOpts);
      if (serialized !== null) {
        lines.push(serialized);
        exportedComments += 1;
      }
      continue;
    }

    totalRules += 1;

    if (!rule.enabled && exportOpts.skipDisabled) {
      skippedDisabled += 1;
      continue;
    }

    const serialized = serializeRule(rule, format, exportOpts);
    if (serialized === null) {
      skippedIncompatible += 1;
      continue;
    }

    if (exportOpts.deduplicate) {
      const dedupeKey = serialized.toLowerCase();
      if (seen.has(dedupeKey)) {
        skippedDuplicate += 1;
        continue;
      }
      seen.add(dedupeKey);
    }

    lines.push(serialized);
    exportedRules += 1;
  }

  return {
    text: lines.join("\n"),
    totalRules,
    exportedRules,
    exportedComments,
    skippedIncompatible,
    skippedDisabled,
    skippedDuplicate,
  };
}

/**
 * Deduplicate rules in-place (returns new array and count removed).
 */
export function deduplicateRuleList(rules: FilterRule[]): { rules: FilterRule[]; removed: number } {
  const seen = new Set<string>();
  const kept: FilterRule[] = [];
  let removed = 0;

  for (const rule of rules) {
    if (rule.kind === "comment") {
      kept.push(rule);
      continue;
    }
    const key = serializeRuleToUblock(rule).toLowerCase();
    if (key && seen.has(key)) {
      removed += 1;
      continue;
    }
    if (key) seen.add(key);
    kept.push(rule);
  }

  return { rules: kept, removed };
}
