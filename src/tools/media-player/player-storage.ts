import {
  DEFAULT_PLAYER_SETTINGS,
  type FileProgressRecord,
  type MediaPlayerSettings,
  type MediaSessionRecord,
  type SnapshotRecord,
} from "./types";

const DB_NAME = "pwautil_media_player_db";
const DB_VERSION = 1;
const SESSIONS_STORE = "sessions";
const PROGRESS_STORE = "progress";
const SNAPSHOTS_STORE = "snapshots";
const SETTINGS_KEY = "pwautil:media-player:settings";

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

function openMediaPlayerDB(): Promise<IDBDatabase> {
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
        store.createIndex("lastPlayedAt", "lastPlayedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(PROGRESS_STORE)) {
        const store = db.createObjectStore(PROGRESS_STORE, { keyPath: "key" });
        store.createIndex("updatedAt", "updatedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(SNAPSHOTS_STORE)) {
        const store = db.createObjectStore(SNAPSHOTS_STORE, { keyPath: "id" });
        store.createIndex("capturedAt", "capturedAt", { unique: false });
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

export function generateSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `mp-${crypto.randomUUID()}`;
  }
  return `mp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function generateSnapshotId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `snap-${crypto.randomUUID()}`;
  }
  return `snap-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function pickDirectoryWithFsa(): Promise<FileSystemDirectoryHandle | null> {
  const picker = (window as WindowWithFsa).showDirectoryPicker;
  if (!picker) return null;
  try {
    return await picker({ id: "pwautil-media-folder", mode: "read" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return null;
    throw err;
  }
}

export async function pickMediaFilesWithFsa(): Promise<FileSystemFileHandle[] | null> {
  const picker = (window as WindowWithFsa).showOpenFilePicker;
  if (!picker) return null;
  try {
    return await picker({
      id: "pwautil-media-files",
      multiple: true,
      excludeAcceptAllOption: false,
      types: [
        {
          description: "Video, Audio & Subtitles",
          accept: {
            "video/*": [
              ".mp4",
              ".mkv",
              ".webm",
              ".mov",
              ".avi",
              ".flv",
              ".ts",
              ".m2ts",
              ".mts",
              ".mpg",
              ".mpeg",
              ".ogv",
              ".3gp",
              ".wmv",
              ".m4v",
              ".rmvb",
              ".vob",
            ],
            "audio/*": [
              ".mp3",
              ".flac",
              ".wav",
              ".aac",
              ".m4a",
              ".ogg",
              ".opus",
              ".wma",
              ".alac",
              ".ac3",
              ".dts",
              ".aiff",
              ".mka",
            ],
            "text/plain": [".srt", ".ass", ".ssa", ".vtt", ".sub", ".ttml", ".xml"],
          },
        },
      ],
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return null;
    throw err;
  }
}

export async function pickSubtitleFilesWithFsa(): Promise<FileSystemFileHandle[] | null> {
  const picker = (window as WindowWithFsa).showOpenFilePicker;
  if (!picker) return null;
  try {
    return await picker({
      id: "pwautil-media-subtitles",
      multiple: true,
      excludeAcceptAllOption: false,
      types: [
        {
          description: "Subtitle Files (.ass, .ssa, .srt, .vtt)",
          accept: {
            "text/plain": [".ass", ".ssa", ".srt", ".vtt", ".sub", ".ttml", ".xml"],
          },
        },
      ],
    });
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
 * Sessions CRUD
 * =========================== */

export async function saveMediaSession(record: MediaSessionRecord): Promise<void> {
  const db = await openMediaPlayerDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SESSIONS_STORE, "readwrite");
    tx.objectStore(SESSIONS_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function getMediaSession(id: string): Promise<MediaSessionRecord | null> {
  try {
    const db = await openMediaPlayerDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readonly");
      const req = tx.objectStore(SESSIONS_STORE).get(id);
      req.onsuccess = () => resolve((req.result as MediaSessionRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listMediaSessions(): Promise<MediaSessionRecord[]> {
  try {
    const db = await openMediaPlayerDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readonly");
      const req = tx.objectStore(SESSIONS_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result as MediaSessionRecord[]) || [];
        list.sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function findExistingDirSession(
  dirHandle: FileSystemDirectoryHandle,
): Promise<MediaSessionRecord | null> {
  const sessions = await listMediaSessions();
  for (const s of sessions) {
    if (s.kind === "folder" && s.dirHandle) {
      try {
        if (await s.dirHandle.isSameEntry(dirHandle)) {
          return s;
        }
      } catch {
        // Ignore stale handles
      }
    }
  }
  return null;
}

export async function deleteMediaSession(id: string): Promise<void> {
  try {
    const db = await openMediaPlayerDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      tx.objectStore(SESSIONS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

export async function clearAllMediaSessions(): Promise<void> {
  try {
    const db = await openMediaPlayerDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      tx.objectStore(SESSIONS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

/* ===========================
 * File Playback Progress CRUD
 * =========================== */

export async function saveFileProgress(record: FileProgressRecord): Promise<void> {
  try {
    const db = await openMediaPlayerDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PROGRESS_STORE, "readwrite");
      tx.objectStore(PROGRESS_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export async function getFileProgress(key: string): Promise<FileProgressRecord | null> {
  try {
    const db = await openMediaPlayerDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PROGRESS_STORE, "readonly");
      const req = tx.objectStore(PROGRESS_STORE).get(key);
      req.onsuccess = () => resolve((req.result as FileProgressRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function getAllFileProgress(): Promise<Map<string, FileProgressRecord>> {
  const map = new Map<string, FileProgressRecord>();
  try {
    const db = await openMediaPlayerDB();
    const list = await new Promise<FileProgressRecord[]>((resolve, reject) => {
      const tx = db.transaction(PROGRESS_STORE, "readonly");
      const req = tx.objectStore(PROGRESS_STORE).getAll();
      req.onsuccess = () => resolve((req.result as FileProgressRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    for (const item of list) {
      map.set(item.key, item);
    }
  } catch {
    // Ignore
  }
  return map;
}

/* ===========================
 * Snapshots CRUD
 * =========================== */

export async function saveSnapshotRecord(record: SnapshotRecord): Promise<void> {
  const db = await openMediaPlayerDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SNAPSHOTS_STORE, "readwrite");
    tx.objectStore(SNAPSHOTS_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function listSnapshotRecords(): Promise<SnapshotRecord[]> {
  try {
    const db = await openMediaPlayerDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SNAPSHOTS_STORE, "readonly");
      const req = tx.objectStore(SNAPSHOTS_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result as SnapshotRecord[]) || [];
        list.sort((a, b) => b.capturedAt - a.capturedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteSnapshotRecord(id: string): Promise<void> {
  try {
    const db = await openMediaPlayerDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOTS_STORE, "readwrite");
      tx.objectStore(SNAPSHOTS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function clearAllSnapshotRecords(): Promise<void> {
  try {
    const db = await openMediaPlayerDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOTS_STORE, "readwrite");
      tx.objectStore(SNAPSHOTS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

/* ===========================
 * Player Settings (localStorage)
 * =========================== */

export function loadPlayerSettings(): MediaPlayerSettings {
  if (typeof localStorage === "undefined") return { ...DEFAULT_PLAYER_SETTINGS };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_PLAYER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<MediaPlayerSettings>;
    return { ...DEFAULT_PLAYER_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_PLAYER_SETTINGS };
  }
}

export function savePlayerSettings(settings: MediaPlayerSettings): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore
  }
}
