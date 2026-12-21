import { WHISPER_MODELS, type WhisperModelId } from "./models";

export const OPFS_CACHE_ROOT = "pwautil-whisper-transformers-cache";
export const LEGACY_CACHE_NAME = "transformers-cache";

interface StoredResponseMetadata {
  url: string;
  fileName: string;
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  sizeBytes?: number;
}

export interface TransformersCustomCache {
  match(request: RequestInfo | URL): Promise<Response | undefined>;
  put(request: RequestInfo | URL, response: Response): Promise<void>;
}

export interface WhisperModelCacheStatus {
  cached: boolean;
  fileCount: number;
  sizeBytes: number;
}

export interface WhisperCacheSummary {
  supported: boolean;
  totalSizeBytes: number;
  models: Record<WhisperModelId, WhisperModelCacheStatus>;
}

function hasOPFS(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.getDirectory === "function"
  );
}

function normalizeRequest(request: RequestInfo | URL): Request {
  if (request instanceof Request) return request;
  return new Request(request);
}

async function createCacheKey(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(digest);
  let output = "";
  for (const byte of bytes) {
    output += byte.toString(16).padStart(2, "0");
  }
  return output;
}

function isModelUrl(url: string, hfId: string): boolean {
  const encoded = hfId.split("/").map(encodeURIComponent).join("/");
  const fullyEncoded = encodeURIComponent(hfId);
  return (
    url.includes(`/${hfId}/`) ||
    url.includes(`/${encoded}/`) ||
    url.includes(`/${fullyEncoded}/`)
  );
}

async function getExistingDirectory(
  parent: FileSystemDirectoryHandle,
  name: string,
): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await parent.getDirectoryHandle(name, { create: false });
  } catch {
    return null;
  }
}

async function removeEntryIfExists(
  parent: FileSystemDirectoryHandle,
  name: string,
  options?: FileSystemRemoveOptions,
): Promise<void> {
  try {
    await parent.removeEntry(name, options);
  } catch {
    // Ignore NotFoundError or already-deleted entries
  }
}

async function readFromOPFS(rootName: string, key: string): Promise<Response | undefined> {
  if (!hasOPFS()) return undefined;
  try {
    const originRoot = await navigator.storage.getDirectory();
    const root = await getExistingDirectory(originRoot, rootName);
    if (!root) return undefined;
    const files = await getExistingDirectory(root, "files");
    const metadata = await getExistingDirectory(root, "metadata");
    if (!files || !metadata) return undefined;

    const metaHandle = await metadata.getFileHandle(`${key}.json`, { create: false });
    const metaText = await (await metaHandle.getFile()).text();
    const meta = JSON.parse(metaText) as StoredResponseMetadata;

    const fileHandle = await files.getFileHandle(meta.fileName, { create: false });
    const file = await fileHandle.getFile();

    const headers = new Headers(meta.headers);
    if (!headers.has("content-length")) {
      headers.set("content-length", String(file.size));
    }
    return new Response(file, {
      status: meta.status || 200,
      statusText: meta.statusText || "OK",
      headers,
    });
  } catch {
    return undefined;
  }
}

