// On-demand Kuromoji IPADIC dictionary downloader with Cache API persistence
// for offline PWA reuse. Downloads the 12 standard kuromoji@0.1.2 `.dat.gz`
// files from CDN mirrors on demand and decompresses them in-browser.

export const KUROMOJI_DICT_CACHE_NAME = "pwautil-kuromoji-dict-v1";
const KUROMOJI_VERSION = "0.1.2";

export type KuromojiDictFileName =
  | "base.dat.gz"
  | "check.dat.gz"
  | "tid.dat.gz"
  | "tid_pos.dat.gz"
  | "tid_map.dat.gz"
  | "cc.dat.gz"
  | "unk.dat.gz"
  | "unk_pos.dat.gz"
  | "unk_map.dat.gz"
  | "unk_char.dat.gz"
  | "unk_compat.dat.gz"
  | "unk_invoke.dat.gz";

export interface KuromojiDictFileSpec {
  name: KuromojiDictFileName;
  cacheKey: string;
  urls: string[];
  estimatedBytes: number;
}

function makeSpec(name: KuromojiDictFileName, estimatedBytes: number): KuromojiDictFileSpec {
  return {
    name,
    cacheKey: `https://pwautil.cache/kuromoji-dict/${KUROMOJI_VERSION}/${name}`,
    urls: [
      `https://cdn.jsdelivr.net/npm/kuromoji@${KUROMOJI_VERSION}/dict/${name}`,
      `https://fastly.jsdelivr.net/npm/kuromoji@${KUROMOJI_VERSION}/dict/${name}`,
      `https://unpkg.com/kuromoji@${KUROMOJI_VERSION}/dict/${name}`,
      `https://raw.githubusercontent.com/takuyaa/kuromoji.js/master/dict/${name}`,
    ],
    estimatedBytes,
  };
}

export const KUROMOJI_DICT_FILES: KuromojiDictFileSpec[] = [
  makeSpec("base.dat.gz", 3_956_825),
  makeSpec("check.dat.gz", 3_111_633),
  makeSpec("tid.dat.gz", 1_605_820),
  makeSpec("tid_pos.dat.gz", 5_916_009),
  makeSpec("tid_map.dat.gz", 1_485_576),
  makeSpec("cc.dat.gz", 1_692_067),
  makeSpec("unk.dat.gz", 10_512),
  makeSpec("unk_pos.dat.gz", 10_540),
  makeSpec("unk_map.dat.gz", 1_190),
  makeSpec("unk_char.dat.gz", 306),
  makeSpec("unk_compat.dat.gz", 338),
  makeSpec("unk_invoke.dat.gz", 1_140),
];

export const KUROMOJI_DICT_ESTIMATED_BYTES = KUROMOJI_DICT_FILES.reduce(
  (sum, file) => sum + file.estimatedBytes,
  0,
);

export interface KuromojiDictProgress {
  phase: "checking" | "downloading" | "initializing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  currentFile?: string;
  fromCache: boolean;
}

export interface KuromojiDictStatus {
  supported: boolean;
  cached: boolean;
  cachedFiles: number;
  totalFiles: number;
  sizeBytes: number;
}

function isCacheSupported(): boolean {
  return typeof caches !== "undefined";
}

async function openDictCache(): Promise<Cache | null> {
  if (!isCacheSupported()) return null;
  try {
    return await caches.open(KUROMOJI_DICT_CACHE_NAME);
  } catch {
    return null;
  }
}

async function getCachedSize(cache: Cache, key: string): Promise<number | null> {
  try {
    const res = await cache.match(key);
    if (!res) return null;
    const headerLen = Number(res.headers.get("Content-Length") || 0);
    if (headerLen > 0) return headerLen;
    const buf = await res.clone().arrayBuffer();
    return buf.byteLength;
  } catch {
    return null;
  }
}

export async function checkKuromojiDictStatus(): Promise<KuromojiDictStatus> {
  const totalFiles = KUROMOJI_DICT_FILES.length;
  if (!isCacheSupported()) {
    return { supported: false, cached: false, cachedFiles: 0, totalFiles, sizeBytes: 0 };
  }
  const cache = await openDictCache();
  if (!cache) {
    return { supported: false, cached: false, cachedFiles: 0, totalFiles, sizeBytes: 0 };
  }

  try {
    const sizes = await Promise.all(
      KUROMOJI_DICT_FILES.map((file) => getCachedSize(cache, file.cacheKey)),
    );
    let cachedFiles = 0;
    let sizeBytes = 0;
    for (const s of sizes) {
      if (s !== null && s > 0) {
        cachedFiles++;
        sizeBytes += s;
      }
    }
    return {
      supported: true,
      cached: cachedFiles === totalFiles,
      cachedFiles,
      totalFiles,
      sizeBytes,
    };
  } catch {
    return { supported: true, cached: false, cachedFiles: 0, totalFiles, sizeBytes: 0 };
  }
}

export async function clearKuromojiDictCache(): Promise<void> {
  if (!isCacheSupported()) return;
  try {
    await caches.delete(KUROMOJI_DICT_CACHE_NAME);
  } catch {
    // Ignore cache deletion errors
  }
}

