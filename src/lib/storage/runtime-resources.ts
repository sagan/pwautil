import sevenZipWasmUrl from "7z-wasm/7zz.wasm?url";
import {
  OCR_CACHE_NAME,
  OCR_LANGUAGES,
  ORT_WASM_ASSET,
  SHARED_DET_ASSET,
  getLanguageEstimatedBytes,
  getRuntimeEstimatedBytes,
  type OcrAssetSpec,
  type OcrLangId,
} from "../../tools/ocr/ocr-languages";
import {
  JA_DICT_ESTIMATED_BYTES,
  ZH_DICT_ESTIMATED_BYTES,
  checkDictCacheStatus,
  clearDictCache,
  prefetchJaDictionary,
  prefetchZhDictionary,
} from "../../tools/text-input/ime-dict";
import {
  HW_CJK_ESTIMATED_BYTES,
  checkHwCacheStatus,
  clearHwCache,
  prefetchHwCjkData,
} from "../../tools/text-input/handwriting-data";
import {
  KUROMOJI_DICT_ESTIMATED_BYTES,
  checkKuromojiDictStatus,
  clearKuromojiDictCache,
  prefetchKuromojiDict,
} from "../../tools/japanese-analyzer/kuromoji-dict";
import {
  DB_SPECS,
  deleteCachedDatabase,
  downloadAndCacheDatabase,
  inspectCachedDatabases,
} from "../../tools/ip-lookup/mmdb-store";
import {
  WHISPER_MODELS,
  type WhisperModelId,
} from "../../tools/speech-to-text/models";
import {
  clearAllWhisperCache,
  deleteWhisperModelCache,
  inspectWhisperCache,
} from "../../tools/speech-to-text/opfs-cache";
import {
  KATAGO_MODELS,
  checkKataGoCacheStatus,
  deleteKataGoModelCache,
  prefetchKataGoModel,
} from "../../tools/weiqi/katago-ai";
import {
  RAPFI_ESTIMATED_BYTES,
  checkRapfiCacheStatus,
  deleteRapfiCache,
  prefetchRapfiAssets,
} from "../../tools/gomoku/rapfi-ai";
import {
  STOCKFISH_ESTIMATED_BYTES,
  checkStockfishCacheStatus,
  deleteStockfishCache,
  prefetchStockfishAssets,
} from "../../tools/chess/stockfish-ai";
import {
  PIKAFISH_ESTIMATED_BYTES,
  checkPikafishCacheStatus,
  deletePikafishCache,
  prefetchPikafishAssets,
} from "../../tools/xiangqi/pikafish-ai";
import {
  SHOGI_NNUE_ESTIMATED_BYTES,
  checkShogiNnueCacheStatus,
  deleteShogiNnueCache,
  prefetchShogiNnueAssets,
} from "../../tools/shogi/shogi-nnue-ai";
import {
  DOUSHOUQI_KATAGO_ESTIMATED_BYTES,
  checkDoushouqiKataGoCacheStatus,
  deleteDoushouqiKataGoCache,
  prefetchDoushouqiKataGoModel,
} from "../../tools/doushouqi/katago-ai";

export interface ResourceProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  currentFile?: string;
}

export interface RuntimeResourceStatus {
  cached: boolean;
  sizeBytes: number;
  cachedFiles?: number;
  totalFiles?: number;
  available?: boolean;
}

export interface RuntimeResourceItem {
  id: string;
  toolId: string;
  nameKey?: string;
  descKey?: string;
  estimatedBytes: number;
  requiredForAll: boolean;
  source: "cdn" | "local";
  ocrLangId?: OcrLangId;
  whisperModelId?: WhisperModelId;
}

export interface CacheBucketInfo {
  name: string;
  entries: number;
  sizeBytes: number;
  kind: "static" | "runtime";
}

export interface CacheStorageOverview {
  supported: boolean;
  staticCacheBytes: number;
  staticCacheEntries: number;
  runtimeCacheBytes: number;
  totalCacheBytes: number;
  cacheBuckets: CacheBucketInfo[];
  storageUsageBytes: number | null;
  storageQuotaBytes: number | null;
  swSupported: boolean;
  swActiveCount: number;
  swState: string;
}

interface ManifestEntry {
  url: string;
  sizeBytes: number;
}

interface SameOriginManifest {
  archiveWasm: ManifestEntry[];
  imageEditorWasm: ManifestEntry[];
  docxEngine: ManifestEntry[];
}

const FFMPEG_CORE_VERSION = "0.12.10";
const FFMPEG_CACHE_NAME = `pwautil-ffmpeg-core-v${FFMPEG_CORE_VERSION}`;
const FFMPEG_CORE_JS_KEY = `https://pwautil.cache/ffmpeg-core/${FFMPEG_CORE_VERSION}/ffmpeg-core.js`;
const FFMPEG_CORE_WASM_KEY = `https://pwautil.cache/ffmpeg-core/${FFMPEG_CORE_VERSION}/ffmpeg-core.wasm`;
const FFMPEG_ESTIMATED_BYTES = 115_000 + 32_130_000;

