/**
 * Storage layer for the Audio Recorder tool.
 *
 * Audio binaries are automatically persisted in the Origin Private File System (OPFS)
 * under `pwautil-audio-recordings/`, with an IndexedDB ArrayBuffer fallback if OPFS
 * is unavailable (e.g. restricted private browsing).
 *
 * Recording metadata (title, duration, MIME type, waveform peaks, OPFS file name)
 * is stored in IndexedDB (`pwautil_recorder_db`) and mirrored to the global
 * `historyStore` so recordings can be browsed, restored, played, and deleted from
 * both the tool and the global History drawer/page.
 */

export type RecordingStorageMode = "opfs" | "idb";

export interface RecordingRecord {
  id: string;
  title: string;
  mimeType: string;
  extension: string;
  durationMs: number;
  fileSize: number;
  sampleRate?: number;
  peaks: number[];
  storageMode: RecordingStorageMode;
  opfsFileName?: string;
  audioData?: ArrayBuffer;
  createdAt: number;
  updatedAt: number;
}

export interface RecorderSettings {
  preferredMimeType: string; // "" = auto
  audioBitsPerSecond: number;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
}

export const DEFAULT_RECORDER_SETTINGS: RecorderSettings = {
  preferredMimeType: "",
  audioBitsPerSecond: 128000,
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

const RECORDER_DB_NAME = "pwautil_recorder_db";
const RECORDER_DB_VERSION = 1;
const RECORDINGS_STORE = "recordings";
const OPFS_DIR_NAME = "pwautil-audio-recordings";
const SETTINGS_KEY = "pwautil:audio-recorder:settings";

let dbPromise: Promise<IDBDatabase> | null = null;

function openRecorderDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(RECORDER_DB_NAME, RECORDER_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RECORDINGS_STORE)) {
        const store = db.createObjectStore(RECORDINGS_STORE, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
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

export function supportsOpfs(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage !== "undefined" &&
    typeof navigator.storage.getDirectory === "function"
  );
}

export function generateRecordingId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `rec-${crypto.randomUUID()}`;
  }
  return `rec-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function getOpfsDir(create = true): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_DIR_NAME, { create });
}

async function writeBlobToOpfs(id: string, extension: string, blob: Blob): Promise<string> {
  const dir = await getOpfsDir(true);
  const safeExt = (extension || "webm").replace(/[^a-zA-Z0-9]/g, "") || "webm";
  const safeName = `${id.replace(/[^a-zA-Z0-9_-]/g, "_")}.${safeExt}`;
  const fileHandle = await dir.getFileHandle(safeName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(blob);
  } finally {
    await writable.close();
  }
  return safeName;
}

async function readBlobFromOpfs(opfsFileName: string, mimeType: string): Promise<Blob | null> {
  try {
    const dir = await getOpfsDir(false);
    const fileHandle = await dir.getFileHandle(opfsFileName);
    const file = await fileHandle.getFile();
    if (mimeType && file.type !== mimeType) {
      return new Blob([file], { type: mimeType });
    }
    return file;
  } catch {
    return null;
  }
}

async function deleteFileFromOpfs(opfsFileName: string): Promise<void> {
  try {
    const dir = await getOpfsDir(false);
    await dir.removeEntry(opfsFileName);
  } catch {
    // Ignore if already removed or OPFS unavailable
  }
}

async function clearOpfsRecordings(): Promise<void> {
  if (!supportsOpfs()) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(OPFS_DIR_NAME, { recursive: true });
  } catch {
    // Ignore if directory does not exist
  }
}

async function putRecord(record: RecordingRecord): Promise<void> {
  const db = await openRecorderDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readwrite");
    tx.objectStore(RECORDINGS_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function saveNewRecording(params: {
  title: string;
  blob: Blob;
  mimeType: string;
  extension: string;
  durationMs: number;
  sampleRate?: number;
  peaks: number[];
}): Promise<RecordingRecord> {
  const id = generateRecordingId();
  const now = Date.now();
  const mimeType = params.mimeType || params.blob.type || "audio/webm";

  if (supportsOpfs()) {
    try {
      const opfsFileName = await writeBlobToOpfs(id, params.extension, params.blob);
      const record: RecordingRecord = {
        id,
        title: params.title,
        mimeType,
        extension: params.extension,
        durationMs: params.durationMs,
        fileSize: params.blob.size,
        sampleRate: params.sampleRate,
        peaks: params.peaks,
        storageMode: "opfs",
        opfsFileName,
        createdAt: now,
        updatedAt: now,
      };
      await putRecord(record);
      return record;
    } catch {
      // Fall through to IndexedDB fallback if OPFS write fails
    }
  }

  const audioData = await params.blob.arrayBuffer();
  const record: RecordingRecord = {
    id,
    title: params.title,
    mimeType,
    extension: params.extension,
    durationMs: params.durationMs,
    fileSize: params.blob.size,
    sampleRate: params.sampleRate,
    peaks: params.peaks,
    storageMode: "idb",
    audioData,
    createdAt: now,
    updatedAt: now,
  };
  await putRecord(record);
  return record;
}

export async function getRecordingRecord(id: string): Promise<RecordingRecord | null> {
  try {
    const db = await openRecorderDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(RECORDINGS_STORE, "readonly");
      const req = tx.objectStore(RECORDINGS_STORE).get(id);
      req.onsuccess = () => resolve((req.result as RecordingRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listRecordingRecords(): Promise<RecordingRecord[]> {
  try {
    const db = await openRecorderDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(RECORDINGS_STORE, "readonly");
      const req = tx.objectStore(RECORDINGS_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result as RecordingRecord[]) || [];
        list.sort((a, b) => b.createdAt - a.createdAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function readRecordingBlob(record: RecordingRecord): Promise<Blob | null> {
  if (record.storageMode === "opfs" && record.opfsFileName) {
    return readBlobFromOpfs(record.opfsFileName, record.mimeType);
  }
  if (record.audioData) {
    return new Blob([record.audioData], { type: record.mimeType || "audio/webm" });
  }
  return null;
}

export async function updateRecordingRecord(
  id: string,
  patch: Partial<Pick<RecordingRecord, "title" | "peaks" | "durationMs">>,
): Promise<RecordingRecord | null> {
  const existing = await getRecordingRecord(id);
  if (!existing) return null;
  const updated: RecordingRecord = {
    ...existing,
    ...patch,
    updatedAt: Date.now(),
  };
  await putRecord(updated);
  return updated;
}

export async function deleteRecordingRecord(id: string): Promise<void> {
  try {
    const existing = await getRecordingRecord(id);
    if (existing?.storageMode === "opfs" && existing.opfsFileName) {
      await deleteFileFromOpfs(existing.opfsFileName);
    }
    const db = await openRecorderDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(RECORDINGS_STORE, "readwrite");
      tx.objectStore(RECORDINGS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

export async function clearAllRecordingRecords(): Promise<void> {
  try {
    await clearOpfsRecordings();
    const db = await openRecorderDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(RECORDINGS_STORE, "readwrite");
      tx.objectStore(RECORDINGS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

export function loadRecorderSettings(): RecorderSettings {
  if (typeof localStorage === "undefined") return { ...DEFAULT_RECORDER_SETTINGS };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_RECORDER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<RecorderSettings>;
    return {
      ...DEFAULT_RECORDER_SETTINGS,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_RECORDER_SETTINGS };
  }
}

export function saveRecorderSettings(settings: RecorderSettings): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota errors
  }
}
