import { checkWinAt, type GomokuDifficulty, type GomokuStone } from "./engine";

export type GomokuAiEngineType = "local" | "rapfi";
export type RapfiBackend = "wasm-simd" | "wasm";

export interface RapfiProgress {
  phase: "checking" | "downloading" | "initializing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  currentFile: string;
  fromCache: boolean;
}

export interface RapfiSearchResult {
  move: [number, number];
  depth: number;
  selDepth: number;
  evalScore: number; // from side-to-move perspective
  mateIn: number | null; // positive = side to move mates, negative = opponent mates
  winrateBlack: number; // 0..1
  nodes: number;
  speed: number;
  durationMs: number;
  backend: RapfiBackend;
}

export interface RapfiCacheStatus {
  supported: boolean;
  cached: boolean;
  sizeBytes: number;
  cachedFiles: number;
  totalFiles: number;
}

export const RAPFI_CACHE_NAME = "pwautil-rapfi-v1";
const RAPFI_PKG_VERSION = "1.0.2";

const RAPFI_MIRRORS = [
  `https://cdn.jsdelivr.net/npm/xiaokuihua-engine-gomoku@${RAPFI_PKG_VERSION}`,
  `https://unpkg.com/xiaokuihua-engine-gomoku@${RAPFI_PKG_VERSION}`,
  `https://cdn.npmmirror.com/packages/xiaokuihua-engine-gomoku/${RAPFI_PKG_VERSION}/files`,
];

interface RapfiAssetSpec {
  key: "js" | "wasm" | "unxz" | "config" | "model" | "net";
  filename: string;
  cacheKey: string;
  urls: string[];
  mimeType: string;
  estimatedBytes: number;
}

// Minimal 16-byte WebAssembly SIMD128 feature detection module
const WASM_SIMD_PROBE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b, 0x03,
  0x02, 0x01, 0x00, 0x0a, 0x0a, 0x01, 0x08, 0x00, 0x41, 0x00, 0xfd, 0x0f, 0x26, 0x0b,
]);

let simdSupportedCache: boolean | null = null;

export function detectWasmSimd(): boolean {
  if (simdSupportedCache !== null) return simdSupportedCache;
  try {
    simdSupportedCache =
      typeof WebAssembly !== "undefined" &&
      typeof WebAssembly.validate === "function" &&
      WebAssembly.validate(WASM_SIMD_PROBE);
  } catch {
    simdSupportedCache = false;
  }
  return simdSupportedCache;
}

function getRequiredAssets(useSimd = detectWasmSimd()): RapfiAssetSpec[] {
  const jsFile = useSimd ? "rapfi.js" : "rapfi-nosimd.js";
  const wasmFile = useSimd ? "rapfi.wasm" : "rapfi-nosimd.wasm";
  const make = (
    key: RapfiAssetSpec["key"],
    filename: string,
    mimeType: string,
    estimatedBytes: number,
  ): RapfiAssetSpec => ({
    key,
    filename,
    cacheKey: `https://pwautil.cache/rapfi/v1/${filename}`,
    urls: RAPFI_MIRRORS.map((base) => `${base}/${filename}`),
    mimeType,
    estimatedBytes,
  });

  return [
    make("js", jsFile, "application/javascript", 76_143),
    make("wasm", wasmFile, "application/wasm", useSimd ? 1_259_510 : 1_169_938),
    make("unxz", "unxz.wasm", "application/wasm", 16_165),
    make("config", "config.data", "text/plain", 6_392),
    make("model", "model210901.data", "application/octet-stream", 25_896),
    make("net", "freestyle.net.data", "application/octet-stream", 1_558_600),
  ];
}

export const RAPFI_ESTIMATED_BYTES =
  76_143 + 1_259_510 + 16_165 + 6_392 + 25_896 + 1_558_600;

