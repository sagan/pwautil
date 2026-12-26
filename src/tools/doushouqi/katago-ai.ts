import * as ort from "onnxruntime-web";
import { OCR_CACHE_NAME, ORT_WASM_ASSET, type OcrAssetSpec } from "../ocr/ocr-languages";
import {
  COLS,
  ROWS,
  countPieces,
  getDenOwner,
  getLegalDoushouqiMoves,
  getTrapOwner,
  isRiver,
  oppositeSide,
  serializePosition,
  type DoushouqiDifficulty,
  type DoushouqiMove,
  type DoushouqiPiece,
  type DoushouqiSide,
} from "./engine";

export type DoushouqiAiEngineType = "local" | "katago";
export type DoushouqiKataGoBackend = "webgpu" | "wasm";

export interface DoushouqiKataGoProgress {
  phase: "checking" | "downloading" | "initializing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  currentFile: string;
  fromCache: boolean;
}

export interface DoushouqiKataGoCandidate {
  move: DoushouqiMove;
  prior: number;
  visits: number;
  winrateRed: number; // 0..1 (win + 0.5*draw from Red perspective)
}

export interface DoushouqiKataGoSearchResult {
  bestMove: DoushouqiMove;
  winrateRed: number; // 0..1
  winProbRed: number; // 0..1
  drawProb: number; // 0..1
  candidates: DoushouqiKataGoCandidate[];
  visits: number;
  durationMs: number;
  backend: DoushouqiKataGoBackend;
}

export interface DoushouqiKataGoCacheStatus {
  supported: boolean;
  cached: boolean;
  sizeBytes: number;
  ortWasmCached: boolean;
  ortWasmBytes: number;
}

export const DOUSHOUQI_KATAGO_CACHE_NAME = "pwautil-doushouqi-katago-v2";
const LEGACY_CACHE_NAME = "pwautil-doushouqi-katago-v1";
export const DOUSHOUQI_KATAGO_MODEL_FILENAME = "katago-doushouqi-b10c192-int8.onnx";
export const DOUSHOUQI_KATAGO_MODEL_URL = `/models/${DOUSHOUQI_KATAGO_MODEL_FILENAME}`;
export const DOUSHOUQI_KATAGO_MODEL_CACHE_KEY = `https://pwautil.cache/doushouqi-katago/v2/${DOUSHOUQI_KATAGO_MODEL_FILENAME}`;
export const DOUSHOUQI_KATAGO_ESTIMATED_BYTES = 3_886_209;

let activeSession: ort.InferenceSession | null = null;
let activeBackend: DoushouqiKataGoBackend = "wasm";
let ortWasmInitialized = false;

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

export async function checkDoushouqiKataGoCacheStatus(): Promise<DoushouqiKataGoCacheStatus> {
  if (!isCacheSupported()) {
    return {
      supported: false,
      cached: false,
      sizeBytes: 0,
      ortWasmCached: false,
      ortWasmBytes: 0,
    };
  }
  try {
    const [dsqCache, ocrCache] = await Promise.all([
      caches.open(DOUSHOUQI_KATAGO_CACHE_NAME),
      caches.open(OCR_CACHE_NAME),
    ]);
    const [modelRes, wasmRes] = await Promise.all([
      dsqCache.match(DOUSHOUQI_KATAGO_MODEL_CACHE_KEY),
      ocrCache.match(ORT_WASM_ASSET.cacheKey),
    ]);
    const sizeBytes = modelRes ? await getResponseSize(modelRes) : 0;
    const ortWasmBytes = wasmRes ? await getResponseSize(wasmRes) : 0;
    return {
      supported: true,
      cached: sizeBytes > 0,
      sizeBytes,
      ortWasmCached: ortWasmBytes > 0,
      ortWasmBytes,
    };
  } catch {
    return {
      supported: false,
      cached: false,
      sizeBytes: 0,
      ortWasmCached: false,
      ortWasmBytes: 0,
    };
  }
}

