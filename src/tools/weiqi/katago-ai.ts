import * as ort from "onnxruntime-web";
import { OCR_CACHE_NAME, ORT_WASM_ASSET, type OcrAssetSpec } from "../ocr/ocr-languages";
import {
  GO_DIRS,
  analyzeGroup,
  opponentOf,
  simulateGoMove,
  type GoDifficulty,
  type GoMoveRecord,
  type GoStone,
} from "./engine";

export type KataGoModelId = "b10c128-int8" | "b10c128-fp16";

export interface KataGoModelSpec {
  id: KataGoModelId;
  filename: string;
  cacheKey: string;
  urls: string[];
  estimatedBytes: number;
  labelEn: string;
  labelZh: string;
}

export interface KataGoProgress {
  phase: "checking" | "downloading" | "initializing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  currentFile: string;
  fromCache: boolean;
}

export interface KataGoCandidate {
  move: [number, number] | "pass";
  prior: number;
  visits: number;
  winrateBlack: number; // 0..1
}

export interface KataGoEvalResult {
  winrateBlack: number; // 0..1
  scoreLeadBlack: number; // positive = black ahead
  ownershipBlack: number[][]; // [-1, +1], positive = black territory
  policyBoard: Float32Array; // softmax probabilities for N*N
  policyPass: number;
  legalMask: Uint8Array;
  backend: "webgpu" | "wasm";
  durationMs: number;
}

export interface KataGoSearchResult {
  bestMove: [number, number] | "pass";
  winrateBlack: number; // 0..1
  scoreLeadBlack: number;
  ownershipBlack: number[][];
  candidates: KataGoCandidate[];
  visits: number;
  durationMs: number;
  backend: "webgpu" | "wasm";
}

export const KATAGO_CACHE_NAME = "pwautil-katago-v1";

const KATAGO_MIRRORS = [
  "https://huggingface.co/dlwj/gobanlens-v3/resolve/main",
  "https://hf-mirror.com/dlwj/gobanlens-v3/resolve/main",
];

export const KATAGO_MODELS: KataGoModelSpec[] = [
  {
    id: "b10c128-int8",
    filename: "katago_b10c128_int8.onnx",
    cacheKey: "https://pwautil.cache/katago/v1/katago_b10c128_int8.onnx",
    urls: KATAGO_MIRRORS.map((base) => `${base}/katago_b10c128_int8.onnx`),
    estimatedBytes: 3_344_721,
    labelEn: "KataGo b10c128 INT8 (~3.2 MB, Fast)",
    labelZh: "KataGo b10c128 INT8（约 3.2 MB，快速推荐）",
  },
  {
    id: "b10c128-fp16",
    filename: "katago_b10c128_fp16.onnx",
    cacheKey: "https://pwautil.cache/katago/v1/katago_b10c128_fp16.onnx",
    urls: KATAGO_MIRRORS.map((base) => `${base}/katago_b10c128_fp16.onnx`),
    estimatedBytes: 6_059_041,
    labelEn: "KataGo b10c128 FP16 (~5.8 MB, High Precision)",
    labelZh: "KataGo b10c128 FP16（约 5.8 MB，高精度）",
  },
];

export function getKataGoModelSpec(id: KataGoModelId = "b10c128-int8"): KataGoModelSpec {
  return KATAGO_MODELS.find((m) => m.id === id) ?? KATAGO_MODELS[0];
}

let activeSession: ort.InferenceSession | null = null;
let activeModelId: KataGoModelId | null = null;
let activeBackend: "webgpu" | "wasm" = "wasm";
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

export interface KataGoCacheStatus {
  supported: boolean;
  ortWasmCached: boolean;
  ortWasmBytes: number;
  models: Record<KataGoModelId, { cached: boolean; sizeBytes: number }>;
}