const PANDOC_WASM_VERSION = "1.2.0";
const PANDOC_CACHE_NAME = `pwautil-pandoc-wasm-v${PANDOC_WASM_VERSION}`;
const PANDOC_WASM_KEY = `https://pwautil.cache/pandoc-wasm/${PANDOC_WASM_VERSION}/pandoc.wasm`;
const PANDOC_ESTIMATED_BYTES = 62_515_002;

const WASM_CACHE_NAME = "wasm-codecs";
const DOCX_CACHE_NAME = "docx-engine";
const MERMAID_CACHE_NAME = "mermaid-engine";

const RUNTIME_CACHE_PREFIXES = [
  "pwautil-",
  WASM_CACHE_NAME,
  DOCX_CACHE_NAME,
  MERMAID_CACHE_NAME,
];

let manifestPromise: Promise<SameOriginManifest> | null = null;

function isCacheSupported(): boolean {
  return typeof caches !== "undefined";
}

function toFullUrl(path: string): string {
  if (typeof window === "undefined") return path;
  return new URL(path, window.location.origin).href;
}

function isRuntimeCacheName(name: string): boolean {
  return RUNTIME_CACHE_PREFIXES.some((prefix) => name === prefix || name.startsWith(prefix));
}

async function getResponseSize(res: Response): Promise<number> {
  const headerLen = Number(res.headers.get("Content-Length") || 0);
  if (headerLen > 0) return headerLen;
  try {
    const blob = await res.clone().blob();
    return blob.size;
  } catch {
    return 0;
  }
}

export async function loadSameOriginManifest(): Promise<SameOriginManifest> {
  if (!manifestPromise) {
    manifestPromise = (async () => {
      try {
        const res = await fetch("/runtime-assets.json", { cache: "no-cache" });
        const contentType = res.headers.get("Content-Type") || "";
        if (res.ok && contentType.includes("json")) {
          const data = (await res.json()) as Partial<SameOriginManifest>;
          return {
            archiveWasm: Array.isArray(data.archiveWasm) ? data.archiveWasm : [],
            imageEditorWasm: Array.isArray(data.imageEditorWasm) ? data.imageEditorWasm : [],
            docxEngine: Array.isArray(data.docxEngine) ? data.docxEngine : [],
          };
        }
      } catch {
        // Fallback for dev server where runtime-assets.json is not emitted
      }
      return {
        archiveWasm: sevenZipWasmUrl ? [{ url: sevenZipWasmUrl, sizeBytes: 1_650_000 }] : [],
        imageEditorWasm: [],
        docxEngine: [],
      };
    })();
  }
  return manifestPromise;
}

