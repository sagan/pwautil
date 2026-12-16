import type { ConvertOptions, PandocWarning } from "pandoc-wasm";
import type {
  PandocWorkerRequest,
  PandocWorkerResponse,
  WorkerInputFile,
} from "./pandoc.worker";

export const PANDOC_WASM_VERSION = "1.2.0";
export const PANDOC_CACHE_NAME = `pwautil-pandoc-wasm-v${PANDOC_WASM_VERSION}`;
export const PANDOC_WASM_CACHE_KEY = `https://pwautil.cache/pandoc-wasm/${PANDOC_WASM_VERSION}/pandoc.wasm`;
export const PANDOC_WASM_ESTIMATED_BYTES = 62_515_002;

const PANDOC_WASM_MIRRORS = [
  `https://unpkg.com/pandoc-wasm@${PANDOC_WASM_VERSION}/src/pandoc.wasm`,
  "https://pandoc.github.io/pandoc-wasm/pandoc.wasm",
  "https://pandoc.org/app/pandoc.wasm",
];

export interface PandocDownloadProgress {
  phase: "checking" | "downloading" | "initializing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  fromCache: boolean;
}

export interface PandocCacheInfo {
  supported: boolean;
  cached: boolean;
  sizeBytes: number;
}

export interface PandocEngineInfo {
  version: string;
  inputFormats: string[];
  outputFormats: string[];
}

export interface PandocConvertRequest {
  options: ConvertOptions;
  stdin: string | null;
  files?: Array<{ name: string; data: string | Blob | ArrayBuffer; mime?: string }>;
  outputMime?: string;
}

export interface PandocExtractedMedia {
  name: string;
  blob: Blob;
  mime: string;
  size: number;
}

export interface PandocConvertOutput {
  stdout: string;
  stderr: string;
  warnings: PandocWarning[];
  outputBlob: Blob | null;
  outputFilename: string | null;
  mediaFiles: PandocExtractedMedia[];
}

let worker: Worker | null = null;
let engineInfo: PandocEngineInfo | null = null;
let loadingPromise: Promise<PandocEngineInfo> | null = null;
let nextRequestId = 1;

interface PendingCall {
  resolve: (res: PandocWorkerResponse) => void;
  reject: (err: Error) => void;
}

const pendingCalls = new Map<number, PendingCall>();

function isCacheSupported(): boolean {
  return typeof caches !== "undefined";
}

async function openPandocCache(): Promise<Cache | null> {
  if (!isCacheSupported()) return null;
  try {
    return await caches.open(PANDOC_CACHE_NAME);
  } catch {
    return null;
  }
}

async function getResponseSize(res: Response): Promise<number> {
  const headerLen = Number(res.headers.get("Content-Length") || 0);
  if (headerLen > 0) return headerLen;
  try {
    return (await res.clone().blob()).size;
  } catch {
    return 0;
  }
}

export async function checkPandocCache(): Promise<PandocCacheInfo> {
  if (!isCacheSupported()) {
    return { supported: false, cached: false, sizeBytes: 0 };
  }
  const cache = await openPandocCache();
  if (!cache) {
    return { supported: false, cached: false, sizeBytes: 0 };
  }
  try {
    const res = await cache.match(PANDOC_WASM_CACHE_KEY);
    if (!res) {
      return { supported: true, cached: false, sizeBytes: 0 };
    }
    const sizeBytes = await getResponseSize(res);
    return { supported: true, cached: sizeBytes > 0, sizeBytes };
  } catch {
    return { supported: true, cached: false, sizeBytes: 0 };
  }
}

export function isPandocLoaded(): boolean {
  return Boolean(worker && engineInfo);
}

export function getPandocInfo(): PandocEngineInfo | null {
  return engineInfo;
}

export function terminatePandoc(): void {
  if (worker) {
    try {
      worker.terminate();
    } catch {
      // Ignore termination errors
    }
    worker = null;
  }
  engineInfo = null;
  loadingPromise = null;
  for (const [, call] of pendingCalls) {
    call.reject(new Error("Pandoc worker was terminated."));
  }
  pendingCalls.clear();
}

