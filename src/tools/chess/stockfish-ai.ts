import {
  getLegalMoves,
  type ChessDifficulty,
  type ChessMove,
  type ChessPieceType,
  type ChessSnapshot,
} from "./engine";
import { algebraicToSquare, snapshotToFen } from "./formats";

export type ChessAiEngineType = "local" | "stockfish";
export type StockfishBackend = "wasm-simd" | "wasm";

export interface StockfishProgress {
  phase: "checking" | "downloading" | "initializing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  currentFile: string;
  fromCache: boolean;
}

export interface StockfishSearchResult {
  move: ChessMove;
  uci: string;
  depth: number;
  selDepth: number;
  evalCp: number; // centipawns from side-to-move perspective
  mateIn: number | null; // positive = side to move mates, negative = opponent mates
  winrateWhite: number; // 0..1
  nodes: number;
  nps: number;
  pv: string[];
  durationMs: number;
  backend: StockfishBackend;
}

export interface StockfishCacheStatus {
  supported: boolean;
  cached: boolean;
  sizeBytes: number;
  cachedFiles: number;
  totalFiles: number;
}

export const STOCKFISH_CACHE_NAME = "pwautil-stockfish-v1";
const STOCKFISH_PKG_VERSION = "19.0.2";

const STOCKFISH_MIRRORS = [
  `https://unpkg.com/stockfish@${STOCKFISH_PKG_VERSION}/bin`,
  `https://esm.sh/stockfish@${STOCKFISH_PKG_VERSION}/bin`,
  `https://cdn.jsdelivr.net/npm/stockfish@${STOCKFISH_PKG_VERSION}/bin`,
];