export async function getAllRuntimeResources(): Promise<RuntimeResourceItem[]> {
  const manifest = await loadSameOriginManifest();
  const archiveEst =
    manifest.archiveWasm.reduce((sum, e) => sum + e.sizeBytes, 0) || 1_650_000;
  const imageEditorEst =
    manifest.imageEditorWasm.reduce((sum, e) => sum + e.sizeBytes, 0) || 16_200_000;
  const docxEst =
    manifest.docxEngine.reduce((sum, e) => sum + e.sizeBytes, 0) || 24_800_000;

  const items: RuntimeResourceItem[] = [
    {
      id: "ffmpeg-core",
      toolId: "media-tools",
      nameKey: "data.res.ffmpeg.name",
      descKey: "data.res.ffmpeg.desc",
      estimatedBytes: FFMPEG_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "pandoc-wasm",
      toolId: "document-converter",
      nameKey: "data.res.pandocWasm.name",
      descKey: "data.res.pandocWasm.desc",
      estimatedBytes: PANDOC_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "ocr-runtime",
      toolId: "ocr",
      nameKey: "data.res.ocrRuntime.name",
      descKey: "data.res.ocrRuntime.desc",
      estimatedBytes: getRuntimeEstimatedBytes(),
      requiredForAll: true,
      source: "cdn",
    },
    ...OCR_LANGUAGES.map((lang) => ({
      id: `ocr-lang-${lang.id}`,
      toolId: "ocr",
      estimatedBytes: getLanguageEstimatedBytes(lang),
      // Default multilingual pack (Chinese/English/Japanese) is included in one-click download all
      requiredForAll: lang.id === "ch",
      source: "cdn" as const,
      ocrLangId: lang.id,
    })),
    ...WHISPER_MODELS.map((model) => ({
      id: `whisper-model-${model.id}`,
      toolId: "speech-to-text",
      estimatedBytes: model.estimatedBytes,
      // Default balanced multilingual model (whisper-base) is included in one-click download all
      requiredForAll: model.id === "whisper-base",
      source: "cdn" as const,
      whisperModelId: model.id,
    })),
    {
      id: "ime-zh",
      toolId: "text-input",
      nameKey: "data.res.imeZh.name",
      descKey: "data.res.imeZh.desc",
      estimatedBytes: ZH_DICT_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "ime-ja",
      toolId: "text-input",
      nameKey: "data.res.imeJa.name",
      descKey: "data.res.imeJa.desc",
      estimatedBytes: JA_DICT_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "hw-cjk",
      toolId: "text-input",
      nameKey: "data.res.hwCjk.name",
      descKey: "data.res.hwCjk.desc",
      estimatedBytes: HW_CJK_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "kuromoji-dict",
      toolId: "japanese-analyzer",
      nameKey: "data.res.kuromojiDict.name",
      descKey: "data.res.kuromojiDict.desc",
      estimatedBytes: KUROMOJI_DICT_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "archive-wasm",
      toolId: "archive-tools",
      nameKey: "data.res.archiveWasm.name",
      descKey: "data.res.archiveWasm.desc",
      estimatedBytes: archiveEst,
      requiredForAll: true,
      source: "local",
    },
    {
      id: "image-editor-wasm",
      toolId: "image-editor",
      nameKey: "data.res.imageEditorWasm.name",
      descKey: "data.res.imageEditorWasm.desc",
      estimatedBytes: imageEditorEst,
      requiredForAll: manifest.imageEditorWasm.length > 0,
      source: "local",
    },
    {
      id: "docx-engine",
      toolId: "word",
      nameKey: "data.res.docxEngine.name",
      descKey: "data.res.docxEngine.desc",
      estimatedBytes: docxEst,
      requiredForAll: manifest.docxEngine.length > 0,
      source: "local",
    },
    {
      id: "ip-db-country",
      toolId: "ip-lookup",
      nameKey: "data.res.ipDbCountry.name",
      descKey: "data.res.ipDbCountry.desc",
      estimatedBytes: DB_SPECS.country.estimatedBytes,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "ip-db-asn",
      toolId: "ip-lookup",
      nameKey: "data.res.ipDbAsn.name",
      descKey: "data.res.ipDbAsn.desc",
      estimatedBytes: DB_SPECS.asn.estimatedBytes,
      requiredForAll: false,
      source: "cdn",
    },
    {
      id: "katago-b10c128-int8",
      toolId: "weiqi",
      nameKey: "data.res.katagoInt8.name",
      descKey: "data.res.katagoInt8.desc",
      estimatedBytes: KATAGO_MODELS[0].estimatedBytes,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "katago-b10c128-fp16",
      toolId: "weiqi",
      nameKey: "data.res.katagoFp16.name",
      descKey: "data.res.katagoFp16.desc",
      estimatedBytes: KATAGO_MODELS[1].estimatedBytes,
      requiredForAll: false,
      source: "cdn",
    },
    {
      id: "rapfi-gomoku-wasm",
      toolId: "gomoku",
      nameKey: "data.res.rapfiGomoku.name",
      descKey: "data.res.rapfiGomoku.desc",
      estimatedBytes: RAPFI_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "stockfish-chess-wasm",
      toolId: "chess",
      nameKey: "data.res.stockfishChess.name",
      descKey: "data.res.stockfishChess.desc",
      estimatedBytes: STOCKFISH_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "pikafish-xiangqi-wasm",
      toolId: "xiangqi",
      nameKey: "data.res.pikafishXiangqi.name",
      descKey: "data.res.pikafishXiangqi.desc",
      estimatedBytes: PIKAFISH_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "shogi-nnue-wasm",
      toolId: "shogi",
      nameKey: "data.res.shogiNnue.name",
      descKey: "data.res.shogiNnue.desc",
      estimatedBytes: SHOGI_NNUE_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "cdn",
    },
    {
      id: "doushouqi-katago-int8",
      toolId: "doushouqi",
      nameKey: "data.res.doushouqiKatago.name",
      descKey: "data.res.doushouqiKatago.desc",
      estimatedBytes: DOUSHOUQI_KATAGO_ESTIMATED_BYTES,
      requiredForAll: true,
      source: "local",
    },
  ];

  return items;
}

async function checkFfmpegStatusDirect(): Promise<RuntimeResourceStatus> {
  if (!isCacheSupported()) return { cached: false, sizeBytes: 0 };
  try {
    const cache = await caches.open(FFMPEG_CACHE_NAME);
    const [jsRes, wasmRes] = await Promise.all([
      cache.match(FFMPEG_CORE_JS_KEY),
      cache.match(FFMPEG_CORE_WASM_KEY),
    ]);
    if (!jsRes || !wasmRes) return { cached: false, sizeBytes: 0, cachedFiles: (jsRes ? 1 : 0) + (wasmRes ? 1 : 0), totalFiles: 2 };
    const [jsLen, wasmLen] = await Promise.all([getResponseSize(jsRes), getResponseSize(wasmRes)]);
    return { cached: true, sizeBytes: jsLen + wasmLen, cachedFiles: 2, totalFiles: 2 };
  } catch {
    return { cached: false, sizeBytes: 0 };
  }
}

async function checkPandocStatusDirect(): Promise<RuntimeResourceStatus> {
  if (!isCacheSupported()) return { cached: false, sizeBytes: 0 };
  try {
    const cache = await caches.open(PANDOC_CACHE_NAME);
    const wasmRes = await cache.match(PANDOC_WASM_KEY);
    if (!wasmRes) return { cached: false, sizeBytes: 0, cachedFiles: 0, totalFiles: 1 };
    const wasmLen = await getResponseSize(wasmRes);
    return { cached: wasmLen > 0, sizeBytes: wasmLen, cachedFiles: wasmLen > 0 ? 1 : 0, totalFiles: 1 };
  } catch {
    return { cached: false, sizeBytes: 0 };
  }
}

