import { Buffer } from "./buffer-polyfill";
import { Reader, type Response as MmdbResponse } from "mmdb-lib";

export type DbKind = "country" | "asn";

export interface CountryRecord {
  continent_code?: string;
  country_code?: string;
  country_name?: string;
}

export interface AsnRecord {
  asn?: number;
  country_code?: string;
  name?: string;
  org?: string;
  domain?: string;
}

export interface DbSpec {
  id: DbKind;
  fileName: string;
  url: string;
  estimatedBytes: number;
}

export const IP_DB_CACHE_NAME = "pwautil-ip-databases-v1";
const DB_META_STORAGE_KEY = "pwautil:ip-lookup:db-meta:v1";

export const DB_SPECS: Record<DbKind, DbSpec> = {
  country: {
    id: "country",
    fileName: "ip-to-country.mmdb",
    url: "https://media.githubusercontent.com/media/iplocate/ip-address-databases/main/ip-to-country/ip-to-country.mmdb",
    estimatedBytes: 15_904_232,
  },
  asn: {
    id: "asn",
    fileName: "ip-to-asn.mmdb",
    url: "https://media.githubusercontent.com/media/iplocate/ip-address-databases/main/ip-to-asn/ip-to-asn.mmdb",
    estimatedBytes: 80_924_261,
  },
};

export interface DbMetaInfo {
  cachedAt: number;
  sizeBytes: number;
  buildEpoch?: number;
  databaseType?: string;
  ipVersion?: number;
  nodeCount?: number;
}

export interface DownloadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface DbLookupSlice<T> {
  data: T | null;
  prefixLength: number;
}

export interface IpDbLookupResult {
  country?: DbLookupSlice<CountryRecord>;
  asn?: DbLookupSlice<AsnRecord>;
}

const readerCache: Partial<Record<DbKind, Reader<MmdbResponse>>> = {};

function getCacheKeyUrl(kind: DbKind): string {
  return `https://pwautil.cache/ip-databases/${DB_SPECS[kind].fileName}`;
}

export function isCacheStorageSupported(): boolean {
  return typeof caches !== "undefined";
}

export function readDbMetaMap(): Partial<Record<DbKind, DbMetaInfo>> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(DB_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Partial<Record<DbKind, DbMetaInfo>>;
  } catch {
    return {};
  }
}