async function fetchSingleFile(
  spec: KuromojiDictFileSpec,
  cache: Cache | null,
  onChunk: (loaded: number, total: number, fromCache: boolean) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  if (signal?.aborted) {
    throw new DOMException("Download aborted", "AbortError");
  }

  if (cache) {
    try {
      const cached = await cache.match(spec.cacheKey);
      if (cached) {
        const buf = await cached.arrayBuffer();
        if (buf.byteLength > 0) {
          onChunk(buf.byteLength, buf.byteLength, true);
          return buf;
        }
      }
    } catch {
      // Fall through to network fetch
    }
  }

  let lastError: unknown = null;

  for (const url of spec.urls) {
    if (signal?.aborted) {
      throw new DOMException("Download aborted", "AbortError");
    }

    try {
      const response = await fetch(url, { mode: "cors", signal });
      if (!response.ok) {
        lastError = new Error(`HTTP ${response.status} (${spec.name})`);
        continue;
      }

      const headerTotal = Number(response.headers.get("Content-Length") || 0) || spec.estimatedBytes;
      let buffer: ArrayBuffer;

      if (!response.body) {
        buffer = await response.arrayBuffer();
        onChunk(buffer.byteLength, buffer.byteLength, false);
      } else {
        const reader = response.body.getReader();
        const chunks: Uint8Array<ArrayBuffer>[] = [];
        let loaded = 0;

        while (true) {
          if (signal?.aborted) {
            await reader.cancel().catch(() => undefined);
            throw new DOMException("Download aborted", "AbortError");
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            const copy = new Uint8Array(new ArrayBuffer(value.byteLength));
            copy.set(value);
            chunks.push(copy);
            loaded += value.byteLength;
            onChunk(loaded, Math.max(headerTotal, loaded), false);
          }
        }

        const merged = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        buffer = merged.buffer;
        onChunk(buffer.byteLength, buffer.byteLength, false);
      }

      if (buffer.byteLength === 0) {
        lastError = new Error(`Empty response (${spec.name})`);
        continue;
      }

      if (cache) {
        try {
          await cache.put(
            spec.cacheKey,
            new Response(buffer.slice(0), {
              status: 200,
              headers: {
                "Content-Type": "application/gzip",
                "Content-Length": String(buffer.byteLength),
              },
            }),
          );
        } catch {
          // Ignore storage quota errors
        }
      }

      return buffer;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to download ${spec.name} from all CDN mirrors.`);
}

async function gunzipIfNeeded(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(buffer);
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!isGzip) {
    return buffer;
  }

  if (typeof DecompressionStream !== "undefined") {
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).arrayBuffer();
  }

  throw new Error("This browser does not support DecompressionStream('gzip').");
}

async function fetchAllDictFiles(
  onProgress?: (progress: KuromojiDictProgress) => void,
  signal?: AbortSignal,
): Promise<{
  rawBuffers: Record<KuromojiDictFileName, ArrayBuffer>;
  allFromCache: boolean;
}> {
  const cache = await openDictCache();

  onProgress?.({
    phase: "checking",
    loadedBytes: 0,
    totalBytes: KUROMOJI_DICT_ESTIMATED_BYTES,
    percent: 0,
    fromCache: false,
  });

  const fileState = new Map<KuromojiDictFileName, { loaded: number; total: number; fromCache: boolean }>();
  for (const spec of KUROMOJI_DICT_FILES) {
    fileState.set(spec.name, { loaded: 0, total: spec.estimatedBytes, fromCache: true });
  }

  let anyNetwork = false;
  let lastEmitAt = 0;

  const emitProgress = (currentFile: string, force = false) => {
    const now = performance.now();
    if (!force && now - lastEmitAt < 60) return;
    lastEmitAt = now;

    let loadedBytes = 0;
    let totalBytes = 0;
    for (const s of fileState.values()) {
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
      fromCache: !anyNetwork,
    });
  };

  const results = {} as Record<KuromojiDictFileName, ArrayBuffer>;
  const queue = [...KUROMOJI_DICT_FILES];
  const concurrency = 3;

  const workers = Array.from({ length: concurrency }, async () => {
    while (queue.length > 0) {
      if (signal?.aborted) {
        throw new DOMException("Download aborted", "AbortError");
      }
      const spec = queue.shift();
      if (!spec) break;

      const buf = await fetchSingleFile(
        spec,
        cache,
        (loaded, total, fromCache) => {
          if (!fromCache) anyNetwork = true;
          fileState.set(spec.name, { loaded, total, fromCache });
          emitProgress(spec.name, loaded === total);
        },
        signal,
      );
      results[spec.name] = buf;
    }
  });

  await Promise.all(workers);

  return { rawBuffers: results, allFromCache: !anyNetwork };
}

export async function prefetchKuromojiDict(
  onProgress?: (progress: KuromojiDictProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const { rawBuffers, allFromCache } = await fetchAllDictFiles(onProgress, signal);
  const totalBytes = Object.values(rawBuffers).reduce((sum, b) => sum + b.byteLength, 0);
  onProgress?.({
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    fromCache: allFromCache,
  });
}

export async function loadKuromojiDictBuffers(
  onProgress?: (progress: KuromojiDictProgress) => void,
  signal?: AbortSignal,
): Promise<{
  buffers: Record<KuromojiDictFileName, ArrayBuffer>;
  allFromCache: boolean;
}> {
  const { rawBuffers, allFromCache } = await fetchAllDictFiles(onProgress, signal);

  const totalBytes = Object.values(rawBuffers).reduce((sum, b) => sum + b.byteLength, 0);
  onProgress?.({
    phase: "initializing",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 99,
    fromCache: allFromCache,
  });

  const decompressedEntries = await Promise.all(
    KUROMOJI_DICT_FILES.map(async (spec) => {
      if (signal?.aborted) {
        throw new DOMException("Download aborted", "AbortError");
      }
      const raw = rawBuffers[spec.name];
      const unzipped = await gunzipIfNeeded(raw);
      return [spec.name, unzipped] as const;
    }),
  );

  const buffers = Object.fromEntries(decompressedEntries) as Record<KuromojiDictFileName, ArrayBuffer>;
  return { buffers, allFromCache };
}
