import {
  getLegalShogiMoves,
  type ShogiDifficulty,
  type ShogiHandType,
  type ShogiMove,
  type ShogiSnapshot,
} from "./engine";
import { snapshotToSfen } from "./formats";

export type ShogiAiEngineType = "local" | "nnue";
export type ShogiNnueBackend = "wasm-simd" | "wasm";

export interface ShogiNnueProgress {
  phase: "checking" | "downloading" | "initializing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  currentFile: string;
  fromCache: boolean;
}

export interface ShogiNnueSearchResult {
  move: ShogiMove;
  usi: string;
  depth: number;
  evalCp: number; // centipawns from side-to-move perspective
  mateIn: number | null; // positive = side to move mates, negative = opponent mates
  winrateSente: number; // 0..1
  nodes: number;
  nps: number;
  pv: string[];
  durationMs: number;
  backend: ShogiNnueBackend;
}

export interface ShogiNnueCacheStatus {
  supported: boolean;
  cached: boolean;
  sizeBytes: number;
  cachedFiles: number;
  totalFiles: number;
}

export const SHOGI_NNUE_CACHE_NAME = "pwautil-shogi-nnue-v1";
const AHOSHOGI_PKG_VERSION = "0.2.0";

const SHOGI_MIRRORS = [
  `https://unpkg.com/ahoshogi@${AHOSHOGI_PKG_VERSION}/dist/assets`,
  `https://esm.sh/ahoshogi@${AHOSHOGI_PKG_VERSION}/dist/assets`,
  `https://cdn.jsdelivr.net/npm/ahoshogi@${AHOSHOGI_PKG_VERSION}/dist/assets`,
];

