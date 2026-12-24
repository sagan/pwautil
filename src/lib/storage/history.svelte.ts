import {
  DOCUMENT_TOOL_IDS,
  deleteDocument,
  deleteDocumentsByTool,
  getLastOpenedDocId,
  isDocumentToolId,
  setLastOpenedDocId,
} from "./documents";
import {
  clearAllBookRecords,
  deleteBookRecord,
} from "../../tools/document-reader/reader-storage";
import {
  clearAllPresentationRecords,
  deletePresentationRecord,
} from "../../tools/powerpoint/pptx-storage";
import {
  clearAllRecordingRecords,
  deleteRecordingRecord,
} from "../../tools/audio-recorder/recorder-storage";
import {
  clearAllMediaSessions,
  deleteMediaSession,
} from "../../tools/media-player/player-storage";
import {
  clearAllViewerSessions,
  deleteViewerSession,
} from "../../tools/image-viewer/viewer-storage";
import {
  clearAllAccessRecords,
  deleteAccessRecord,
} from "../../tools/access/access-storage";
import {
  clearAllCadRecords,
  deleteCadRecord,
} from "../../tools/cad-editor/cad-storage";

export interface HistoryEntry {
  id: string;
  toolId: string;
  timestamp: number;
  summary: string;
  inputPreview: string;
  outputPreview: string;
  params: Record<string, string | number | boolean>;
}

