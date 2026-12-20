import { ArchiveEngine } from "../archive-tools/archive-engine";
import type { OpenArchiveResult } from "../archive-tools/archive-types";
import type { ImageItem, SortBy } from "./types";

const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "jfif",
  "png",
  "apng",
  "webp",
  "gif",
  "bmp",
  "avif",
  "svg",
  "ico",
  "tif",
  "tiff",
]);

const ARCHIVE_EXTENSIONS = new Set([
  "zip",
  "rar",
  "7z",
  "cbz",
  "cbr",
  "cb7",
  "tar",
  "tgz",
  "gz",
  "bz2",
  "xz",
  "cab",
  "iso",
]);

const EXT_MIME_MAP: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  png: "image/png",
  apng: "image/apng",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  avif: "image/avif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  tif: "image/tiff",
  tiff: "image/tiff",
};

export function getExtension(name: string): string {
  const clean = name.split("?")[0].split("#")[0];
  const dot = clean.lastIndexOf(".");
  if (dot <= 0) return "";
  return clean.slice(dot + 1).toLowerCase();
}

export function isImageFileName(name: string): boolean {
  const base = name.split(/[/\\]/).pop() ?? name;
  // Ignore macOS resource forks like ._image.jpg
  if (base.startsWith("._") || base === ".DS_Store") return false;
  return IMAGE_EXTENSIONS.has(getExtension(base));
}

export function isArchiveFileName(name: string): boolean {
  const lower = name.toLowerCase();
  if (
    lower.endsWith(".tar.gz") ||
    lower.endsWith(".tar.bz2") ||
    lower.endsWith(".tar.xz")
  ) {
    return true;
  }
  return ARCHIVE_EXTENSIONS.has(getExtension(name));
}

export function getMimeFromFileName(name: string): string {
  return EXT_MIME_MAP[getExtension(name)] ?? "image/jpeg";
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

export function sortImageItems(items: ImageItem[], sortBy: SortBy): ImageItem[] {
  const copy = [...items];
  switch (sortBy) {
    case "name-asc":
      copy.sort((a, b) => naturalCompare(a.relPath, b.relPath));
      break;
    case "name-desc":
      copy.sort((a, b) => naturalCompare(b.relPath, a.relPath));
      break;
    case "date-desc":
      copy.sort((a, b) => b.lastModified - a.lastModified || naturalCompare(a.relPath, b.relPath));
      break;
    case "date-asc":
      copy.sort((a, b) => a.lastModified - b.lastModified || naturalCompare(a.relPath, b.relPath));
      break;
    case "size-desc":
      copy.sort((a, b) => b.size - a.size || naturalCompare(a.relPath, b.relPath));
      break;
    case "size-asc":
      copy.sort((a, b) => a.size - b.size || naturalCompare(a.relPath, b.relPath));
      break;
  }
  return copy;
}

function splitDirAndName(relPath: string): { dirPath: string; name: string } {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const idx = normalized.lastIndexOf("/");
  if (idx === -1) return { dirPath: "", name: normalized };
  return {
    dirPath: normalized.slice(0, idx),
    name: normalized.slice(idx + 1),
  };
}

export async function scanDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  prefix = "",
): Promise<ImageItem[]> {
  const results: ImageItem[] = [];
  const iter = (dirHandle as unknown as {
    entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
  }).entries();

  for await (const [entryName, handle] of iter) {
    if (entryName.startsWith(".") || entryName === "__MACOSX") continue;
    const relPath = prefix ? `${prefix}/${entryName}` : entryName;
    if (handle.kind === "directory") {
      const sub = await scanDirectoryHandle(handle as FileSystemDirectoryHandle, relPath);
      results.push(...sub);
    } else if (handle.kind === "file" && isImageFileName(entryName)) {
      const fh = handle as FileSystemFileHandle;
      let size = 0;
      let lastModified = 0;
      try {
        const f = await fh.getFile();
        size = f.size;
        lastModified = f.lastModified;
      } catch {
        // fallback if metadata read fails
      }
      const { dirPath, name } = splitDirAndName(relPath);
      results.push({
        id: `fsa::${relPath}`,
        name,
        relPath,
        dirPath,
        ext: getExtension(name),
        size,
        lastModified,
        sourceType: "fsa-handle",
        fileHandle: fh,
      });
    }
  }
  return results;
}

