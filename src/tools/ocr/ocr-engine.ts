import * as ort from "onnxruntime-web";
import {
  PaddleOcrService,
  type Box,
  type PaddleOcrResult,
  type RecognitionResult,
} from "ppu-paddle-ocr/web";
import {
  OCR_CACHE_NAME,
  OCR_LANGUAGES,
  ORT_WASM_ASSET,
  SHARED_DET_ASSET,
  getOcrLanguage,
  type OcrAssetSpec,
  type OcrLangId,
} from "./ocr-languages";

export interface OcrDownloadProgress {
  phase: "checking" | "downloading" | "initializing" | "recognizing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  currentFile: string;
  fromCache: boolean;
}

export interface OcrLangCacheEntry {
  cached: boolean;
  sizeBytes: number;
}

export interface OcrCacheSummary {
  supported: boolean;
  runtimeCached: boolean;
  runtimeSizeBytes: number;
  languages: Record<OcrLangId, OcrLangCacheEntry>;
  totalSizeBytes: number;
}

export interface OcrTextItem {
  id: number;
  lineIndex: number;
  text: string;
  confidence: number;
  box: Box;
}

export interface OcrRunResult {
  text: string;
  lines: string[];
  items: OcrTextItem[];
  confidence: number;
  durationMs: number;
  langId: OcrLangId;
}

let activeService: PaddleOcrService | null = null;
let activeLangId: OcrLangId | null = null;
let wasmConfigured = false;
let initChain: Promise<void> = Promise.resolve();

function isCacheSupported(): boolean {
  return typeof caches !== "undefined";
}

async function openOcrCache(): Promise<Cache | null> {
  if (!isCacheSupported()) return null;
  try {
    return await caches.open(OCR_CACHE_NAME);
  } catch {
    return null;
  }
}

async function getCachedAssetSize(cache: Cache, asset: OcrAssetSpec): Promise<number | null> {
  try {
    const res = await cache.match(asset.cacheKey);
    if (!res) return null;
    const len = Number(res.headers.get("Content-Length") || 0);
    if (len > 0) return len;
    const blob = await res.clone().blob();
    return blob.size;
  } catch {
    return null;
  }
}

export async function checkOcrCacheStatus(): Promise<OcrCacheSummary> {
  const emptyLangs = {} as Record<OcrLangId, OcrLangCacheEntry>;
  for (const lang of OCR_LANGUAGES) {
    emptyLangs[lang.id] = { cached: false, sizeBytes: 0 };
  }

  if (!isCacheSupported()) {
    return {
      supported: false,
      runtimeCached: false,
      runtimeSizeBytes: 0,
      languages: emptyLangs,
      totalSizeBytes: 0,
    };
  }

  const cache = await openOcrCache();
  if (!cache) {
    return {
      supported: false,
      runtimeCached: false,
      runtimeSizeBytes: 0,
      languages: emptyLangs,
      totalSizeBytes: 0,
    };
  }

  const [wasmSize, detSize] = await Promise.all([
    getCachedAssetSize(cache, ORT_WASM_ASSET),
    getCachedAssetSize(cache, SHARED_DET_ASSET),
  ]);

  const runtimeCached = wasmSize !== null && detSize !== null;
  const runtimeSizeBytes = (wasmSize ?? 0) + (detSize ?? 0);
  let totalSizeBytes = runtimeSizeBytes;

  await Promise.all(
    OCR_LANGUAGES.map(async (lang) => {
      const [recSize, dictSize] = await Promise.all([
        getCachedAssetSize(cache, lang.recAsset),
        getCachedAssetSize(cache, lang.dictAsset),
      ]);
      const cached = recSize !== null && dictSize !== null;
      const sizeBytes = (recSize ?? 0) + (dictSize ?? 0);
      emptyLangs[lang.id] = { cached, sizeBytes };
      totalSizeBytes += sizeBytes;
    }),
  );

  return {
    supported: true,
    runtimeCached,
    runtimeSizeBytes,
    languages: emptyLangs,
    totalSizeBytes,
  };
}

