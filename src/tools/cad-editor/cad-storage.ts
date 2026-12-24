/**
 * Storage layer for the CAD Files tool (DWG / DXF).
 *
 * - Chrome / Edge (File System Access API):
 *   Opening a file stores its FileSystemFileHandle in IndexedDB automatically
 *   and records it in tool history. Editing and saving a DXF file writes
 *   directly back (overwriting) the original file handle.
 *
 * - All browsers (Origin Private File System with IndexedDB ArrayBuffer fallback):
 *   Users can import disk files (.dwg / .dxf) directly into OPFS, create new
 *   drawings and persist them to OPFS, reopen saved files from local storage or
 *   tool history, and export DXF / SVG / PNG files at any time.
 */

export type CadStorageMode = "fsa" | "opfs" | "idb" | "memory";
export type CadFormat = "dxf" | "dwg";

export interface StoredCadRecord {
  id: string;
  fileName: string;
  format: CadFormat;
  fileSize: number;
  entityCount: number;
  layerCount: number;
  storageMode: Exclude<CadStorageMode, "memory">;
  /** Stored when storageMode === "fsa" */
  fileHandle?: FileSystemFileHandle;
  /** Stored when storageMode === "opfs" */
  opfsFileName?: string;
  /** Stored when storageMode === "idb" (fallback when OPFS is unavailable) */
  fileData?: ArrayBuffer;
  createdAt: number;
  updatedAt: number;
}

const CAD_DB_NAME = "pwautil_cad_db";
const CAD_DB_VERSION = 1;
const CAD_STORE = "drawings";
const OPFS_DIR_NAME = "pwautil-cad-drawings";
const LAST_CAD_KEY = "pwautil:cad-editor:last_drawing";

export const DXF_MIME = "application/dxf";
export const DWG_MIME = "application/acad";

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

function openCadDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(CAD_DB_NAME, CAD_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CAD_STORE)) {
        const store = db.createObjectStore(CAD_STORE, { keyPath: "id" });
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

export function detectCadFormat(fileName: string): CadFormat {
  return fileName.trim().toLowerCase().endsWith(".dwg") ? "dwg" : "dxf";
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

export function generateCadId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `cad-${crypto.randomUUID()}`;
  }
  return `cad-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getLastOpenedCadId(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(LAST_CAD_KEY);
  } catch {
    return null;
  }
}

export function setLastOpenedCadId(id: string | null): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (id) {
      localStorage.setItem(LAST_CAD_KEY, id);
    } else {
      localStorage.removeItem(LAST_CAD_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function openCadWithPicker(): Promise<{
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
          description: "CAD Drawings (.dwg, .dxf)",
          accept: {
            [DWG_MIME]: [".dwg"],
            [DXF_MIME]: [".dxf"],
            "application/octet-stream": [".dwg", ".dxf"],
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

export async function saveDxfWithPicker(
  suggestedName: string,
  data: string | Uint8Array | Blob,
): Promise<FileSystemFileHandle | null> {
  const picker = (window as WindowWithFilePickers).showSaveFilePicker;
  if (!picker) return null;
  const finalName = suggestedName.toLowerCase().endsWith(".dxf")
    ? suggestedName
    : `${suggestedName.replace(/\.[^.]+$/, "")}.dxf`;
  try {
    const handle = await picker({
      suggestedName: finalName,
      excludeAcceptAllOption: false,
      types: [
        {
          description: "AutoCAD DXF Drawing (.dxf)",
          accept: {
            [DXF_MIME]: [".dxf"],
            "text/plain": [".dxf"],
          },
        },
      ],
    });
    await writeDataToHandle(handle, data);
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

export async function writeDataToHandle(
  handle: FileSystemFileHandle,
  data: string | Uint8Array | Blob,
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
    if (typeof data === "string") {
      await writable.write(data);
    } else if (data instanceof Blob) {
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
  drawingId: string,
  data: Uint8Array | Blob | ArrayBuffer,
  format: CadFormat,
): Promise<string> {
  const dir = await getOpfsDir(true);
  const safeName = `${drawingId.replace(/[^a-zA-Z0-9_-]/g, "_")}.${format}`;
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
    const format = detectCadFormat(originalFileName);
    return new File([blob], originalFileName, {
      type: format === "dwg" ? DWG_MIME : DXF_MIME,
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

export async function clearOpfsDrawings(): Promise<void> {
  if (!supportsOpfs()) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(OPFS_DIR_NAME, { recursive: true });
  } catch {
    // ignore
  }
}

export async function saveCadRecord(record: StoredCadRecord): Promise<void> {
  const db = await openCadDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CAD_STORE, "readwrite");
    tx.objectStore(CAD_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function getCadRecord(id: string): Promise<StoredCadRecord | null> {
  try {
    const db = await openCadDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(CAD_STORE, "readonly");
      const req = tx.objectStore(CAD_STORE).get(id);
      req.onsuccess = () => resolve((req.result as StoredCadRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listCadRecords(): Promise<StoredCadRecord[]> {
  try {
    const db = await openCadDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(CAD_STORE, "readonly");
      const req = tx.objectStore(CAD_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result as StoredCadRecord[]) || [];
        list.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function findExistingCadHandleRecord(
  handle: FileSystemFileHandle,
): Promise<StoredCadRecord | null> {
  const records = await listCadRecords();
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

export async function deleteCadRecord(id: string): Promise<void> {
  try {
    const existing = await getCadRecord(id);
    if (existing?.storageMode === "opfs" && existing.opfsFileName) {
      await deleteFileFromOpfs(existing.opfsFileName);
    }
    const db = await openCadDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CAD_STORE, "readwrite");
      tx.objectStore(CAD_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    if (getLastOpenedCadId() === id) {
      setLastOpenedCadId(null);
    }
  } catch {
    // ignore cleanup errors
  }
}

export async function clearAllCadRecords(): Promise<void> {
  try {
    await clearOpfsDrawings();
    const db = await openCadDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CAD_STORE, "readwrite");
      tx.objectStore(CAD_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    setLastOpenedCadId(null);
  } catch {
    // ignore cleanup errors
  }
}

/**
 * Persist a CAD file (DXF or DWG bytes) into OPFS (with IndexedDB ArrayBuffer
 * fallback) and store its metadata record in IndexedDB.
 */
export async function persistCadToBrowserStorage(params: {
  id: string;
  fileName: string;
  format: CadFormat;
  entityCount: number;
  layerCount: number;
  bytes: Uint8Array;
  createdAt?: number;
  previousOpfsFileName?: string;
}): Promise<StoredCadRecord> {
  const now = Date.now();
  const createdAt = params.createdAt ?? now;
  const copy = new Uint8Array(params.bytes.byteLength);
  copy.set(params.bytes);

  if (supportsOpfs()) {
    try {
      const opfsFileName = await saveBytesToOpfs(params.id, copy, params.format);
      if (params.previousOpfsFileName && params.previousOpfsFileName !== opfsFileName) {
        await deleteFileFromOpfs(params.previousOpfsFileName);
      }
      const record: StoredCadRecord = {
        id: params.id,
        fileName: params.fileName,
        format: params.format,
        fileSize: copy.byteLength,
        entityCount: params.entityCount,
        layerCount: params.layerCount,
        storageMode: "opfs",
        opfsFileName,
        createdAt,
        updatedAt: now,
      };
      await saveCadRecord(record);
      return record;
    } catch {
      // Fall through to IndexedDB storage if OPFS fails (e.g. private browsing)
    }
  }

  const record: StoredCadRecord = {
    id: params.id,
    fileName: params.fileName,
    format: params.format,
    fileSize: copy.byteLength,
    entityCount: params.entityCount,
    layerCount: params.layerCount,
    storageMode: "idb",
    fileData: copy.buffer,
    createdAt,
    updatedAt: now,
  };
  await saveCadRecord(record);
  return record;
}
