import {
  getLegalXiangqiMoves,
  type XiangqiDifficulty,
  type XiangqiMove,
  type XiangqiSnapshot,
} from "./engine";
import { snapshotToXiangqiFen } from "./formats";

export type XiangqiAiEngineType = "local" | "pikafish";
export type PikafishBackend = "wasm-simd" | "wasm";

export interface PikafishProgress {
  phase: "checking" | "downloading" | "initializing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  currentFile: string;
  fromCache: boolean;
}

export interface PikafishSearchResult {
  move: XiangqiMove;
  uci: string;
  depth: number;
  selDepth: number;
  evalCp: number; // centipawns from side-to-move perspective
  mateIn: number | null; // positive = side to move mates, negative = opponent mates
  winrateRed: number; // 0..1
  nodes: number;
  nps: number;
  pv: string[];
  durationMs: number;
  backend: PikafishBackend;
}

export interface PikafishCacheStatus {
  supported: boolean;
  cached: boolean;
  sizeBytes: number;
  cachedFiles: number;
  totalFiles: number;
}

export const PIKAFISH_CACHE_NAME = "pwautil-pikafish-v1";
const PIKAFISH_PKG_VERSION = "1.0.1";

const PIKAFISH_MIRRORS = [
  `https://cdn.jsdelivr.net/npm/xiaokuihua-engine-xiangqi@${PIKAFISH_PKG_VERSION}`,
  `https://unpkg.com/xiaokuihua-engine-xiangqi@${PIKAFISH_PKG_VERSION}`,
  `https://cdn.npmmirror.com/packages/xiaokuihua-engine-xiangqi/${PIKAFISH_PKG_VERSION}/files`,
];

interface PikafishAssetSpec {
  key: "js" | "wasm" | "net";
  filename: string;
  cacheKey: string;
  urls: string[];
  mimeType: string;
  estimatedBytes: number;
}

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

function getRequiredAssets(useSimd = detectWasmSimd()): PikafishAssetSpec[] {
  const jsFile = useSimd ? "kuihuafish.js" : "kuihuafish-nosimd.js";
  const wasmFile = useSimd ? "kuihuafish.wasm" : "kuihuafish-nosimd.wasm";
  const make = (
    key: PikafishAssetSpec["key"],
    filename: string,
    mimeType: string,
    estimatedBytes: number,
  ): PikafishAssetSpec => ({
    key,
    filename,
    cacheKey: `https://pwautil.cache/pikafish/v1/${filename}`,
    urls: PIKAFISH_MIRRORS.map((base) => `${base}/${filename}`),
    mimeType,
    estimatedBytes,
  });

  return [
    make("js", jsFile, "application/javascript", useSimd ? 66_803 : 71_726),
    make("wasm", wasmFile, "application/wasm", useSimd ? 502_962 : 505_312),
    make("net", "xiangqi-net.data", "application/octet-stream", 4_883_493),
  ];
}

export const PIKAFISH_ESTIMATED_BYTES = 66_803 + 502_962 + 4_883_493;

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