async function downloadAssetFromMirrors(
  asset: OcrAssetSpec,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  let lastError: unknown = null;

  for (const url of asset.urls) {
    if (signal?.aborted) {
      throw new DOMException("Download aborted", "AbortError");
    }
    try {
      const response = await fetch(url, { mode: "cors", signal, referrerPolicy: "no-referrer" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
      }
      const headerTotal = Number(response.headers.get("Content-Length") || 0);
      const total = headerTotal > 0 ? headerTotal : asset.estimatedBytes;

      if (!response.body) {
        const buf = await response.arrayBuffer();
        onProgress?.(buf.byteLength, buf.byteLength);
        return buf;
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
      onProgress?.(loaded, loaded);
      return merged.buffer;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to download ${asset.filename} from all mirrors`);
}

async function loadAssetBuffer(
  asset: OcrAssetSpec,
  cache: Cache | null,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  if (cache) {
    try {
      const cached = await cache.match(asset.cacheKey);
      if (cached) {
        const buffer = await cached.arrayBuffer();
        if (buffer.byteLength > 0) {
          onProgress?.(buffer.byteLength, buffer.byteLength);
          return { buffer, fromCache: true };
        }
      }
    } catch {
      // Fall through to network download
    }
  }

  const buffer = await downloadAssetFromMirrors(asset, onProgress, signal);

  if (cache) {
    try {
      const cacheRes = new Response(buffer.slice(0), {
        status: 200,
        headers: {
          "Content-Type": asset.mimeType,
          "Content-Length": String(buffer.byteLength),
        },
      });
      await cache.put(asset.cacheKey, cacheRes);
    } catch {
      // Storage quota may be full; buffer is still usable in memory
    }
  }

  return { buffer, fromCache: false };
}

async function loadAssetsWithProgress(
  assets: OcrAssetSpec[],
  onProgress?: (progress: OcrDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<{ buffers: Map<string, ArrayBuffer>; allFromCache: boolean }> {
  const cache = await openOcrCache();
  const state = new Map<string, { loaded: number; total: number }>();
  for (const a of assets) {
    state.set(a.id, { loaded: 0, total: a.estimatedBytes });
  }

  const totalEstimate = assets.reduce((sum, a) => sum + a.estimatedBytes, 0);
  onProgress?.({
    phase: "checking",
    loadedBytes: 0,
    totalBytes: totalEstimate,
    percent: 0,
    currentFile: assets[0]?.filename ?? "",
    fromCache: false,
  });

  const emitProgress = (currentFile: string) => {
    let loadedBytes = 0;
    let totalBytes = 0;
    for (const s of state.values()) {
      loadedBytes += s.loaded;
      totalBytes += s.total;
    }
    const percent = totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;
    onProgress?.({
      phase: "downloading",
      loadedBytes,
      totalBytes,
      percent,
      currentFile,
      fromCache: false,
    });
  };

  const buffers = new Map<string, ArrayBuffer>();
  let allFromCache = true;

  // Download sequentially for deterministic progress and lower peak memory on mobile
  for (const asset of assets) {
    if (signal?.aborted) {
      throw new DOMException("Download aborted", "AbortError");
    }
    const res = await loadAssetBuffer(
      asset,
      cache,
      (loaded, total) => {
        state.set(asset.id, { loaded, total });
        emitProgress(asset.filename);
      },
      signal,
    );
    if (!res.fromCache) {
      allFromCache = false;
    }
    buffers.set(asset.id, res.buffer);
  }

  return { buffers, allFromCache };
}

export async function prefetchOcrRuntime(
  onProgress?: (progress: OcrDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const assets = [ORT_WASM_ASSET, SHARED_DET_ASSET];
  const { buffers, allFromCache } = await loadAssetsWithProgress(assets, onProgress, signal);
  const totalBytes = Array.from(buffers.values()).reduce((sum, b) => sum + b.byteLength, 0);
  onProgress?.({
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });
}

export async function prefetchOcrLanguageOnly(
  langId: OcrLangId,
  onProgress?: (progress: OcrDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const lang = getOcrLanguage(langId);
  const assets = [lang.recAsset, lang.dictAsset];
  const { buffers, allFromCache } = await loadAssetsWithProgress(assets, onProgress, signal);
  const totalBytes = Array.from(buffers.values()).reduce((sum, b) => sum + b.byteLength, 0);
  onProgress?.({
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });
}

export async function deleteOcrRuntimeCache(): Promise<void> {
  await disposeOcrEngine();
  const cache = await openOcrCache();
  if (!cache) return;
  await Promise.all([
    cache.delete(ORT_WASM_ASSET.cacheKey).catch(() => false),
    cache.delete(SHARED_DET_ASSET.cacheKey).catch(() => false),
  ]);
}

export async function prefetchLanguagePack(
  langId: OcrLangId,
  onProgress?: (progress: OcrDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const lang = getOcrLanguage(langId);
  const assets = [ORT_WASM_ASSET, SHARED_DET_ASSET, lang.recAsset, lang.dictAsset];
  const { buffers, allFromCache } = await loadAssetsWithProgress(assets, onProgress, signal);
  const totalBytes = Array.from(buffers.values()).reduce((sum, b) => sum + b.byteLength, 0);
  onProgress?.({
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });
}

export function getLoadedOcrLang(): OcrLangId | null {
  return activeService && activeService.isInitialized() ? activeLangId : null;
}

export async function disposeOcrEngine(): Promise<void> {
  if (activeService) {
    try {
      await activeService.destroy();
    } catch {
      // Ignore cleanup errors
    }
    activeService = null;
    activeLangId = null;
  }
}

export async function deleteLanguageCache(langId: OcrLangId): Promise<void> {
  if (activeLangId === langId) {
    await disposeOcrEngine();
  }
  const cache = await openOcrCache();
  if (!cache) return;
  const lang = getOcrLanguage(langId);
  await Promise.all([
    cache.delete(lang.recAsset.cacheKey).catch(() => false),
    cache.delete(lang.dictAsset.cacheKey).catch(() => false),
  ]);
}

export async function clearAllOcrCache(): Promise<void> {
  await disposeOcrEngine();
  if (!isCacheSupported()) return;
  try {
    await caches.delete(OCR_CACHE_NAME);
  } catch {
    // Ignore deletion errors
  }
}

async function ensureEngineForLanguage(
  langId: OcrLangId,
  onProgress?: (progress: OcrDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<PaddleOcrService> {
  if (activeService && activeService.isInitialized() && activeLangId === langId) {
    onProgress?.({
      phase: "ready",
      loadedBytes: 0,
      totalBytes: 0,
      percent: 100,
      currentFile: "",
      fromCache: true,
    });
    return activeService;
  }

  const lang = getOcrLanguage(langId);
  const needFullInit = !activeService || !activeService.isInitialized();

  const requiredAssets: OcrAssetSpec[] = needFullInit
    ? [ORT_WASM_ASSET, SHARED_DET_ASSET, lang.recAsset, lang.dictAsset]
    : [lang.recAsset, lang.dictAsset];

  const { buffers, allFromCache } = await loadAssetsWithProgress(requiredAssets, onProgress, signal);

  if (signal?.aborted) {
    throw new DOMException("Operation aborted", "AbortError");
  }

  const totalBytes = Array.from(buffers.values()).reduce((sum, b) => sum + b.byteLength, 0);
  onProgress?.({
    phase: "initializing",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: lang.recAsset.filename,
    fromCache: allFromCache,
  });

  if (needFullInit) {
    const wasmBuf = buffers.get(ORT_WASM_ASSET.id)!;
    const detBuf = buffers.get(SHARED_DET_ASSET.id)!;
    const recBuf = buffers.get(lang.recAsset.id)!;
    const dictBuf = buffers.get(lang.dictAsset.id)!;

    if (!wasmConfigured) {
      // Clear default CDN string set by ppu-paddle-ocr so ort uses bundled JS loader + our cached WASM binary
      ort.env.wasm.wasmPaths = undefined;
      ort.env.wasm.wasmBinary = new Uint8Array(wasmBuf);
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.simd = true;
      wasmConfigured = true;
    }

    const service = new PaddleOcrService({
      model: {
        detection: detBuf,
        recognition: recBuf,
        charactersDictionary: dictBuf,
      },
      session: {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      },
      recognition: {
        minimumConfidence: 0.35,
        charactersDictionary: [],
      },
    });

    await service.initialize();
    activeService = service;
    activeLangId = langId;
  } else if (activeService) {
    const recBuf = buffers.get(lang.recAsset.id)!;
    const dictBuf = buffers.get(lang.dictAsset.id)!;
    await activeService.changeTextDictionary(dictBuf);
    await activeService.changeRecognitionModel(recBuf);
    activeLangId = langId;
  }

  onProgress?.({
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });

  return activeService!;
}

export async function recognizeImage(
  image: HTMLCanvasElement | ArrayBuffer,
  langId: OcrLangId,
  onProgress?: (progress: OcrDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<OcrRunResult> {
  // Serialize engine initialization/switching to prevent race conditions
  const runTask = async (): Promise<OcrRunResult> => {
    const service = await ensureEngineForLanguage(langId, onProgress, signal);

    if (signal?.aborted) {
      throw new DOMException("Operation aborted", "AbortError");
    }

    onProgress?.({
      phase: "recognizing",
      loadedBytes: 0,
      totalBytes: 0,
      percent: 100,
      currentFile: "",
      fromCache: true,
    });

    const t0 = performance.now();
    const raw: PaddleOcrResult = await service.recognize(image);
    const durationMs = Math.round(performance.now() - t0);

    const items: OcrTextItem[] = [];
    const lines: string[] = [];
    let idCounter = 0;

    for (let lineIdx = 0; lineIdx < raw.lines.length; lineIdx++) {
      const lineItems: RecognitionResult[] = raw.lines[lineIdx] ?? [];
      const lineTexts: string[] = [];
      for (const entry of lineItems) {
        const cleaned = entry.text.trim();
        if (!cleaned) continue;
        items.push({
          id: idCounter++,
          lineIndex: lineIdx,
          text: cleaned,
          confidence: entry.confidence,
          box: entry.box,
        });
        lineTexts.push(cleaned);
      }
      if (lineTexts.length > 0) {
        lines.push(lineTexts.join(" "));
      }
    }

    return {
      text: lines.join("\n"),
      lines,
      items,
      confidence: raw.confidence || 0,
      durationMs,
      langId,
    };
  };

  const resultPromise = initChain.then(runTask, runTask);
  initChain = resultPromise.then(
    () => undefined,
    () => undefined,
  );
  return resultPromise;
}
