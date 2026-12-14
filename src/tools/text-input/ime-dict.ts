// On-demand Chinese (Rime 雾凇拼音 rime-ice) & Japanese (SKK-JISYO.L) IME dictionary downloader
// with Cache API persistence for offline PWA reuse.

const DICT_CACHE_NAME = "pwautil-ime-dict-v2";
const LEGACY_CACHE_NAME = "pwautil-ime-dict-v1";

export type DictLang = "zh" | "ja";

export interface DictDownloadProgress {
  lang: DictLang;
  phase: "checking" | "downloading" | "parsing" | "ready";
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  fromCache: boolean;
}

export interface DictCacheStatus {
  supported: boolean;
  zhCached: boolean;
  zhBytes: number;
  jaCached: boolean;
  jaBytes: number;
}

export interface LoadedZhDict {
  chars: Map<string, string>;
  phrases: Map<string, string[]>;
  initials: Map<string, string[]>;
  wordCount: number;
  sourceName: string;
}

export interface LoadedJaDict {
  okuriNasi: Map<string, string[]>;
  okuriAri: Map<string, string[]>;
  wordCount: number;
  sourceName: string;
}

interface RemoteAsset {
  cacheKey: string;
  urls: string[];
  estimatedBytes: number;
}

// Rime 雾凇拼音 (iDvel/rime-ice): 8,105 《通用规范汉字表》 + 30万+ 高频现代汉语基础词库
const ZH_RIME_8105_ASSET: RemoteAsset = {
  cacheKey: "https://pwautil.cache/ime-dict/v2/rime-ice-8105.dict.yaml",
  urls: [
    "https://cdn.jsdelivr.net/gh/iDvel/rime-ice@main/cn_dicts/8105.dict.yaml",
    "https://fastly.jsdelivr.net/gh/iDvel/rime-ice@main/cn_dicts/8105.dict.yaml",
    "https://raw.githubusercontent.com/iDvel/rime-ice/main/cn_dicts/8105.dict.yaml",
  ],
  estimatedBytes: 240_000,
};

const ZH_RIME_BASE_ASSET: RemoteAsset = {
  cacheKey: "https://pwautil.cache/ime-dict/v2/rime-ice-base.dict.yaml",
  urls: [
    "https://cdn.jsdelivr.net/gh/iDvel/rime-ice@main/cn_dicts/base.dict.yaml",
    "https://fastly.jsdelivr.net/gh/iDvel/rime-ice@main/cn_dicts/base.dict.yaml",
    "https://raw.githubusercontent.com/iDvel/rime-ice/main/cn_dicts/base.dict.yaml",
  ],
  estimatedBytes: 7_800_000,
};

// SKK-JISYO.L (~150,000 entries, standard large Japanese IME dictionary)
const JA_SKK_L_ASSET: RemoteAsset = {
  cacheKey: "https://pwautil.cache/ime-dict/v2/ja-skk-jisyo-l.txt",
  urls: [
    "https://cdn.jsdelivr.net/gh/skk-dev/dict@master/SKK-JISYO.L",
    "https://fastly.jsdelivr.net/gh/skk-dev/dict@master/SKK-JISYO.L",
    "https://raw.githubusercontent.com/skk-dev/dict/master/SKK-JISYO.L",
  ],
  estimatedBytes: 4_700_000,
};

export const ZH_DICT_ESTIMATED_BYTES = ZH_RIME_8105_ASSET.estimatedBytes + ZH_RIME_BASE_ASSET.estimatedBytes;
export const JA_DICT_ESTIMATED_BYTES = JA_SKK_L_ASSET.estimatedBytes;

let zhDictMemory: LoadedZhDict | null = null;
let jaDictMemory: LoadedJaDict | null = null;
let zhLoadPromise: Promise<LoadedZhDict> | null = null;
let jaLoadPromise: Promise<LoadedJaDict> | null = null;