interface StockfishAssetSpec {
  key: "js" | "wasm";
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

function getRequiredAssets(): StockfishAssetSpec[] {
  const make = (
    key: StockfishAssetSpec["key"],
    filename: string,
    mimeType: string,
    estimatedBytes: number,
  ): StockfishAssetSpec => ({
    key,
    filename,
    cacheKey: `https://pwautil.cache/stockfish/v1/${filename}`,
    urls: STOCKFISH_MIRRORS.map((base) => `${base}/${filename}`),
    mimeType,
    estimatedBytes,
  });

  return [
    make("js", "stockfish-19-lite-single.js", "application/javascript", 28_360),
    make("wasm", "stockfish-19-lite-single.wasm", "application/wasm", 1_845_971),
  ];
}

export const STOCKFISH_ESTIMATED_BYTES = 28_360 + 1_845_971;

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

export async function checkStockfishCacheStatus(): Promise<StockfishCacheStatus> {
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
    const cache = await caches.open(STOCKFISH_CACHE_NAME);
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

export async function deleteStockfishCache(): Promise<void> {
  disposeStockfishEngine();
  if (!isCacheSupported()) return;
  try {
    await caches.delete(STOCKFISH_CACHE_NAME);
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
  asset: StockfishAssetSpec,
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
      // ignore quota errors
    }
  }

  return { buffer, fromCache: false };
}

export async function prefetchStockfishAssets(
  onProgress?: (progress: StockfishProgress) => void,
  signal?: AbortSignal,
): Promise<{
  buffers: Record<StockfishAssetSpec["key"], ArrayBuffer>;
  allFromCache: boolean;
}> {
  const assets = getRequiredAssets();
  const cache = isCacheSupported()
    ? await caches.open(STOCKFISH_CACHE_NAME).catch(() => null)
    : null;

  const totals = new Map<StockfishAssetSpec["key"], number>();
  const loadedMap = new Map<StockfishAssetSpec["key"], number>();
  for (const a of assets) {
    totals.set(a.key, a.estimatedBytes);
    loadedMap.set(a.key, 0);
  }

  const sumMap = (m: Map<StockfishAssetSpec["key"], number>) => {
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

  const buffers = {} as Record<StockfishAssetSpec["key"], ArrayBuffer>;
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

// ==================== Worker Lifecycle & UCI Search ====================

let worker: Worker | null = null;
let jsBlobUrl: string | null = null;
let wasmBlobUrl: string | null = null;
let engineReady = false;
let activeBackend: StockfishBackend = "wasm";
let lineHandler: ((line: string) => void) | null = null;

interface PendingSearch {
  cancelled: boolean;
  resolve: (res: StockfishSearchResult) => void;
  reject: (err: Error) => void;
}

let activeSearch: PendingSearch | null = null;

export function getLoadedStockfishInfo(): { loaded: boolean; backend: StockfishBackend } {
  return { loaded: engineReady && worker !== null, backend: activeBackend };
}

export function disposeStockfishEngine(): void {
  if (activeSearch) {
    activeSearch.cancelled = true;
    activeSearch.reject(new Error("Stockfish search cancelled"));
    activeSearch = null;
  }
  lineHandler = null;
  if (worker) {
    try {
      worker.postMessage("quit");
      worker.terminate();
    } catch {
      // ignore
    }
    worker = null;
  }
  if (jsBlobUrl) {
    URL.revokeObjectURL(jsBlobUrl);
    jsBlobUrl = null;
  }
  if (wasmBlobUrl) {
    URL.revokeObjectURL(wasmBlobUrl);
    wasmBlobUrl = null;
  }
  engineReady = false;
}

function cpToWinrate(cp: number, mateIn: number | null): number {
  if (mateIn !== null) return mateIn > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-cp / 290));
}

function matchUciToLegalMove(snap: ChessSnapshot, uci: string): ChessMove | null {
  if (!uci || uci.length < 4) return null;
  const fromSq = algebraicToSquare(uci.slice(0, 2));
  const toSq = algebraicToSquare(uci.slice(2, 4));
  if (!fromSq || !toSq) return null;
  const promoChar = uci.length >= 5 ? (uci[4].toLowerCase() as ChessPieceType) : undefined;
  const legal = getLegalMoves(snap, snap.turn);
  for (const m of legal) {
    if (
      m.from[0] === fromSq[0] &&
      m.from[1] === fromSq[1] &&
      m.to[0] === toSq[0] &&
      m.to[1] === toSq[1]
    ) {
      if (promoChar) {
        if (m.promotion === promoChar) return m;
      } else if (!m.promotion || m.promotion === "q") {
        return m;
      }
    }
  }
  return null;
}

export async function loadStockfishEngine(
  onProgress?: (progress: StockfishProgress) => void,
  signal?: AbortSignal,
): Promise<{ backend: StockfishBackend; fromCache: boolean }> {
  if (engineReady && worker) {
    return { backend: activeBackend, fromCache: true };
  }

  const { buffers, allFromCache } = await prefetchStockfishAssets(onProgress, signal);
  if (signal?.aborted) {
    throw new DOMException("Load aborted", "AbortError");
  }

  const totalBytes = buffers.js.byteLength + buffers.wasm.byteLength;
  onProgress?.({
    phase: "initializing",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });

  disposeStockfishEngine();

  const jUrl = URL.createObjectURL(new Blob([buffers.js], { type: "application/javascript" }));
  const wUrl = URL.createObjectURL(new Blob([buffers.wasm], { type: "application/wasm" }));
  const w = new Worker(`${jUrl}#${encodeURIComponent(wUrl)}`);

  await new Promise<void>((resolve, reject) => {
    let stage: "uci" | "ready" = "uci";
    const timeout = setTimeout(() => {
      cleanup();
      w.terminate();
      URL.revokeObjectURL(jUrl);
      URL.revokeObjectURL(wUrl);
      reject(new Error("Stockfish initialization timed out"));
    }, 20000);

    const onAbort = () => {
      cleanup();
      w.terminate();
      URL.revokeObjectURL(jUrl);
      URL.revokeObjectURL(wUrl);
      reject(new DOMException("Load aborted", "AbortError"));
    };

    const cleanup = () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    w.onmessage = (e: MessageEvent) => {
      const line = typeof e.data === "string" ? e.data.trim() : "";
      if (!line) return;
      if (stage === "uci" && line === "uciok") {
        stage = "ready";
        w.postMessage("setoption name Hash value 16");
        w.postMessage("isready");
      } else if (stage === "ready" && line === "readyok") {
        cleanup();
        resolve();
      }
    };

    w.onerror = (err) => {
      cleanup();
      w.terminate();
      URL.revokeObjectURL(jUrl);
      URL.revokeObjectURL(wUrl);
      reject(new Error(err.message || "Stockfish worker error"));
    };

    w.postMessage("uci");
  });

  w.onmessage = (e: MessageEvent) => {
    const line = typeof e.data === "string" ? e.data.trim() : "";
    if (line) lineHandler?.(line);
  };

  w.onerror = (err) => {
    if (activeSearch) {
      activeSearch.reject(new Error(err.message || "Stockfish worker crashed"));
      activeSearch = null;
    }
    engineReady = false;
  };

  worker = w;
  jsBlobUrl = jUrl;
  wasmBlobUrl = wUrl;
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

export function getStockfishConfigForDifficulty(difficulty: ChessDifficulty): {
  skillLevel: number;
  movetimeMs: number;
  depth: number;
} {
  switch (difficulty) {
    case "easy":
      return { skillLevel: 2, movetimeMs: 120, depth: 5 };
    case "medium":
      return { skillLevel: 8, movetimeMs: 320, depth: 10 };
    case "hard":
      return { skillLevel: 15, movetimeMs: 850, depth: 16 };
    case "master":
      return { skillLevel: 20, movetimeMs: 2000, depth: 22 };
  }
}

export function searchStockfishMove(
  snap: ChessSnapshot,
  difficulty: ChessDifficulty,
  overrideMovetimeMs?: number,
): Promise<StockfishSearchResult> {
  if (!worker || !engineReady) {
    return Promise.reject(new Error("Stockfish engine is not loaded"));
  }

  if (activeSearch) {
    activeSearch.cancelled = true;
    activeSearch.reject(new Error("Superseded by a newer search"));
    activeSearch = null;
    try {
      worker.postMessage("stop");
    } catch {
      // ignore
    }
  }

  const cfg = getStockfishConfigForDifficulty(difficulty);
  const skillLevel = overrideMovetimeMs ? 20 : cfg.skillLevel;
  const movetimeMs = overrideMovetimeMs ?? cfg.movetimeMs;
  const depth = overrideMovetimeMs ? 24 : cfg.depth;
  const fen = snapshotToFen(snap);
  const t0 = performance.now();

  return new Promise<StockfishSearchResult>((resolve, reject) => {
    const req: PendingSearch = { cancelled: false, resolve, reject };
    activeSearch = req;

    const stats = {
      depth: 0,
      selDepth: 0,
      evalCp: 0,
      mateIn: null as number | null,
      nodes: 0,
      nps: 0,
      pv: [] as string[],
    };

    const finish = (cb: () => void) => {
      if (activeSearch === req) {
        activeSearch = null;
        lineHandler = null;
      }
      if (!req.cancelled) cb();
    };

    lineHandler = (line: string) => {
      if (req.cancelled) return;

      if (line.startsWith("info ")) {
        const tokens = line.split(/\s+/);
        for (let i = 1; i < tokens.length; i++) {
          const tok = tokens[i];
          if (tok === "depth" && i + 1 < tokens.length) {
            const v = parseInt(tokens[++i], 10);
            if (Number.isFinite(v)) stats.depth = v;
          } else if (tok === "seldepth" && i + 1 < tokens.length) {
            const v = parseInt(tokens[++i], 10);
            if (Number.isFinite(v)) stats.selDepth = v;
          } else if (tok === "nodes" && i + 1 < tokens.length) {
            const v = parseInt(tokens[++i], 10);
            if (Number.isFinite(v)) stats.nodes = v;
          } else if (tok === "nps" && i + 1 < tokens.length) {
            const v = parseInt(tokens[++i], 10);
            if (Number.isFinite(v)) stats.nps = v;
          } else if (tok === "score" && i + 2 < tokens.length) {
            const kind = tokens[++i];
            const val = parseInt(tokens[++i], 10);
            if (Number.isFinite(val)) {
              if (kind === "cp") {
                stats.evalCp = val;
                stats.mateIn = null;
              } else if (kind === "mate") {
                stats.mateIn = val;
                stats.evalCp = val >= 0 ? 10000 : -10000;
              }
            }
          } else if (tok === "pv") {
            stats.pv = tokens.slice(i + 1);
            break;
          }
        }
        return;
      }

      if (line.startsWith("bestmove ")) {
        const uci = line.split(/\s+/)[1] || "";
        const durationMs = Math.max(1, Math.round(performance.now() - t0));
        const move = matchUciToLegalMove(snap, uci);
        if (!move) {
          finish(() => reject(new Error(`Stockfish returned illegal or empty move: ${uci}`)));
          return;
        }
        const winrateSide = cpToWinrate(stats.evalCp, stats.mateIn);
        const winrateWhite = snap.turn === "w" ? winrateSide : 1 - winrateSide;
        finish(() =>
          resolve({
            move,
            uci,
            depth: stats.depth,
            selDepth: stats.selDepth || stats.depth,
            evalCp: stats.evalCp,
            mateIn: stats.mateIn,
            winrateWhite,
            nodes: stats.nodes,
            nps: stats.nps || Math.round((stats.nodes * 1000) / durationMs),
            pv: stats.pv,
            durationMs,
            backend: activeBackend,
          }),
        );
      }
    };

    worker!.postMessage(`setoption name Skill Level value ${skillLevel}`);
    worker!.postMessage(`position fen ${fen}`);
    worker!.postMessage(`go movetime ${Math.max(50, Math.round(movetimeMs))} depth ${depth}`);
  });
}
