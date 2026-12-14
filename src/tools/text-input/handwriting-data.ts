// On-demand CJK handwriting stroke dataset loader (Make Me a Hanzi / mmah.json, 9,507 CJK chars)
// with Cache API persistence for offline PWA reuse — matching ime-dict.ts conventions.

const HW_CACHE_NAME = "pwautil-handwriting-v1";

export interface HwCjkCharEntry {
  char: string;
  strokeCount: number;
  substrokeCount: number;
  offset: number; // byte offset into substrokes Uint8Array (3 bytes per substroke)
}

export interface LoadedHwCjkData {
  chars: HwCjkCharEntry[];
  /** Packed 3 bytes per substroke: [dir (0..255), len (0..255), (cx<<4)|cy (0..15, 0..15)] */
  substrokes: Uint8Array;
  /** Index ranges by strokeCount for fast candidate pruning */
  byStrokeCount: Map<number, HwCjkCharEntry[]>;
  charCount: number;
  sourceName: string;
}

export interface HwDownloadProgress {
  phase: "checking" | "downloading" | "parsing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  fromCache: boolean;
}

export interface HwCacheStatus {
  supported: boolean;
  cjkCached: boolean;
  cjkBytes: number;
}

// Make Me a Hanzi compact substroke dataset (~827 KB raw, ~260 KB gzipped over CDN, 9,507 CJK chars)
const MMAH_ASSET = {
  cacheKey: "https://pwautil.cache/handwriting/v1/mmah.json",
  urls: [
    "https://cdn.jsdelivr.net/gh/gugray/HanziLookupJS@master/dist/mmah.json",
    "https://fastly.jsdelivr.net/gh/gugray/HanziLookupJS@master/dist/mmah.json",
    "https://raw.githubusercontent.com/gugray/HanziLookupJS/master/dist/mmah.json",
  ],
  estimatedBytes: 827_350,
};

export const HW_CJK_ESTIMATED_BYTES = MMAH_ASSET.estimatedBytes;

let cjkDataMemory: LoadedHwCjkData | null = null;
let cjkLoadPromise: Promise<LoadedHwCjkData> | null = null;

export function getLoadedHwCjkData(): LoadedHwCjkData | null {
  return cjkDataMemory;
}

function isCacheSupported(): boolean {
  return typeof caches !== "undefined";
}

async function openHwCache(): Promise<Cache | null> {
  if (!isCacheSupported()) return null;
  try {
    return await caches.open(HW_CACHE_NAME);
  } catch {
    return null;
  }
}

export async function checkHwCacheStatus(): Promise<HwCacheStatus> {
  if (!isCacheSupported()) {
    return { supported: false, cjkCached: false, cjkBytes: 0 };
  }
  const cache = await openHwCache();
  if (!cache) {
    return { supported: false, cjkCached: false, cjkBytes: 0 };
  }
  const res = await cache.match(MMAH_ASSET.cacheKey);
  if (!res) {
    return { supported: true, cjkCached: false, cjkBytes: 0 };
  }
  const headerLen = Number(res.headers.get("Content-Length") || 0);
  const bytes = headerLen > 0 ? headerLen : (await res.clone().arrayBuffer()).byteLength;
  return {
    supported: true,
    cjkCached: bytes > 0,
    cjkBytes: bytes,
  };
}