function isCacheSupported(): boolean {
  return typeof caches !== "undefined";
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

export async function checkRapfiCacheStatus(): Promise<RapfiCacheStatus> {
  const assets = getRequiredAssets();
  if (!isCacheSupported()) {
    return {
      supported: false,
      cached: false,
      sizeBytes: 0,
      cachedFiles: 0,
      totalFiles: assets.length,
    };
  }
  try {
    const cache = await caches.open(RAPFI_CACHE_NAME);
    let sizeBytes = 0;
    let cachedFiles = 0;
    await Promise.all(
      assets.map(async (asset) => {
        const res = await cache.match(asset.cacheKey);
        if (res) {
          const sz = await getResponseSize(res);
          if (sz > 0) {
            sizeBytes += sz;
            cachedFiles++;
          }
        }
      }),
    );
    return {
      supported: true,
      cached: cachedFiles === assets.length,
      sizeBytes,
      cachedFiles,
      totalFiles: assets.length,
    };
  } catch {
    return {
      supported: false,
      cached: false,
      sizeBytes: 0,
      cachedFiles: 0,
      totalFiles: assets.length,
    };
  }
}

export async function deleteRapfiCache(): Promise<void> {
  disposeRapfiEngine();
  if (!isCacheSupported()) return;
  try {
    await caches.delete(RAPFI_CACHE_NAME);
  } catch {
    // ignore
  }
}

async function downloadFromMirrors(
  urls: string[],
  filename: string,
  estimatedBytes: number,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  let lastError: unknown = null;
  for (const url of urls) {
    if (signal?.aborted) {
      throw new DOMException("Download aborted", "AbortError");
    }
    try {
      const response = await fetch(url, {
        mode: "cors",
        signal,
        referrerPolicy: "no-referrer",
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
      }
      const headerTotal = Number(response.headers.get("Content-Length") || 0);
      const total = headerTotal > 0 ? headerTotal : estimatedBytes;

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
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to download ${filename} from all mirrors`);
}

async function loadCachedBinary(
  cache: Cache | null,
  asset: RapfiAssetSpec,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  if (cache) {
    try {
      const cached = await cache.match(asset.cacheKey);
      if (cached) {
        const buf = await cached.arrayBuffer();
        if (buf.byteLength > 0) {
          onProgress?.(buf.byteLength, buf.byteLength);
          return { buffer: buf, fromCache: true };
        }
      }
    } catch {
      // fall through to network
    }
  }

  const buffer = await downloadFromMirrors(
    asset.urls,
    asset.filename,
    asset.estimatedBytes,
    onProgress,
    signal,
  );

  if (cache) {
    try {
      await cache.put(
        asset.cacheKey,
        new Response(buffer.slice(0), {
          status: 200,
          headers: {
            "Content-Type": asset.mimeType,
            "Content-Length": String(buffer.byteLength),
          },
        }),
      );
    } catch {
      // ignore quota error
    }
  }

  return { buffer, fromCache: false };
}

export async function prefetchRapfiAssets(
  onProgress?: (progress: RapfiProgress) => void,
  signal?: AbortSignal,
): Promise<{
  buffers: Record<RapfiAssetSpec["key"], ArrayBuffer>;
  allFromCache: boolean;
  useSimd: boolean;
}> {
  const useSimd = detectWasmSimd();
  const assets = getRequiredAssets(useSimd);
  const cache = isCacheSupported() ? await caches.open(RAPFI_CACHE_NAME).catch(() => null) : null;

  const totals = new Map<RapfiAssetSpec["key"], number>();
  const loadedMap = new Map<RapfiAssetSpec["key"], number>();
  for (const a of assets) {
    totals.set(a.key, a.estimatedBytes);
    loadedMap.set(a.key, 0);
  }

  const sumMap = (m: Map<RapfiAssetSpec["key"], number>) => {
    let s = 0;
    for (const v of m.values()) s += v;
    return s;
  };

  onProgress?.({
    phase: "checking",
    loadedBytes: 0,
    totalBytes: sumMap(totals),
    percent: 0,
    currentFile: assets[0].filename,
    fromCache: false,
  });

  const buffers = {} as Record<RapfiAssetSpec["key"], ArrayBuffer>;
  let allFromCache = true;

  for (const asset of assets) {
    const res = await loadCachedBinary(
      cache,
      asset,
      (loaded, total) => {
        loadedMap.set(asset.key, loaded);
        totals.set(asset.key, total);
        const totalBytes = sumMap(totals);
        const loadedBytes = sumMap(loadedMap);
        onProgress?.({
          phase: "downloading",
          loadedBytes,
          totalBytes,
          percent: totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0,
          currentFile: asset.filename,
          fromCache: false,
        });
      },
      signal,
    );
    buffers[asset.key] = res.buffer;
    if (!res.fromCache) allFromCache = false;
  }

  const finalTotal = sumMap(totals);
  onProgress?.({
    phase: "ready",
    loadedBytes: finalTotal,
    totalBytes: finalTotal,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });

  return { buffers, allFromCache, useSimd };
}

// ==================== Worker Lifecycle & Search ====================

let worker: Worker | null = null;
let engineReady = false;
let activeBackend: RapfiBackend = "wasm";
let nextReqId = 1;
let pendingSearch: {
  id: number;
  resolve: (res: RapfiSearchResult) => void;
  reject: (err: Error) => void;
  board: GomokuStone[][];
  side: 1 | 2;
} | null = null;

export function getLoadedRapfiInfo(): { loaded: boolean; backend: RapfiBackend } {
  return { loaded: engineReady && worker !== null, backend: activeBackend };
}

export function disposeRapfiEngine(): void {
  if (pendingSearch) {
    pendingSearch.reject(new Error("Rapfi search cancelled"));
    pendingSearch = null;
  }
  if (worker) {
    try {
      worker.postMessage({ type: "dispose" });
      worker.terminate();
    } catch {
      // ignore
    }
    worker = null;
  }
  engineReady = false;
}

export async function loadRapfiEngine(
  onProgress?: (progress: RapfiProgress) => void,
  signal?: AbortSignal,
): Promise<{ backend: RapfiBackend; fromCache: boolean }> {
  if (engineReady && worker) {
    return { backend: activeBackend, fromCache: true };
  }

  const { buffers, allFromCache, useSimd } = await prefetchRapfiAssets(onProgress, signal);
  if (signal?.aborted) {
    throw new DOMException("Load aborted", "AbortError");
  }

  const totalBytes = Object.values(buffers).reduce((acc, b) => acc + b.byteLength, 0);
  onProgress?.({
    phase: "initializing",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });

  disposeRapfiEngine();

  const w = new Worker(new URL("./rapfi-worker.ts", import.meta.url), { type: "module" });
  const rapfiJsText = new TextDecoder().decode(buffers.js);

  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      w.terminate();
      reject(new DOMException("Load aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    w.onmessage = (e: MessageEvent) => {
      const data = e.data;
      if (data?.type === "init-ok") {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      } else if (data?.type === "init-error") {
        signal?.removeEventListener("abort", onAbort);
        w.terminate();
        reject(new Error(data.error || "Failed to initialize Rapfi WASM"));
      }
    };
    w.onerror = (err) => {
      signal?.removeEventListener("abort", onAbort);
      w.terminate();
      reject(new Error(err.message || "Rapfi worker error"));
    };

    w.postMessage(
      {
        type: "init",
        rapfiJsText,
        rapfiWasm: buffers.wasm,
        unxzWasm: buffers.unxz,
        configData: buffers.config,
        modelData: buffers.model,
        freestyleNetData: buffers.net,
      },
      [buffers.wasm, buffers.unxz, buffers.config, buffers.model, buffers.net],
    );
  });

  w.onmessage = (e: MessageEvent) => {
    const data = e.data;
    if (!pendingSearch || data?.id !== pendingSearch.id) return;
    const req = pendingSearch;
    pendingSearch = null;

    if (data.type === "search-ok") {
      const move = data.move as [number, number];
      let mateIn: number | null = data.mateIn ?? null;
      let winrateBlack: number = data.winrateBlack ?? 0.5;
      let evalScore: number = data.evalScore ?? 0;

      // If Rapfi returned an immediate 5-in-a-row move without emitting MESSAGE eval, mark as mate in 1
      if (mateIn === null && data.depth === 0) {
        const testBoard = req.board.map((row) => [...row]);
        if (
          move[0] >= 0 &&
          move[0] < testBoard.length &&
          move[1] >= 0 &&
          move[1] < testBoard.length &&
          testBoard[move[0]][move[1]] === 0
        ) {
          testBoard[move[0]][move[1]] = req.side;
          if (checkWinAt(testBoard, move[0], move[1])) {
            mateIn = 1;
            evalScore = 10000;
            winrateBlack = req.side === 1 ? 1 : 0;
          }
        }
      }

      req.resolve({
        move,
        depth: data.depth ?? 0,
        selDepth: data.selDepth ?? 0,
        evalScore,
        mateIn,
        winrateBlack,
        nodes: data.nodes ?? 0,
        speed: data.speed ?? 0,
        durationMs: data.durationMs ?? 0,
        backend: activeBackend,
      });
    } else if (data.type === "search-error") {
      req.reject(new Error(data.error || "Rapfi search failed"));
    }
  };

  w.onerror = (err) => {
    if (pendingSearch) {
      pendingSearch.reject(new Error(err.message || "Rapfi worker crashed"));
      pendingSearch = null;
    }
    engineReady = false;
  };

  worker = w;
  activeBackend = useSimd ? "wasm-simd" : "wasm";
  engineReady = true;

  onProgress?.({
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });

  return { backend: activeBackend, fromCache: allFromCache };
}

export function getRapfiConfigForDifficulty(difficulty: GomokuDifficulty): {
  timeoutMs: number;
  maxDepth: number;
  maxNodes: number;
} {
  switch (difficulty) {
    case "easy":
      return { timeoutMs: 120, maxDepth: 2, maxNodes: 200 };
    case "medium":
      return { timeoutMs: 320, maxDepth: 5, maxNodes: 3000 };
    case "hard":
      return { timeoutMs: 850, maxDepth: 99, maxNodes: 0 };
    case "master":
      return { timeoutMs: 2200, maxDepth: 99, maxNodes: 0 };
  }
}

export function searchRapfiMove(
  board: GomokuStone[][],
  side: 1 | 2,
  difficulty: GomokuDifficulty,
  overrideTimeoutMs?: number,
): Promise<RapfiSearchResult> {
  if (!worker || !engineReady) {
    return Promise.reject(new Error("Rapfi engine is not loaded"));
  }
  if (pendingSearch) {
    pendingSearch.reject(new Error("Superseded by a newer search"));
    pendingSearch = null;
  }

  const cfg = getRapfiConfigForDifficulty(difficulty);
  const id = nextReqId++;

  return new Promise<RapfiSearchResult>((resolve, reject) => {
    pendingSearch = { id, resolve, reject, board, side };
    worker!.postMessage({
      type: "search",
      id,
      board,
      side,
      timeoutMs: overrideTimeoutMs ?? cfg.timeoutMs,
      maxDepth: overrideTimeoutMs ? 99 : cfg.maxDepth,
      maxNodes: overrideTimeoutMs ? 0 : cfg.maxNodes,
    });
  });
}