async function getOcrAssetCachedSize(cache: Cache, asset: OcrAssetSpec): Promise<number | null> {
  try {
    const res = await cache.match(asset.cacheKey);
    if (!res) return null;
    return await getResponseSize(res);
  } catch {
    return null;
  }
}

async function checkOcrStatusesDirect(): Promise<Record<string, RuntimeResourceStatus>> {
  const out: Record<string, RuntimeResourceStatus> = {
    "ocr-runtime": { cached: false, sizeBytes: 0, cachedFiles: 0, totalFiles: 2 },
  };
  for (const lang of OCR_LANGUAGES) {
    out[`ocr-lang-${lang.id}`] = { cached: false, sizeBytes: 0, cachedFiles: 0, totalFiles: 2 };
  }
  if (!isCacheSupported()) return out;

  try {
    const cache = await caches.open(OCR_CACHE_NAME);
    const [wasmSize, detSize] = await Promise.all([
      getOcrAssetCachedSize(cache, ORT_WASM_ASSET),
      getOcrAssetCachedSize(cache, SHARED_DET_ASSET),
    ]);
    out["ocr-runtime"] = {
      cached: wasmSize !== null && detSize !== null,
      sizeBytes: (wasmSize ?? 0) + (detSize ?? 0),
      cachedFiles: (wasmSize !== null ? 1 : 0) + (detSize !== null ? 1 : 0),
      totalFiles: 2,
    };

    await Promise.all(
      OCR_LANGUAGES.map(async (lang) => {
        const [recSize, dictSize] = await Promise.all([
          getOcrAssetCachedSize(cache, lang.recAsset),
          getOcrAssetCachedSize(cache, lang.dictAsset),
        ]);
        out[`ocr-lang-${lang.id}`] = {
          cached: recSize !== null && dictSize !== null,
          sizeBytes: (recSize ?? 0) + (dictSize ?? 0),
          cachedFiles: (recSize !== null ? 1 : 0) + (dictSize !== null ? 1 : 0),
          totalFiles: 2,
        };
      }),
    );
  } catch {
    // Ignore cache errors
  }

  return out;
}

async function checkSameOriginEntries(
  cacheName: string,
  entries: ManifestEntry[],
): Promise<RuntimeResourceStatus> {
  if (entries.length === 0) {
    return { cached: false, sizeBytes: 0, cachedFiles: 0, totalFiles: 0, available: false };
  }
  if (!isCacheSupported()) {
    return { cached: false, sizeBytes: 0, cachedFiles: 0, totalFiles: entries.length, available: true };
  }
  try {
    const cache = await caches.open(cacheName);
    let cachedFiles = 0;
    let sizeBytes = 0;
    await Promise.all(
      entries.map(async (entry) => {
        const res = (await cache.match(toFullUrl(entry.url))) || (await cache.match(entry.url));
        if (res) {
          cachedFiles++;
          sizeBytes += (await getResponseSize(res)) || entry.sizeBytes;
        }
      }),
    );
    return {
      cached: cachedFiles === entries.length,
      sizeBytes,
      cachedFiles,
      totalFiles: entries.length,
      available: true,
    };
  } catch {
    return { cached: false, sizeBytes: 0, cachedFiles: 0, totalFiles: entries.length, available: true };
  }
}

async function inspectCacheOverview(): Promise<CacheStorageOverview> {
  const swSupported = typeof navigator !== "undefined" && "serviceWorker" in navigator;
  let swActiveCount = 0;
  let swState = "none";

  if (swSupported) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      swActiveCount = regs.length;
      if (navigator.serviceWorker.controller) {
        swState = "active";
      } else if (regs.length > 0) {
        swState = regs[0].installing ? "installing" : regs[0].waiting ? "waiting" : "registered";
      }
    } catch {
      swState = "unknown";
    }
  }

  let storageUsageBytes: number | null = null;
  let storageQuotaBytes: number | null = null;
  if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.estimate === "function") {
    try {
      const est = await navigator.storage.estimate();
      storageUsageBytes = typeof est.usage === "number" ? est.usage : null;
      storageQuotaBytes = typeof est.quota === "number" ? est.quota : null;
    } catch {
      // Ignore estimate errors
    }
  }

  if (!isCacheSupported()) {
    return {
      supported: false,
      staticCacheBytes: 0,
      staticCacheEntries: 0,
      runtimeCacheBytes: 0,
      totalCacheBytes: 0,
      cacheBuckets: [],
      storageUsageBytes,
      storageQuotaBytes,
      swSupported,
      swActiveCount,
      swState,
    };
  }

  const cacheBuckets: CacheBucketInfo[] = [];
  let staticCacheBytes = 0;
  let staticCacheEntries = 0;
  let runtimeCacheBytes = 0;

  try {
    const names = await caches.keys();
    await Promise.all(
      names.map(async (name) => {
        try {
          const cache = await caches.open(name);
          const keys = await cache.keys();
          let bucketBytes = 0;
          await Promise.all(
            keys.map(async (req) => {
              const res = await cache.match(req);
              if (res) {
                bucketBytes += await getResponseSize(res);
              }
            }),
          );
          const kind: "static" | "runtime" = isRuntimeCacheName(name) ? "runtime" : "static";
          cacheBuckets.push({ name, entries: keys.length, sizeBytes: bucketBytes, kind });
          if (kind === "static") {
            staticCacheBytes += bucketBytes;
            staticCacheEntries += keys.length;
          } else {
            runtimeCacheBytes += bucketBytes;
          }
        } catch {
          // Ignore individual cache bucket errors
        }
      }),
    );
  } catch {
    // Ignore caches.keys() errors
  }

  cacheBuckets.sort((a, b) => b.sizeBytes - a.sizeBytes);

  return {
    supported: true,
    staticCacheBytes,
    staticCacheEntries,
    runtimeCacheBytes,
    totalCacheBytes: staticCacheBytes + runtimeCacheBytes,
    cacheBuckets,
    storageUsageBytes,
    storageQuotaBytes,
    swSupported,
    swActiveCount,
    swState,
  };
}

