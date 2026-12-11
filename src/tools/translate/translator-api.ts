export type AIAvailability = "unavailable" | "downloadable" | "downloading" | "available";

export interface CreateMonitorEvent extends Event {
  loaded: number;
  total?: number;
}

export interface CreateMonitor extends EventTarget {}

export interface BrowserTranslatorInstance {
  translate(input: string, options?: { signal?: AbortSignal }): Promise<string>;
  translateStreaming?(input: string, options?: { signal?: AbortSignal }): ReadableStream<string>;
  destroy?(): void;
}

export interface BrowserTranslatorStatic {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<AIAvailability>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
    monitor?: (m: CreateMonitor) => void;
    signal?: AbortSignal;
  }): Promise<BrowserTranslatorInstance>;
}

export interface LanguageDetectionResult {
  detectedLanguage: string;
  confidence: number;
}

export interface BrowserLanguageDetectorInstance {
  detect(input: string, options?: { signal?: AbortSignal }): Promise<LanguageDetectionResult[]>;
  destroy?(): void;
}

export interface BrowserLanguageDetectorStatic {
  availability(): Promise<AIAvailability>;
  create(options?: {
    monitor?: (m: CreateMonitor) => void;
    signal?: AbortSignal;
  }): Promise<BrowserLanguageDetectorInstance>;
}

export const LANGUAGE_CODES = [
  "zh",
  "zh-Hant",
  "en",
  "ja",
  "fr",
  "de",
  "es",
  "pt",
  "ko",
  "ru",
  "ar",
  "it",
  "nl",
  "pl",
  "tr",
  "vi",
  "th",
  "id",
  "hi",
  "uk",
  "sv",
  "cs",
  "el",
  "he",
] as const;

export function getTranslatorAPI(): BrowserTranslatorStatic | null {
  if (typeof globalThis === "undefined") return null;
  const api = (globalThis as Record<string, unknown>).Translator as BrowserTranslatorStatic | undefined;
  if (api && typeof api.create === "function" && typeof api.availability === "function") {
    return api;
  }
  return null;
}

export function getLanguageDetectorAPI(): BrowserLanguageDetectorStatic | null {
  if (typeof globalThis === "undefined") return null;
  const api = (globalThis as Record<string, unknown>).LanguageDetector as BrowserLanguageDetectorStatic | undefined;
  if (api && typeof api.create === "function" && typeof api.availability === "function") {
    return api;
  }
  return null;
}

export function formatLanguageName(code: string, uiLocale: string): string {
  if (!code) return "";
  if (code === "und") return "und";
  try {
    const displayNames = new Intl.DisplayNames([uiLocale], { type: "language" });
    const name = displayNames.of(code);
    if (name && name !== code) {
      return `${name} (${code})`;
    }
  } catch {
    // Fallback to raw code if Intl.DisplayNames doesn't recognize the subtag
  }
  return code;
}

export function attachDownloadMonitor(
  monitor: CreateMonitor,
  label: string,
  onProgress: (percent: number | null) => void,
): void {
  monitor.addEventListener("downloadprogress", (e) => {
    const ev = e as CreateMonitorEvent;
    const ratio = ev.total && ev.total > 0 ? ev.loaded / ev.total : ev.loaded;
    if (typeof ratio === "number" && Number.isFinite(ratio)) {
      const pct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
      console.info(`[Translate] ${label} downloadprogress: ${pct}% (loaded=${ev.loaded}, total=${ev.total})`);
      onProgress(pct);
    } else {
      console.info(`[Translate] ${label} downloadprogress:`, ev.loaded, ev.total);
      onProgress(null);
    }
  });
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}