export async function buildItemsFromFileHandles(
  handles: FileSystemFileHandle[],
): Promise<ImageItem[]> {
  const items: ImageItem[] = [];
  for (let i = 0; i < handles.length; i++) {
    const fh = handles[i];
    if (!isImageFileName(fh.name)) continue;
    const f = await fh.getFile();
    items.push({
      id: `fsa-file::${i}::${fh.name}`,
      name: fh.name,
      relPath: fh.name,
      dirPath: "",
      ext: getExtension(fh.name),
      size: f.size,
      lastModified: f.lastModified,
      sourceType: "fsa-handle",
      fileHandle: fh,
      file: f,
    });
  }
  return items;
}

export function buildItemsFromFiles(files: File[]): ImageItem[] {
  const items: ImageItem[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const rawRel =
      (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    if (rawRel.includes("__MACOSX/") || !isImageFileName(rawRel)) continue;
    const { dirPath, name } = splitDirAndName(rawRel);
    items.push({
      id: `file::${i}::${rawRel}`,
      name,
      relPath: rawRel,
      dirPath,
      ext: getExtension(name),
      size: f.size,
      lastModified: f.lastModified,
      sourceType: "file",
      file: f,
    });
  }
  return items;
}

/* ===========================
 * Drag & Drop Directory Support
 * =========================== */

interface WebkitEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (file: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: WebkitEntry[]) => void, err?: (e: unknown) => void) => void;
  };
}

async function readWebkitEntry(entry: WebkitEntry, prefix = ""): Promise<File[]> {
  if (entry.name.startsWith(".") || entry.name === "__MACOSX") return [];
  if (entry.isFile && entry.file) {
    return new Promise((resolve) => {
      entry.file!(
        (file) => {
          const relPath = prefix ? `${prefix}/${file.name}` : file.name;
          Object.defineProperty(file, "webkitRelativePath", {
            value: relPath,
            configurable: true,
          });
          resolve([file]);
        },
        () => resolve([]),
      );
    });
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const allEntries: WebkitEntry[] = [];
    while (true) {
      const batch = await new Promise<WebkitEntry[]>((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([]),
        );
      });
      if (batch.length === 0) break;
      allEntries.push(...batch);
    }
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const nested = await Promise.all(allEntries.map((e) => readWebkitEntry(e, nextPrefix)));
    return nested.flat();
  }
  return [];
}

export async function extractDroppedItems(dataTransfer: DataTransfer): Promise<{
  files: File[];
  folderName?: string;
  fsaDirHandle?: FileSystemDirectoryHandle;
  fsaFileHandles?: FileSystemFileHandle[];
}> {
  const dtItems = Array.from(dataTransfer.items ?? []);

  // Try modern Chrome getAsFileSystemHandle() first so we can persist handles!
  const fsaDirs: FileSystemDirectoryHandle[] = [];
  const fsaFiles: FileSystemFileHandle[] = [];
  let hasFsaHandleApi = false;

  for (const item of dtItems) {
    const getHandle = (
      item as DataTransferItem & {
        getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
      }
    ).getAsFileSystemHandle;
    if (typeof getHandle === "function") {
      hasFsaHandleApi = true;
      try {
        const h = await getHandle.call(item);
        if (h?.kind === "directory") fsaDirs.push(h as FileSystemDirectoryHandle);
        else if (h?.kind === "file") fsaFiles.push(h as FileSystemFileHandle);
      } catch {
        // ignore
      }
    }
  }

  if (hasFsaHandleApi && fsaDirs.length === 1 && fsaFiles.length === 0) {
    return {
      files: [],
      folderName: fsaDirs[0].name,
      fsaDirHandle: fsaDirs[0],
    };
  }
  if (hasFsaHandleApi && fsaFiles.length > 0 && fsaDirs.length === 0) {
    const resolvedFiles = await Promise.all(fsaFiles.map((h) => h.getFile()));
    return {
      files: resolvedFiles,
      fsaFileHandles: fsaFiles,
    };
  }

  // Fallback to webkitGetAsEntry
  const entries: WebkitEntry[] = [];
  for (const item of dtItems) {
    const getEntry = (
      item as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntry | null }
    ).webkitGetAsEntry;
    if (typeof getEntry === "function") {
      const entry = getEntry.call(item);
      if (entry) entries.push(entry);
    }
  }

  if (entries.length > 0) {
    const folderName =
      entries.length === 1 && entries[0].isDirectory ? entries[0].name : undefined;
    const files = (await Promise.all(entries.map((e) => readWebkitEntry(e)))).flat();
    return { files, folderName };
  }

  return { files: Array.from(dataTransfer.files ?? []) };
}