export function getLoadedZhDict(): LoadedZhDict | null {
  return zhDictMemory;
}

export function getLoadedJaDict(): LoadedJaDict | null {
  return jaDictMemory;
}

function isCacheSupported(): boolean {
  return typeof caches !== "undefined";
}

async function openDictCache(): Promise<Cache | null> {
  if (!isCacheSupported()) return null;
  try {
    // Clean up legacy v1 cache silently if present
    caches.delete(LEGACY_CACHE_NAME).catch(() => undefined);
    return await caches.open(DICT_CACHE_NAME);
  } catch {
    return null;
  }
}

async function getCachedSize(cache: Cache, key: string): Promise<number> {
  const res = await cache.match(key);
  if (!res) return 0;
  const headerLen = Number(res.headers.get("Content-Length") || 0);
  if (headerLen > 0) return headerLen;
  const buf = await res.clone().arrayBuffer();
  return buf.byteLength;
}

export async function checkDictCacheStatus(): Promise<DictCacheStatus> {
  if (!isCacheSupported()) {
    return { supported: false, zhCached: false, zhBytes: 0, jaCached: false, jaBytes: 0 };
  }
  const cache = await openDictCache();
  if (!cache) {
    return { supported: false, zhCached: false, zhBytes: 0, jaCached: false, jaBytes: 0 };
  }
  try {
    const [zh8105Len, zhBaseLen, jaLen] = await Promise.all([
      getCachedSize(cache, ZH_RIME_8105_ASSET.cacheKey),
      getCachedSize(cache, ZH_RIME_BASE_ASSET.cacheKey),
      getCachedSize(cache, JA_SKK_L_ASSET.cacheKey),
    ]);
    return {
      supported: true,
      zhCached: zh8105Len > 0 && zhBaseLen > 0,
      zhBytes: zh8105Len + zhBaseLen,
      jaCached: jaLen > 0,
      jaBytes: jaLen,
    };
  } catch {
    return { supported: true, zhCached: false, zhBytes: 0, jaCached: false, jaBytes: 0 };
  }
}

export async function clearDictCache(lang?: DictLang): Promise<void> {
  if (!lang || lang === "zh") {
    zhDictMemory = null;
    zhLoadPromise = null;
  }
  if (!lang || lang === "ja") {
    jaDictMemory = null;
    jaLoadPromise = null;
  }
  const cache = await openDictCache();
  if (!cache) return;
  try {
    if (!lang) {
      await caches.delete(DICT_CACHE_NAME);
    } else if (lang === "zh") {
      await Promise.all([
        cache.delete(ZH_RIME_8105_ASSET.cacheKey),
        cache.delete(ZH_RIME_BASE_ASSET.cacheKey),
      ]);
    } else if (lang === "ja") {
      await cache.delete(JA_SKK_L_ASSET.cacheKey);
    }
  } catch {
    // Ignore cache deletion errors
  }
}

