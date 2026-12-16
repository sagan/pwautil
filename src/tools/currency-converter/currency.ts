export const API_BASE_URL = "https://api.exchangerate.fun/latest";
export const CACHE_STORAGE_KEY = "pwautil:currency-rates:v1";
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface RateCacheEntry {
  base: string;
  timestamp: number; // Server Unix timestamp in seconds
  rates: Record<string, number>;
  fetchedAt: number; // Client fetch time in ms
}

export type RateCacheMap = Record<string, RateCacheEntry>;

export interface RateLoadResult {
  entry: RateCacheEntry;
  source: "cache" | "network" | "stale-cache";
  error?: string;
}

export const POPULAR_CURRENCIES = [
  "USD",
  "CNY",
  "EUR",
  "JPY",
  "GBP",
  "HKD",
  "TWD",
  "KRW",
  "CAD",
  "AUD",
  "SGD",
  "CHF",
  "RUB",
  "INR",
  "THB",
  "MYR",
  "BTC",
] as const;

export const QUICK_PAIRS: readonly [string, string][] = [
  ["USD", "CNY"],
  ["EUR", "CNY"],
  ["JPY", "CNY"],
  ["GBP", "CNY"],
  ["HKD", "CNY"],
  ["USD", "EUR"],
  ["USD", "JPY"],
];

// Fallback list before any API response is cached
export const FALLBACK_CURRENCY_CODES: readonly string[] = [
  ...POPULAR_CURRENCIES,
  "AED",
  "ARS",
  "BRL",
  "CLP",
  "CNH",
  "COP",
  "CZK",
  "DKK",
  "EGP",
  "IDR",
  "ILS",
  "KWD",
  "MXN",
  "NOK",
  "NZD",
  "PHP",
  "PLN",
  "SAR",
  "SEK",
  "TRY",
  "UAH",
  "VND",
  "ZAR",
];

const SPECIAL_NAMES: Record<string, { "zh-CN": string; en: string }> = {
  BTC: { "zh-CN": "比特币", en: "Bitcoin" },
  CNH: { "zh-CN": "离岸人民币", en: "Chinese Yuan (Offshore)" },
  XAU: { "zh-CN": "黄金 (盎司)", en: "Gold (troy ounce)" },
  XAG: { "zh-CN": "白银 (盎司)", en: "Silver (troy ounce)" },
  XPT: { "zh-CN": "铂金 (盎司)", en: "Platinum (troy ounce)" },
  XPD: { "zh-CN": "钯金 (盎司)", en: "Palladium (troy ounce)" },
  XDR: { "zh-CN": "特别提款权", en: "Special Drawing Rights" },
  XCG: { "zh-CN": "加勒比盾", en: "Caribbean Guilder" },
  ZWG: { "zh-CN": "津巴布韦金", en: "Zimbabwe Gold" },
  SLE: { "zh-CN": "塞拉利昂新利昂", en: "Sierra Leonean Leone" },
  GGP: { "zh-CN": "根西岛镑", en: "Guernsey Pound" },
  IMP: { "zh-CN": "马恩岛镑", en: "Manx Pound" },
  JEP: { "zh-CN": "泽西岛镑", en: "Jersey Pound" },
  CLF: { "zh-CN": "智利发展单位", en: "Chilean Unit of Account (UF)" },
  CUC: { "zh-CN": "古巴可兑换比索", en: "Cuban Convertible Peso" },
  VES: { "zh-CN": "委内瑞拉主权玻利瓦尔", en: "Venezuelan Bolívar Soberano" },
};

const displayNamesCache: Partial<Record<"zh-CN" | "en", Intl.DisplayNames>> = {};

function getDisplayNames(locale: "zh-CN" | "en"): Intl.DisplayNames | null {
  if (typeof Intl === "undefined" || typeof Intl.DisplayNames !== "function") {
    return null;
  }
  if (!displayNamesCache[locale]) {
    try {
      displayNamesCache[locale] = new Intl.DisplayNames([locale], { type: "currency" });
    } catch {
      return null;
    }
  }
  return displayNamesCache[locale] ?? null;
}

export function getCurrencyName(code: string, locale: "zh-CN" | "en"): string {
  const upper = code.toUpperCase();
  const special = SPECIAL_NAMES[upper];
  if (special) return special[locale];

  const dn = getDisplayNames(locale);
  if (dn) {
    try {
      const name = dn.of(upper);
      if (name && name !== upper) return name;
    } catch {
      // Ignore unknown currency code errors from Intl.DisplayNames
    }
  }
  return upper;
}