async function writeToOPFS(
  rootName: string,
  key: string,
  url: string,
  response: Response,
): Promise<void> {
  if (!hasOPFS() || !response.ok) return;
  try {
    const originRoot = await navigator.storage.getDirectory();
    const root = await originRoot.getDirectoryHandle(rootName, { create: true });
    const files = await root.getDirectoryHandle("files", { create: true });
    const metadata = await root.getDirectoryHandle("metadata", { create: true });

    const fileName = `${key}.bin`;
    const tempFileName = `${key}.tmp`;
    const tempHandle = await files.getFileHandle(tempFileName, { create: true });

    let sizeBytes = 0;
    if (typeof tempHandle.createWritable === "function") {
      const writable = await tempHandle.createWritable();
      try {
        if (response.body) {
          const reader = response.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              sizeBytes += value.byteLength;
              await writable.write(value);
            }
          }
        } else {
          const buf = await response.arrayBuffer();
          sizeBytes = buf.byteLength;
          await writable.write(buf);
        }
        await writable.close();
      } catch (err) {
        try {
          await writable.abort();
        } catch {
          // ignore
        }
        await removeEntryIfExists(files, tempFileName);
        throw err;
      }

      // Move temp to final file
      const tempFile = await tempHandle.getFile();
      const finalHandle = await files.getFileHandle(fileName, { create: true });
      const finalWritable = await finalHandle.createWritable();
      await tempFile.stream().pipeTo(finalWritable);
      await removeEntryIfExists(files, tempFileName);
    } else {
      // Fallback for Safari Worker without createWritable: use createSyncAccessHandle if available
      const anyHandle = tempHandle as unknown as {
        createSyncAccessHandle?: () => Promise<{
          write(buf: ArrayBufferView | ArrayBuffer, opts?: { at?: number }): number;
          flush(): void;
          close(): void;
          truncate(size: number): void;
        }>;
      };
      if (typeof anyHandle.createSyncAccessHandle === "function") {
        const finalHandle = await files.getFileHandle(fileName, { create: true });
        const syncHandle = await (
          finalHandle as unknown as {
            createSyncAccessHandle: () => Promise<{
              write(buf: ArrayBufferView | ArrayBuffer, opts?: { at?: number }): number;
              flush(): void;
              close(): void;
              truncate(size: number): void;
            }>;
          }
        ).createSyncAccessHandle();
        try {
          const buf = new Uint8Array(await response.arrayBuffer());
          syncHandle.truncate(0);
          syncHandle.write(buf, { at: 0 });
          syncHandle.flush();
          sizeBytes = buf.byteLength;
        } finally {
          syncHandle.close();
        }
        await removeEntryIfExists(files, tempFileName);
      } else {
        await removeEntryIfExists(files, tempFileName);
        return;
      }
    }

    const headers: Array<[string, string]> = [];
    response.headers.forEach((value, name) => {
      headers.push([name, value]);
    });

    const meta: StoredResponseMetadata = {
      url,
      fileName,
      status: response.status,
      statusText: response.statusText,
      headers,
      sizeBytes,
    };

    const metaHandle = await metadata.getFileHandle(`${key}.json`, { create: true });
    if (typeof metaHandle.createWritable === "function") {
      const metaWritable = await metaHandle.createWritable();
      await metaWritable.write(JSON.stringify(meta));
      await metaWritable.close();
    } else {
      const syncHandle = await (
        metaHandle as unknown as {
          createSyncAccessHandle: () => Promise<{
            write(buf: ArrayBufferView, opts?: { at?: number }): number;
            flush(): void;
            close(): void;
            truncate(size: number): void;
          }>;
        }
      ).createSyncAccessHandle();
      try {
        const encoded = new TextEncoder().encode(JSON.stringify(meta));
        syncHandle.truncate(0);
        syncHandle.write(encoded, { at: 0 });
        syncHandle.flush();
      } finally {
        syncHandle.close();
      }
    }
  } catch {
    // Best-effort caching: never break inference if quota is full
  }
}

