import {
  DEFAULT_READER_SETTINGS,
  type Bookmark,
  type ReaderBookRecord,
  type ReaderSettings,
  type ReadingProgress,
} from "./types";

const READER_DB_NAME = "pwautil_reader_db";
const READER_DB_VERSION = 1;
const BOOKS_STORE = "books";
const OPFS_DIR_NAME = "pwautil-reader-books";
const SETTINGS_KEY = "pwautil:document-reader:settings";

type PermissionMode = "read" | "readwrite";

interface FileSystemHandleWithPermission extends FileSystemFileHandle {
  queryPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>;
}

interface WindowWithPicker extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    excludeAcceptAllOption?: boolean;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<FileSystemFileHandle[]>;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openReaderDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(READER_DB_NAME, READER_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BOOKS_STORE)) {
        const store = db.createObjectStore(BOOKS_STORE, { keyPath: "id" });
        store.createIndex("lastReadAt", "lastReadAt", { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export function supportsFileSystemAccess(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as WindowWithPicker).showOpenFilePicker === "function"
  );
}

export function supportsOpfs(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage !== "undefined" &&
    typeof navigator.storage.getDirectory === "function"
  );
}

export function generateBookId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `book-${crypto.randomUUID()}`;
  }
  return `book-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function openFileWithPicker(): Promise<{
  file: File;
  handle: FileSystemFileHandle;
} | null> {
  const picker = (window as WindowWithPicker).showOpenFilePicker;
  if (!picker) return null;
  try {
    const handles = await picker({
      multiple: false,
      excludeAcceptAllOption: false,
      types: [
        {
          description: "Documents (EPUB, PDF, DOCX, TXT, MD)",
          accept: {
            "application/epub+zip": [".epub"],
            "application/pdf": [".pdf"],
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
            "text/plain": [".txt"],
            "text/markdown": [".md", ".markdown"],
          },
        },
      ],
    });
    const handle = handles?.[0];
    if (!handle) return null;
    const file = await handle.getFile();
    return { file, handle };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return null;
    }
    throw err;
  }
}

export async function queryHandlePermission(
  handle: FileSystemFileHandle,
): Promise<PermissionState> {
  const h = handle as FileSystemHandleWithPermission;
  if (typeof h.queryPermission === "function") {
    try {
      return await h.queryPermission({ mode: "read" });
    } catch {
      return "prompt";
    }
  }
  return "granted";
}

export async function requestHandlePermission(
  handle: FileSystemFileHandle,
): Promise<PermissionState> {
  const h = handle as FileSystemHandleWithPermission;
  if (typeof h.requestPermission === "function") {
    try {
      return await h.requestPermission({ mode: "read" });
    } catch {
      return "denied";
    }
  }
  return "granted";
}

export async function readFileFromHandle(
  handle: FileSystemFileHandle,
  requestIfNeeded = false,
): Promise<{ file: File } | { needsPermission: true }> {
  let state = await queryHandlePermission(handle);
  if (state !== "granted") {
    if (!requestIfNeeded) {
      return { needsPermission: true };
    }
    state = await requestHandlePermission(handle);
    if (state !== "granted") {
      return { needsPermission: true };
    }
  }
  const file = await handle.getFile();
  return { file };
}

async function getOpfsBooksDir(create = true): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_DIR_NAME, { create });
}

export async function saveFileToOpfs(bookId: string, data: File | ArrayBuffer): Promise<string> {
  const dir = await getOpfsBooksDir(true);
  const safeName = `${bookId.replace(/[^a-zA-Z0-9_-]/g, "_")}.bin`;
  const fileHandle = await dir.getFileHandle(safeName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    if (data instanceof ArrayBuffer) {
      await writable.write(new Uint8Array(data));
    } else {
      await writable.write(data);
    }
  } finally {
    await writable.close();
  }
  return safeName;
}

export async function readFileFromOpfs(
  opfsFileName: string,
  originalFileName: string,
): Promise<File | null> {
  try {
    const dir = await getOpfsBooksDir(false);
    const fileHandle = await dir.getFileHandle(opfsFileName);
    const blob = await fileHandle.getFile();
    return new File([blob], originalFileName, {
      type: blob.type,
      lastModified: blob.lastModified,
    });
  } catch {
    return null;
  }
}

export async function deleteFileFromOpfs(opfsFileName: string): Promise<void> {
  try {
    const dir = await getOpfsBooksDir(false);
    await dir.removeEntry(opfsFileName);
  } catch {
    // Ignore if already removed or OPFS unavailable
  }
}

export async function clearOpfsBooks(): Promise<void> {
  if (!supportsOpfs()) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(OPFS_DIR_NAME, { recursive: true });
  } catch {
    // Ignore if directory does not exist
  }
}

export async function saveBookRecord(record: ReaderBookRecord): Promise<void> {
  const db = await openReaderDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BOOKS_STORE, "readwrite");
    tx.objectStore(BOOKS_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function getBookRecord(id: string): Promise<ReaderBookRecord | null> {
  try {
    const db = await openReaderDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, "readonly");
      const req = tx.objectStore(BOOKS_STORE).get(id);
      req.onsuccess = () => resolve((req.result as ReaderBookRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listBookRecords(): Promise<ReaderBookRecord[]> {
  try {
    const db = await openReaderDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, "readonly");
      const req = tx.objectStore(BOOKS_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result as ReaderBookRecord[]) || [];
        list.sort((a, b) => b.lastReadAt - a.lastReadAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function findExistingHandleRecord(
  handle: FileSystemFileHandle,
): Promise<ReaderBookRecord | null> {
  const records = await listBookRecords();
  for (const rec of records) {
    if (rec.storageMode === "fsa" && rec.fileHandle) {
      try {
        if (await rec.fileHandle.isSameEntry(handle)) {
          return rec;
        }
      } catch {
        // Ignore stale or incomparable handles
      }
    }
  }
  return null;
}

export async function updateBookProgress(
  id: string,
  progress: ReadingProgress,
  metaPatch?: { title?: string; author?: string },
): Promise<ReaderBookRecord | null> {
  try {
    const db = await openReaderDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, "readwrite");
      const store = tx.objectStore(BOOKS_STORE);
      const getReq = store.get(id);
      let updated: ReaderBookRecord | null = null;
      getReq.onsuccess = () => {
        const existing = getReq.result as ReaderBookRecord | undefined;
        if (!existing) return;
        updated = {
          ...existing,
          title: metaPatch?.title || existing.title,
          author: metaPatch?.author ?? existing.author,
          progress,
          lastReadAt: progress.updatedAt || Date.now(),
        };
        store.put(updated);
      };
      tx.oncomplete = () => resolve(updated);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    });
  } catch {
    return null;
  }
}

export async function updateBookBookmarks(
  id: string,
  bookmarks: Bookmark[],
): Promise<void> {
  try {
    const db = await openReaderDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, "readwrite");
      const store = tx.objectStore(BOOKS_STORE);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as ReaderBookRecord | undefined;
        if (!existing) return;
        store.put({
          ...existing,
          bookmarks,
        });
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export async function deleteBookRecord(id: string): Promise<void> {
  try {
    const existing = await getBookRecord(id);
    if (existing?.storageMode === "opfs" && existing.opfsFileName) {
      await deleteFileFromOpfs(existing.opfsFileName);
    }
    const db = await openReaderDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, "readwrite");
      tx.objectStore(BOOKS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

export async function clearAllBookRecords(): Promise<void> {
  try {
    await clearOpfsBooks();
    const db = await openReaderDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, "readwrite");
      tx.objectStore(BOOKS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

export function loadReaderSettings(): ReaderSettings {
  if (typeof localStorage === "undefined") return { ...DEFAULT_READER_SETTINGS };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_READER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<ReaderSettings> & { marginX?: number };
    const legacyMarginX = typeof parsed.marginX === "number" ? parsed.marginX : undefined;
    return {
      ...DEFAULT_READER_SETTINGS,
      ...parsed,
      marginLeft: parsed.marginLeft ?? legacyMarginX ?? DEFAULT_READER_SETTINGS.marginLeft,
      marginRight: parsed.marginRight ?? legacyMarginX ?? DEFAULT_READER_SETTINGS.marginRight,
    };
  } catch {
    return { ...DEFAULT_READER_SETTINGS };
  }
}

export function saveReaderSettings(settings: ReaderSettings): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota errors
  }
}
