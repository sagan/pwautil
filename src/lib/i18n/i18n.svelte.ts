import { translations, type Locale } from "./translations";

const STORAGE_KEY = "pwautil:locale";

function detectInitialLocale(): Locale {
  if (typeof window === "undefined") return "en";
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "zh-CN" || saved === "en") return saved;
  } catch {
    // ignore storage errors
  }
  const browserLang = (navigator.language || "en").toLowerCase();
  return browserLang.startsWith("zh") ? "zh-CN" : "en";
}

class I18nStore {
  locale = $state<Locale>(detectInitialLocale());

  constructor() {
    if (typeof document !== "undefined") {
      document.documentElement.lang = this.locale;
    }
  }

  setLocale(next: Locale) {
    this.locale = next;
    if (typeof document !== "undefined") {
      document.documentElement.lang = next;
    }
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }

  t(key: string, params?: Record<string, string | number>): string {
    const dict = translations[this.locale] ?? translations.en;
    let text = dict[key] ?? translations.en[key] ?? key;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  }
}

export const i18n = new I18nStore();

export function t(key: string, params?: Record<string, string | number>): string {
  return i18n.t(key, params);
}