/* ===========================
 * Unified Image Source Manager
 * (Handles File, FSA Handle, and 7z-wasm Archive with LRU Cache)
 * =========================== */

const MAX_FULL_URL_CACHE = 48;
const MAX_BLOB_CACHE = 48;
const MAX_THUMB_CACHE = 240;

export class ImageSourceManager {
  private archiveEngine: ArchiveEngine | null = null;
  private archivePassword: string | undefined;
  private archiveQueue: Promise<unknown> = Promise.resolve();

  private blobCache = new Map<string, Blob>();
  private fullUrlCache = new Map<string, string>();
  private thumbUrlCache = new Map<string, string>();
  private inflightBlobs = new Map<string, Promise<Blob>>();
  private inflightThumbs = new Map<string, Promise<string>>();

  async openArchive(
    file: File,
    password?: string,
  ): Promise<{
    result?: OpenArchiveResult;
    items: ImageItem[];
    needsPassword: boolean;
  }> {
    this.resetCaches();
    if (!this.archiveEngine) {
      this.archiveEngine = new ArchiveEngine();
    } else {
      await this.archiveEngine.closeArchive().catch(() => {});
    }
    this.archivePassword = password;

    let result: OpenArchiveResult;
    try {
      result = await this.archiveEngine.openArchive(file, password, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/password|encrypted|wrong password|data error/i.test(msg)) {
        return { items: [], needsPassword: true };
      }
      throw err;
    }

    if (result.metadata.hasEncryptedEntries && !password) {
      return { result, items: [], needsPassword: true };
    }

    const items: ImageItem[] = [];
    for (const entry of result.entries) {
      if (entry.isDir) continue;
      if (entry.path.includes("__MACOSX/") || !isImageFileName(entry.name)) continue;
      const { dirPath, name } = splitDirAndName(entry.path);
      const parsedDate = entry.modified ? Date.parse(entry.modified.replace(" ", "T")) : 0;
      items.push({
        id: `arc::${entry.path}`,
        name,
        relPath: entry.path,
        dirPath,
        ext: getExtension(name),
        size: entry.size,
        lastModified: Number.isFinite(parsedDate) ? parsedDate : 0,
        sourceType: "archive",
        archiveRawPath: entry.rawPath,
      });
    }

    return { result, items, needsPassword: false };
  }

