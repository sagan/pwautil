import { FFmpeg } from "@ffmpeg/ffmpeg";

export const FFMPEG_CORE_VERSION = "0.12.10";
const CACHE_NAME = `pwautil-ffmpeg-core-v${FFMPEG_CORE_VERSION}`;

const CDN_BASES = [
  `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_CORE_VERSION}/dist/esm`,
  `https://unpkg.com/@ffmpeg/core@${FFMPEG_CORE_VERSION}/dist/esm`,
];

interface AssetSpec {
  filename: string;
  mimeType: string;
  cacheKey: string;
  estimatedBytes: number;
}

const CORE_JS_ASSET: AssetSpec = {
  filename: "ffmpeg-core.js",
  mimeType: "text/javascript",
  cacheKey: `https://pwautil.cache/ffmpeg-core/${FFMPEG_CORE_VERSION}/ffmpeg-core.js`,
  estimatedBytes: 115_000,
};

const CORE_WASM_ASSET: AssetSpec = {
  filename: "ffmpeg-core.wasm",
  mimeType: "application/wasm",
  cacheKey: `https://pwautil.cache/ffmpeg-core/${FFMPEG_CORE_VERSION}/ffmpeg-core.wasm`,
  estimatedBytes: 32_130_000,
};

export const FFMPEG_ESTIMATED_BYTES = CORE_JS_ASSET.estimatedBytes + CORE_WASM_ASSET.estimatedBytes;

export interface EngineDownloadProgress {
  phase: "checking" | "downloading" | "initializing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  fromCache: boolean;
}

export interface EngineCacheInfo {
  supported: boolean;
  cached: boolean;
  sizeBytes: number;
}

let ffmpegInstance: FFmpeg | null = null;
let loadingPromise: Promise<FFmpeg> | null = null;
let activeCoreUrl = "";
let activeWasmUrl = "";

function isCacheSupported(): boolean {
  return typeof caches !== "undefined";
}

