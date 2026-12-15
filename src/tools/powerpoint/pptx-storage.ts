/**
 * Storage layer for the PowerPoint Presentation tool.
 *
 * - In browsers supporting the File System Access API (Chrome / Edge):
 *   Opening a file stores its FileSystemFileHandle in IndexedDB automatically
 *   and records it in tool history. Saving writes directly back to the file handle.
 *
 * - In browsers without File System Access API (Firefox / Safari) or for
 *   in-memory / newly created presentations:
 *   The presentation lives only in memory until the user manually clicks "Save",
 *   which persists the .pptx binary to OPFS (with IndexedDB ArrayBuffer fallback)
 *   and records it in IndexedDB + tool history.
 */

export type PptxStorageMode = "fsa" | "opfs" | "idb" | "memory";

export interface StoredPresentationRecord {
  id: string;
  fileName: string;
  fileSize: number;
  slideCount: number;
  storageMode: Exclude<PptxStorageMode, "memory">;
  /** Stored when storageMode === "fsa" */
  fileHandle?: FileSystemFileHandle;
  /** Stored when storageMode === "opfs" */
  opfsFileName?: string;
  /** Stored when storageMode === "idb" (fallback when OPFS is unavailable) */
  fileData?: ArrayBuffer;
  createdAt: number;
  updatedAt: number;
}

const PPTX_DB_NAME = "pwautil_pptx_db";
const PPTX_DB_VERSION = 1;
const PPTX_STORE = "presentations";
const OPFS_DIR_NAME = "pwautil-pptx-decks";
const LAST_DECK_KEY = "pwautil:powerpoint:last_deck";

export const PPTX_MIME =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";

type PermissionMode = "read" | "readwrite";

interface FileSystemHandleWithPermission extends FileSystemFileHandle {
  queryPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>;
}

interface WindowWithFilePickers extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    excludeAcceptAllOption?: boolean;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    excludeAcceptAllOption?: boolean;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<FileSystemFileHandle>;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openPptxDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(PPTX_DB_NAME, PPTX_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PPTX_STORE)) {
        const store = db.createObjectStore(PPTX_STORE, { keyPath: "id" });
        store.createIndex("updatedAt", "updatedAt", { unique: false });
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
    typeof (window as WindowWithFilePickers).showOpenFilePicker === "function"
  );
}

export function supportsSaveFilePicker(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as WindowWithFilePickers).showSaveFilePicker === "function"
  );
}

export function supportsOpfs(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage !== "undefined" &&
    typeof navigator.storage.getDirectory === "function"
  );
}