const DB_NAME = "pwautil_db";
const DB_VERSION = 1;
const STORE_NAME = "history";
const LS_HISTORY_KEY = "pwautil:history_fallback";
const LS_FAVORITES_KEY = "pwautil:favorites";
const MAX_ENTRIES = 300;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("toolId", "toolId", { unique: false });
        store.createIndex("timestamp", "timestamp", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function truncate(text: string, max = 280): string {
  if (!text) return "";
  return text.length > max ? text.slice(0, max) + "…" : text;
}

class HistoryStore {
  entries = $state<HistoryEntry[]>([]);
  favorites = $state<string[]>([]);
  loaded = $state(false);
  private db: IDBDatabase | null = null;
  private useFallback = false;
  private saveTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor() {
    this.loadFavorites();
    this.init();
  }

  private loadFavorites() {
    if (typeof localStorage === "undefined") return;
    try {
      const raw = localStorage.getItem(LS_FAVORITES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) this.favorites = parsed;
      }
    } catch {
      // ignore
    }
  }

  toggleFavorite(toolId: string) {
    if (this.favorites.includes(toolId)) {
      this.favorites = this.favorites.filter((id) => id !== toolId);
    } else {
      this.favorites = [toolId, ...this.favorites];
    }
    try {
      localStorage.setItem(LS_FAVORITES_KEY, JSON.stringify(this.favorites));
    } catch {
      // ignore
    }
  }

  isFavorite(toolId: string): boolean {
    return this.favorites.includes(toolId);
  }

  private async init() {
    try {
      this.db = await openDB();
      await this.loadAllFromIDB();
    } catch {
      this.useFallback = true;
      this.loadAllFromLocalStorage();
    } finally {
      this.loaded = true;
    }
  }

  private loadAllFromIDB(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.db) return resolve();
      const tx = this.db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = (req.result as HistoryEntry[]) || [];
        list.sort((a, b) => b.timestamp - a.timestamp);
        this.entries = list;
        resolve();
      };
      req.onerror = () => reject(req.error);
    });
  }

  private loadAllFromLocalStorage() {
    try {
      const raw = localStorage.getItem(LS_HISTORY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as HistoryEntry[];
        parsed.sort((a, b) => b.timestamp - a.timestamp);
        this.entries = parsed;
      }
    } catch {
      this.entries = [];
    }
  }

  private persistFallback() {
    try {
      localStorage.setItem(LS_HISTORY_KEY, JSON.stringify(this.entries.slice(0, MAX_ENTRIES)));
    } catch {
      // ignore quota errors
    }
  }

  /**
   * Automatically record tool usage with debouncing and deduplication.
   */
  recordDebounced(
    toolId: string,
    payload: {
      summary: string;
      inputPreview: string;
      outputPreview: string;
      params: Record<string, string | number | boolean>;
    },
    delayMs = 1500,
  ) {
    const existing = this.saveTimers.get(toolId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.saveTimers.delete(toolId);
      this.add(toolId, payload);
    }, delayMs);
    this.saveTimers.set(toolId, timer);
  }

  async add(
    toolId: string,
    payload: {
      summary: string;
      inputPreview: string;
      outputPreview: string;
      params: Record<string, string | number | boolean>;
    },
  ) {
    const inputPreview = truncate(payload.inputPreview, 300);
    const outputPreview = truncate(payload.outputPreview, 300);
    if (!inputPreview && !outputPreview) return;

    // Deduplicate against the most recent entry for this tool
    const latestForTool = this.entries.find((e) => e.toolId === toolId);
    if (latestForTool && latestForTool.inputPreview === inputPreview && latestForTool.outputPreview === outputPreview) {
      return;
    }

    // Strip oversized values from params before storing
    const cleanParams: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(payload.params)) {
      if (typeof v === "string" && v.length > 16000) {
        cleanParams[k] = v.slice(0, 16000);
      } else {
        cleanParams[k] = v;
      }
    }

    const entry: HistoryEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      toolId,
      timestamp: Date.now(),
      summary: truncate(payload.summary, 120),
      inputPreview,
      outputPreview,
      params: cleanParams,
    };

    this.entries = [entry, ...this.entries].slice(0, MAX_ENTRIES);

    if (this.useFallback || !this.db) {
      this.persistFallback();
      return;
    }

    try {
      const tx = this.db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(entry);
    } catch {
      this.persistFallback();
    }
  }

  /**
   * Insert or update an existing history entry by its stable ID (e.g. a persisted document ID),
   * keeping the history list ordered by most recently updated.
   */
  async upsert(payload: {
    id: string;
    toolId: string;
    timestamp?: number;
    summary: string;
    inputPreview: string;
    outputPreview: string;
    params: Record<string, string | number | boolean>;
  }) {
    const cleanParams: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(payload.params)) {
      if (typeof v === "string" && v.length > 16000) {
        cleanParams[k] = v.slice(0, 16000);
      } else {
        cleanParams[k] = v;
      }
    }

    const entry: HistoryEntry = {
      id: payload.id,
      toolId: payload.toolId,
      timestamp: payload.timestamp ?? Date.now(),
      summary: truncate(payload.summary, 120),
      inputPreview: truncate(payload.inputPreview, 300),
      outputPreview: truncate(payload.outputPreview, 300),
      params: cleanParams,
    };

    const rest = this.entries.filter((e) => e.id !== entry.id);
    this.entries = [entry, ...rest].sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_ENTRIES);

    if (this.useFallback || !this.db) {
      this.persistFallback();
      return;
    }

    try {
      const tx = this.db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(entry);
    } catch {
      this.persistFallback();
    }
  }

  forTool(toolId: string): HistoryEntry[] {
    return this.entries.filter((e) => e.toolId === toolId);
  }

  latestForTool(toolId: string): HistoryEntry | undefined {
    return this.entries.find((e) => e.toolId === toolId);
  }

  recentToolIds(limit = 6): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const e of this.entries) {
      if (!seen.has(e.toolId)) {
        seen.add(e.toolId);
        result.push(e.toolId);
        if (result.length >= limit) break;
      }
    }
    return result;
  }

  async remove(id: string) {
    const existing = this.entries.find((e) => e.id === id);
    this.entries = this.entries.filter((e) => e.id !== id);

    if (existing && isDocumentToolId(existing.toolId)) {
      const docToolId = existing.toolId;
      void deleteDocument(id);
      if (getLastOpenedDocId(docToolId) === id) {
        setLastOpenedDocId(docToolId, null);
      }
    } else if (existing?.toolId === "document-reader") {
      void deleteBookRecord(id);
    } else if (existing?.toolId === "powerpoint") {
      void deletePresentationRecord(id);
    } else if (existing?.toolId === "audio-recorder") {
      void deleteRecordingRecord(id);
    } else if (existing?.toolId === "media-player") {
      void deleteMediaSession(id);
    } else if (existing?.toolId === "image-viewer") {
      void deleteViewerSession(id);
    } else if (existing?.toolId === "access") {
      void deleteAccessRecord(id);
    } else if (existing?.toolId === "cad-editor") {
      void deleteCadRecord(id);
    }

    if (this.useFallback || !this.db) {
      this.persistFallback();
      return;
    }
    try {
      const tx = this.db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
    } catch {
      // ignore
    }
  }

  async clearAll(toolId?: string) {
    if (toolId) {
      const toRemove = this.entries.filter((e) => e.toolId === toolId).map((e) => e.id);
      this.entries = this.entries.filter((e) => e.toolId !== toolId);
      if (isDocumentToolId(toolId)) {
        void deleteDocumentsByTool(toolId);
        setLastOpenedDocId(toolId, null);
      } else if (toolId === "document-reader") {
        void clearAllBookRecords();
      } else if (toolId === "powerpoint") {
        void clearAllPresentationRecords();
      } else if (toolId === "audio-recorder") {
        void clearAllRecordingRecords();
      } else if (toolId === "media-player") {
        void clearAllMediaSessions();
      } else if (toolId === "image-viewer") {
        void clearAllViewerSessions();
      } else if (toolId === "access") {
        void clearAllAccessRecords();
      } else if (toolId === "cad-editor") {
        void clearAllCadRecords();
      }
      if (this.useFallback || !this.db) {
        this.persistFallback();
        return;
      }
      try {
        const tx = this.db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        for (const id of toRemove) store.delete(id);
      } catch {
        // ignore
      }
    } else {
      this.entries = [];
      void deleteDocumentsByTool();
      void clearAllBookRecords();
      void clearAllPresentationRecords();
      void clearAllRecordingRecords();
      void clearAllMediaSessions();
      void clearAllViewerSessions();
      void clearAllAccessRecords();
      void clearAllCadRecords();
      for (const docToolId of DOCUMENT_TOOL_IDS) {
        setLastOpenedDocId(docToolId, null);
      }
      if (this.useFallback || !this.db) {
        this.persistFallback();
        return;
      }
      try {
        const tx = this.db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
      } catch {
        // ignore
      }
    }
  }
}

export const historyStore = new HistoryStore();
