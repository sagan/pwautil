import {
  DEFAULT_VIEWER_SETTINGS,
  type ImageViewerSessionRecord,
  type ImageViewerSettings,
} from "./types";

const DB_NAME = "pwautil_image_viewer_db";
const DB_VERSION = 1;
const SESSIONS_STORE = "sessions";
const OPFS_DIR_NAME = "pwautil-image-viewer";
const SETTINGS_KEY = "pwautil:image-viewer:settings";

export const MAX_OPFS_FILE_BYTES = 250 * 1024 * 1024; // 250 MB safety cap

type PermissionMode = "read" | "readwrite";

interface HandleWithPermission extends FileSystemHandle {
  queryPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>;
}

interface WindowWithFsa extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: PermissionMode;
    startIn?: string;
  }) => Promise<FileSystemDirectoryHandle>;
  showOpenFilePicker?: (options?: {
    id?: string;
    multiple?: boolean;
    excludeAcceptAllOption?: boolean;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<FileSystemFileHandle[]>;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openViewerDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const store = db.createObjectStore(SESSIONS_STORE, { keyPath: "id" });
        store.createIndex("lastViewedAt", "lastViewedAt", { unique: false });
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

export function supportsDirectoryPicker(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as WindowWithFsa).showDirectoryPicker === "function"
  );
}

export function supportsOpenFilePicker(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as WindowWithFsa).showOpenFilePicker === "function"
  );
}

export function supportsOpfs(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage !== "undefined" &&
    typeof navigator.storage.getDirectory === "function"
  );
}

