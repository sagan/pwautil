import {
  classifyCidr,
  parseCidr,
  type NetworkClassification,
  type ParsedCidr,
} from "../ip-cidr/cidr";

export interface ParsedLookupTarget {
  rawInput: string;
  isPrefix: boolean;
  queryIp: string;
  parsed: ParsedCidr;
  classification: NetworkClassification;
}

export function parseLookupTarget(raw: string):
  | { ok: true; data: ParsedLookupTarget }
  | { ok: false; errorKey: string; errorParams?: Record<string, string | number> } {
  let cleaned = raw.trim();
  if (!cleaned) {
    return { ok: false, errorKey: "iplookup.err.empty" };
  }

  // Strip optional brackets around IPv6 addresses, e.g. [2001:4860:4860::8888]
  if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
    cleaned = cleaned.slice(1, -1).trim();
  } else if (cleaned.startsWith("[") && cleaned.includes("]/")) {
    cleaned = cleaned.replace(/^\[([^\]]+)\]/, "$1").trim();
  }

  const isPrefix = cleaned.includes("/");
  const result = parseCidr(cleaned);
  if (!result.ok) {
    return result;
  }

  const parsed = result.data;
  const queryIp = isPrefix ? parsed.networkStr : parsed.inputIpStr;
  const classification = classifyCidr(parsed);

  return {
    ok: true,
    data: {
      rawInput: raw.trim(),
      isPrefix,
      queryIp,
      parsed,
      classification,
    },
  };
}

export function formatCanonicalPrefix(ip: string, prefixLength: number): string {
  const res = parseCidr(`${ip}/${prefixLength}`);
  if (res.ok) {
    return res.data.canonicalCidr;
  }
  return `${ip}/${prefixLength}`;
}

export function countryCodeToFlag(code?: string): string {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return "";
  const upper = code.toUpperCase();
  const base = 0x1f1e6 - 65;
  return String.fromCodePoint(upper.charCodeAt(0) + base, upper.charCodeAt(1) + base);
}

const regionDisplayCache: Partial<Record<"zh-CN" | "en", Intl.DisplayNames>> = {};

export function getLocalizedCountryName(
  code: string | undefined,
  fallbackName: string | undefined,
  locale: "zh-CN" | "en",
): string {
  if (!code) return fallbackName || "—";
  const upper = code.toUpperCase();

  if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
    try {
      if (!regionDisplayCache[locale]) {
        regionDisplayCache[locale] = new Intl.DisplayNames([locale], { type: "region" });
      }
      const localized = regionDisplayCache[locale]?.of(upper);
      if (localized && localized !== upper) {
        return localized;
      }
    } catch {
      // ignore
    }
  }

  return fallbackName || upper;
}

const CONTINENT_NAMES: Record<string, { "zh-CN": string; en: string }> = {
  AF: { "zh-CN": "非洲 (AF)", en: "Africa (AF)" },
  AN: { "zh-CN": "南极洲 (AN)", en: "Antarctica (AN)" },
  AS: { "zh-CN": "亚洲 (AS)", en: "Asia (AS)" },
  EU: { "zh-CN": "欧洲 (EU)", en: "Europe (EU)" },
  NA: { "zh-CN": "北美洲 (NA)", en: "North America (NA)" },
  OC: { "zh-CN": "大洋洲 (OC)", en: "Oceania (OC)" },
  SA: { "zh-CN": "南美洲 (SA)", en: "South America (SA)" },
};

export function getContinentLabel(code: string | undefined, locale: "zh-CN" | "en"): string {
  if (!code) return "—";
  const upper = code.toUpperCase();
  return CONTINENT_NAMES[upper]?.[locale] ?? upper;
}