async function fetchAssetBuffer(
  asset: RemoteAsset,
  onChunk: (loaded: number, total: number, fromCache: boolean) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const cache = await openDictCache();
  if (cache) {
    try {
      const cached = await cache.match(asset.cacheKey);
      if (cached) {
        const buf = await cached.arrayBuffer();
        onChunk(buf.byteLength, buf.byteLength, true);
        return buf;
      }
    } catch {
      // Fall through to network fetch
    }
  }

  let lastError: unknown = null;
  for (const url of asset.urls) {
    if (signal?.aborted) {
      throw new DOMException("Download aborted", "AbortError");
    }
    try {
      const response = await fetch(url, { mode: "cors", signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
      }
      const headerTotal = Number(response.headers.get("Content-Length") || 0);
      const total = headerTotal > 0 ? headerTotal : asset.estimatedBytes;

      if (!response.body) {
        const buf = await response.arrayBuffer();
        onChunk(buf.byteLength, Math.max(total, buf.byteLength), false);
        await saveToCache(cache, asset.cacheKey, buf);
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
          onChunk(loaded, Math.max(total, loaded), false);
        }
      }

      const merged = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const buf = merged.buffer;
      await saveToCache(cache, asset.cacheKey, buf);
      return buf;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      lastError = err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Failed to download dictionary asset");
}

export async function prefetchZhDictionary(
  onProgress?: (p: DictDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const estTotal = ZH_DICT_ESTIMATED_BYTES;
  onProgress?.({ lang: "zh", phase: "checking", loadedBytes: 0, totalBytes: estTotal, percent: 0, fromCache: false });

  let charsLoaded = 0;
  let baseLoaded = 0;
  let charsTotal = ZH_RIME_8105_ASSET.estimatedBytes;
  let baseTotal = ZH_RIME_BASE_ASSET.estimatedBytes;
  let allCached = true;

  const emit = () => {
    const loaded = charsLoaded + baseLoaded;
    const total = Math.max(charsTotal + baseTotal, loaded, 1);
    onProgress?.({
      lang: "zh",
      phase: "downloading",
      loadedBytes: loaded,
      totalBytes: total,
      percent: Math.min(99, Math.round((loaded / total) * 100)),
      fromCache: allCached,
    });
  };

  const [charsBuf, baseBuf] = await Promise.all([
    fetchAssetBuffer(
      ZH_RIME_8105_ASSET,
      (l, t, fromCache) => {
        charsLoaded = l;
        charsTotal = t;
        if (!fromCache) allCached = false;
        emit();
      },
      signal,
    ),
    fetchAssetBuffer(
      ZH_RIME_BASE_ASSET,
      (l, t, fromCache) => {
        baseLoaded = l;
        baseTotal = t;
        if (!fromCache) allCached = false;
        emit();
      },
      signal,
    ),
  ]);

  const totalBytes = charsBuf.byteLength + baseBuf.byteLength;
  onProgress?.({
    lang: "zh",
    phase: "ready",
    loadedBytes: totalBytes,
    totalBytes,
    percent: 100,
    fromCache: allCached,
  });
}

export async function prefetchJaDictionary(
  onProgress?: (p: DictDownloadProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  onProgress?.({
    lang: "ja",
    phase: "checking",
    loadedBytes: 0,
    totalBytes: JA_DICT_ESTIMATED_BYTES,
    percent: 0,
    fromCache: false,
  });

  let fromCache = true;
  const buf = await fetchAssetBuffer(
    JA_SKK_L_ASSET,
    (loaded, total, cached) => {
      fromCache = cached;
      onProgress?.({
        lang: "ja",
        phase: "downloading",
        loadedBytes: loaded,
        totalBytes: total,
        percent: Math.min(99, Math.round((loaded / Math.max(total, 1)) * 100)),
        fromCache: cached,
      });
    },
    signal,
  );

  onProgress?.({
    lang: "ja",
    phase: "ready",
    loadedBytes: buf.byteLength,
    totalBytes: buf.byteLength,
    percent: 100,
    fromCache,
  });
}

async function saveToCache(cache: Cache | null, key: string, buffer: ArrayBuffer): Promise<void> {
  if (!cache) return;
  try {
    const res = new Response(buffer, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(buffer.byteLength),
      },
    });
    await cache.put(key, res);
  } catch {
    // Ignore quota / storage errors
  }
}

interface WeightedEntry {
  word: string;
  weight: number;
}

/**
 * Parse Rime `.dict.yaml` files (e.g. `8105.dict.yaml` + `base.dict.yaml` from `iDvel/rime-ice`).
 * Format after `...` header: `word\tpinyin[\tweight]`
 */
export function parseRimeDicts(charsYaml: string, baseYaml: string): LoadedZhDict {
  const charBuckets = new Map<string, WeightedEntry[]>();
  const phraseBuckets = new Map<string, WeightedEntry[]>();
  const initialBuckets = new Map<string, WeightedEntry[]>();
  let wordCount = 0;

  const parseFile = (text: string, isSingleCharFile: boolean) => {
    const lines = text.split(/\r?\n/);
    let inBody = !text.includes("\n...");
    let lineOrder = 0;

    for (const rawLine of lines) {
      if (!inBody) {
        if (rawLine.trim() === "...") {
          inBody = true;
        }
        continue;
      }
      if (!rawLine || rawLine.charCodeAt(0) === 35 /* '#' */) continue;

      const tab1 = rawLine.indexOf("\t");
      if (tab1 <= 0) continue;

      const word = rawLine.slice(0, tab1);
      if (!word || word.length > 10) continue;

      const tab2 = rawLine.indexOf("\t", tab1 + 1);
      const rawPy = (tab2 === -1 ? rawLine.slice(tab1 + 1) : rawLine.slice(tab1 + 1, tab2)).trim();
      if (!rawPy) continue;

      let weight = 0;
      if (tab2 !== -1) {
        const wStr = rawLine.slice(tab2 + 1).trim();
        const parsed = Number.parseInt(wStr, 10);
        if (Number.isFinite(parsed)) weight = parsed;
      } else {
        // Preserve file order as fallback weight when explicit weight is omitted
        weight = Math.max(1, 100_000 - lineOrder);
      }
      lineOrder++;

      const normPy = rawPy.toLowerCase().replace(/ü/g, "v");

      if (isSingleCharFile && word.length === 1) {
        if (!/^[a-z]+$/.test(normPy)) continue;
        let arr = charBuckets.get(normPy);
        if (!arr) {
          arr = [];
          charBuckets.set(normPy, arr);
        }
        arr.push({ word, weight });
        wordCount++;
        continue;
      }

      const syllables = normPy.split(" ").filter(Boolean);
      if (syllables.length === 0) continue;
      const fullKey = syllables.join("");
      if (!/^[a-z]+$/.test(fullKey)) continue;

      if (word.length === 1 && syllables.length === 1) {
        let arr = charBuckets.get(fullKey);
        if (!arr) {
          arr = [];
          charBuckets.set(fullKey, arr);
        }
        arr.push({ word, weight });
        wordCount++;
      } else {
        let arr = phraseBuckets.get(fullKey);
        if (!arr) {
          arr = [];
          phraseBuckets.set(fullKey, arr);
        }
        arr.push({ word, weight });
        wordCount++;

        // Index initials for 2-4 syllable words (keep high-weight words for fast 简拼)
        if (syllables.length >= 2 && syllables.length <= 4 && weight >= 50) {
          let initKey = "";
          for (let i = 0; i < syllables.length; i++) {
            initKey += syllables[i][0];
          }
          let initArr = initialBuckets.get(initKey);
          if (!initArr) {
            initArr = [];
            initialBuckets.set(initKey, initArr);
          }
          if (initArr.length < 48) {
            initArr.push({ word, weight });
          }
        }
      }
    }
  };

  parseFile(charsYaml, true);
  parseFile(baseYaml, false);

  // Sort by descending weight and compact into final Maps
  const chars = new Map<string, string>();
  for (const [py, list] of charBuckets) {
    list.sort((a, b) => b.weight - a.weight);
    const seen = new Set<string>();
    let str = "";
    for (const item of list) {
      if (!seen.has(item.word)) {
        seen.add(item.word);
        str += item.word;
      }
    }
    if (str) chars.set(py, str);
  }

  const phrases = new Map<string, string[]>();
  for (const [py, list] of phraseBuckets) {
    list.sort((a, b) => b.weight - a.weight);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of list) {
      if (!seen.has(item.word)) {
        seen.add(item.word);
        out.push(item.word);
        if (out.length >= 27) break;
      }
    }
    if (out.length > 0) phrases.set(py, out);
  }

  const initials = new Map<string, string[]>();
  for (const [initKey, list] of initialBuckets) {
    list.sort((a, b) => b.weight - a.weight);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of list) {
      if (!seen.has(item.word)) {
        seen.add(item.word);
        out.push(item.word);
        if (out.length >= 12) break;
      }
    }
    if (out.length > 0) initials.set(initKey, out);
  }

  return {
    chars,
    phrases,
    initials,
    wordCount,
    sourceName: "Rime 雾凇拼音 (rime-ice)",
  };
}