async function openCoreCache(): Promise<Cache | null> {
  if (!isCacheSupported()) return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

export async function checkEngineCache(): Promise<EngineCacheInfo> {
  if (!isCacheSupported()) {
    return { supported: false, cached: false, sizeBytes: 0 };
  }
  const cache = await openCoreCache();
  if (!cache) {
    return { supported: false, cached: false, sizeBytes: 0 };
  }
  try {
    const [jsRes, wasmRes] = await Promise.all([
      cache.match(CORE_JS_ASSET.cacheKey),
      cache.match(CORE_WASM_ASSET.cacheKey),
    ]);
    if (!jsRes || !wasmRes) {
      return { supported: true, cached: false, sizeBytes: 0 };
    }
    const jsLen = Number(jsRes.headers.get("Content-Length") || 0) || (await jsRes.clone().blob()).size;
    const wasmLen = Number(wasmRes.headers.get("Content-Length") || 0) || (await wasmRes.clone().blob()).size;
    return { supported: true, cached: true, sizeBytes: jsLen + wasmLen };
  } catch {
    return { supported: true, cached: false, sizeBytes: 0 };
  }
}

export async function clearEngineCache(): Promise<void> {
  terminateFFmpeg();
  if (!isCacheSupported()) return;
  try {
    await caches.delete(CACHE_NAME);
  } catch {
    // Ignore storage deletion errors
  }
}

export function isFFmpegLoaded(): boolean {
  return Boolean(ffmpegInstance && ffmpegInstance.loaded);
}

export function terminateFFmpeg(): void {
  if (ffmpegInstance) {
    try {
      ffmpegInstance.terminate();
    } catch {
      // Ignore termination errors
    }
    ffmpegInstance = null;
  }
  loadingPromise = null;
  if (activeCoreUrl) {
    URL.revokeObjectURL(activeCoreUrl);
    activeCoreUrl = "";
  }
  if (activeWasmUrl) {
    URL.revokeObjectURL(activeWasmUrl);
    activeWasmUrl = "";
  }
}

async function downloadAssetFromMirrors(
  asset: AssetSpec,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  let lastError: unknown = null;

  for (const base of CDN_BASES) {
    if (signal?.aborted) {
      throw new DOMException("Download aborted", "AbortError");
    }
    const url = `${base}/${asset.filename}`;
    try {
      const response = await fetch(url, { mode: "cors", signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
      }
      const headerTotal = Number(response.headers.get("Content-Length") || 0);
      const total = headerTotal > 0 ? headerTotal : asset.estimatedBytes;

      if (!response.body) {
        const buf = await response.arrayBuffer();
        onProgress?.(buf.byteLength, buf.byteLength);
        return new Blob([buf], { type: asset.mimeType });
      }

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
          onProgress?.(loaded, Math.max(total, loaded));
        }
      }

      onProgress?.(loaded, loaded);
      return new Blob(chunks, { type: asset.mimeType });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to download ${asset.filename} from all CDN mirrors`);
}

async function loadAssetBlob(
  asset: AssetSpec,
  cache: Cache | null,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ blob: Blob; fromCache: boolean }> {
  if (cache) {
    try {
      const cached = await cache.match(asset.cacheKey);
      if (cached) {
        const blob = await cached.blob();
        const typedBlob = blob.type === asset.mimeType ? blob : new Blob([blob], { type: asset.mimeType });
        onProgress?.(typedBlob.size, typedBlob.size);
        return { blob: typedBlob, fromCache: true };
      }
    } catch {
      // Fall through to network download
    }
  }

  const blob = await downloadAssetFromMirrors(asset, onProgress, signal);

  if (cache) {
    try {
      const cacheRes = new Response(blob, {
        status: 200,
        headers: {
          "Content-Type": asset.mimeType,
          "Content-Length": String(blob.size),
        },
      });
      await cache.put(asset.cacheKey, cacheRes);
    } catch {
      // Cache storage may be full or restricted; still usable in memory
    }
  }

  return { blob, fromCache: false };
}

export async function prefetchFFmpegCache(
  onProgress?: (state: EngineDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  onProgress?.({
    phase: "checking",
    loadedBytes: 0,
    totalBytes: FFMPEG_ESTIMATED_BYTES,
    percent: 0,
    fromCache: false,
  });

  const cache = await openCoreCache();

  let jsLoaded = 0;
  let jsTotal = CORE_JS_ASSET.estimatedBytes;
  let wasmLoaded = 0;
  let wasmTotal = CORE_WASM_ASSET.estimatedBytes;

  const emitDownloadProgress = () => {
    const loadedBytes = jsLoaded + wasmLoaded;
    const totalBytes = jsTotal + wasmTotal;
    const percent = totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;
    onProgress?.({
      phase: "downloading",
      loadedBytes,
      totalBytes,
      percent,
      fromCache: false,
    });
  };

  const [jsResult, wasmResult] = await Promise.all([
    loadAssetBlob(
      CORE_JS_ASSET,
      cache,
      (loaded, total) => {
        jsLoaded = loaded;
        jsTotal = total;
        emitDownloadProgress();
      },
      signal,
    ),
    loadAssetBlob(
      CORE_WASM_ASSET,
      cache,
      (loaded, total) => {
        wasmLoaded = loaded;
        wasmTotal = total;
        emitDownloadProgress();
      },
      signal,
    ),
  ]);

  const totalBytes = jsResult.blob.size + wasmResult.blob.size;
  onProgress?.({
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    fromCache: jsResult.fromCache && wasmResult.fromCache,
  });
}

export async function loadFFmpeg(
  onProgress?: (state: EngineDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<FFmpeg> {
  if (ffmpegInstance && ffmpegInstance.loaded) {
    onProgress?.({
      phase: "ready",
      loadedBytes: 0,
      totalBytes: 0,
      percent: 100,
      fromCache: true,
    });
    return ffmpegInstance;
  }

  if (loadingPromise) {
    return loadingPromise;
  }

  const task = (async () => {
    onProgress?.({
      phase: "checking",
      loadedBytes: 0,
      totalBytes: CORE_JS_ASSET.estimatedBytes + CORE_WASM_ASSET.estimatedBytes,
      percent: 0,
      fromCache: false,
    });

    const cache = await openCoreCache();

    let jsLoaded = 0;
    let jsTotal = CORE_JS_ASSET.estimatedBytes;
    let wasmLoaded = 0;
    let wasmTotal = CORE_WASM_ASSET.estimatedBytes;

    const emitDownloadProgress = () => {
      const loadedBytes = jsLoaded + wasmLoaded;
      const totalBytes = jsTotal + wasmTotal;
      const percent = totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;
      onProgress?.({
        phase: "downloading",
        loadedBytes,
        totalBytes,
        percent,
        fromCache: false,
      });
    };

    const [jsResult, wasmResult] = await Promise.all([
      loadAssetBlob(
        CORE_JS_ASSET,
        cache,
        (loaded, total) => {
          jsLoaded = loaded;
          jsTotal = total;
          emitDownloadProgress();
        },
        signal,
      ),
      loadAssetBlob(
        CORE_WASM_ASSET,
        cache,
        (loaded, total) => {
          wasmLoaded = loaded;
          wasmTotal = total;
          emitDownloadProgress();
        },
        signal,
      ),
    ]);

    const fromCache = jsResult.fromCache && wasmResult.fromCache;
    const totalBytes = jsResult.blob.size + wasmResult.blob.size;

    onProgress?.({
      phase: "initializing",
      loadedBytes: totalBytes,
      totalBytes,
      percent: 100,
      fromCache,
    });

    if (activeCoreUrl) URL.revokeObjectURL(activeCoreUrl);
    if (activeWasmUrl) URL.revokeObjectURL(activeWasmUrl);

    activeCoreUrl = URL.createObjectURL(jsResult.blob);
    activeWasmUrl = URL.createObjectURL(wasmResult.blob);

    const ffmpeg = new FFmpeg();
    await ffmpeg.load(
      {
        coreURL: activeCoreUrl,
        wasmURL: activeWasmUrl,
      },
      { signal },
    );

    ffmpegInstance = ffmpeg;

    onProgress?.({
      phase: "ready",
      loadedBytes: totalBytes,
      totalBytes,
      percent: 100,
      fromCache,
    });

    return ffmpeg;
  })();

  loadingPromise = task;

  try {
    return await task;
  } catch (err) {
    loadingPromise = null;
    throw err;
  }
}