  private enqueueArchiveExtract<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.archiveQueue.then(fn, fn);
    this.archiveQueue = next.catch(() => {});
    return next;
  }

  private touchLru<V>(
    map: Map<string, V>,
    key: string,
    value: V,
    maxSize: number,
    onEvict?: (evicted: V) => void,
  ) {
    if (map.has(key)) {
      map.delete(key);
    }
    map.set(key, value);
    while (map.size > maxSize) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestVal = map.get(oldestKey)!;
      map.delete(oldestKey);
      onEvict?.(oldestVal);
    }
  }

  async getBlob(item: ImageItem): Promise<Blob> {
    const cached = this.blobCache.get(item.id);
    if (cached) {
      this.touchLru(this.blobCache, item.id, cached, MAX_BLOB_CACHE);
      return cached;
    }

    const inflight = this.inflightBlobs.get(item.id);
    if (inflight) return inflight;

    const promise = (async (): Promise<Blob> => {
      if (item.sourceType === "file" && item.file) {
        return item.file;
      }
      if (item.sourceType === "fsa-handle") {
        if (item.file) return item.file;
        if (!item.fileHandle) throw new Error(`Missing file handle for ${item.name}`);
        const f = await item.fileHandle.getFile();
        this.touchLru(this.blobCache, item.id, f, MAX_BLOB_CACHE);
        return f;
      }
      if (item.sourceType === "archive") {
        if (!this.archiveEngine || !item.archiveRawPath) {
          throw new Error("Archive engine is not initialized");
        }
        const extracted = await this.enqueueArchiveExtract(() =>
          this.archiveEngine!.extractSingle(
            item.archiveRawPath!,
            item.relPath,
            this.archivePassword,
          ),
        );
        const bytes = new Uint8Array(extracted.data.byteLength);
        bytes.set(extracted.data);
        const blob = new Blob([bytes], { type: getMimeFromFileName(item.name) });
        this.touchLru(this.blobCache, item.id, blob, MAX_BLOB_CACHE);
        return blob;
      }
      throw new Error(`Unsupported image source for ${item.name}`);
    })();

    this.inflightBlobs.set(item.id, promise);
    try {
      return await promise;
    } finally {
      this.inflightBlobs.delete(item.id);
    }
  }

  async getFullUrl(item: ImageItem): Promise<string> {
    const cached = this.fullUrlCache.get(item.id);
    if (cached) {
      this.touchLru(this.fullUrlCache, item.id, cached, MAX_FULL_URL_CACHE, (url) =>
        URL.revokeObjectURL(url),
      );
      return cached;
    }
    const blob = await this.getBlob(item);
    const url = URL.createObjectURL(blob);
    this.touchLru(this.fullUrlCache, item.id, url, MAX_FULL_URL_CACHE, (evictedUrl) =>
      URL.revokeObjectURL(evictedUrl),
    );
    return url;
  }

  async getThumbnailUrl(item: ImageItem, maxEdge = 420): Promise<string> {
    const cached = this.thumbUrlCache.get(item.id);
    if (cached) return cached;

    const inflight = this.inflightThumbs.get(item.id);
    if (inflight) return inflight;

    const promise = (async (): Promise<string> => {
      const blob = await this.getBlob(item);
      // For SVG, GIF, or already small files (< 350KB), use direct object URL
      if (
        item.ext === "svg" ||
        item.ext === "gif" ||
        blob.size < 350 * 1024 ||
        typeof createImageBitmap !== "function"
      ) {
        const directUrl = URL.createObjectURL(blob);
        this.touchLru(this.thumbUrlCache, item.id, directUrl, MAX_THUMB_CACHE, (u) =>
          URL.revokeObjectURL(u),
        );
        return directUrl;
      }

      try {
        const bitmap = await createImageBitmap(blob);
        item.width = bitmap.width;
        item.height = bitmap.height;
        const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
        const targetW = Math.max(1, Math.round(bitmap.width * scale));
        const targetH = Math.max(1, Math.round(bitmap.height * scale));

        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          bitmap.close();
          const fallbackUrl = URL.createObjectURL(blob);
          this.touchLru(this.thumbUrlCache, item.id, fallbackUrl, MAX_THUMB_CACHE, (u) =>
            URL.revokeObjectURL(u),
          );
          return fallbackUrl;
        }
        ctx.drawImage(bitmap, 0, 0, targetW, targetH);
        bitmap.close();

        const thumbBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), "image/webp", 0.82),
        );
        const url = URL.createObjectURL(thumbBlob ?? blob);
        this.touchLru(this.thumbUrlCache, item.id, url, MAX_THUMB_CACHE, (u) =>
          URL.revokeObjectURL(u),
        );
        return url;
      } catch {
        const fallbackUrl = URL.createObjectURL(blob);
        this.touchLru(this.thumbUrlCache, item.id, fallbackUrl, MAX_THUMB_CACHE, (u) =>
          URL.revokeObjectURL(u),
        );
        return fallbackUrl;
      }
    })();

    this.inflightThumbs.set(item.id, promise);
    try {
      return await promise;
    } finally {
      this.inflightThumbs.delete(item.id);
    }
  }

  preloadAround(items: ImageItem[], currentIndex: number, radius = 2): void {
    const indices: number[] = [];
    for (let offset = 1; offset <= radius; offset++) {
      if (currentIndex + offset < items.length) indices.push(currentIndex + offset);
      if (currentIndex - offset >= 0) indices.push(currentIndex - offset);
    }
    for (const idx of indices) {
      const item = items[idx];
      if (item && !this.fullUrlCache.has(item.id)) {
        void this.getFullUrl(item).catch(() => {});
      }
    }
  }

  resetCaches(): void {
    for (const url of this.fullUrlCache.values()) URL.revokeObjectURL(url);
    for (const url of this.thumbUrlCache.values()) URL.revokeObjectURL(url);
    this.fullUrlCache.clear();
    this.thumbUrlCache.clear();
    this.blobCache.clear();
    this.inflightBlobs.clear();
    this.inflightThumbs.clear();
  }

  dispose(): void {
    this.resetCaches();
    if (this.archiveEngine) {
      this.archiveEngine.dispose();
      this.archiveEngine = null;
    }
  }
}