export async function loadZhDictionary(
  onProgress?: (p: DictDownloadProgress) => void
): Promise<LoadedZhDict> {
  if (zhDictMemory) {
    onProgress?.({ lang: "zh", phase: "ready", loadedBytes: 1, totalBytes: 1, percent: 100, fromCache: true });
    return zhDictMemory;
  }
  if (zhLoadPromise) return zhLoadPromise;

  zhLoadPromise = (async () => {
    const estTotal = ZH_RIME_8105_ASSET.estimatedBytes + ZH_RIME_BASE_ASSET.estimatedBytes;
    onProgress?.({ lang: "zh", phase: "checking", loadedBytes: 0, totalBytes: estTotal, percent: 0, fromCache: false });

    let charsLoaded = 0;
    let baseLoaded = 0;
    let charsTotal = ZH_RIME_8105_ASSET.estimatedBytes;
    let baseTotal = ZH_RIME_BASE_ASSET.estimatedBytes;
    let allCached = true;

    const emit = () => {
      const loaded = charsLoaded + baseLoaded;
      const total = Math.max(charsTotal + baseTotal, loaded, 1);
      onProgress?.({
        lang: "zh",
        phase: "downloading",
        loadedBytes: loaded,
        totalBytes: total,
        percent: Math.min(99, Math.round((loaded / total) * 100)),
        fromCache: allCached,
      });
    };

    const [charsBuf, baseBuf] = await Promise.all([
      fetchAssetBuffer(ZH_RIME_8105_ASSET, (l, t, fromCache) => {
        charsLoaded = l;
        charsTotal = t;
        if (!fromCache) allCached = false;
        emit();
      }),
      fetchAssetBuffer(ZH_RIME_BASE_ASSET, (l, t, fromCache) => {
        baseLoaded = l;
        baseTotal = t;
        if (!fromCache) allCached = false;
        emit();
      }),
    ]);

    onProgress?.({
      lang: "zh",
      phase: "parsing",
      loadedBytes: charsLoaded + baseLoaded,
      totalBytes: charsLoaded + baseLoaded,
      percent: 99,
      fromCache: allCached,
    });

    // Yield one frame so UI renders "parsing" state cleanly before indexing ~300k entries
    await new Promise((r) => setTimeout(r, 16));

    const decoder = new TextDecoder("utf-8");
    const loaded = parseRimeDicts(decoder.decode(charsBuf), decoder.decode(baseBuf));
    zhDictMemory = loaded;

    onProgress?.({
      lang: "zh",
      phase: "ready",
      loadedBytes: charsLoaded + baseLoaded,
      totalBytes: charsLoaded + baseLoaded,
      percent: 100,
      fromCache: allCached,
    });

    return loaded;
  })();

  try {
    return await zhLoadPromise;
  } catch (err) {
    zhLoadPromise = null;
    throw err;
  }
}