export async function checkKataGoCacheStatus(): Promise<KataGoCacheStatus> {
  const emptyModels: Record<KataGoModelId, { cached: boolean; sizeBytes: number }> = {
    "b10c128-int8": { cached: false, sizeBytes: 0 },
    "b10c128-fp16": { cached: false, sizeBytes: 0 },
  };
  if (!isCacheSupported()) {
    return { supported: false, ortWasmCached: false, ortWasmBytes: 0, models: emptyModels };
  }

  try {
    const [goCache, ocrCache] = await Promise.all([
      caches.open(KATAGO_CACHE_NAME),
      caches.open(OCR_CACHE_NAME),
    ]);
    const wasmRes = await ocrCache.match(ORT_WASM_ASSET.cacheKey);
    const ortWasmBytes = wasmRes ? await getResponseSize(wasmRes) : 0;

    await Promise.all(
      KATAGO_MODELS.map(async (m) => {
        const res = await goCache.match(m.cacheKey);
        if (res) {
          const sizeBytes = await getResponseSize(res);
          emptyModels[m.id] = { cached: sizeBytes > 0, sizeBytes };
        }
      }),
    );

    return {
      supported: true,
      ortWasmCached: ortWasmBytes > 0,
      ortWasmBytes,
      models: emptyModels,
    };
  } catch {
    return { supported: false, ortWasmCached: false, ortWasmBytes: 0, models: emptyModels };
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

  const buffer = await downloadFromMirrors(urls, filename, estimatedBytes, onProgress, signal);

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

export async function prefetchKataGoModel(
  modelId: KataGoModelId = "b10c128-int8",
  onProgress?: (progress: KataGoProgress) => void,
  signal?: AbortSignal,
): Promise<{ wasmBuffer: ArrayBuffer; modelBuffer: ArrayBuffer; allFromCache: boolean }> {
  const model = getKataGoModelSpec(modelId);
  const wasmAsset: OcrAssetSpec = ORT_WASM_ASSET;

  // Check if ORT WASM is already cached so total estimate reflects actual download
  const status = await checkKataGoCacheStatus();
  const wasmEst = status.ortWasmCached ? status.ortWasmBytes : wasmAsset.estimatedBytes;
  const modelEst = status.models[modelId].cached
    ? status.models[modelId].sizeBytes
    : model.estimatedBytes;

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
    currentFile: model.filename,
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
    KATAGO_CACHE_NAME,
    model.cacheKey,
    model.urls,
    model.filename,
    "application/octet-stream",
    model.estimatedBytes,
    (loaded, total) => {
      modelLoaded = loaded;
      modelTotal = total;
      emit(model.filename);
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

export async function deleteKataGoModelCache(modelId?: KataGoModelId): Promise<void> {
  if (!modelId || activeModelId === modelId) {
    await disposeKataGoEngine();
  }
  if (!isCacheSupported()) return;
  try {
    if (!modelId) {
      await caches.delete(KATAGO_CACHE_NAME);
      return;
    }
    const cache = await caches.open(KATAGO_CACHE_NAME);
    const spec = getKataGoModelSpec(modelId);
    await cache.delete(spec.cacheKey).catch(() => false);
  } catch {
    // ignore
  }
}

export async function disposeKataGoEngine(): Promise<void> {
  if (activeSession) {
    try {
      await activeSession.release();
    } catch {
      // ignore
    }
    activeSession = null;
    activeModelId = null;
  }
}

export function getLoadedKataGoInfo(): { modelId: KataGoModelId; backend: "webgpu" | "wasm" } | null {
  if (!activeSession || !activeModelId) return null;
  return { modelId: activeModelId, backend: activeBackend };
}

export async function loadKataGoModel(
  modelId: KataGoModelId = "b10c128-int8",
  onProgress?: (progress: KataGoProgress) => void,
  signal?: AbortSignal,
): Promise<{ modelId: KataGoModelId; backend: "webgpu" | "wasm" }> {
  if (activeSession && activeModelId === modelId) {
    onProgress?.({
      phase: "ready",
      loadedBytes: 0,
      totalBytes: 0,
      percent: 100,
      currentFile: "",
      fromCache: true,
    });
    return { modelId, backend: activeBackend };
  }

  const { wasmBuffer, modelBuffer, allFromCache } = await prefetchKataGoModel(
    modelId,
    onProgress,
    signal,
  );

  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const spec = getKataGoModelSpec(modelId);
  const totalBytes = wasmBuffer.byteLength + modelBuffer.byteLength;
  onProgress?.({
    phase: "initializing",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: spec.filename,
    fromCache: allFromCache,
  });

  if (!ortWasmInitialized || !ort.env.wasm.wasmBinary) {
    ort.env.wasm.wasmPaths = undefined;
    ort.env.wasm.wasmBinary = new Uint8Array(wasmBuffer);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    ortWasmInitialized = true;
  }

  await disposeKataGoEngine();

  const modelBytes = new Uint8Array(modelBuffer);
  const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;

  let session: ort.InferenceSession | null = null;
  let backend: "webgpu" | "wasm" = "wasm";

  // Try WebGPU first if available (much faster for MCTS on 13x13 / 19x19), fallback to WASM SIMD
  if (hasWebGpu) {
    try {
      const adapter = await (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu?.requestAdapter();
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
  activeModelId = modelId;
  activeBackend = backend;

  onProgress?.({
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    currentFile: "",
    fromCache: allFromCache,
  });

  return { modelId, backend };
}

// ---------------------------------------------------------------------------
// KataGo V7 Feature Encoding (22 spatial planes + 19 global features)
// ---------------------------------------------------------------------------

function encodeKataGoV7Inputs(
  board: GoStone[][],
  turn: 1 | 2,
  komi: number,
  koPoint: [number, number] | null,
  moveHistory: GoMoveRecord[],
  consecutivePasses: number,
): { binData: Float32Array; globalData: Float32Array } {
  const size = board.length;
  const area = size * size;
  const binData = new Float32Array(22 * area);
  const globalData = new Float32Array(19);
  const opp = opponentOf(turn);

  const setBin = (ch: number, r: number, c: number, val = 1.0) => {
    binData[ch * area + r * size + c] = val;
  };

  // Channel 0: on-board mask; Channel 1: pla stones; Channel 2: opp stones
  for (let r = 0; r < size; r++) {
    const row = board[r];
    for (let c = 0; c < size; c++) {
      setBin(0, r, c, 1.0);
      const cell = row[c];
      if (cell === turn) setBin(1, r, c, 1.0);
      else if (cell === opp) setBin(2, r, c, 1.0);
    }
  }

  // Channels 3, 4, 5: 1, 2, 3 liberties
  const visited = new Uint8Array(area);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const idx = r * size + c;
      if (board[r][c] === 0 || visited[idx]) continue;
      const grp = analyzeGroup(board, r, c);
      if (!grp) continue;
      const libs = grp.liberties.length;
      for (const [sr, sc] of grp.stones) {
        visited[sr * size + sc] = 1;
        if (libs === 1) setBin(3, sr, sc, 1.0);
        else if (libs === 2) setBin(4, sr, sc, 1.0);
        else if (libs === 3) setBin(5, sr, sc, 1.0);
      }
    }
  }

  // Channel 6: ko-ban point
  if (koPoint) {
    setBin(6, koPoint[0], koPoint[1], 1.0);
  }

  // Channels 9..13: recent 5 moves (t-1 .. t-5) & global[0..4]: recent 5 pass flags
  const histLen = moveHistory.length;
  for (let i = 0; i < 5; i++) {
    const idx = histLen - 1 - i;
    if (idx < 0) break;
    const m = moveHistory[idx];
    if (m.isPass) {
      globalData[i] = 1.0;
    } else if (m.r >= 0 && m.r < size && m.c >= 0 && m.c < size) {
      setBin(9 + i, m.r, m.c, 1.0);
    }
  }

  // Channels 18 & 19: pass-alive / strictly-enclosed territory approximation
  const areaVisited = new Uint8Array(area);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const idx = r * size + c;
      if (board[r][c] !== 0 || areaVisited[idx]) continue;
      const region: [number, number][] = [];
      const stack: [number, number][] = [[r, c]];
      areaVisited[idx] = 1;
      let touchesPla = false;
      let touchesOpp = false;
      while (stack.length > 0) {
        const [cr, cc] = stack.pop()!;
        region.push([cr, cc]);
        for (const [dr, dc] of GO_DIRS) {
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
          const ncell = board[nr][nc];
          if (ncell === turn) touchesPla = true;
          else if (ncell === opp) touchesOpp = true;
          else {
            const nidx = nr * size + nc;
            if (!areaVisited[nidx]) {
              areaVisited[nidx] = 1;
              stack.push([nr, nc]);
            }
          }
        }
      }
      if (touchesPla && !touchesOpp && region.length <= 12) {
        for (const [rr, rc] of region) setBin(18, rr, rc, 1.0);
      } else if (touchesOpp && !touchesPla && region.length <= 12) {
        for (const [rr, rc] of region) setBin(19, rr, rc, 1.0);
      }
    }
  }

  // Global features:
  // g[5]: selfKomi / 20.0 (from side-to-play perspective: -komi for Black, +komi for White)
  const selfKomi = turn === 1 ? -komi : komi;
  globalData[5] = selfKomi / 20.0;
  // g[6..7]: Ko rule = Positional Superko (1.0, 0.5)
  globalData[6] = 1.0;
  globalData[7] = 0.5;
  // g[8]: multi-stone suicide legal = 0.0
  globalData[8] = 0.0;
  // g[9]: scoring rule = 0.0 (Chinese Area scoring)
  globalData[9] = 0.0;
  // g[14]: passWouldEndPhase
  globalData[14] = consecutivePasses > 0 ? 1.0 : 0.0;

  return { binData, globalData };
}

function softmax3(a: number, b: number, c: number): [number, number, number] {
  const m = Math.max(a, b, c);
  const ea = Math.exp(a - m);
  const eb = Math.exp(b - m);
  const ec = Math.exp(c - m);
  const s = ea + eb + ec;
  return [ea / s, eb / s, ec / s];
}

export async function evaluateKataGoPosition(
  board: GoStone[][],
  turn: 1 | 2,
  komi: number,
  koPoint: [number, number] | null,
  previousHashes: Set<string> | string[],
  moveHistory: GoMoveRecord[],
  consecutivePasses: number,
): Promise<KataGoEvalResult> {
  if (!activeSession) {
    throw new Error("KataGo neural network session is not loaded");
  }
  const t0 = performance.now();
  const size = board.length;
  const area = size * size;
  const { binData, globalData } = encodeKataGoV7Inputs(
    board,
    turn,
    komi,
    koPoint,
    moveHistory,
    consecutivePasses,
  );

  const binTensor = new ort.Tensor("float32", binData, [1, 22, size, size]);
  const globalTensor = new ort.Tensor("float32", globalData, [1, 19]);

  const inputNames = activeSession.inputNames;
  const binName = inputNames.find((n) => n.includes("bin")) ?? inputNames[0] ?? "bin_inputs";
  const globalName = inputNames.find((n) => n.includes("global")) ?? inputNames[1] ?? "global_inputs";

  const outputs = await activeSession.run({
    [binName]: binTensor,
    [globalName]: globalTensor,
  });

  const policyBoardTensor = outputs["policy_board"] ?? outputs[activeSession.outputNames[0]];
  const policyPassTensor = outputs["policy_pass"] ?? outputs[activeSession.outputNames[1]];
  const valueLogitsTensor = outputs["value_logits"] ?? outputs[activeSession.outputNames[2]];
  const scoreRawTensor = outputs["score_raw"] ?? outputs[activeSession.outputNames[3]];
  const ownershipTensor = outputs["ownership"] ?? outputs[activeSession.outputNames[4]];

  const rawPolicyBoard = policyBoardTensor.data as Float32Array;
  const rawPolicyPass = (policyPassTensor.data as Float32Array)[0] ?? -10;
  const rawValue = valueLogitsTensor.data as Float32Array;
  const rawScore = scoreRawTensor.data as Float32Array;
  const rawOwnership = ownershipTensor.data as Float32Array;

  // Compute legal mask & masked softmax over board moves + pass
  const hashSet = Array.isArray(previousHashes) ? new Set(previousHashes) : previousHashes;
  const legalMask = new Uint8Array(area);
  let maxLogit = rawPolicyPass;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const idx = r * size + c;
      if (board[r][c] !== 0) continue;
      if (koPoint && koPoint[0] === r && koPoint[1] === c) continue;
      if (simulateGoMove(board, r, c, turn, koPoint, hashSet).legal) {
        legalMask[idx] = 1;
        const v = rawPolicyBoard[idx];
        if (v > maxLogit) maxLogit = v;
      }
    }
  }

  const policyBoard = new Float32Array(area);
  let sumExp = Math.exp(rawPolicyPass - maxLogit);
  for (let i = 0; i < area; i++) {
    if (legalMask[i]) {
      const e = Math.exp(rawPolicyBoard[i] - maxLogit);
      policyBoard[i] = e;
      sumExp += e;
    }
  }
  for (let i = 0; i < area; i++) {
    if (legalMask[i]) policyBoard[i] /= sumExp;
  }
  const policyPass = Math.exp(rawPolicyPass - maxLogit) / sumExp;

  // Value head: [win_pla, loss_pla, no_result]
  const [winPla, lossPla] = softmax3(rawValue[0] ?? 0, rawValue[1] ?? 0, rawValue[2] ?? -10);
  const winProbPla = winPla / Math.max(1e-6, winPla + lossPla);
  const winrateBlack = turn === 1 ? winProbPla : 1 - winProbPla;

  // Score lead from Black perspective (score_raw[2] is lead * 1/20, fallback to score_raw[0])
  const leadPla = 20 * (Number.isFinite(rawScore[2]) ? rawScore[2] : (rawScore[0] ?? 0));
  const scoreLeadBlack = turn === 1 ? leadPla : -leadPla;

  // Ownership map from Black perspective ([-1, +1])
  const ownershipBlack: number[][] = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => {
      const v = rawOwnership[r * size + c] ?? 0;
      const clamped = Math.max(-1, Math.min(1, v));
      return turn === 1 ? clamped : -clamped;
    }),
  );

  return {
    winrateBlack,
    scoreLeadBlack,
    ownershipBlack,
    policyBoard,
    policyPass,
    legalMask,
    backend: activeBackend,
    durationMs: performance.now() - t0,
  };
}