export function generateSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `iv-${crypto.randomUUID()}`;
  }
  return `iv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const IMAGE_ACCEPT_EXTENSIONS = [
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
  ".svg",
  ".ico",
  ".tif",
  ".tiff",
  ".jfif",
  ".apng",
];

const ARCHIVE_ACCEPT_EXTENSIONS = [
  ".zip",
  ".rar",
  ".7z",
  ".cbz",
  ".cbr",
  ".cb7",
  ".tar",
  ".tgz",
  ".gz",
  ".bz2",
  ".xz",
  ".cab",
  ".iso",
];

export async function pickImageFilesWithFsa(
  multiple = true,
): Promise<FileSystemFileHandle[] | null> {
  const picker = (window as WindowWithFsa).showOpenFilePicker;
  if (!picker) return null;
  try {
    return await picker({
      id: "pwautil-image-files",
      multiple,
      excludeAcceptAllOption: false,
      types: [
        {
          description: "Images & Image Archives",
          accept: {
            "image/*": IMAGE_ACCEPT_EXTENSIONS,
            "application/octet-stream": ARCHIVE_ACCEPT_EXTENSIONS,
          },
        },
        {
          description: "Images",
          accept: {
            "image/*": IMAGE_ACCEPT_EXTENSIONS,
          },
        },
        {
          description: "Archives (ZIP, RAR, 7Z, CBZ, CBR, TAR)",
          accept: {
            "application/zip": [".zip", ".cbz"],
            "application/x-rar-compressed": [".rar", ".cbr"],
            "application/x-7z-compressed": [".7z", ".cb7"],
            "application/x-tar": [".tar", ".tgz"],
            "application/gzip": [".gz"],
          },
        },
      ],
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return null;
    throw err;
  }
}

export async function pickArchiveFileWithFsa(): Promise<FileSystemFileHandle | null> {
  const picker = (window as WindowWithFsa).showOpenFilePicker;
  if (!picker) return null;
  try {
    const handles = await picker({
      id: "pwautil-image-archive",
      multiple: false,
      excludeAcceptAllOption: false,
      types: [
        {
          description: "Archives (ZIP, RAR, 7Z, CBZ, CBR, CB7, TAR)",
          accept: {
            "application/octet-stream": ARCHIVE_ACCEPT_EXTENSIONS,
          },
        },
      ],
    });
    return handles?.[0] ?? null;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return null;
    throw err;
  }
}

export async function pickDirectoryWithFsa(): Promise<FileSystemDirectoryHandle | null> {
  const picker = (window as WindowWithFsa).showDirectoryPicker;
  if (!picker) return null;
  try {
    return await picker({ id: "pwautil-image-folder", mode: "read" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return null;
    throw err;
  }
}

export async function queryHandlePermission(
  handle: FileSystemHandle,
): Promise<PermissionState> {
  const h = handle as HandleWithPermission;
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
  handle: FileSystemHandle,
): Promise<PermissionState> {
  const h = handle as HandleWithPermission;
  if (typeof h.requestPermission === "function") {
    try {
      return await h.requestPermission({ mode: "read" });
    } catch {
      return "denied";
    }
  }
  return "granted";
}

export async function ensureHandlePermission(
  handle: FileSystemHandle,
  requestIfNeeded: boolean,
): Promise<boolean> {
  let state = await queryHandlePermission(handle);
  if (state === "granted") return true;
  if (!requestIfNeeded) return false;
  state = await requestHandlePermission(handle);
  return state === "granted";
}

/* ===========================
 * OPFS Fallback for single/archive files
 * =========================== */

async function getOpfsDir(create = true): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_DIR_NAME, { create });
}

export async function saveFileToOpfs(sessionId: string, file: File): Promise<string | null> {
  if (!supportsOpfs() || file.size > MAX_OPFS_FILE_BYTES) return null;
  try {
    const dir = await getOpfsDir(true);
    const safeName = `${sessionId.replace(/[^a-zA-Z0-9_-]/g, "_")}.bin`;
    const fileHandle = await dir.getFileHandle(safeName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(file);
    } finally {
      await writable.close();
    }
    return safeName;
  } catch {
    return null;
  }
}

export async function readFileFromOpfs(
  opfsFileName: string,
  originalName: string,
): Promise<File | null> {
  if (!supportsOpfs()) return null;
  try {
    const dir = await getOpfsDir(false);
    const fileHandle = await dir.getFileHandle(opfsFileName);
    const blob = await fileHandle.getFile();
    return new File([blob], originalName, {
      type: blob.type,
      lastModified: blob.lastModified,
    });
  } catch {
    return null;
  }
}

export async function deleteFileFromOpfs(opfsFileName: string): Promise<void> {
  if (!supportsOpfs() || !opfsFileName) return;
  try {
    const dir = await getOpfsDir(false);
    await dir.removeEntry(opfsFileName);
  } catch {
    // ignore
  }
}

export async function clearOpfsFiles(): Promise<void> {
  if (!supportsOpfs()) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(OPFS_DIR_NAME, { recursive: true });
  } catch {
    // ignore
  }
}

/* ===========================
 * Sessions CRUD
 * =========================== */

export async function saveViewerSession(record: ImageViewerSessionRecord): Promise<void> {
  const db = await openViewerDB();
  // Build a plain, proxy-free object for IndexedDB structured cloning
  const plain: ImageViewerSessionRecord = {
    id: record.id,
    kind: record.kind,
    name: record.name,
    storageMode: record.storageMode,
    dirHandle: record.dirHandle,
    fileHandles: record.fileHandles ? Array.from(record.fileHandles) : undefined,
    opfsFileName: record.opfsFileName,
    totalImages: record.totalImages,
    currentIndex: record.currentIndex,
    currentRelPath: record.currentRelPath,
    viewMode: record.viewMode,
    mangaDirection: record.mangaDirection,
    mangaLayout: record.mangaLayout,
    mangaCoverOffset: record.mangaCoverOffset,
    sortBy: record.sortBy,
    createdAt: record.createdAt,
    lastViewedAt: record.lastViewedAt,
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SESSIONS_STORE, "readwrite");
    tx.objectStore(SESSIONS_STORE).put(plain);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function getViewerSession(id: string): Promise<ImageViewerSessionRecord | null> {
  try {
    const db = await openViewerDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readonly");
      const req = tx.objectStore(SESSIONS_STORE).get(id);
      req.onsuccess = () => resolve((req.result as ImageViewerSessionRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listViewerSessions(): Promise<ImageViewerSessionRecord[]> {
  try {
    const db = await openViewerDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readonly");
      const req = tx.objectStore(SESSIONS_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result as ImageViewerSessionRecord[]) || [];
        list.sort((a, b) => b.lastViewedAt - a.lastViewedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function findExistingSessionByDirHandle(
  handle: FileSystemDirectoryHandle,
): Promise<ImageViewerSessionRecord | null> {
  const sessions = await listViewerSessions();
  for (const s of sessions) {
    if (s.kind === "folder" && s.storageMode === "fsa" && s.dirHandle) {
      try {
        if (await s.dirHandle.isSameEntry(handle)) {
          return s;
        }
      } catch {
        // ignore stale handle
      }
    }
  }
  return null;
}

export async function findExistingSessionByFileHandle(
  handle: FileSystemFileHandle,
  kind: "single" | "archive",
): Promise<ImageViewerSessionRecord | null> {
  const sessions = await listViewerSessions();
  for (const s of sessions) {
    if (s.kind === kind && s.storageMode === "fsa" && s.fileHandles?.length === 1) {
      try {
        if (await s.fileHandles[0].isSameEntry(handle)) {
          return s;
        }
      } catch {
        // ignore stale handle
      }
    }
  }
  return null;
}

export async function deleteViewerSession(id: string): Promise<void> {
  try {
    const existing = await getViewerSession(id);
    if (existing?.opfsFileName) {
      await deleteFileFromOpfs(existing.opfsFileName);
    }
    const db = await openViewerDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      tx.objectStore(SESSIONS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function clearAllViewerSessions(): Promise<void> {
  try {
    await clearOpfsFiles();
    const db = await openViewerDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      tx.objectStore(SESSIONS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

/* ===========================
 * Settings
 * =========================== */

export function loadViewerSettings(): ImageViewerSettings {
  if (typeof localStorage === "undefined") return { ...DEFAULT_VIEWER_SETTINGS };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_VIEWER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<ImageViewerSettings>;
    return { ...DEFAULT_VIEWER_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_VIEWER_SETTINGS };
  }
}

export function saveViewerSettings(settings: ImageViewerSettings): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}