export function parseSkkJisyo(text: string): LoadedJaDict {
  const okuriNasi = new Map<string, string[]>();
  const okuriAri = new Map<string, string[]>();
  let wordCount = 0;
  let section: "ari" | "nasi" = "nasi";

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    if (!rawLine) continue;
    if (rawLine.charCodeAt(0) === 59 /* ';' */) {
      if (rawLine.includes("okuri-ari")) section = "ari";
      else if (rawLine.includes("okuri-nasi")) section = "nasi";
      continue;
    }

    const spaceIdx = rawLine.indexOf(" ");
    if (spaceIdx <= 0) continue;
    const key = rawLine.slice(0, spaceIdx);
    const body = rawLine.slice(spaceIdx + 1).trim();
    if (!body.startsWith("/")) continue;

    const rawCands = body.split("/").filter(Boolean);
    const cands: string[] = [];
    for (const rawCand of rawCands) {
      // Strip SKK annotation after ';' and skip Lisp expressions like (concat ...)
      const semiIdx = rawCand.indexOf(";");
      const clean = (semiIdx >= 0 ? rawCand.slice(0, semiIdx) : rawCand).trim();
      if (!clean || clean.startsWith("(")) continue;
      if (!cands.includes(clean)) {
        cands.push(clean);
      }
    }
    if (cands.length === 0) continue;

    const targetMap = section === "ari" ? okuriAri : okuriNasi;
    const existing = targetMap.get(key);
    if (existing) {
      for (const c of cands) {
        if (!existing.includes(c)) existing.push(c);
      }
    } else {
      targetMap.set(key, cands);
      wordCount++;
    }
  }

  return {
    okuriNasi,
    okuriAri,
    wordCount,
    sourceName: "SKK-JISYO.L",
  };
}