interface ShogiAssetSpec {
  key: "engine" | "micro" | "soft";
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

function detectWasmSimd(): boolean {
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

function getRequiredAssets(): ShogiAssetSpec[] {
  const make = (
    key: ShogiAssetSpec["key"],
    filename: string,
    estimatedBytes: number,
  ): ShogiAssetSpec => ({
    key,
    filename,
    cacheKey: `https://pwautil.cache/shogi-nnue/v1/${filename}`,
    urls: SHOGI_MIRRORS.map((base) => `${base}/${filename}`),
    mimeType: "application/javascript",
    estimatedBytes,
  });

  return [
    make("engine", "engine.asset.js", 1_912_675),
    make("micro", "micro.asset.js", 6_490_307),
    make("soft", "soft.asset.js", 200_467),
  ];
}

export const SHOGI_NNUE_ESTIMATED_BYTES = 1_912_675 + 6_490_307 + 200_467;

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

export async function checkShogiNnueCacheStatus(): Promise<ShogiNnueCacheStatus> {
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
    const cache = await caches.open(SHOGI_NNUE_CACHE_NAME);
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

export async function deleteShogiNnueCache(): Promise<void> {
  disposeShogiNnueEngine();
  if (!isCacheSupported()) return;
  try {
    await caches.delete(SHOGI_NNUE_CACHE_NAME);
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
  asset: ShogiAssetSpec,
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

export async function prefetchShogiNnueAssets(
  onProgress?: (progress: ShogiNnueProgress) => void,
  signal?: AbortSignal,
): Promise<{
  buffers: Record<ShogiAssetSpec["key"], ArrayBuffer>;
  allFromCache: boolean;
}> {
  const assets = getRequiredAssets();
  const cache = isCacheSupported()
    ? await caches.open(SHOGI_NNUE_CACHE_NAME).catch(() => null)
    : null;

  const totals = new Map<ShogiAssetSpec["key"], number>();
  const loadedMap = new Map<ShogiAssetSpec["key"], number>();
  for (const a of assets) {
    totals.set(a.key, a.estimatedBytes);
    loadedMap.set(a.key, 0);
  }

  const sumMap = (m: Map<ShogiAssetSpec["key"], number>) => {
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

  const buffers = {} as Record<ShogiAssetSpec["key"], ArrayBuffer>;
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

  return { buffers, allFromCache };
}

// ==================== USI Move Matching & Worker Lifecycle ====================

function parseUsiSquare(fileCh: string, rankCh: string): [number, number] | null {
  const file = parseInt(fileCh, 10);
  const rank = rankCh.charCodeAt(0) - 97; // 'a' = 0 .. 'i' = 8
  if (!Number.isInteger(file) || file < 1 || file > 9 || rank < 0 || rank > 8) return null;
  return [rank, 9 - file];
}

function matchUsiToLegalShogiMove(snap: ShogiSnapshot, usi: string): ShogiMove | null {
  if (!usi || usi.length < 4) return null;
  const legal = getLegalShogiMoves(snap.board, snap.hands, snap.turn);

  // Drop move: e.g. P*5e
  if (usi[1] === "*") {
    const dropType = usi[0].toUpperCase() as ShogiHandType;
    const toSq = parseUsiSquare(usi[2], usi[3]);
    if (!toSq) return null;
    for (const m of legal) {
      if (
        m.from === null &&
        m.dropType === dropType &&
        m.to[0] === toSq[0] &&
        m.to[1] === toSq[1]
      ) {
        return m;
      }
    }
    return null;
  }

  // Board move: e.g. 7g7f or 8h2b+
  const fromSq = parseUsiSquare(usi[0], usi[1]);
  const toSq = parseUsiSquare(usi[2], usi[3]);
  if (!fromSq || !toSq) return null;
  const promote = usi.endsWith("+");

  for (const m of legal) {
    if (
      m.from !== null &&
      m.from[0] === fromSq[0] &&
      m.from[1] === fromSq[1] &&
      m.to[0] === toSq[0] &&
      m.to[1] === toSq[1] &&
      Boolean(m.promote) === promote
    ) {
      return m;
    }
  }
  return null;
}

let worker: Worker | null = null;
let engineReady = false;
let activeBackend: ShogiNnueBackend = "wasm";
let nextReqId = 1;
let pendingSearch: {
  id: number;
  snap: ShogiSnapshot;
  resolve: (res: ShogiNnueSearchResult) => void;
  reject: (err: Error) => void;
} | null = null;

export function getLoadedShogiNnueInfo(): { loaded: boolean; backend: ShogiNnueBackend } {
  return { loaded: engineReady && worker !== null, backend: activeBackend };
}

export function disposeShogiNnueEngine(): void {
  if (pendingSearch) {
    pendingSearch.reject(new Error("Shogi NNUE search cancelled"));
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

export async function loadShogiNnueEngine(
  onProgress?: (progress: ShogiNnueProgress) => void,
  signal?: AbortSignal,
): Promise<{ backend: ShogiNnueBackend; fromCache: boolean }> {
  if (engineReady && worker) {
    return { backend: activeBackend, fromCache: true };
  }

  const { buffers, allFromCache } = await prefetchShogiNnueAssets(onProgress, signal);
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

  disposeShogiNnueEngine();

  const w = new Worker(new URL("./shogi-nnue-worker.ts", import.meta.url), { type: "module" });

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
        reject(new Error(data.error || "Failed to initialize Shogi NNUE WASM"));
      }
    };
    w.onerror = (err) => {
      signal?.removeEventListener("abort", onAbort);
      w.terminate();
      reject(new Error(err.message || "Shogi NNUE worker error"));
    };

    w.postMessage(
      {
        type: "init",
        engineAsset: buffers.engine,
        microAsset: buffers.micro,
        softAsset: buffers.soft,
      },
      [buffers.engine, buffers.micro, buffers.soft],
    );
  });

  w.onmessage = (e: MessageEvent) => {
    const data = e.data;
    if (!pendingSearch || data?.id !== pendingSearch.id) return;
    const req = pendingSearch;
    pendingSearch = null;

    if (data.type === "search-ok") {
      const move = matchUsiToLegalShogiMove(req.snap, data.usi);
      if (!move) {
        req.reject(new Error(`Shogi NNUE returned illegal move: ${data.usi}`));
        return;
      }
      req.resolve({
        move,
        usi: data.usi,
        depth: data.depth ?? 0,
        evalCp: data.evalCp ?? 0,
        mateIn: data.mateIn ?? null,
        winrateSente: data.winrateSente ?? 0.5,
        nodes: data.nodes ?? 0,
        nps: data.nps ?? 0,
        pv: Array.isArray(data.pv) ? data.pv : [],
        durationMs: data.durationMs ?? 0,
        backend: activeBackend,
      });
    } else if (data.type === "search-error") {
      req.reject(new Error(data.error || "Shogi NNUE search failed"));
    }
  };

  w.onerror = (err) => {
    if (pendingSearch) {
      pendingSearch.reject(new Error(err.message || "Shogi NNUE worker crashed"));
      pendingSearch = null;
    }
    engineReady = false;
  };

  worker = w;
  activeBackend = detectWasmSimd() ? "wasm-simd" : "wasm";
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

export function getShogiNnueConfigForDifficulty(difficulty: ShogiDifficulty): {
  movetimeMs: number;
  depth: number;
} {
  switch (difficulty) {
    case "easy":
      return { movetimeMs: 120, depth: 3 };
    case "medium":
      return { movetimeMs: 360, depth: 6 };
    case "hard":
      return { movetimeMs: 950, depth: 10 };
    case "master":
      return { movetimeMs: 2200, depth: 16 };
  }
}

export function searchShogiNnueMove(
  snap: ShogiSnapshot,
  difficulty: ShogiDifficulty,
  moveNum = 1,
  overrideMovetimeMs?: number,
): Promise<ShogiNnueSearchResult> {
  if (!worker || !engineReady) {
    return Promise.reject(new Error("Shogi NNUE engine is not loaded"));
  }
  if (pendingSearch) {
    pendingSearch.reject(new Error("Superseded by a newer search"));
    pendingSearch = null;
  }

  const cfg = getShogiNnueConfigForDifficulty(difficulty);
  const id = nextReqId++;
  const sfen = snapshotToSfen(snap, moveNum);

  return new Promise<ShogiNnueSearchResult>((resolve, reject) => {
    pendingSearch = { id, snap, resolve, reject };
    worker!.postMessage({
      type: "search",
      id,
      sfen,
      turn: snap.turn,
      depth: overrideMovetimeMs ? 18 : cfg.depth,
      movetimeMs: overrideMovetimeMs ?? cfg.movetimeMs,
    });
  });
}