export async function inspectAllResources(): Promise<{
  resources: RuntimeResourceItem[];
  statuses: Record<string, RuntimeResourceStatus>;
  overview: CacheStorageOverview;
}> {
  const [resources, manifest, ffmpegStatus, pandocStatus, ocrStatuses, whisperSummary, dictStatus, hwStatus, kuromojiStatus, ipDbMeta, katagoStatus, rapfiStatus, stockfishStatus, pikafishStatus, shogiNnueStatus, doushouqiKatagoStatus, overview] = await Promise.all([
    getAllRuntimeResources(),
    loadSameOriginManifest(),
    checkFfmpegStatusDirect(),
    checkPandocStatusDirect(),
    checkOcrStatusesDirect(),
    inspectWhisperCache(),
    checkDictCacheStatus(),
    checkHwCacheStatus(),
    checkKuromojiDictStatus(),
    inspectCachedDatabases(),
    checkKataGoCacheStatus(),
    checkRapfiCacheStatus(),
    checkStockfishCacheStatus(),
    checkPikafishCacheStatus(),
    checkShogiNnueCacheStatus(),
    checkDoushouqiKataGoCacheStatus(),
    inspectCacheOverview(),
  ]);

  const [archiveStatus, imageEditorStatus, docxStatus] = await Promise.all([
    checkSameOriginEntries(WASM_CACHE_NAME, manifest.archiveWasm),
    checkSameOriginEntries(WASM_CACHE_NAME, manifest.imageEditorWasm),
    checkSameOriginEntries(DOCX_CACHE_NAME, manifest.docxEngine),
  ]);

  const whisperStatuses: Record<string, RuntimeResourceStatus> = {};
  for (const model of WHISPER_MODELS) {
    const st = whisperSummary.models[model.id];
    whisperStatuses[`whisper-model-${model.id}`] = {
      cached: Boolean(st?.cached),
      sizeBytes: st?.sizeBytes ?? 0,
      available: whisperSummary.supported,
    };
  }

  const statuses: Record<string, RuntimeResourceStatus> = {
    "ffmpeg-core": ffmpegStatus,
    "pandoc-wasm": pandocStatus,
    ...ocrStatuses,
    ...whisperStatuses,
    "ime-zh": { cached: dictStatus.zhCached, sizeBytes: dictStatus.zhBytes },
    "ime-ja": { cached: dictStatus.jaCached, sizeBytes: dictStatus.jaBytes },
    "hw-cjk": { cached: hwStatus.cjkCached, sizeBytes: hwStatus.cjkBytes },
    "kuromoji-dict": {
      cached: kuromojiStatus.cached,
      sizeBytes: kuromojiStatus.sizeBytes,
      cachedFiles: kuromojiStatus.cachedFiles,
      totalFiles: kuromojiStatus.totalFiles,
    },
    "archive-wasm": archiveStatus,
    "image-editor-wasm": imageEditorStatus,
    "docx-engine": docxStatus,
    "ip-db-country": {
      cached: Boolean(ipDbMeta.country),
      sizeBytes: ipDbMeta.country?.sizeBytes ?? 0,
    },
    "ip-db-asn": {
      cached: Boolean(ipDbMeta.asn),
      sizeBytes: ipDbMeta.asn?.sizeBytes ?? 0,
    },
    "katago-b10c128-int8": {
      cached: katagoStatus.models["b10c128-int8"].cached,
      sizeBytes: katagoStatus.models["b10c128-int8"].sizeBytes,
    },
    "katago-b10c128-fp16": {
      cached: katagoStatus.models["b10c128-fp16"].cached,
      sizeBytes: katagoStatus.models["b10c128-fp16"].sizeBytes,
    },
    "rapfi-gomoku-wasm": {
      cached: rapfiStatus.cached,
      sizeBytes: rapfiStatus.sizeBytes,
      cachedFiles: rapfiStatus.cachedFiles,
      totalFiles: rapfiStatus.totalFiles,
    },
    "stockfish-chess-wasm": {
      cached: stockfishStatus.cached,
      sizeBytes: stockfishStatus.sizeBytes,
      cachedFiles: stockfishStatus.cachedFiles,
      totalFiles: stockfishStatus.totalFiles,
    },
    "pikafish-xiangqi-wasm": {
      cached: pikafishStatus.cached,
      sizeBytes: pikafishStatus.sizeBytes,
      cachedFiles: pikafishStatus.cachedFiles,
      totalFiles: pikafishStatus.totalFiles,
    },
    "shogi-nnue-wasm": {
      cached: shogiNnueStatus.cached,
      sizeBytes: shogiNnueStatus.sizeBytes,
      cachedFiles: shogiNnueStatus.cachedFiles,
      totalFiles: shogiNnueStatus.totalFiles,
    },
    "doushouqi-katago-int8": {
      cached: doushouqiKatagoStatus.cached,
      sizeBytes: doushouqiKatagoStatus.sizeBytes,
    },
  };

  return { resources, statuses, overview };
}