async function readFromLegacyCache(request: Request): Promise<Response | undefined> {
  if (typeof caches === "undefined") return undefined;
  try {
    const cache = await caches.open(LEGACY_CACHE_NAME);
    const res = await cache.match(request);
    return res ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * OPFS-backed cache implementing the subset of the Web Cache API expected by
 * `@huggingface/transformers` (`env.customCache`). Mirrors `browser-whisper`.
 */
export function createWhisperOPFSCache(
  rootName = OPFS_CACHE_ROOT,
): TransformersCustomCache {
  return {
    async match(request: RequestInfo | URL): Promise<Response | undefined> {
      const normalized = normalizeRequest(request);
      const key = await createCacheKey(normalized.url);
      const opfsRes = await readFromOPFS(rootName, key);
      if (opfsRes) return opfsRes;

      const legacyRes = await readFromLegacyCache(normalized);
      if (!legacyRes) return undefined;

      await writeToOPFS(rootName, key, normalized.url, legacyRes.clone());
      return legacyRes;
    },

    async put(request: RequestInfo | URL, response: Response): Promise<void> {
      const normalized = normalizeRequest(request);
      const key = await createCacheKey(normalized.url);
      await writeToOPFS(rootName, key, normalized.url, response.clone());
    },
  };
}

async function* iterateDirectoryEntries(
  dir: FileSystemDirectoryHandle,
): AsyncIterable<[string, FileSystemHandle]> {
  const iterable = dir as unknown as {
    entries?: () => AsyncIterable<[string, FileSystemHandle]>;
  };
  if (typeof iterable.entries === "function") {
    yield* iterable.entries();
  }
}

export async function inspectWhisperCache(): Promise<WhisperCacheSummary> {
  const models = {} as Record<WhisperModelId, WhisperModelCacheStatus>;
  for (const m of WHISPER_MODELS) {
    models[m.id] = { cached: false, fileCount: 0, sizeBytes: 0 };
  }

  if (!hasOPFS()) {
    return { supported: false, totalSizeBytes: 0, models };
  }

  let totalSizeBytes = 0;

  try {
    const originRoot = await navigator.storage.getDirectory();
    const root = await getExistingDirectory(originRoot, OPFS_CACHE_ROOT);
    if (!root) {
      return { supported: true, totalSizeBytes: 0, models };
    }
    const metadata = await getExistingDirectory(root, "metadata");
    const files = await getExistingDirectory(root, "files");
    if (!metadata || !files) {
      return { supported: true, totalSizeBytes: 0, models };
    }

    for await (const [name, handle] of iterateDirectoryEntries(metadata)) {
      if (handle.kind !== "file" || !name.endsWith(".json")) continue;
      try {
        const metaText = await (await (handle as FileSystemFileHandle).getFile()).text();
        const meta = JSON.parse(metaText) as StoredResponseMetadata;
        let size = meta.sizeBytes ?? 0;
        if (!size && meta.fileName) {
          try {
            const fh = await files.getFileHandle(meta.fileName, { create: false });
            size = (await fh.getFile()).size;
          } catch {
            size = 0;
          }
        }
        totalSizeBytes += size;

        for (const m of WHISPER_MODELS) {
          if (isModelUrl(meta.url, m.hfId)) {
            models[m.id].fileCount += 1;
            models[m.id].sizeBytes += size;
            // A Whisper model is considered cached when ONNX weights + configs are present
            if (models[m.id].sizeBytes > 10_000_000) {
              models[m.id].cached = true;
            }
            break;
          }
        }
      } catch {
        // Skip malformed metadata
      }
    }
  } catch {
    return { supported: true, totalSizeBytes: 0, models };
  }

  return { supported: true, totalSizeBytes, models };
}

export async function deleteWhisperModelCache(modelId: WhisperModelId): Promise<void> {
  const spec = WHISPER_MODELS.find((m) => m.id === modelId);
  if (!spec) return;

  if (hasOPFS()) {
    try {
      const originRoot = await navigator.storage.getDirectory();
      const root = await getExistingDirectory(originRoot, OPFS_CACHE_ROOT);
      if (root) {
        const metadata = await getExistingDirectory(root, "metadata");
        const files = await getExistingDirectory(root, "files");
        if (metadata && files) {
          const toDelete: Array<{ metaName: string; fileName: string }> = [];
          for await (const [name, handle] of iterateDirectoryEntries(metadata)) {
            if (handle.kind !== "file" || !name.endsWith(".json")) continue;
            try {
              const metaText = await (await (handle as FileSystemFileHandle).getFile()).text();
              const meta = JSON.parse(metaText) as StoredResponseMetadata;
              if (isModelUrl(meta.url, spec.hfId)) {
                toDelete.push({ metaName: name, fileName: meta.fileName });
              }
            } catch {
              // ignore
            }
          }
          await Promise.all(
            toDelete.flatMap((entry) => [
              removeEntryIfExists(metadata, entry.metaName),
              removeEntryIfExists(files, entry.fileName),
            ]),
          );
        }
      }
    } catch {
      // ignore
    }
  }

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(LEGACY_CACHE_NAME);
      const keys = await cache.keys();
      await Promise.all(
        keys
          .filter((req) => isModelUrl(req.url, spec.hfId))
          .map((req) => cache.delete(req)),
      );
    } catch {
      // ignore
    }
  }
}

export async function clearAllWhisperCache(): Promise<void> {
  if (hasOPFS()) {
    try {
      const originRoot = await navigator.storage.getDirectory();
      await removeEntryIfExists(originRoot, OPFS_CACHE_ROOT, { recursive: true });
    } catch {
      // ignore
    }
  }

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(LEGACY_CACHE_NAME);
      const keys = await cache.keys();
      const hfIds = WHISPER_MODELS.map((m) => m.hfId);
      await Promise.all(
        keys
          .filter((req) => hfIds.some((id) => isModelUrl(req.url, id)))
          .map((req) => cache.delete(req)),
      );
    } catch {
      // ignore
    }
  }
}