// ---------------------------------------------------------------------------
// PUCT Monte Carlo Tree Search (AlphaZero / KataGo style)
// ---------------------------------------------------------------------------

interface MctsNode {
  move: [number, number] | "pass" | null;
  prior: number;
  visits: number;
  valueSum: number; // sum of values from THIS node's parent's perspective (or node's own? we store from node's turn perspective!)
  expanded: boolean;
  terminal: boolean;
  board: GoStone[][];
  turn: 1 | 2;
  koPoint: [number, number] | null;
  consecutivePasses: number;
  hashes: Set<string>;
  moveHistory: GoMoveRecord[];
  children: MctsNode[];
}

export function getKataGoVisitsForDifficulty(
  difficulty: GoDifficulty,
  boardSize: number,
  backend: "webgpu" | "wasm",
): number {
  const isFast = backend === "webgpu" || boardSize <= 9;
  switch (difficulty) {
    case "easy":
      return 1; // Raw policy network with slight temperature
    case "medium":
      return 1; // Raw policy argmax (already ~amateur dan strength!)
    case "hard":
      return isFast ? 24 : 10;
    case "master":
      return isFast ? 64 : 24;
  }
}

export async function searchKataGoMove(
  board: GoStone[][],
  turn: 1 | 2,
  komi: number,
  koPoint: [number, number] | null,
  previousHashes: string[],
  moveHistory: GoMoveRecord[],
  consecutivePasses: number,
  options: {
    visits: number;
    temperature?: number;
    signal?: AbortSignal;
    onPlayout?: (done: number, total: number) => void;
  },
): Promise<KataGoSearchResult> {
  const t0 = performance.now();
  const size = board.length;
  const maxVisits = Math.max(1, options.visits);
  const rootHashes = new Set(previousHashes);

  // 1. Evaluate root position
  const rootEval = await evaluateKataGoPosition(
    board,
    turn,
    komi,
    koPoint,
    rootHashes,
    moveHistory,
    consecutivePasses,
  );

  // Collect all legal moves with their policy prior
  const rootActions: { move: [number, number] | "pass"; prior: number }[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const idx = r * size + c;
      if (rootEval.legalMask[idx]) {
        rootActions.push({ move: [r, c], prior: rootEval.policyBoard[idx] });
      }
    }
  }
  rootActions.push({ move: "pass", prior: rootEval.policyPass });
  rootActions.sort((a, b) => b.prior - a.prior);

  options.onPlayout?.(1, maxVisits);

  // Fast path: 1-visit raw policy + value evaluation
  if (maxVisits <= 1 || rootActions.length <= 1) {
    let bestMove: [number, number] | "pass" = rootActions[0]?.move ?? "pass";

    // Optional temperature sampling for Easy difficulty
    if ((options.temperature ?? 0) > 0.1 && rootActions.length > 1) {
      const top = rootActions.slice(0, Math.min(6, rootActions.length));
      const invT = 1 / (options.temperature ?? 1);
      const weights = top.map((a) => Math.pow(Math.max(1e-6, a.prior), invT));
      const totalW = weights.reduce((s, w) => s + w, 0);
      let r = Math.random() * totalW;
      for (let i = 0; i < top.length; i++) {
        r -= weights[i];
        if (r <= 0) {
          bestMove = top[i].move;
          break;
        }
      }
    }

    const candidates: KataGoCandidate[] = rootActions.slice(0, 5).map((a) => ({
      move: a.move,
      prior: a.prior,
      visits: 1,
      winrateBlack: rootEval.winrateBlack,
    }));

    return {
      bestMove,
      winrateBlack: rootEval.winrateBlack,
      scoreLeadBlack: rootEval.scoreLeadBlack,
      ownershipBlack: rootEval.ownershipBlack,
      candidates,
      visits: 1,
      durationMs: performance.now() - t0,
      backend: rootEval.backend,
    };
  }

  // 2. Build root node for PUCT MCTS
  const MAX_BRANCH = 20;
  const root: MctsNode = {
    move: null,
    prior: 1,
    visits: 1,
    valueSum: turn === 1 ? rootEval.winrateBlack * 2 - 1 : (1 - rootEval.winrateBlack) * 2 - 1,
    expanded: true,
    terminal: false,
    board,
    turn,
    koPoint,
    consecutivePasses,
    hashes: rootHashes,
    moveHistory,
    children: [],
  };

  function expandNode(node: MctsNode, evalRes: KataGoEvalResult) {
    const actions: { move: [number, number] | "pass"; prior: number }[] = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const idx = r * size + c;
        if (evalRes.legalMask[idx]) {
          actions.push({ move: [r, c], prior: evalRes.policyBoard[idx] });
        }
      }
    }
    actions.push({ move: "pass", prior: evalRes.policyPass });
    actions.sort((a, b) => b.prior - a.prior);

    const top = actions.slice(0, MAX_BRANCH);
    let priorSum = 0;
    for (const a of top) priorSum += a.prior;
    if (priorSum <= 0) priorSum = 1;

    node.children = top.map((a) => ({
      move: a.move,
      prior: a.prior / priorSum,
      visits: 0,
      valueSum: 0,
      expanded: false,
      terminal: false,
      board: node.board, // lazily populated when visited
      turn: opponentOf(node.turn),
      koPoint: null,
      consecutivePasses: 0,
      hashes: node.hashes,
      moveHistory: node.moveHistory,
      children: [],
    }));
    node.expanded = true;
  }

  expandNode(root, rootEval);

  const C_PUCT = 1.45;
  let completedVisits = 1;

  for (let simIdx = 1; simIdx < maxVisits; simIdx++) {
    if (options.signal?.aborted) {
      break;
    }

    // Selection
    const path: MctsNode[] = [root];
    let node = root;

    while (node.expanded && node.children.length > 0 && !node.terminal) {
      const parentSqrt = Math.sqrt(Math.max(1, node.visits));
      // FPU reduction: unvisited child Q starts slightly below parent's mean Q
      const parentQ = node.visits > 0 ? node.valueSum / node.visits : 0;
      const fpuValue = parentQ - 0.2;

      let bestChild = node.children[0];
      let bestUcb = -Infinity;

      for (const child of node.children) {
        // child.valueSum is from child.turn's perspective, so negate for node.turn!
        const q = child.visits > 0 ? -(child.valueSum / child.visits) : fpuValue;
        const u = C_PUCT * child.prior * (parentSqrt / (1 + child.visits));
        const ucb = q + u;
        if (ucb > bestUcb) {
          bestUcb = ucb;
          bestChild = child;
        }
      }

      node = bestChild;
      path.push(node);

      // Materialize board state if this child hasn't been visited yet
      if (node.visits === 0 && !node.expanded) {
        const parent = path[path.length - 2];
        if (node.move === "pass") {
          node.board = parent.board;
          node.koPoint = null;
          node.consecutivePasses = parent.consecutivePasses + 1;
          node.hashes = parent.hashes;
          node.moveHistory = [
            ...parent.moveHistory.slice(-5),
            { r: -1, c: -1, stone: parent.turn, captured: 0, isPass: true },
          ];
          if (node.consecutivePasses >= 2) {
            node.terminal = true;
          }
        } else if (node.move) {
          const [mr, mc] = node.move;
          const sim = simulateGoMove(
            parent.board,
            mr,
            mc,
            parent.turn,
            parent.koPoint,
            parent.hashes,
          );
          if (sim.legal && sim.board && sim.hash) {
            node.board = sim.board;
            node.koPoint = sim.koPoint ?? null;
            node.consecutivePasses = 0;
            const nextHashes = new Set(parent.hashes);
            nextHashes.add(sim.hash);
            node.hashes = nextHashes;
            node.moveHistory = [
              ...parent.moveHistory.slice(-5),
              {
                r: mr,
                c: mc,
                stone: parent.turn,
                captured: sim.capturedStones?.length ?? 0,
                isPass: false,
              },
            ];
          } else {
            node.terminal = true;
          }
        }
        break;
      }
    }

    // Evaluation & Expansion
    let leafValueForNodeTurn = 0;
    const leafEval = await evaluateKataGoPosition(
      node.board,
      node.turn,
      komi,
      node.koPoint,
      node.hashes,
      node.moveHistory,
      node.consecutivePasses,
    );
    const leafWinForNodeTurn =
      node.turn === 1 ? leafEval.winrateBlack : 1 - leafEval.winrateBlack;
    leafValueForNodeTurn = leafWinForNodeTurn * 2 - 1; // [-1, +1]

    if (!node.terminal && !node.expanded) {
      expandNode(node, leafEval);
    }

    // Backpropagation
    let v = leafValueForNodeTurn;
    for (let i = path.length - 1; i >= 0; i--) {
      const n = path[i];
      n.visits += 1;
      n.valueSum += v;
      v = -v;
    }

    completedVisits++;
    options.onPlayout?.(completedVisits, maxVisits);

    // Yield to browser event loop so UI remains responsive
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  // Pick best child by visit count (tie-break by Q-value and prior)
  const sortedChildren = [...root.children].sort((a, b) => {
    if (b.visits !== a.visits) return b.visits - a.visits;
    const qa = a.visits > 0 ? -(a.valueSum / a.visits) : -2;
    const qb = b.visits > 0 ? -(b.valueSum / b.visits) : -2;
    if (qb !== qa) return qb - qa;
    return b.prior - a.prior;
  });

  const bestChild = sortedChildren[0];
  const bestMove: [number, number] | "pass" = bestChild?.move ?? rootActions[0]?.move ?? "pass";

  // Root winrate refined by MCTS
  const rootMeanQ = root.visits > 0 ? root.valueSum / root.visits : 0; // [-1, +1] for root.turn
  const rootWinForTurn = (rootMeanQ + 1) / 2;
  const winrateBlack = turn === 1 ? rootWinForTurn : 1 - rootWinForTurn;

  const candidates: KataGoCandidate[] = sortedChildren.slice(0, 5).map((ch) => {
    const childWinForRootTurn =
      ch.visits > 0 ? (-(ch.valueSum / ch.visits) + 1) / 2 : rootWinForTurn;
    const candWinBlack = turn === 1 ? childWinForRootTurn : 1 - childWinForRootTurn;
    return {
      move: ch.move ?? "pass",
      prior: ch.prior,
      visits: ch.visits,
      winrateBlack: candWinBlack,
    };
  });

  return {
    bestMove,
    winrateBlack,
    scoreLeadBlack: rootEval.scoreLeadBlack,
    ownershipBlack: rootEval.ownershipBlack,
    candidates,
    visits: completedVisits,
    durationMs: performance.now() - t0,
    backend: rootEval.backend,
  };
}
