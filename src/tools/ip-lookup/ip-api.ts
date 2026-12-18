import { parseCidr } from "../ip-cidr/cidr";

export interface PublicIpApiPreset {
  id: string;
  label: string;
  url: string;
  noteKey: string;
}

export const PUBLIC_IP_API_PRESETS: readonly PublicIpApiPreset[] = [
  {
    id: "ipinfo",
    label: "ipinfo.io (https://ipinfo.io/ip)",
    url: "https://ipinfo.io/ip",
    noteKey: "iplookup.apiPreset.dualStack",
  },
  {
    id: "ipify64",
    label: "ipify IPv4/IPv6 (https://api64.ipify.org)",
    url: "https://api64.ipify.org",
    noteKey: "iplookup.apiPreset.dualStack",
  },
  {
    id: "ipify4",
    label: "ipify IPv4 (https://api.ipify.org)",
    url: "https://api.ipify.org",
    noteKey: "iplookup.apiPreset.ipv4Only",
  },
  {
    id: "icanhazip",
    label: "icanhazip (https://icanhazip.com)",
    url: "https://icanhazip.com",
    noteKey: "iplookup.apiPreset.dualStack",
  },
  {
    id: "ifconfig",
    label: "ifconfig.me (https://ifconfig.me/ip)",
    url: "https://ifconfig.me/ip",
    noteKey: "iplookup.apiPreset.dualStack",
  },
  {
    id: "ipsb",
    label: "IP.SB (https://api.ip.sb/ip)",
    url: "https://api.ip.sb/ip",
    noteKey: "iplookup.apiPreset.dualStack",
  },
  {
    id: "identme",
    label: "ident.me (https://ident.me)",
    url: "https://ident.me",
    noteKey: "iplookup.apiPreset.dualStack",
  },
];

export const CUSTOM_API_PRESET_ID = "custom";
const MY_IP_CONFIG_STORAGE_KEY = "pwautil:ip-lookup:myip-config:v1";

export interface MyIpApiConfig {
  enabled: boolean;
  presetId: string;
  customUrl: string;
}

export function loadMyIpConfig(): MyIpApiConfig {
  const defaults: MyIpApiConfig = {
    enabled: false,
    presetId: "ipinfo",
    customUrl: "",
  };
  if (typeof localStorage === "undefined") return defaults;
  try {
    const raw = localStorage.getItem(MY_IP_CONFIG_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<MyIpApiConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      presetId: typeof parsed.presetId === "string" && parsed.presetId ? parsed.presetId : "ipinfo",
      customUrl: typeof parsed.customUrl === "string" ? parsed.customUrl : "",
    };
  } catch {
    return defaults;
  }
}

export function saveMyIpConfig(config: MyIpApiConfig): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(MY_IP_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore
  }
}

export function resolveMyIpApiUrl(config: MyIpApiConfig): string {
  if (config.presetId === CUSTOM_API_PRESET_ID) {
    return config.customUrl.trim();
  }
  const preset = PUBLIC_IP_API_PRESETS.find((p) => p.id === config.presetId);
  return preset ? preset.url : config.customUrl.trim();
}

export function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function extractIpFromResponseText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";

  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      for (const key of ["ip", "query", "address", "origin", "YourFuckingIPAddress"]) {
        const val = obj[key];
        if (typeof val === "string" && val.trim()) {
          return val.trim();
        }
      }
    } catch {
      // fall through to plain text
    }
  }

  return trimmed.split(/\s+/)[0] ?? "";
}

export async function fetchMyPublicIp(url: string, signal?: AbortSignal): Promise<string> {
  const target = url.trim();
  if (!isValidHttpUrl(target)) {
    throw new Error("Invalid API URL. Please enter an http:// or https:// URL.");
  }

  const res = await fetch(target, {
    method: "GET",
    cache: "no-store",
    signal,
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText || ""}`.trim());
  }

  const text = await res.text();
  const candidate = extractIpFromResponseText(text);
  const parsed = parseCidr(candidate);
  if (!parsed.ok || candidate.includes("/")) {
    throw new Error(`API did not return a valid IP address.`);
  }

  return parsed.data.inputIpStr;
}