export async function loadJaDictionary(
  onProgress?: (p: DictDownloadProgress) => void
): Promise<LoadedJaDict> {
  if (jaDictMemory) {
    onProgress?.({ lang: "ja", phase: "ready", loadedBytes: 1, totalBytes: 1, percent: 100, fromCache: true });
    return jaDictMemory;
  }
  if (jaLoadPromise) return jaLoadPromise;

  jaLoadPromise = (async () => {
    onProgress?.({
      lang: "ja",
      phase: "checking",
      loadedBytes: 0,
      totalBytes: JA_SKK_L_ASSET.estimatedBytes,
      percent: 0,
      fromCache: false,
    });

    let fromCache = true;
    let lastLoaded = 0;
    const buf = await fetchAssetBuffer(JA_SKK_L_ASSET, (loaded, total, cached) => {
      fromCache = cached;
      lastLoaded = loaded;
      onProgress?.({
        lang: "ja",
        phase: "downloading",
        loadedBytes: loaded,
        totalBytes: total,
        percent: Math.min(99, Math.round((loaded / Math.max(total, 1)) * 100)),
        fromCache: cached,
      });
    });

    onProgress?.({
      lang: "ja",
      phase: "parsing",
      loadedBytes: lastLoaded,
      totalBytes: lastLoaded,
      percent: 99,
      fromCache,
    });

    await new Promise((r) => setTimeout(r, 16));

    // SKK-JISYO.L is encoded in EUC-JP; decode with native TextDecoder("euc-jp")
    let decoded = "";
    try {
      decoded = new TextDecoder("euc-jp").decode(buf);
    } catch {
      decoded = new TextDecoder("utf-8").decode(buf);
    }

    const loaded = parseSkkJisyo(decoded);
    jaDictMemory = loaded;

    onProgress?.({
      lang: "ja",
      phase: "ready",
      loadedBytes: lastLoaded,
      totalBytes: lastLoaded,
      percent: 100,
      fromCache,
    });

    return loaded;
  })();

  try {
    return await jaLoadPromise;
  } catch (err) {
    jaLoadPromise = null;
    throw err;
  }
}

/** Auto-load already-cached dictionaries silently without hitting the network. */
export async function hydrateCachedDictionaries(): Promise<void> {
  const status = await checkDictCacheStatus();
  const tasks: Promise<unknown>[] = [];
  if (status.zhCached && !zhDictMemory) {
    tasks.push(loadZhDictionary().catch(() => undefined));
  }
  if (status.jaCached && !jaDictMemory) {
    tasks.push(loadJaDictionary().catch(() => undefined));
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}