export async function clearHwCache(): Promise<void> {
  cjkDataMemory = null;
  cjkLoadPromise = null;
  const cache = await openHwCache();
  if (cache) {
    await cache.delete(MMAH_ASSET.cacheKey);
  }
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const len = binary.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function parseMmahJson(rawText: string): LoadedHwCjkData {
  const parsed = JSON.parse(rawText) as {
    chars?: [string, number, number, number][];
    substrokes?: string;
  };
  if (!Array.isArray(parsed.chars) || typeof parsed.substrokes !== "string") {
    throw new Error("Invalid mmah.json format");
  }

  const substrokes = decodeBase64ToBytes(parsed.substrokes);
  const chars: HwCjkCharEntry[] = new Array(parsed.chars.length);
  const byStrokeCount = new Map<number, HwCjkCharEntry[]>();

  for (let i = 0; i < parsed.chars.length; i++) {
    const tuple = parsed.chars[i];
    const entry: HwCjkCharEntry = {
      char: tuple[0],
      strokeCount: tuple[1],
      substrokeCount: tuple[2],
      offset: tuple[3],
    };
    chars[i] = entry;
    let bucket = byStrokeCount.get(entry.strokeCount);
    if (!bucket) {
      bucket = [];
      byStrokeCount.set(entry.strokeCount, bucket);
    }
    bucket.push(entry);
  }

  return {
    chars,
    substrokes,
    byStrokeCount,
    charCount: chars.length,
    sourceName: "Make Me a Hanzi (9,507 CJK)",
  };
}

async function fetchTextWithProgress(
  urls: string[],
  estimatedBytes: number,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  let lastError: unknown = null;

  for (const url of urls) {
    if (signal?.aborted) {
      throw new DOMException("Download aborted", "AbortError");
    }
    try {
      const response = await fetch(url, { mode: "cors", credentials: "omit", signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const total = Number(response.headers.get("Content-Length") || 0) || estimatedBytes;

      if (!response.body) {
        const text = await response.text();
        onProgress?.(text.length, text.length);
        return text;
      }

      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          loaded += value.byteLength;
          onProgress?.(loaded, Math.max(total, loaded));
        }
      }

      const merged = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }

      return new TextDecoder("utf-8").decode(merged);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      lastError = err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Failed to download CJK handwriting dataset");
}

export async function prefetchHwCjkData(
  onProgress?: (progress: HwDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  onProgress?.({
    phase: "checking",
    loadedBytes: 0,
    totalBytes: MMAH_ASSET.estimatedBytes,
    percent: 0,
    fromCache: false,
  });

  const cache = await openHwCache();
  if (cache) {
    const cached = await cache.match(MMAH_ASSET.cacheKey);
    if (cached) {
      const headerLen = Number(cached.headers.get("Content-Length") || 0);
      const size = headerLen > 0 ? headerLen : (await cached.clone().arrayBuffer()).byteLength;
      onProgress?.({
        phase: "ready",
        loadedBytes: size,
        totalBytes: size,
        percent: 100,
        fromCache: true,
      });
      return;
    }
  }

  const rawText = await fetchTextWithProgress(
    MMAH_ASSET.urls,
    MMAH_ASSET.estimatedBytes,
    (loaded, total) => {
      const percent = Math.min(99, Math.round((loaded / Math.max(total, 1)) * 99));
      onProgress?.({
        phase: "downloading",
        loadedBytes: loaded,
        totalBytes: total,
        percent,
        fromCache: false,
      });
    },
    signal,
  );

  const bytes = new TextEncoder().encode(rawText);
  if (cache) {
    try {
      await cache.put(
        MMAH_ASSET.cacheKey,
        new Response(bytes, {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": String(bytes.byteLength),
          },
        }),
      );
    } catch {
      // Ignore quota errors
    }
  }

  onProgress?.({
    phase: "ready",
    loadedBytes: bytes.byteLength,
    totalBytes: bytes.byteLength,
    percent: 100,
    fromCache: false,
  });
}

export async function hydrateCachedHwCjkData(): Promise<LoadedHwCjkData | null> {
  if (cjkDataMemory) return cjkDataMemory;
  const cache = await openHwCache();
  if (!cache) return null;
  const cached = await cache.match(MMAH_ASSET.cacheKey);
  if (!cached) return null;
  try {
    const text = await cached.text();
    cjkDataMemory = parseMmahJson(text);
    return cjkDataMemory;
  } catch {
    return null;
  }
}

export async function loadHwCjkData(
  onProgress?: (progress: HwDownloadProgress) => void
): Promise<LoadedHwCjkData> {
  if (cjkDataMemory) {
    onProgress?.({
      phase: "ready",
      loadedBytes: MMAH_ASSET.estimatedBytes,
      totalBytes: MMAH_ASSET.estimatedBytes,
      percent: 100,
      fromCache: true,
    });
    return cjkDataMemory;
  }

  if (cjkLoadPromise) return cjkLoadPromise;

  cjkLoadPromise = (async () => {
    try {
      onProgress?.({
        phase: "checking",
        loadedBytes: 0,
        totalBytes: MMAH_ASSET.estimatedBytes,
        percent: 0,
        fromCache: false,
      });

      const cache = await openHwCache();
      let rawText: string | null = null;
      let fromCache = false;

      if (cache) {
        const cached = await cache.match(MMAH_ASSET.cacheKey);
        if (cached) {
          rawText = await cached.text();
          fromCache = true;
        }
      }

      if (!rawText) {
        rawText = await fetchTextWithProgress(
          MMAH_ASSET.urls,
          MMAH_ASSET.estimatedBytes,
          (loaded, total) => {
            const percent = Math.min(95, Math.round((loaded / Math.max(total, 1)) * 95));
            onProgress?.({
              phase: "downloading",
              loadedBytes: loaded,
              totalBytes: total,
              percent,
              fromCache: false,
            });
          }
        );

        if (cache) {
          try {
            const bytes = new TextEncoder().encode(rawText);
            await cache.put(
              MMAH_ASSET.cacheKey,
              new Response(bytes, {
                headers: {
                  "Content-Type": "application/json; charset=utf-8",
                  "Content-Length": String(bytes.byteLength),
                },
              })
            );
          } catch {
            // Cache quota exceeded — continue using in-memory data
          }
        }
      }

      onProgress?.({
        phase: "parsing",
        loadedBytes: rawText.length,
        totalBytes: rawText.length,
        percent: 98,
        fromCache,
      });

      const parsed = parseMmahJson(rawText);
      cjkDataMemory = parsed;

      onProgress?.({
        phase: "ready",
        loadedBytes: rawText.length,
        totalBytes: rawText.length,
        percent: 100,
        fromCache,
      });

      return parsed;
    } finally {
      cjkLoadPromise = null;
    }
  })();

  return cjkLoadPromise;
}