export function generateDeckId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `pptx-${crypto.randomUUID()}`;
  }
  return `pptx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getLastOpenedDeckId(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(LAST_DECK_KEY);
  } catch {
    return null;
  }
}

export function setLastOpenedDeckId(id: string | null): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (id) {
      localStorage.setItem(LAST_DECK_KEY, id);
    } else {
      localStorage.removeItem(LAST_DECK_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function openPptxWithPicker(): Promise<{
  file: File;
  handle: FileSystemFileHandle;
} | null> {
  const picker = (window as WindowWithFilePickers).showOpenFilePicker;
  if (!picker) return null;
  try {
    const handles = await picker({
      multiple: false,
      excludeAcceptAllOption: false,
      types: [
        {
          description: "PowerPoint Presentation (.pptx)",
          accept: {
            [PPTX_MIME]: [".pptx"],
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

export async function savePptxWithPicker(
  suggestedName: string,
  bytes: Uint8Array | Blob,
): Promise<FileSystemFileHandle | null> {
  const picker = (window as WindowWithFilePickers).showSaveFilePicker;
  if (!picker) return null;
  const finalName = suggestedName.toLowerCase().endsWith(".pptx")
    ? suggestedName
    : `${suggestedName}.pptx`;
  try {
    const handle = await picker({
      suggestedName: finalName,
      excludeAcceptAllOption: false,
      types: [
        {
          description: "PowerPoint Presentation (.pptx)",
          accept: {
            [PPTX_MIME]: [".pptx"],
          },
        },
      ],
    });
    await writeBytesToHandle(handle, bytes);
    return handle;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return null;
    }
    throw err;
  }
}

export async function queryHandlePermission(
  handle: FileSystemFileHandle,
  mode: PermissionMode = "read",
): Promise<PermissionState> {
  const h = handle as FileSystemHandleWithPermission;
  if (typeof h.queryPermission === "function") {
    try {
      return await h.queryPermission({ mode });
    } catch {
      return "prompt";
    }
  }
  return "granted";
}

export async function requestHandlePermission(
  handle: FileSystemFileHandle,
  mode: PermissionMode = "read",
): Promise<PermissionState> {
  const h = handle as FileSystemHandleWithPermission;
  if (typeof h.requestPermission === "function") {
    try {
      return await h.requestPermission({ mode });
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
  let state = await queryHandlePermission(handle, "read");
  if (state !== "granted") {
    if (!requestIfNeeded) {
      return { needsPermission: true };
    }
    state = await requestHandlePermission(handle, "read");
    if (state !== "granted") {
      return { needsPermission: true };
    }
  }
  const file = await handle.getFile();
  return { file };
}

export async function writeBytesToHandle(
  handle: FileSystemFileHandle,
  data: Uint8Array | Blob,
): Promise<void> {
  let state = await queryHandlePermission(handle, "readwrite");
  if (state !== "granted") {
    state = await requestHandlePermission(handle, "readwrite");
    if (state !== "granted") {
      throw new Error("Write permission denied");
    }
  }
  const writable = await handle.createWritable();
  try {
    if (data instanceof Blob) {
      await writable.write(data);
    } else {
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      await writable.write(copy);
    }
  } finally {
    await writable.close();
  }
}

async function getOpfsDir(create = true): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_DIR_NAME, { create });
}

export async function saveBytesToOpfs(
  deckId: string,
  data: Uint8Array | Blob | ArrayBuffer,
): Promise<string> {
  const dir = await getOpfsDir(true);
  const safeName = `${deckId.replace(/[^a-zA-Z0-9_-]/g, "_")}.pptx`;
  const fileHandle = await dir.getFileHandle(safeName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    if (data instanceof Blob) {
      await writable.write(data);
    } else if (data instanceof ArrayBuffer) {
      await writable.write(new Uint8Array(data));
    } else {
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      await writable.write(copy);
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
    const dir = await getOpfsDir(false);
    const fileHandle = await dir.getFileHandle(opfsFileName);
    const blob = await fileHandle.getFile();
    return new File([blob], originalFileName, {
      type: PPTX_MIME,
      lastModified: blob.lastModified,
    });
  } catch {
    return null;
  }
}

export async function deleteFileFromOpfs(opfsFileName: string): Promise<void> {
  try {
    const dir = await getOpfsDir(false);
    await dir.removeEntry(opfsFileName);
  } catch {
    // ignore
  }
}

export async function clearOpfsDecks(): Promise<void> {
  if (!supportsOpfs()) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(OPFS_DIR_NAME, { recursive: true });
  } catch {
    // ignore
  }
}

export async function savePresentationRecord(record: StoredPresentationRecord): Promise<void> {
  const db = await openPptxDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PPTX_STORE, "readwrite");
    tx.objectStore(PPTX_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function getPresentationRecord(id: string): Promise<StoredPresentationRecord | null> {
  try {
    const db = await openPptxDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PPTX_STORE, "readonly");
      const req = tx.objectStore(PPTX_STORE).get(id);
      req.onsuccess = () =>
        resolve((req.result as StoredPresentationRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listPresentationRecords(): Promise<StoredPresentationRecord[]> {
  try {
    const db = await openPptxDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PPTX_STORE, "readonly");
      const req = tx.objectStore(PPTX_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result as StoredPresentationRecord[]) || [];
        list.sort((a, b) => b.updatedAt - a.updatedAt);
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
): Promise<StoredPresentationRecord | null> {
  const records = await listPresentationRecords();
  for (const rec of records) {
    if (rec.storageMode === "fsa" && rec.fileHandle) {
      try {
        if (await rec.fileHandle.isSameEntry(handle)) {
          return rec;
        }
      } catch {
        // ignore stale or incomparable handles
      }
    }
  }
  return null;
}

export async function deletePresentationRecord(id: string): Promise<void> {
  try {
    const existing = await getPresentationRecord(id);
    if (existing?.storageMode === "opfs" && existing.opfsFileName) {
      await deleteFileFromOpfs(existing.opfsFileName);
    }
    const db = await openPptxDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PPTX_STORE, "readwrite");
      tx.objectStore(PPTX_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    if (getLastOpenedDeckId() === id) {
      setLastOpenedDeckId(null);
    }
  } catch {
    // ignore cleanup errors
  }
}

export async function clearAllPresentationRecords(): Promise<void> {
  try {
    await clearOpfsDecks();
    const db = await openPptxDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PPTX_STORE, "readwrite");
      tx.objectStore(PPTX_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    setLastOpenedDeckId(null);
  } catch {
    // ignore cleanup errors
  }
}

/**
 * Persist a .pptx binary to browser persistent storage (OPFS if available,
 * otherwise IndexedDB ArrayBuffer fallback) and save its metadata record.
 */
export async function persistBytesToBrowserStorage(params: {
  id: string;
  fileName: string;
  slideCount: number;
  bytes: Uint8Array;
  createdAt?: number;
}): Promise<StoredPresentationRecord> {
  const now = Date.now();
  const createdAt = params.createdAt ?? now;
  const copy = new Uint8Array(params.bytes.byteLength);
  copy.set(params.bytes);

  if (supportsOpfs()) {
    try {
      const opfsFileName = await saveBytesToOpfs(params.id, copy);
      const record: StoredPresentationRecord = {
        id: params.id,
        fileName: params.fileName,
        fileSize: copy.byteLength,
        slideCount: params.slideCount,
        storageMode: "opfs",
        opfsFileName,
        createdAt,
        updatedAt: now,
      };
      await savePresentationRecord(record);
      return record;
    } catch {
      // Fall through to IndexedDB storage if OPFS fails (e.g. private browsing)
    }
  }

  const record: StoredPresentationRecord = {
    id: params.id,
    fileName: params.fileName,
    fileSize: copy.byteLength,
    slideCount: params.slideCount,
    storageMode: "idb",
    fileData: copy.buffer,
    createdAt,
    updatedAt: now,
  };
  await savePresentationRecord(record);
  return record;
}