export async function checkPikafishCacheStatus(): Promise<PikafishCacheStatus> {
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
    const cache = await caches.open(PIKAFISH_CACHE_NAME);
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

export async function deletePikafishCache(): Promise<void> {
  disposePikafishEngine();
  if (!isCacheSupported()) return;
  try {
    await caches.delete(PIKAFISH_CACHE_NAME);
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
  asset: PikafishAssetSpec,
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

export async function prefetchPikafishAssets(
  onProgress?: (progress: PikafishProgress) => void,
  signal?: AbortSignal,
): Promise<{
  buffers: Record<PikafishAssetSpec["key"], ArrayBuffer>;
  allFromCache: boolean;
  useSimd: boolean;
}> {
  const useSimd = detectWasmSimd();
  const assets = getRequiredAssets(useSimd);
  const cache = isCacheSupported()
    ? await caches.open(PIKAFISH_CACHE_NAME).catch(() => null)
    : null;

  const totals = new Map<PikafishAssetSpec["key"], number>();
  const loadedMap = new Map<PikafishAssetSpec["key"], number>();
  for (const a of assets) {
    totals.set(a.key, a.estimatedBytes);
    loadedMap.set(a.key, 0);
  }

  const sumMap = (m: Map<PikafishAssetSpec["key"], number>) => {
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

  const buffers = {} as Record<PikafishAssetSpec["key"], ArrayBuffer>;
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

const UCI_FILES = "abcdefghi";

function matchUciToLegalXiangqiMove(snap: XiangqiSnapshot, uci: string): XiangqiMove | null {
  if (!uci || uci.length < 4) return null;
  const c1 = UCI_FILES.indexOf(uci[0].toLowerCase());
  const r1Rank = parseInt(uci[1], 10);
  const c2 = UCI_FILES.indexOf(uci[2].toLowerCase());
  const r2Rank = parseInt(uci[3], 10);
  if (
    c1 < 0 ||
    c2 < 0 ||
    !Number.isInteger(r1Rank) ||
    !Number.isInteger(r2Rank) ||
    r1Rank < 0 ||
    r1Rank > 9 ||
    r2Rank < 0 ||
    r2Rank > 9
  ) {
    return null;
  }
  const fromR = 9 - r1Rank;
  const toR = 9 - r2Rank;
  const legal = getLegalXiangqiMoves(snap.board, snap.turn);
  for (const m of legal) {
    if (m.from[0] === fromR && m.from[1] === c1 && m.to[0] === toR && m.to[1] === c2) {
      return m;
    }
  }
  return null;
}

let worker: Worker | null = null;
let engineReady = false;
let activeBackend: PikafishBackend = "wasm";
let nextReqId = 1;
let pendingSearch: {
  id: number;
  snap: XiangqiSnapshot;
  resolve: (res: PikafishSearchResult) => void;
  reject: (err: Error) => void;
} | null = null;

export function getLoadedPikafishInfo(): { loaded: boolean; backend: PikafishBackend } {
  return { loaded: engineReady && worker !== null, backend: activeBackend };
}

export function disposePikafishEngine(): void {
  if (pendingSearch) {
    pendingSearch.reject(new Error("Pikafish search cancelled"));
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

export async function loadPikafishEngine(
  onProgress?: (progress: PikafishProgress) => void,
  signal?: AbortSignal,
): Promise<{ backend: PikafishBackend; fromCache: boolean }> {
  if (engineReady && worker) {
    return { backend: activeBackend, fromCache: true };
  }

  const { buffers, allFromCache, useSimd } = await prefetchPikafishAssets(onProgress, signal);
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

  disposePikafishEngine();

  const w = new Worker(new URL("./pikafish-worker.ts", import.meta.url), { type: "module" });
  const engineJsText = new TextDecoder().decode(buffers.js);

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
        reject(new Error(data.error || "Failed to initialize Pikafish WASM"));
      }
    };
    w.onerror = (err) => {
      signal?.removeEventListener("abort", onAbort);
      w.terminate();
      reject(new Error(err.message || "Pikafish worker error"));
    };

    w.postMessage(
      {
        type: "init",
        engineJsText,
        engineWasm: buffers.wasm,
        nnueGzData: buffers.net,
      },
      [buffers.wasm, buffers.net],
    );
  });

  w.onmessage = (e: MessageEvent) => {
    const data = e.data;
    if (!pendingSearch || data?.id !== pendingSearch.id) return;
    const req = pendingSearch;
    pendingSearch = null;

    if (data.type === "search-ok") {
      const move = matchUciToLegalXiangqiMove(req.snap, data.uci);
      if (!move) {
        req.reject(new Error(`Pikafish returned illegal move: ${data.uci}`));
        return;
      }
      req.resolve({
        move,
        uci: data.uci,
        depth: data.depth ?? 0,
        selDepth: data.selDepth ?? data.depth ?? 0,
        evalCp: data.evalCp ?? 0,
        mateIn: data.mateIn ?? null,
        winrateRed: data.winrateRed ?? 0.5,
        nodes: data.nodes ?? 0,
        nps: data.nps ?? 0,
        pv: Array.isArray(data.pv) ? data.pv : [],
        durationMs: data.durationMs ?? 0,
        backend: activeBackend,
      });
    } else if (data.type === "search-error") {
      req.reject(new Error(data.error || "Pikafish search failed"));
    }
  };

  w.onerror = (err) => {
    if (pendingSearch) {
      pendingSearch.reject(new Error(err.message || "Pikafish worker crashed"));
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

export function getPikafishConfigForDifficulty(difficulty: XiangqiDifficulty): {
  skillLevel: number;
  movetimeMs: number;
  depth: number;
} {
  switch (difficulty) {
    case "easy":
      return { skillLevel: 2, movetimeMs: 140, depth: 5 };
    case "medium":
      return { skillLevel: 8, movetimeMs: 360, depth: 10 };
    case "hard":
      return { skillLevel: 15, movetimeMs: 900, depth: 15 };
    case "master":
      return { skillLevel: 20, movetimeMs: 2200, depth: 20 };
  }
}

export function searchPikafishMove(
  snap: XiangqiSnapshot,
  difficulty: XiangqiDifficulty,
  overrideMovetimeMs?: number,
): Promise<PikafishSearchResult> {
  if (!worker || !engineReady) {
    return Promise.reject(new Error("Pikafish engine is not loaded"));
  }
  if (pendingSearch) {
    pendingSearch.reject(new Error("Superseded by a newer search"));
    pendingSearch = null;
    try {
      worker.postMessage({ type: "stop" });
    } catch {
      // ignore
    }
  }

  const cfg = getPikafishConfigForDifficulty(difficulty);
  const id = nextReqId++;
  const fen = snapshotToXiangqiFen(snap);

  return new Promise<PikafishSearchResult>((resolve, reject) => {
    pendingSearch = { id, snap, resolve, reject };
    worker!.postMessage({
      type: "search",
      id,
      fen,
      turn: snap.turn,
      skillLevel: overrideMovetimeMs ? 20 : cfg.skillLevel,
      movetimeMs: overrideMovetimeMs ?? cfg.movetimeMs,
      depth: overrideMovetimeMs ? 22 : cfg.depth,
    });
  });
}