async function downloadWithProgress(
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
      const isSameOrigin = url.startsWith("/");
      const response = await fetch(url, {
        mode: isSameOrigin ? "same-origin" : "cors",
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
    : new Error(`Failed to download ${filename}`);
}

async function loadCachedBinary(
  cacheName: string,
  cacheKey: string,
  urls: string[],
  filename: string,
  mimeType: string,
  estimatedBytes: number,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  const cache = isCacheSupported() ? await caches.open(cacheName).catch(() => null) : null;
  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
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

  const buffer = await downloadWithProgress(urls, filename, estimatedBytes, onProgress, signal);

  if (cache) {
    try {
      await cache.put(
        cacheKey,
        new Response(buffer.slice(0), {
          status: 200,
          headers: {
            "Content-Type": mimeType,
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

export async function prefetchDoushouqiKataGoModel(
  onProgress?: (progress: DoushouqiKataGoProgress) => void,
  signal?: AbortSignal,
): Promise<{ wasmBuffer: ArrayBuffer; modelBuffer: ArrayBuffer; allFromCache: boolean }> {
  const wasmAsset: OcrAssetSpec = ORT_WASM_ASSET;
  const status = await checkDoushouqiKataGoCacheStatus();
  const wasmEst = status.ortWasmCached ? status.ortWasmBytes : wasmAsset.estimatedBytes;
  const modelEst = status.cached ? status.sizeBytes : DOUSHOUQI_KATAGO_ESTIMATED_BYTES;

  let wasmLoaded = 0;
  let wasmTotal = wasmEst;
  let modelLoaded = 0;
  let modelTotal = modelEst;

  const emit = (currentFile: string) => {
    const loadedBytes = wasmLoaded + modelLoaded;
    const totalBytes = wasmTotal + modelTotal;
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

  onProgress?.({
    phase: "checking",
    loadedBytes: 0,
    totalBytes: wasmEst + modelEst,
    percent: 0,
    currentFile: DOUSHOUQI_KATAGO_MODEL_FILENAME,
    fromCache: false,
  });

  const wasmRes = await loadCachedBinary(
    OCR_CACHE_NAME,
    wasmAsset.cacheKey,
    wasmAsset.urls,
    wasmAsset.filename,
    wasmAsset.mimeType,
    wasmAsset.estimatedBytes,
    (loaded, total) => {
      wasmLoaded = loaded;
      wasmTotal = total;
      emit(wasmAsset.filename);
    },
    signal,
  );

  const modelRes = await loadCachedBinary(
    DOUSHOUQI_KATAGO_CACHE_NAME,
    DOUSHOUQI_KATAGO_MODEL_CACHE_KEY,
    [DOUSHOUQI_KATAGO_MODEL_URL],
    DOUSHOUQI_KATAGO_MODEL_FILENAME,
    "application/octet-stream",
    DOUSHOUQI_KATAGO_ESTIMATED_BYTES,
    (loaded, total) => {
      modelLoaded = loaded;
      modelTotal = total;
      emit(DOUSHOUQI_KATAGO_MODEL_FILENAME);
    },
    signal,
  );

  const totalBytes = wasmRes.buffer.byteLength + modelRes.buffer.byteLength;
  const allFromCache = wasmRes.fromCache && modelRes.fromCache;

  onProgress?.({
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });

  return {
    wasmBuffer: wasmRes.buffer,
    modelBuffer: modelRes.buffer,
    allFromCache,
  };
}

export async function deleteDoushouqiKataGoCache(): Promise<void> {
  await disposeDoushouqiKataGoEngine();
  if (!isCacheSupported()) return;
  try {
    await caches.delete(DOUSHOUQI_KATAGO_CACHE_NAME);
    await caches.delete(LEGACY_CACHE_NAME);
  } catch {
    // ignore
  }
}

export async function disposeDoushouqiKataGoEngine(): Promise<void> {
  nnEvalCache.clear();
  if (activeSession) {
    try {
      await activeSession.release();
    } catch {
      // ignore
    }
    activeSession = null;
  }
}

export function getLoadedDoushouqiKataGoInfo(): { backend: DoushouqiKataGoBackend } | null {
  if (!activeSession) return null;
  return { backend: activeBackend };
}

export async function loadDoushouqiKataGoModel(
  onProgress?: (progress: DoushouqiKataGoProgress) => void,
  signal?: AbortSignal,
): Promise<{ backend: DoushouqiKataGoBackend }> {
  if (activeSession) {
    onProgress?.({
      phase: "ready",
      loadedBytes: 0,
      totalBytes: 0,
      percent: 100,
      currentFile: "",
      fromCache: true,
    });
    return { backend: activeBackend };
  }

  const { wasmBuffer, modelBuffer, allFromCache } = await prefetchDoushouqiKataGoModel(
    onProgress,
    signal,
  );
  if (isCacheSupported()) {
    void caches.delete(LEGACY_CACHE_NAME).catch(() => false);
  }

  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const totalBytes = wasmBuffer.byteLength + modelBuffer.byteLength;
  onProgress?.({
    phase: "initializing",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: DOUSHOUQI_KATAGO_MODEL_FILENAME,
    fromCache: allFromCache,
  });

  if (!ortWasmInitialized || !ort.env.wasm.wasmBinary) {
    ort.env.wasm.wasmPaths = undefined;
    ort.env.wasm.wasmBinary = new Uint8Array(wasmBuffer);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    ortWasmInitialized = true;
  }

  await disposeDoushouqiKataGoEngine();

  const modelBytes = new Uint8Array(modelBuffer);
  const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;

  let session: ort.InferenceSession | null = null;
  let backend: DoushouqiKataGoBackend = "wasm";

  if (hasWebGpu) {
    try {
      const adapter = await (
        navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }
      ).gpu?.requestAdapter();
      if (adapter) {
        session = await ort.InferenceSession.create(modelBytes, {
          executionProviders: ["webgpu"],
          graphOptimizationLevel: "all",
        });
        backend = "webgpu";
      }
    } catch {
      session = null;
    }
  }

  if (!session) {
    session = await ort.InferenceSession.create(modelBytes, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    backend = "wasm";
  }

  activeSession = session;
  activeBackend = backend;

  onProgress?.({
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });

  return { backend };
}

// ---------------------------------------------------------------------------
// KataGo AnimalChess2025 V7 Feature Encoding (40 spatial + 28 global)
// ---------------------------------------------------------------------------

const AREA = ROWS * COLS; // 63
const BIN_STRIDE = 40 * AREA;
const GLOBAL_STRIDE = 28;
const MAX_NN_CACHE_ENTRIES = 4096;

interface RawEval {
  policyLogits: Float32Array; // length 63
  winPla: number; // 0..1
  lossPla: number; // 0..1
  drawProb: number; // 0..1
  valuePla: number; // [-1, +1] utility including contempt
  neutralValuePla: number; // [-1, +1] pure win - loss
}

const nnEvalCache = new Map<string, RawEval>();

function evalCacheKey(
  board: (DoushouqiPiece | null)[][],
  turn: DoushouqiSide,
  stage: 0 | 1,
  chosenFrom: [number, number] | null,
  moveNum: number,
  noResultUtility: number,
): string {
  const base = serializePosition(board, turn);
  // Bucket moveNum in steps of 4 in early/midgame (exact in endgame) for high cache hit rate
  const moveBucket = moveNum >= 260 ? moveNum : moveNum >> 2;
  const utilKey = Math.round(noResultUtility * 100);
  return stage === 1 && chosenFrom
    ? `${base}|1|${chosenFrom[0]},${chosenFrom[1]}|${moveBucket}|${utilKey}`
    : `${base}|0|${moveBucket}|${utilKey}`;
}

const DEFAULT_MAX_MOVES = 300; // Matches KataGo-AnimalChess training & Dandelion default (150 rounds = 300 plies)

function writeDoushouqiV7IntoBatch(
  binBatch: Float32Array,
  globalBatch: Float32Array,
  batchIdx: number,
  board: (DoushouqiPiece | null)[][],
  turn: DoushouqiSide,
  stage: 0 | 1,
  chosenFrom: [number, number] | null,
  moveNum: number,
  noResultUtility: number,
): void {
  const binOff = batchIdx * BIN_STRIDE;
  const globOff = batchIdx * GLOBAL_STRIDE;
  const opp = oppositeSide(turn);
  // KataGo AnimalChess2025 uses canonical bottom-to-top perspective:
  // rotate 180° (flipX + flipY) when Blue (P_WHITE) is to move so `turn`'s den is always at (8, 3).
  const rot180 = turn === "b";

  const setBin = (ch: number, r: number, c: number) => {
    const rr = rot180 ? ROWS - 1 - r : r;
    const cc = rot180 ? COLS - 1 - c : c;
    binBatch[binOff + ch * AREA + rr * COLS + cc] = 1.0;
  };

  for (let r = 0; r < ROWS; r++) {
    const row = board[r];
    for (let c = 0; c < COLS; c++) {
      setBin(0, r, c);

      const p = row[c];
      if (p) {
        const ch = 1 + (p.rank - 1) + (p.side === turn ? 0 : 8);
        setBin(ch, r, c);
      }

      const den = getDenOwner(r, c);
      if (den === turn) setBin(17, r, c);
      else if (den === opp) setBin(18, r, c);

      const trap = getTrapOwner(r, c);
      if (trap === turn) setBin(19, r, c);
      else if (trap === opp) setBin(20, r, c);

      if (isRiver(r, c)) setBin(21, r, c);
    }
  }

  if (stage === 1 && chosenFrom) {
    globalBatch[globOff + 0] = 1.0;
    setBin(38, chosenFrom[0], chosenFrom[1]);
  }

  // resultsBeforeNN.inited = true, winner = C_WALL (game in progress; global[2] is 1 ONLY if draw!)
  globalBatch[globOff + 1] = 1.0;

  // maxmoves = 300 (global[8..14])
  const dif = Math.max(0, DEFAULT_MAX_MOVES - moveNum);
  globalBatch[globOff + 8] = 1.0;
  globalBatch[globOff + 9] = Math.exp(-dif / 150.0);
  globalBatch[globOff + 10] = Math.exp(-dif / 50.0);
  globalBatch[globOff + 11] = Math.exp(-dif / 15.0);
  globalBatch[globOff + 12] = Math.exp(-dif / 5.0);
  globalBatch[globOff + 13] = Math.exp(-dif / 1.5);
  globalBatch[globOff + 14] = 2 * (Math.floor(dif) % 2) - 1;

  // noResultUtility from current player's perspective (negative = aggressive / avoid passive draws)
  globalBatch[globOff + 25] = noResultUtility;
}

function softmax3(a: number, b: number, c: number): [number, number, number] {
  const m = Math.max(a, b, c);
  const ea = Math.exp(a - m);
  const eb = Math.exp(b - m);
  const ec = Math.exp(c - m);
  const s = ea + eb + ec;
  return [ea / s, eb / s, ec / s];
}

interface EvalRequest {
  board: (DoushouqiPiece | null)[][];
  turn: DoushouqiSide;
  stage: 0 | 1;
  chosenFrom: [number, number] | null;
  moveNum: number;
  noResultUtility: number;
}

async function evaluateBatch(reqs: EvalRequest[]): Promise<RawEval[]> {
  if (!activeSession) {
    throw new Error("KataGo AnimalChess session is not loaded");
  }
  const results = new Array<RawEval>(reqs.length);
  const uncachedIndices: number[] = [];
  const uncachedKeys: string[] = [];
  const dedupMap = new Map<string, number[]>();

  for (let i = 0; i < reqs.length; i++) {
    const req = reqs[i];
    const key = evalCacheKey(
      req.board,
      req.turn,
      req.stage,
      req.chosenFrom,
      req.moveNum,
      req.noResultUtility,
    );
    const hit = nnEvalCache.get(key);
    if (hit) {
      results[i] = hit;
      continue;
    }
    const existing = dedupMap.get(key);
    if (existing) {
      existing.push(i);
    } else {
      dedupMap.set(key, [i]);
      uncachedIndices.push(i);
      uncachedKeys.push(key);
    }
  }

  const batchSize = uncachedIndices.length;
  if (batchSize === 0) return results;

  const binBatch = new Float32Array(batchSize * BIN_STRIDE);
  const globalBatch = new Float32Array(batchSize * GLOBAL_STRIDE);

  for (let b = 0; b < batchSize; b++) {
    const req = reqs[uncachedIndices[b]];
    writeDoushouqiV7IntoBatch(
      binBatch,
      globalBatch,
      b,
      req.board,
      req.turn,
      req.stage,
      req.chosenFrom,
      req.moveNum,
      req.noResultUtility,
    );
  }

  const binTensor = new ort.Tensor("float32", binBatch, [batchSize, 40, ROWS, COLS]);
  const globalTensor = new ort.Tensor("float32", globalBatch, [batchSize, 28]);

  const outputs = await activeSession.run({
    bin_inputs: binTensor,
    global_inputs: globalTensor,
  });

  const allPolicies = outputs["policy_board"].data as Float32Array;
  const allValues = outputs["value_logits"].data as Float32Array;

  for (let b = 0; b < batchSize; b++) {
    const req = reqs[uncachedIndices[b]];
    const rawPolicy = allPolicies.subarray(b * AREA, (b + 1) * AREA);
    const policyLogits = new Float32Array(AREA);
    if (req.turn === "b") {
      // Un-rotate 180°: (ROWS-1-r)*COLS + (COLS-1-c) === AREA - 1 - (r*COLS + c)
      for (let i = 0; i < AREA; i++) {
        policyLogits[i] = rawPolicy[AREA - 1 - i];
      }
    } else {
      policyLogits.set(rawPolicy);
    }
    const vOff = b * 3;
    const [winPla, lossPla, drawProb] = softmax3(
      allValues[vOff] ?? 0,
      allValues[vOff + 1] ?? 0,
      allValues[vOff + 2] ?? 0,
    );
    // Match engine2024.cfg: noResultUtilityReduce = 0.5
    const neutralValuePla = winPla - lossPla;
    const valuePla = Math.max(-1, Math.min(1, neutralValuePla + req.noResultUtility * 0.5 * drawProb));
    const ev: RawEval = {
      policyLogits,
      winPla,
      lossPla,
      drawProb,
      valuePla,
      neutralValuePla,
    };
    const key = uncachedKeys[b];
    if (nnEvalCache.size >= MAX_NN_CACHE_ENTRIES) {
      const firstKey = nnEvalCache.keys().next().value;
      if (firstKey !== undefined) nnEvalCache.delete(firstKey);
    }
    nnEvalCache.set(key, ev);
    for (const idx of dedupMap.get(key)!) {
      results[idx] = ev;
    }
  }

  return results;
}

// ---------------------------------------------------------------------------
// Two-Stage Virtual-Loss Batched PUCT MCTS
// (Stage 0 = choose piece, Stage 1 = choose destination)
// ---------------------------------------------------------------------------

interface MctsNode {
  stage: 0 | 1;
  turn: DoushouqiSide;
  board: (DoushouqiPiece | null)[][];
  chosenFrom: [number, number] | null; // non-null when stage === 1
  moveFromParent: DoushouqiMove | null; // non-null for stage 0 children of a stage 1 node
  fromSquareAction: [number, number] | null; // non-null for stage 1 children of a stage 0 node
  prior: number;
  visits: number;
  virtualLoss: number;
  valueSum: number; // sum of utility values in [-1, +1] from THIS node's `turn` perspective
  neutralValueSum: number; // sum of pure (win - loss) values for display
  expanded: boolean;
  terminal: boolean;
  terminalValue: number; // from THIS node's `turn` perspective
  terminalNeutralValue: number;
  halfMoveClock: number;
  moveNum: number;
  positionCounts: Map<string, number>;
  children: MctsNode[];
}

function cloneBoard(board: (DoushouqiPiece | null)[][]): (DoushouqiPiece | null)[][] {
  return board.map((row) => row.map((p) => (p ? { ...p } : null)));
}

function maskedSoftmax(logits: Float32Array, indices: number[]): number[] {
  let maxL = -Infinity;
  for (const idx of indices) {
    if (logits[idx] > maxL) maxL = logits[idx];
  }
  const exps = new Array<number>(indices.length);
  let sum = 0;
  for (let i = 0; i < indices.length; i++) {
    const e = Math.exp(logits[indices[i]] - maxL);
    exps[i] = e;
    sum += e;
  }
  if (sum <= 0) {
    const u = 1 / Math.max(1, indices.length);
    return exps.fill(u);
  }
  for (let i = 0; i < exps.length; i++) exps[i] /= sum;
  return exps;
}

export function getDoushouqiKataGoVisitsForDifficulty(
  difficulty: DoushouqiDifficulty,
  backend: DoushouqiKataGoBackend,
): number {
  const isGpu = backend === "webgpu";
  switch (difficulty) {
    case "easy":
      return 2; // Instant 2-stage policy (with temperature)
    case "medium":
      return isGpu ? 16 : 6;
    case "hard":
      return isGpu ? 32 : 12;
    case "master":
      return isGpu ? 64 : 24;
  }
}

export async function searchDoushouqiKataGoMove(
  board: (DoushouqiPiece | null)[][],
  turn: DoushouqiSide,
  halfMoveClock: number,
  positionCountsRecord: Record<string, number>,
  options: {
    visits: number;
    moveNum?: number;
    contempt?: number; // negative = active/aggressive (avoid shuffling draws); default -0.75
    temperature?: number;
    maxTimeMs?: number;
    signal?: AbortSignal;
    onPlayout?: (done: number, total: number) => void;
  },
): Promise<DoushouqiKataGoSearchResult> {
  const t0 = performance.now();
  const rootMoveNum = options.moveNum ?? 0;
  // Dou Shou Qi is ~99% draw under passive balanced play; moderate negative contempt
  // encourages sharp, active attacking lines (just like Dandelion's aggressive mode) without blundering.
  const rootContempt = options.contempt ?? -0.75;
  const noResUtilFor = (side: DoushouqiSide): number => (side === turn ? rootContempt : -rootContempt);

  const legalMoves = getLegalDoushouqiMoves(board, turn);
  if (legalMoves.length === 0) {
    throw new Error("No legal moves available");
  }

  // Immediate winning move into opponent's Den
  const enemy = oppositeSide(turn);
  for (const m of legalMoves) {
    if (getDenOwner(m.to[0], m.to[1]) === enemy) {
      return {
        bestMove: m,
        winrateRed: turn === "r" ? 1 : 0,
        winProbRed: turn === "r" ? 1 : 0,
        drawProb: 0,
        candidates: [{ move: m, prior: 1, visits: 1, winrateRed: turn === "r" ? 1 : 0 }],
        visits: 1,
        durationMs: performance.now() - t0,
        backend: activeBackend,
      };
    }
  }

  const rootCounts = new Map<string, number>(Object.entries(positionCountsRecord));
  const root: MctsNode = {
    stage: 0,
    turn,
    board: cloneBoard(board),
    chosenFrom: null,
    moveFromParent: null,
    fromSquareAction: null,
    prior: 1,
    visits: 0,
    virtualLoss: 0,
    valueSum: 0,
    neutralValueSum: 0,
    expanded: false,
    terminal: false,
    terminalValue: 0,
    terminalNeutralValue: 0,
    halfMoveClock,
    moveNum: rootMoveNum,
    positionCounts: rootCounts,
    children: [],
  };

  function populateChildren(node: MctsNode, ev: RawEval): void {
    if (node.expanded) return;
    node.expanded = true;

    const moves = getLegalDoushouqiMoves(node.board, node.turn);
    if (moves.length === 0) {
      node.terminal = true;
      node.terminalValue = -1;
      node.terminalNeutralValue = -1;
      return;
    }

    if (node.stage === 0) {
      const byFrom = new Map<number, [number, number]>();
      for (const m of moves) {
        const key = m.from[0] * COLS + m.from[1];
        if (!byFrom.has(key)) byFrom.set(key, m.from);
      }
      const indices = Array.from(byFrom.keys());
      const priors = maskedSoftmax(ev.policyLogits, indices);
      node.children = indices.map((sq, i) => {
        const from = byFrom.get(sq)!;
        return {
          stage: 1 as const,
          turn: node.turn,
          board: node.board,
          chosenFrom: from,
          moveFromParent: null,
          fromSquareAction: from,
          prior: priors[i],
          visits: 0,
          virtualLoss: 0,
          valueSum: 0,
          neutralValueSum: 0,
          expanded: false,
          terminal: false,
          terminalValue: 0,
          terminalNeutralValue: 0,
          halfMoveClock: node.halfMoveClock,
          moveNum: node.moveNum,
          positionCounts: node.positionCounts,
          children: [],
        };
      });
    } else {
      const from = node.chosenFrom!;
      const destMoves = moves.filter((m) => m.from[0] === from[0] && m.from[1] === from[1]);
      const indices = destMoves.map((m) => m.to[0] * COLS + m.to[1]);
      const priors = maskedSoftmax(ev.policyLogits, indices);
      const nextTurn = oppositeSide(node.turn);

      node.children = destMoves.map((m, i) => {
        const nb = cloneBoard(node.board);
        const moving = nb[m.from[0]][m.from[1]];
        const target = nb[m.to[0]][m.to[1]];
        nb[m.to[0]][m.to[1]] = moving;
        nb[m.from[0]][m.from[1]] = null;

        const nextClock = target ? 0 : node.halfMoveClock + 1;
        const posKey = serializePosition(nb, nextTurn);
        const nextCounts = new Map(node.positionCounts);
        const rep = (nextCounts.get(posKey) ?? 0) + 1;
        nextCounts.set(posKey, rep);

        let terminal = false;
        let terminalValue = 0;
        let terminalNeutralValue = 0;
        if (getDenOwner(m.to[0], m.to[1]) === nextTurn || countPieces(nb, nextTurn) === 0) {
          terminal = true;
          terminalValue = -1;
          terminalNeutralValue = -1;
        } else if (rep >= 3 || nextClock >= 100) {
          terminal = true;
          terminalValue = noResUtilFor(nextTurn) * 0.5;
          terminalNeutralValue = 0;
        }

        return {
          stage: 0 as const,
          turn: nextTurn,
          board: nb,
          chosenFrom: null,
          moveFromParent: m,
          fromSquareAction: null,
          prior: priors[i],
          visits: 0,
          virtualLoss: 0,
          valueSum: 0,
          neutralValueSum: 0,
          expanded: false,
          terminal,
          terminalValue,
          terminalNeutralValue,
          halfMoveClock: nextClock,
          moveNum: node.moveNum + 1,
          positionCounts: nextCounts,
          children: [],
        };
      });
    }
  }

  // 1. Expand root (stage 0)
  const [rootEval] = await evaluateBatch([
    {
      board: root.board,
      turn: root.turn,
      stage: 0,
      chosenFrom: null,
      moveNum: root.moveNum,
      noResultUtility: noResUtilFor(root.turn),
    },
  ]);
  populateChildren(root, rootEval);
  root.visits = 1;
  root.valueSum = rootEval.valuePla;
  root.neutralValueSum = rootEval.neutralValuePla;

  const maxPlayouts = Math.max(2, options.visits);
  const maxTimeMs = options.maxTimeMs ?? (activeBackend === "webgpu" ? 4500 : 4000);
  const batchSize = activeBackend === "webgpu" ? 8 : 2;
  const cPuct = 0.5; // Matches KataGo-AnimalChess engine2024.cfg (cpuctExploration = 0.5)

  // 2. Run Virtual-Loss Batched PUCT simulations
  let simDone = 1;
  while (simDone < maxPlayouts) {
    if (options.signal?.aborted) {
      throw new DOMException("Search aborted", "AbortError");
    }
    if (simDone >= 4 && performance.now() - t0 >= maxTimeMs) {
      break;
    }

    const thisBatch = Math.min(batchSize, maxPlayouts - simDone);
    const pendingPaths: MctsNode[][] = [];
    const evalNodes: MctsNode[] = [];
    const evalReqs: EvalRequest[] = [];
    const evalPathIndices: number[] = [];

    for (let b = 0; b < thisBatch; b++) {
      const path: MctsNode[] = [root];
      let curr = root;

      while (curr.expanded && !curr.terminal && curr.children.length > 0) {
        const effParentVisits = curr.visits + curr.virtualLoss;
        const parentSqrt = Math.sqrt(Math.max(1, effParentVisits));
        const parentMean = curr.visits > 0 ? curr.valueSum / curr.visits : 0;
        const fpu = parentMean - 0.25;

        let bestChild = curr.children[0];
        let bestUcb = -Infinity;

        for (const ch of curr.children) {
          const samePlayer = ch.turn === curr.turn;
          const effVisits = ch.visits + ch.virtualLoss;
          let q: number;
          if (effVisits === 0) {
            q = fpu;
          } else {
            // Apply virtual loss (-1 from curr.turn perspective) to diversify parallel batch
            const rawSum = samePlayer ? ch.valueSum : -ch.valueSum;
            q = (rawSum - ch.virtualLoss) / effVisits;
          }
          const u = cPuct * ch.prior * (parentSqrt / (1 + effVisits));
          const score = q + u;
          if (score > bestUcb) {
            bestUcb = score;
            bestChild = ch;
          }
        }

        curr = bestChild;
        path.push(curr);
      }

      // Apply virtual loss along path
      for (const n of path) n.virtualLoss += 1;
      pendingPaths.push(path);

      if (!curr.terminal) {
        evalNodes.push(curr);
        evalReqs.push({
          board: curr.board,
          turn: curr.turn,
          stage: curr.stage,
          chosenFrom: curr.chosenFrom,
          moveNum: curr.moveNum,
          noResultUtility: noResUtilFor(curr.turn),
        });
        evalPathIndices.push(pendingPaths.length - 1);
      }
    }

    // Evaluate all collected leaves in ONE batched ONNX call!
    const batchEvals = evalReqs.length > 0 ? await evaluateBatch(evalReqs) : [];
    const evalByPathIdx = new Map<number, RawEval>();
    for (let i = 0; i < evalNodes.length; i++) {
      populateChildren(evalNodes[i], batchEvals[i]);
      evalByPathIdx.set(evalPathIndices[i], batchEvals[i]);
    }

    // Remove virtual loss and backpropagate
    for (let pIdx = 0; pIdx < pendingPaths.length; pIdx++) {
      const path = pendingPaths[pIdx];
      const leaf = path[path.length - 1];
      const ev = evalByPathIdx.get(pIdx);
      const leafVal = leaf.terminal ? leaf.terminalValue : (ev?.valuePla ?? 0);
      const leafNeutral = leaf.terminal ? leaf.terminalNeutralValue : (ev?.neutralValuePla ?? 0);
      const leafTurn = leaf.turn;

      for (let i = path.length - 1; i >= 0; i--) {
        const n = path[i];
        n.virtualLoss -= 1;
        n.visits += 1;
        n.valueSum += n.turn === leafTurn ? leafVal : -leafVal;
        n.neutralValueSum += n.turn === leafTurn ? leafNeutral : -leafNeutral;
      }
    }

    simDone += thisBatch;
    options.onPlayout?.(simDone, maxPlayouts);
    await new Promise((r) => setTimeout(r, 0));
  }

  options.onPlayout?.(simDone, maxPlayouts);

  // Collect all explored full moves (root -> stage1 child -> stage0 grandchild)
  const candidates: DoushouqiKataGoCandidate[] = [];
  for (const s1 of root.children) {
    if (s1.children.length === 0) continue;
    for (const s0 of s1.children) {
      if (!s0.moveFromParent) continue;
      const valRoot = s0.visits > 0 ? -(s0.neutralValueSum / s0.visits) : rootEval.neutralValuePla;
      const wrRoot = Math.max(0, Math.min(1, (valRoot + 1) * 0.5));
      const winrateRed = turn === "r" ? wrRoot : 1 - wrRoot;
      candidates.push({
        move: s0.moveFromParent,
        prior: s1.prior * s0.prior,
        visits: s0.visits,
        winrateRed,
      });
    }
  }

  // Fallback if no grandchild was expanded yet (e.g. visits=2)
  if (candidates.length === 0) {
    const topS1 = [...root.children].sort((a, b) => b.prior - a.prior)[0];
    if (topS1 && !topS1.expanded) {
      const [ev] = await evaluateBatch([
        {
          board: topS1.board,
          turn: topS1.turn,
          stage: 1,
          chosenFrom: topS1.chosenFrom,
          moveNum: topS1.moveNum,
          noResultUtility: noResUtilFor(topS1.turn),
        },
      ]);
      populateChildren(topS1, ev);
    }
    for (const s0 of topS1?.children ?? []) {
      if (!s0.moveFromParent) continue;
      const wrRoot = Math.max(0, Math.min(1, (rootEval.valuePla + 1) * 0.5));
      candidates.push({
        move: s0.moveFromParent,
        prior: topS1.prior * s0.prior,
        visits: s0.visits,
        winrateRed: turn === "r" ? wrRoot : 1 - wrRoot,
      });
    }
  }

  candidates.sort((a, b) => {
    if (b.visits !== a.visits) return b.visits - a.visits;
    return b.prior - a.prior;
  });

  // Select best move (with optional temperature for easy difficulty)
  let bestMove = candidates[0]?.move ?? legalMoves[0];
  const temp = options.temperature ?? 0;
  if (temp > 0 && candidates.length > 1) {
    const topK = candidates.slice(0, Math.min(4, candidates.length));
    const weights = topK.map((c) => Math.pow(Math.max(c.visits, 0.25) * Math.max(c.prior, 0.01), 1 / temp));
    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < topK.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        bestMove = topK[i].move;
        break;
      }
    }
  }

  // Root winrate summary (use neutral win - loss + 0.5*draw so contempt doesn't skew the displayed winrate bar)
  const neutralRootWr = Math.max(0, Math.min(1, rootEval.winPla + 0.5 * rootEval.drawProb));
  const winrateRed = turn === "r" ? neutralRootWr : 1 - neutralRootWr;
  const winProbRed = turn === "r" ? rootEval.winPla : rootEval.lossPla;

  return {
    bestMove,
    winrateRed,
    winProbRed,
    drawProb: rootEval.drawProb,
    candidates: candidates.slice(0, 5),
    visits: root.visits,
    durationMs: performance.now() - t0,
    backend: activeBackend,
  };
}