export function normalizeBase(code: string): string {
  return code.trim().toUpperCase() || "USD";
}

export function readRatesCache(): RateCacheMap {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: RateCacheMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const v = value as Partial<RateCacheEntry>;
      if (
        typeof v.base === "string" &&
        typeof v.timestamp === "number" &&
        typeof v.fetchedAt === "number" &&
        v.rates &&
        typeof v.rates === "object"
      ) {
        result[key.toUpperCase()] = {
          base: v.base.toUpperCase(),
          timestamp: v.timestamp,
          rates: v.rates,
          fetchedAt: v.fetchedAt,
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function writeRatesCache(cache: RateCacheMap): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedRates(base: string): RateCacheEntry | null {
  const normalized = normalizeBase(base);
  const cache = readRatesCache();
  return cache[normalized] ?? null;
}

export function isCacheFresh(entry: RateCacheEntry, now = Date.now()): boolean {
  return now - entry.fetchedAt >= 0 && now - entry.fetchedAt < CACHE_TTL_MS;
}

export async function fetchRatesFromServer(
  base: string,
  signal?: AbortSignal,
): Promise<RateCacheEntry> {
  const normalized = normalizeBase(base);
  const url = `${API_BASE_URL}?base=${encodeURIComponent(normalized)}`;
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    base?: unknown;
    timestamp?: unknown;
    rates?: unknown;
  };
  if (!data || typeof data.rates !== "object" || data.rates === null) {
    throw new Error("Invalid exchange rate payload");
  }

  const rates: Record<string, number> = {};
  for (const [k, v] of Object.entries(data.rates as Record<string, unknown>)) {
    if (typeof v === "number" && Number.isFinite(v)) {
      rates[k.toUpperCase()] = v;
    }
  }
  if (rates[normalized] === undefined) {
    rates[normalized] = 1;
  }

  const entry: RateCacheEntry = {
    base: typeof data.base === "string" ? data.base.toUpperCase() : normalized,
    timestamp: typeof data.timestamp === "number" ? data.timestamp : Math.floor(Date.now() / 1000),
    rates,
    fetchedAt: Date.now(),
  };

  const cache = readRatesCache();
  cache[normalized] = entry;
  writeRatesCache(cache);

  return entry;
}

export async function getRatesForBase(
  base: string,
  options?: { force?: boolean; signal?: AbortSignal },
): Promise<RateLoadResult> {
  const normalized = normalizeBase(base);
  const cached = getCachedRates(normalized);

  if (!options?.force && cached && isCacheFresh(cached)) {
    return { entry: cached, source: "cache" };
  }

  try {
    const entry = await fetchRatesFromServer(normalized, options?.signal);
    return { entry, source: "network" };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    if (cached) {
      return { entry: cached, source: "stale-cache", error: message };
    }
    throw err;
  }
}

export function clearRatesCache(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function formatCurrencyValue(value: number, precision: string, useSep: boolean): string {
  if (!Number.isFinite(value)) return "";

  let formatted: string;
  if (precision === "auto") {
    const abs = Math.abs(value);
    if (abs === 0) {
      formatted = "0";
    } else if (abs >= 1) {
      // Up to 4 decimals, strip trailing zeros (keep at least 2 decimals when non-integer? No, clean trimmed 4 decimals or 2)
      formatted = Number(value.toFixed(4)).toString();
    } else if (abs >= 0.0001) {
      formatted = Number(value.toPrecision(6)).toString();
    } else {
      formatted = Number(value.toPrecision(4)).toString();
    }
  } else {
    const digits = Math.max(0, Math.min(8, Number(precision) || 2));
    formatted = value.toFixed(digits);
  }

  if (!useSep) return formatted;

  const [intPart, decPart] = formatted.split(".");
  const withSep = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decPart !== undefined ? `${withSep}.${decPart}` : withSep;
}

export function formatRateRatio(rate: number): string {
  if (!Number.isFinite(rate)) return "—";
  const abs = Math.abs(rate);
  if (abs >= 100) return Number(rate.toFixed(4)).toString();
  if (abs >= 1) return Number(rate.toFixed(6)).toString();
  return Number(rate.toPrecision(6)).toString();
}