export async function clearPandocCache(): Promise<void> {
  terminatePandoc();
  if (!isCacheSupported()) return;
  try {
    await caches.delete(PANDOC_CACHE_NAME);
  } catch {
    // Ignore storage deletion errors
  }
}

async function downloadWasmFromMirrors(
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  let lastError: unknown = null;

  for (const url of PANDOC_WASM_MIRRORS) {
    if (signal?.aborted) {
      throw new DOMException("Download aborted", "AbortError");
    }
    try {
      const response = await fetch(url, { mode: "cors", signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
      }
      const headerTotal = Number(response.headers.get("Content-Length") || 0);
      const total = headerTotal > 0 ? headerTotal : PANDOC_WASM_ESTIMATED_BYTES;

      if (!response.body) {
        const buf = await response.arrayBuffer();
        onProgress?.(buf.byteLength, buf.byteLength);
        return buf;
      }

      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;

      while (true) {
        if (signal?.aborted) {
          try {
            await reader.cancel();
          } catch {
            // Ignore
          }
          throw new DOMException("Download aborted", "AbortError");
        }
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
    : new Error("Failed to download pandoc.wasm from all CDN mirrors.");
}

async function obtainWasmBinary(
  onProgress?: (progress: PandocDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  onProgress?.({
    phase: "checking",
    loadedBytes: 0,
    totalBytes: PANDOC_WASM_ESTIMATED_BYTES,
    percent: 0,
    fromCache: false,
  });

  const cache = await openPandocCache();
  if (cache) {
    try {
      const cachedRes = await cache.match(PANDOC_WASM_CACHE_KEY);
      if (cachedRes) {
        const buf = await cachedRes.arrayBuffer();
        if (buf.byteLength > 0) {
          onProgress?.({
            phase: "downloading",
            loadedBytes: buf.byteLength,
            totalBytes: buf.byteLength,
            percent: 100,
            fromCache: true,
          });
          return { buffer: buf, fromCache: true };
        }
      }
    } catch {
      // Cache read failed; fall through to network download
    }
  }

  const buffer = await downloadWasmFromMirrors((loaded, total) => {
    const percent = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
    onProgress?.({
      phase: "downloading",
      loadedBytes: loaded,
      totalBytes: total,
      percent,
      fromCache: false,
    });
  }, signal);

  if (cache) {
    try {
      await cache.put(
        PANDOC_WASM_CACHE_KEY,
        new Response(buffer.slice(0), {
          status: 200,
          headers: {
            "Content-Type": "application/wasm",
            "Content-Length": String(buffer.byteLength),
          },
        }),
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  return { buffer, fromCache: false };
}

/**
 * Prefetch pandoc.wasm into Cache Storage without spinning up the worker.
 * Used by Data Management one-click offline caching.
 */
export async function prefetchPandocCache(
  onProgress?: (progress: PandocDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const { buffer, fromCache } = await obtainWasmBinary(onProgress, signal);
  onProgress?.({
    phase: "ready",
    loadedBytes: buffer.byteLength,
    totalBytes: buffer.byteLength,
    percent: 100,
    fromCache,
  });
}

function sendWorkerRequest(
  w: Worker,
  request: PandocWorkerRequest,
  transfer?: Transferable[],
): Promise<PandocWorkerResponse> {
  return new Promise((resolve, reject) => {
    pendingCalls.set(request.id, { resolve, reject });
    if (transfer && transfer.length > 0) {
      w.postMessage(request, transfer);
    } else {
      w.postMessage(request);
    }
  });
}

function createWorkerInstance(): Worker {
  const w = new Worker(new URL("./pandoc.worker.ts", import.meta.url), {
    type: "module",
  });
  w.onmessage = (event: MessageEvent<PandocWorkerResponse>) => {
    const res = event.data;
    const pending = pendingCalls.get(res.id);
    if (pending) {
      pendingCalls.delete(res.id);
      pending.resolve(res);
    }
  };
  w.onerror = (event) => {
    const err = new Error(event.message || "Pandoc worker crashed.");
    for (const [, call] of pendingCalls) {
      call.reject(err);
    }
    pendingCalls.clear();
    worker = null;
    engineInfo = null;
    loadingPromise = null;
  };
  return w;
}

/**
 * Download (or load from cache) pandoc.wasm and initialize the Pandoc WASM worker.
 */
export async function loadPandoc(
  onProgress?: (progress: PandocDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<PandocEngineInfo> {
  if (worker && engineInfo) {
    onProgress?.({
      phase: "ready",
      loadedBytes: PANDOC_WASM_ESTIMATED_BYTES,
      totalBytes: PANDOC_WASM_ESTIMATED_BYTES,
      percent: 100,
      fromCache: true,
    });
    return engineInfo;
  }

  if (loadingPromise) {
    return loadingPromise;
  }

  loadingPromise = (async () => {
    try {
      const { buffer, fromCache } = await obtainWasmBinary(onProgress, signal);
      if (signal?.aborted) {
        throw new DOMException("Download aborted", "AbortError");
      }

      const size = buffer.byteLength;
      onProgress?.({
        phase: "initializing",
        loadedBytes: size,
        totalBytes: size,
        percent: 100,
        fromCache,
      });

      const w = createWorkerInstance();
      worker = w;

      const id = nextRequestId++;
      const res = await sendWorkerRequest(
        w,
        { type: "init", id, wasmBuffer: buffer },
        [buffer],
      );

      if (res.type !== "init-result" || !res.ok) {
        terminatePandoc();
        throw new Error(res.type === "init-result" ? res.error : "Unexpected worker response");
      }

      engineInfo = {
        version: res.version,
        inputFormats: res.inputFormats,
        outputFormats: res.outputFormats,
      };

      onProgress?.({
        phase: "ready",
        loadedBytes: size,
        totalBytes: size,
        percent: 100,
        fromCache,
      });

      return engineInfo;
    } catch (err) {
      loadingPromise = null;
      throw err;
    }
  })();

  return loadingPromise;
}

/**
 * Run a document conversion in the Pandoc WASM worker.
 */
export async function convertWithPandoc(
  req: PandocConvertRequest,
): Promise<PandocConvertOutput> {
  if (!worker || !engineInfo) {
    await loadPandoc();
  }
  if (!worker) {
    throw new Error("Pandoc worker failed to initialize.");
  }

  const workerFiles: WorkerInputFile[] = [];
  const transferables: Transferable[] = [];

  if (req.files) {
    for (const f of req.files) {
      if (typeof f.data === "string") {
        workerFiles.push({ name: f.name, data: f.data, mime: f.mime });
      } else if (f.data instanceof ArrayBuffer) {
        const copy = f.data.slice(0);
        workerFiles.push({ name: f.name, data: copy, mime: f.mime });
        transferables.push(copy);
      } else {
        const buf = await f.data.arrayBuffer();
        workerFiles.push({
          name: f.name,
          data: buf,
          mime: f.mime || f.data.type || "application/octet-stream",
        });
        transferables.push(buf);
      }
    }
  }

  const id = nextRequestId++;
  const res = await sendWorkerRequest(
    worker,
    {
      type: "convert",
      id,
      options: req.options,
      stdin: req.stdin,
      files: workerFiles,
      outputMime: req.outputMime,
    },
    transferables,
  );

  if (res.type !== "convert-result") {
    throw new Error("Unexpected response from Pandoc worker.");
  }
  if (!res.ok) {
    throw new Error(res.error);
  }

  const outputBlob = res.outputFile
    ? new Blob([res.outputFile.data], { type: res.outputFile.mime })
    : null;

  const mediaFiles: PandocExtractedMedia[] = res.mediaFiles.map((m) => {
    const blob = new Blob([m.data], { type: m.mime });
    return {
      name: m.name,
      blob,
      mime: m.mime,
      size: blob.size,
    };
  });

  return {
    stdout: res.stdout,
    stderr: res.stderr,
    warnings: res.warnings,
    outputBlob,
    outputFilename: res.outputFile?.name ?? null,
    mediaFiles,
  };
}