async function prefetchSameOriginEntries(
  cacheName: string,
  entries: ManifestEntry[],
  mimeType: string,
  onProgress?: (progress: ResourceProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (entries.length === 0) return;

  const cache = isCacheSupported() ? await caches.open(cacheName) : null;
  const totalEstimated = entries.reduce((sum, e) => sum + e.sizeBytes, 0);
  const loadedPerFile = new Map<string, { loaded: number; total: number }>();
  for (const e of entries) {
    loadedPerFile.set(e.url, { loaded: 0, total: e.sizeBytes });
  }

  const emit = (currentFile: string) => {
    let loadedBytes = 0;
    let totalBytes = 0;
    for (const v of loadedPerFile.values()) {
      loadedBytes += v.loaded;
      totalBytes += v.total;
    }
    const percent = totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;
    onProgress?.({ loadedBytes, totalBytes, percent, currentFile });
  };

  onProgress?.({ loadedBytes: 0, totalBytes: totalEstimated, percent: 0, currentFile: entries[0]?.url.split("/").pop() });

  for (const entry of entries) {
    if (signal?.aborted) {
      throw new DOMException("Download aborted", "AbortError");
    }
    const fullUrl = toFullUrl(entry.url);
    const filename = entry.url.split("/").pop() || entry.url;

    if (cache) {
      const existing = (await cache.match(fullUrl)) || (await cache.match(entry.url));
      if (existing) {
        const size = (await getResponseSize(existing)) || entry.sizeBytes;
        loadedPerFile.set(entry.url, { loaded: size, total: size });
        emit(filename);
        continue;
      }
    }

    const response = await fetch(fullUrl, { signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} (${filename})`);
    }

    const headerTotal = Number(response.headers.get("Content-Length") || 0) || entry.sizeBytes;
    const responseMime = response.headers.get("Content-Type") || mimeType;
    let blob: Blob;

    if (!response.body) {
      const buf = await response.arrayBuffer();
      blob = new Blob([buf], { type: responseMime });
      loadedPerFile.set(entry.url, { loaded: blob.size, total: blob.size });
      emit(filename);
    } else {
      const reader = response.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let loaded = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const copy = new Uint8Array(new ArrayBuffer(value.byteLength));
          copy.set(value);
          chunks.push(copy);
          loaded += value.byteLength;
          loadedPerFile.set(entry.url, { loaded, total: Math.max(headerTotal, loaded) });
          emit(filename);
        }
      }
      blob = new Blob(chunks, { type: responseMime });
      loadedPerFile.set(entry.url, { loaded: blob.size, total: blob.size });
      emit(filename);
    }

    if (cache) {
      try {
        await cache.put(
          fullUrl,
          new Response(blob, {
            status: 200,
            headers: {
              "Content-Type": responseMime,
              "Content-Length": String(blob.size),
            },
          }),
        );
      } catch {
        // Ignore storage quota errors
      }
    }
  }

  let finalBytes = 0;
  for (const v of loadedPerFile.values()) {
    finalBytes += v.loaded;
  }
  onProgress?.({ loadedBytes: finalBytes, totalBytes: finalBytes, percent: 100 });
}

async function deleteSameOriginEntries(cacheName: string, entries: ManifestEntry[]): Promise<void> {
  if (!isCacheSupported() || entries.length === 0) return;
  try {
    const cache = await caches.open(cacheName);
    await Promise.all(
      entries.flatMap((entry) => [
        cache.delete(toFullUrl(entry.url)).catch(() => false),
        cache.delete(entry.url).catch(() => false),
      ]),
    );
  } catch {
    // Ignore cache delete errors
  }
}

export async function downloadRuntimeResource(
  id: string,
  onProgress?: (progress: ResourceProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (id === "ffmpeg-core") {
    const mod = await import("../../tools/media-tools/ffmpeg-engine");
    await mod.prefetchFFmpegCache((p) => {
      onProgress?.({ loadedBytes: p.loadedBytes, totalBytes: p.totalBytes, percent: p.percent });
    }, signal);
    return;
  }

  if (id === "pandoc-wasm") {
    const mod = await import("../../tools/document-converter/pandoc-engine");
    await mod.prefetchPandocCache((p) => {
      onProgress?.({ loadedBytes: p.loadedBytes, totalBytes: p.totalBytes, percent: p.percent });
    }, signal);
    return;
  }

  if (id === "ocr-runtime") {
    const mod = await import("../../tools/ocr/ocr-engine");
    await mod.prefetchOcrRuntime((p) => {
      onProgress?.({
        loadedBytes: p.loadedBytes,
        totalBytes: p.totalBytes,
        percent: p.percent,
        currentFile: p.currentFile,
      });
    }, signal);
    return;
  }

  if (id.startsWith("ocr-lang-")) {
    const langId = id.slice("ocr-lang-".length) as OcrLangId;
    const mod = await import("../../tools/ocr/ocr-engine");
    await mod.prefetchOcrLanguageOnly(
      langId,
      (p) => {
        onProgress?.({
          loadedBytes: p.loadedBytes,
          totalBytes: p.totalBytes,
          percent: p.percent,
          currentFile: p.currentFile,
        });
      },
      signal,
    );
    return;
  }

  if (id.startsWith("whisper-model-")) {
    const modelId = id.slice("whisper-model-".length) as WhisperModelId;
    const mod = await import("../../tools/speech-to-text/whisper-client");
    await mod.prefetchWhisperModel(
      modelId,
      (p) => {
        onProgress?.({
          loadedBytes: p.loadedBytes,
          totalBytes: p.totalBytes,
          percent: p.percent,
          currentFile: p.currentFile ? p.currentFile.split("/").pop() : undefined,
        });
      },
      signal,
    );
    return;
  }

  if (id === "ime-zh") {
    await prefetchZhDictionary((p) => {
      onProgress?.({ loadedBytes: p.loadedBytes, totalBytes: p.totalBytes, percent: p.percent });
    }, signal);
    return;
  }

  if (id === "ime-ja") {
    await prefetchJaDictionary((p) => {
      onProgress?.({ loadedBytes: p.loadedBytes, totalBytes: p.totalBytes, percent: p.percent });
    }, signal);
    return;
  }

  if (id === "hw-cjk") {
    await prefetchHwCjkData((p) => {
      onProgress?.({ loadedBytes: p.loadedBytes, totalBytes: p.totalBytes, percent: p.percent });
    }, signal);
    return;
  }

  if (id === "kuromoji-dict") {
    await prefetchKuromojiDict((p) => {
      onProgress?.({
        loadedBytes: p.loadedBytes,
        totalBytes: p.totalBytes,
        percent: p.percent,
        currentFile: p.currentFile,
      });
    }, signal);
    return;
  }

  const manifest = await loadSameOriginManifest();

  if (id === "archive-wasm") {
    await prefetchSameOriginEntries(WASM_CACHE_NAME, manifest.archiveWasm, "application/wasm", onProgress, signal);
    return;
  }

  if (id === "image-editor-wasm") {
    await prefetchSameOriginEntries(WASM_CACHE_NAME, manifest.imageEditorWasm, "application/wasm", onProgress, signal);
    return;
  }

  if (id === "docx-engine") {
    await prefetchSameOriginEntries(DOCX_CACHE_NAME, manifest.docxEngine, "text/javascript", onProgress, signal);
    return;
  }

  if (id === "ip-db-country") {
    await downloadAndCacheDatabase("country", { signal, onProgress });
    return;
  }

  if (id === "ip-db-asn") {
    await downloadAndCacheDatabase("asn", { signal, onProgress });
    return;
  }

  if (id === "katago-b10c128-int8" || id === "katago-b10c128-fp16") {
    const modelId = id === "katago-b10c128-fp16" ? "b10c128-fp16" : "b10c128-int8";
    await prefetchKataGoModel(
      modelId,
      (p) => {
        onProgress?.({
          loadedBytes: p.loadedBytes,
          totalBytes: p.totalBytes,
          percent: p.percent,
          currentFile: p.currentFile,
        });
      },
      signal,
    );
    return;
  }

  if (id === "rapfi-gomoku-wasm") {
    await prefetchRapfiAssets(
      (p) => {
        onProgress?.({
          loadedBytes: p.loadedBytes,
          totalBytes: p.totalBytes,
          percent: p.percent,
          currentFile: p.currentFile,
        });
      },
      signal,
    );
    return;
  }

  if (id === "stockfish-chess-wasm") {
    await prefetchStockfishAssets(
      (p) => {
        onProgress?.({
          loadedBytes: p.loadedBytes,
          totalBytes: p.totalBytes,
          percent: p.percent,
          currentFile: p.currentFile,
        });
      },
      signal,
    );
    return;
  }

  if (id === "pikafish-xiangqi-wasm") {
    await prefetchPikafishAssets(
      (p) => {
        onProgress?.({
          loadedBytes: p.loadedBytes,
          totalBytes: p.totalBytes,
          percent: p.percent,
          currentFile: p.currentFile,
        });
      },
      signal,
    );
    return;
  }

  if (id === "shogi-nnue-wasm") {
    await prefetchShogiNnueAssets(
      (p) => {
        onProgress?.({
          loadedBytes: p.loadedBytes,
          totalBytes: p.totalBytes,
          percent: p.percent,
          currentFile: p.currentFile,
        });
      },
      signal,
    );
    return;
  }

  if (id === "doushouqi-katago-int8") {
    await prefetchDoushouqiKataGoModel(
      (p) => {
        onProgress?.({
          loadedBytes: p.loadedBytes,
          totalBytes: p.totalBytes,
          percent: p.percent,
          currentFile: p.currentFile,
        });
      },
      signal,
    );
  }
}

export async function deleteRuntimeResource(id: string): Promise<void> {
  if (id === "ffmpeg-core") {
    if (isCacheSupported()) {
      await caches.delete(FFMPEG_CACHE_NAME).catch(() => false);
    }
    return;
  }

  if (id === "pandoc-wasm") {
    if (isCacheSupported()) {
      await caches.delete(PANDOC_CACHE_NAME).catch(() => false);
    }
    return;
  }

  if (id === "ocr-runtime") {
    if (isCacheSupported()) {
      const cache = await caches.open(OCR_CACHE_NAME);
      await Promise.all([
        cache.delete(ORT_WASM_ASSET.cacheKey).catch(() => false),
        cache.delete(SHARED_DET_ASSET.cacheKey).catch(() => false),
      ]);
    }
    return;
  }

  if (id.startsWith("ocr-lang-")) {
    const langId = id.slice("ocr-lang-".length) as OcrLangId;
    const lang = OCR_LANGUAGES.find((l) => l.id === langId);
    if (lang && isCacheSupported()) {
      const cache = await caches.open(OCR_CACHE_NAME);
      await Promise.all([
        cache.delete(lang.recAsset.cacheKey).catch(() => false),
        cache.delete(lang.dictAsset.cacheKey).catch(() => false),
      ]);
    }
    return;
  }

  if (id.startsWith("whisper-model-")) {
    const modelId = id.slice("whisper-model-".length) as WhisperModelId;
    try {
      const mod = await import("../../tools/speech-to-text/whisper-client");
      if (mod.whisperClient.getLoadedModel()?.modelId === modelId) {
        await mod.whisperClient.dispose();
      }
    } catch {
      // ignore
    }
    await deleteWhisperModelCache(modelId);
    return;
  }

  if (id === "ime-zh") {
    await clearDictCache("zh");
    return;
  }

  if (id === "ime-ja") {
    await clearDictCache("ja");
    return;
  }

  if (id === "hw-cjk") {
    await clearHwCache();
    return;
  }

  if (id === "kuromoji-dict") {
    await clearKuromojiDictCache();
    return;
  }

  const manifest = await loadSameOriginManifest();

  if (id === "archive-wasm") {
    await deleteSameOriginEntries(WASM_CACHE_NAME, manifest.archiveWasm);
    return;
  }

  if (id === "image-editor-wasm") {
    await deleteSameOriginEntries(WASM_CACHE_NAME, manifest.imageEditorWasm);
    return;
  }

  if (id === "docx-engine") {
    await deleteSameOriginEntries(DOCX_CACHE_NAME, manifest.docxEngine);
    return;
  }

  if (id === "ip-db-country") {
    await deleteCachedDatabase("country");
    return;
  }

  if (id === "ip-db-asn") {
    await deleteCachedDatabase("asn");
    return;
  }

  if (id === "katago-b10c128-int8" || id === "katago-b10c128-fp16") {
    const modelId = id === "katago-b10c128-fp16" ? "b10c128-fp16" : "b10c128-int8";
    await deleteKataGoModelCache(modelId);
    return;
  }

  if (id === "rapfi-gomoku-wasm") {
    await deleteRapfiCache();
    return;
  }

  if (id === "stockfish-chess-wasm") {
    await deleteStockfishCache();
    return;
  }

  if (id === "pikafish-xiangqi-wasm") {
    await deletePikafishCache();
    return;
  }

  if (id === "shogi-nnue-wasm") {
    await deleteShogiNnueCache();
    return;
  }

  if (id === "doushouqi-katago-int8") {
    await deleteDoushouqiKataGoCache();
  }
}

/**
 * Clear ALL browser caches (Workbox static precache + all runtime caches),
 * unregister all Service Workers, and reload the page.
 */
export async function clearAllCachesAndReload(): Promise<void> {
  // 1. Delete every Cache Storage bucket (static JS/CSS/HTML precache + runtime WASM/model/dict caches)
  if (isCacheSupported()) {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key).catch(() => false)));
    } catch {
      // Ignore cache deletion errors
    }
  }

  // 1b. Delete OPFS Whisper model cache
  try {
    await clearAllWhisperCache();
  } catch {
    // Ignore OPFS deletion errors
  }

  // 2. Unregister all Service Worker registrations
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister().catch(() => false)));
    } catch {
      // Ignore SW unregister errors
    }
  }

  // 3. Reload the page cleanly
  if (typeof window !== "undefined") {
    window.location.reload();
  }
}
