export type DocumentToolId =
  | "word"
  | "excel"
  | "markdown"
  | "rich-text-editor"
  | "svg-editor"
  | "whiteboard"
  | "mermaid"
  | "wifi-planner"
  | "http-builder"
  | "adblock-rules"
  | "solitaire"
  | "spider-solitaire"
  | "freecell"
  | "tripeaks-solitaire"
  | "pyramid-solitaire"
  | "minesweeper"
  | "chess"
  | "xiangqi"
  | "shogi"
  | "doushouqi"
  | "weiqi"
  | "gomoku"
  | "reversi"
  | "checkers"
  | "backgammon"
  | "sudoku"
  | "picross"
  | "huarongdao";

export const DOCUMENT_TOOL_IDS: readonly DocumentToolId[] = [
  "word",
  "excel",
  "markdown",
  "rich-text-editor",
  "svg-editor",
  "whiteboard",
  "mermaid",
  "wifi-planner",
  "http-builder",
  "adblock-rules",
  "solitaire",
  "spider-solitaire",
  "freecell",
  "tripeaks-solitaire",
  "pyramid-solitaire",
  "minesweeper",
  "chess",
  "xiangqi",
  "shogi",
  "doushouqi",
  "weiqi",
  "gomoku",
  "reversi",
  "checkers",
  "backgammon",
  "sudoku",
  "picross",
  "huarongdao",
];

export function isDocumentToolId(id: string): id is DocumentToolId {
  return (DOCUMENT_TOOL_IDS as readonly string[]).includes(id);
}

export interface StoredDocument<TPayload = unknown> {
  id: string;
  toolId: DocumentToolId;
  fileName: string;
  createdAt: number;
  updatedAt: number;
  size: number;
  payload: TPayload;
}

const DOC_DB_NAME = "pwautil_documents_db";
const DOC_DB_VERSION = 1;
const DOC_STORE_NAME = "documents";
const LAST_DOC_PREFIX = "pwautil:last_doc:";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDocDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DOC_DB_NAME, DOC_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DOC_STORE_NAME)) {
        const store = db.createObjectStore(DOC_STORE_NAME, { keyPath: "id" });
        store.createIndex("toolId", "toolId", { unique: false });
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

export function generateDocId(toolId: DocumentToolId): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${toolId}-${crypto.randomUUID()}`;
  }
  return `${toolId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function saveDocument<TPayload>(doc: StoredDocument<TPayload>): Promise<void> {
  const db = await openDocDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DOC_STORE_NAME, "readwrite");
    tx.objectStore(DOC_STORE_NAME).put(doc);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function updateDocumentMeta(
  id: string,
  patch: { fileName?: string; updatedAt?: number },
): Promise<StoredDocument | null> {
  const db = await openDocDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DOC_STORE_NAME, "readwrite");
    const store = tx.objectStore(DOC_STORE_NAME);
    const getReq = store.get(id);
    let updated: StoredDocument | null = null;

    getReq.onsuccess = () => {
      const existing = getReq.result as StoredDocument | undefined;
      if (!existing) return;
      updated = {
        ...existing,
        fileName: patch.fileName ?? existing.fileName,
        updatedAt: patch.updatedAt ?? Date.now(),
      };
      store.put(updated);
    };

    tx.oncomplete = () => resolve(updated);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function getDocument<TPayload = unknown>(id: string): Promise<StoredDocument<TPayload> | null> {
  try {
    const db = await openDocDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DOC_STORE_NAME, "readonly");
      const req = tx.objectStore(DOC_STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredDocument<TPayload> | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listDocumentsByTool<TPayload = unknown>(
  toolId: DocumentToolId,
): Promise<StoredDocument<TPayload>[]> {
  try {
    const db = await openDocDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DOC_STORE_NAME, "readonly");
      const index = tx.objectStore(DOC_STORE_NAME).index("toolId");
      const req = index.getAll(toolId);
      req.onsuccess = () => {
        const list = (req.result as StoredDocument<TPayload>[]) || [];
        list.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getLatestDocument<TPayload = unknown>(
  toolId: DocumentToolId,
): Promise<StoredDocument<TPayload> | null> {
  try {
    const db = await openDocDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DOC_STORE_NAME, "readonly");
      const index = tx.objectStore(DOC_STORE_NAME).index("toolId");
      const req = index.getAll(toolId);
      req.onsuccess = () => {
        const list = (req.result as StoredDocument<TPayload>[]) || [];
        if (list.length === 0) {
          resolve(null);
          return;
        }
        list.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(list[0]);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteDocument(id: string): Promise<void> {
  try {
    const db = await openDocDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DOC_STORE_NAME, "readwrite");
      tx.objectStore(DOC_STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore storage errors on cleanup
  }
}

export async function deleteDocumentsByTool(toolId?: DocumentToolId): Promise<void> {
  try {
    const db = await openDocDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DOC_STORE_NAME, "readwrite");
      const store = tx.objectStore(DOC_STORE_NAME);
      if (!toolId) {
        store.clear();
      } else {
        const index = store.index("toolId");
        const cursorReq = index.openKeyCursor(IDBKeyRange.only(toolId));
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            store.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore storage errors on cleanup
  }
}

export function getLastOpenedDocId(toolId: DocumentToolId): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(`${LAST_DOC_PREFIX}${toolId}`);
  } catch {
    return null;
  }
}

export function setLastOpenedDocId(toolId: DocumentToolId, id: string | null): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (id) {
      localStorage.setItem(`${LAST_DOC_PREFIX}${toolId}`, id);
    } else {
      localStorage.removeItem(`${LAST_DOC_PREFIX}${toolId}`);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Schedule work on an idle browser frame so auto-save serialization never blocks UI input.
 */
export function scheduleIdle(fn: () => void, timeoutMs = 1000): () => void {
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(() => fn(), { timeout: timeoutMs });
    return () => window.cancelIdleCallback(id);
  }
  const timer = setTimeout(fn, 0);
  return () => clearTimeout(timer);
}
