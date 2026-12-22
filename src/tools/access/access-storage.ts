import type { AccessFileRecord } from "./types";

const DB_NAME = "pwautil_access_db";
const DB_VERSION = 1;
const FILES_STORE = "files";

type PermissionMode = "read" | "readwrite";

interface HandleWithPermission extends FileSystemFileHandle {
  queryPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>;
}

interface WindowWithFsa extends Window {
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

function openAccessDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FILES_STORE)) {
        const store = db.createObjectStore(FILES_STORE, { keyPath: "id" });
        store.createIndex("lastOpenedAt", "lastOpenedAt", { unique: false });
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

export function supportsOpenFilePicker(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as WindowWithFsa).showOpenFilePicker === "function"
  );
}

export function generateAccessRecordId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `access-${crypto.randomUUID()}`;
  }
  return `access-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function pickAccessFileWithFsa(): Promise<FileSystemFileHandle | null> {
  const picker = (window as WindowWithFsa).showOpenFilePicker;
  if (!picker) return null;
  try {
    const handles = await picker({
      id: "pwautil-access-db",
      multiple: false,
      excludeAcceptAllOption: false,
      types: [
        {
          description: "Microsoft Access Database (.mdb, .accdb)",
          accept: {
            "application/x-msaccess": [".mdb", ".accdb", ".mde", ".accde"],
            "application/msaccess": [".mdb", ".accdb"],
          },
        },
      ],
    });
    return handles?.[0] ?? null;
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
  handle: FileSystemFileHandle,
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
  handle: FileSystemFileHandle,
  requestIfNeeded: boolean,
): Promise<boolean> {
  let state = await queryHandlePermission(handle);
  if (state === "granted") return true;
  if (!requestIfNeeded) return false;
  state = await requestHandlePermission(handle);
  return state === "granted";
}

export async function saveAccessRecord(record: AccessFileRecord): Promise<void> {
  const db = await openAccessDB();
  // Plain, proxy-free copy for IndexedDB structured cloning
  const plain: AccessFileRecord = {
    id: record.id,
    name: record.name,
    size: record.size,
    storageMode: record.storageMode,
    fileHandle: record.fileHandle,
    tableCount: record.tableCount,
    lastTable: record.lastTable,
    createdAt: record.createdAt,
    lastOpenedAt: record.lastOpenedAt,
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FILES_STORE, "readwrite");
    tx.objectStore(FILES_STORE).put(plain);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function getAccessRecord(id: string): Promise<AccessFileRecord | null> {
  try {
    const db = await openAccessDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(FILES_STORE, "readonly");
      const req = tx.objectStore(FILES_STORE).get(id);
      req.onsuccess = () => resolve((req.result as AccessFileRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listAccessRecords(): Promise<AccessFileRecord[]> {
  try {
    const db = await openAccessDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(FILES_STORE, "readonly");
      const req = tx.objectStore(FILES_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result as AccessFileRecord[]) || [];
        list.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function findExistingAccessRecordByHandle(
  handle: FileSystemFileHandle,
): Promise<AccessFileRecord | null> {
  const records = await listAccessRecords();
  for (const r of records) {
    if (r.storageMode === "fsa" && r.fileHandle) {
      try {
        if (await r.fileHandle.isSameEntry(handle)) {
          return r;
        }
      } catch {
        // Ignore stale or inaccessible handle
      }
    }
  }
  return null;
}

export async function deleteAccessRecord(id: string): Promise<void> {
  try {
    const db = await openAccessDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FILES_STORE, "readwrite");
      tx.objectStore(FILES_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore cleanup errors
  }
}

export async function clearAllAccessRecords(): Promise<void> {
  try {
    const db = await openAccessDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FILES_STORE, "readwrite");
      tx.objectStore(FILES_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore cleanup errors
  }
}