function writeDbMetaMap(map: Partial<Record<DbKind, DbMetaInfo>>) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(DB_META_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export async function inspectCachedDatabases(): Promise<Partial<Record<DbKind, DbMetaInfo>>> {
  const metaMap = readDbMetaMap();
  if (!isCacheStorageSupported()) return {};

  try {
    const cache = await caches.open(IP_DB_CACHE_NAME);
    const result: Partial<Record<DbKind, DbMetaInfo>> = {};
    let metaDirty = false;

    for (const kind of ["country", "asn"] as const) {
      const match = await cache.match(getCacheKeyUrl(kind));
      if (match) {
        const existing = metaMap[kind];
        if (existing && existing.sizeBytes > 0) {
          result[kind] = existing;
        } else {
          const headerLen = Number(match.headers.get("Content-Length") || 0);
          const sizeBytes = headerLen > 0 ? headerLen : (await match.clone().blob()).size;
          const info: DbMetaInfo = {
            cachedAt: Date.now(),
            sizeBytes,
          };
          result[kind] = info;
          metaMap[kind] = info;
          metaDirty = true;
        }
      } else if (metaMap[kind]) {
        delete metaMap[kind];
        metaDirty = true;
      }
    }

    if (metaDirty) {
      writeDbMetaMap(metaMap);
    }
    return result;
  } catch {
    return metaMap;
  }
}

export async function downloadAndCacheDatabase(
  kind: DbKind,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: DownloadProgress) => void;
  },
): Promise<DbMetaInfo> {
  if (!isCacheStorageSupported()) {
    throw new Error("Cache Storage is not supported in this browser.");
  }

  const spec = DB_SPECS[kind];
  const res = await fetch(spec.url, {
    method: "GET",
    cache: "no-store",
    signal: options?.signal,
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText || ""}`.trim());
  }

  const contentLength = Number(res.headers.get("Content-Length") || 0);
  const totalBytes = contentLength > 0 ? contentLength : spec.estimatedBytes;

  let bytes: Uint8Array;
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loadedBytes += value.byteLength;
        options?.onProgress?.({
          loadedBytes,
          totalBytes: Math.max(totalBytes, loadedBytes),
          percent: Math.min(99, Math.round((loadedBytes / Math.max(totalBytes, loadedBytes)) * 100)),
        });
      }
    }

    bytes = new Uint8Array(loadedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    const buf = await res.arrayBuffer();
    bytes = new Uint8Array(buf);
  }

  if (bytes.byteLength < 1024) {
    throw new Error("Downloaded file is too small to be a valid MMDB database.");
  }

  // Validate MMDB structure before caching
  const mmdbReader = new Reader<MmdbResponse>(Buffer.from(bytes));
  const meta = mmdbReader.metadata;

  const cache = await caches.open(IP_DB_CACHE_NAME);
  const responseToCache = new Response(bytes.buffer as ArrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
    },
  });
  await cache.put(getCacheKeyUrl(kind), responseToCache);

  readerCache[kind] = mmdbReader;

  const info: DbMetaInfo = {
    cachedAt: Date.now(),
    sizeBytes: bytes.byteLength,
    buildEpoch: meta.buildEpoch ? meta.buildEpoch.getTime() : undefined,
    databaseType: meta.databaseType,
    ipVersion: meta.ipVersion,
    nodeCount: meta.nodeCount,
  };

  const metaMap = readDbMetaMap();
  metaMap[kind] = info;
  writeDbMetaMap(metaMap);

  options?.onProgress?.({
    loadedBytes: bytes.byteLength,
    totalBytes: bytes.byteLength,
    percent: 100,
  });

  return info;
}

export async function deleteCachedDatabase(kind: DbKind): Promise<void> {
  delete readerCache[kind];
  const metaMap = readDbMetaMap();
  delete metaMap[kind];
  writeDbMetaMap(metaMap);

  if (!isCacheStorageSupported()) return;
  try {
    const cache = await caches.open(IP_DB_CACHE_NAME);
    await cache.delete(getCacheKeyUrl(kind));
  } catch {
    // ignore
  }
}

async function getOrLoadReader(kind: DbKind): Promise<Reader<MmdbResponse> | null> {
  const cachedReader = readerCache[kind];
  if (cachedReader) return cachedReader;

  if (!isCacheStorageSupported()) return null;
  const cache = await caches.open(IP_DB_CACHE_NAME);
  const match = await cache.match(getCacheKeyUrl(kind));
  if (!match) return null;

  const buf = await match.arrayBuffer();
  const reader = new Reader<MmdbResponse>(Buffer.from(buf));
  readerCache[kind] = reader;

  // Backfill metadata if missing
  const metaMap = readDbMetaMap();
  if (!metaMap[kind]?.buildEpoch && reader.metadata) {
    metaMap[kind] = {
      cachedAt: metaMap[kind]?.cachedAt ?? Date.now(),
      sizeBytes: buf.byteLength,
      buildEpoch: reader.metadata.buildEpoch ? reader.metadata.buildEpoch.getTime() : undefined,
      databaseType: reader.metadata.databaseType,
      ipVersion: reader.metadata.ipVersion,
      nodeCount: reader.metadata.nodeCount,
    };
    writeDbMetaMap(metaMap);
  }

  return reader;
}

export async function lookupIpInDbs(
  ip: string,
  options: { useCountry: boolean; useAsn: boolean },
): Promise<IpDbLookupResult> {
  const result: IpDbLookupResult = {};

  if (options.useCountry) {
    const reader = await getOrLoadReader("country");
    if (reader) {
      const [data, prefixLength] = reader.getWithPrefixLength(ip);
      result.country = {
        data: (data as CountryRecord | null) ?? null,
        prefixLength,
      };
    }
  }

  if (options.useAsn) {
    const reader = await getOrLoadReader("asn");
    if (reader) {
      const [data, prefixLength] = reader.getWithPrefixLength(ip);
      result.asn = {
        data: (data as AsnRecord | null) ?? null,
        prefixLength,
      };
    }
  }

  return result;
}
