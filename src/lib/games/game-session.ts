import { router } from "../router/router.svelte";
import {
  generateDocId,
  getDocument,
  getLastOpenedDocId,
  getLatestDocument,
  saveDocument,
  setLastOpenedDocId,
  type DocumentToolId,
} from "../storage/documents";
import { historyStore } from "../storage/history.svelte";

export interface LoadedGameSession<T> {
  docId: string;
  createdAt: number;
  state: T;
  restored: boolean;
}

export interface GameHistoryMeta {
  summary: string;
  inputPreview: string;
  outputPreview: string;
}

/**
 * Load an existing saved game session (from URL `?doc=`, last opened ID, or latest saved record),
 * or create a fresh session if none exists.
 */
export async function loadOrCreateGameSession<T>(
  toolId: DocumentToolId,
  createFresh: () => T,
  validate?: (raw: unknown) => raw is T,
): Promise<LoadedGameSession<T>> {
  const sp = router.getQueryParams();
  const urlDocId = sp.get("doc");

  const tryLoad = async (id: string | null): Promise<LoadedGameSession<T> | null> => {
    if (!id) return null;
    const doc = await getDocument<T>(id);
    if (!doc || doc.toolId !== toolId) return null;
    if (validate && !validate(doc.payload)) return null;
    return {
      docId: doc.id,
      createdAt: doc.createdAt,
      state: doc.payload,
      restored: true,
    };
  };

  if (urlDocId) {
    const loaded = await tryLoad(urlDocId);
    if (loaded) {
      setLastOpenedDocId(toolId, loaded.docId);
      return loaded;
    }
  }

  const lastId = getLastOpenedDocId(toolId);
  if (lastId) {
    const loaded = await tryLoad(lastId);
    if (loaded) {
      router.replaceQuery({ doc: loaded.docId });
      return loaded;
    }
  }

  const latest = await getLatestDocument<T>(toolId);
  if (latest && (!validate || validate(latest.payload))) {
    setLastOpenedDocId(toolId, latest.id);
    router.replaceQuery({ doc: latest.id });
    return {
      docId: latest.id,
      createdAt: latest.createdAt,
      state: latest.payload,
      restored: true,
    };
  }

  const docId = generateDocId(toolId);
  const createdAt = Date.now();
  const state = createFresh();
  setLastOpenedDocId(toolId, docId);
  router.replaceQuery({ doc: docId });
  return { docId, createdAt, state, restored: false };
}

/**
 * Create a brand-new game session ID (preserving previous sessions in history).
 */
export function startNewGameSessionId(toolId: DocumentToolId): { docId: string; createdAt: number } {
  const docId = generateDocId(toolId);
  const createdAt = Date.now();
  setLastOpenedDocId(toolId, docId);
  router.replaceQuery({ doc: docId });
  return { docId, createdAt };
}

/**
 * Persist game state to IndexedDB and upsert the corresponding entry in tool History.
 */
export async function persistGameSession<T>(
  toolId: DocumentToolId,
  docId: string,
  createdAt: number,
  state: T,
  meta: GameHistoryMeta,
): Promise<void> {
  const updatedAt = Date.now();
  let size = 0;
  try {
    size = JSON.stringify(state).length;
  } catch {
    size = 0;
  }

  try {
    await saveDocument<T>({
      id: docId,
      toolId,
      fileName: meta.summary,
      createdAt,
      updatedAt,
      size,
      payload: state,
    });
  } catch {
    // ignore IDB write errors in private mode
  }

  setLastOpenedDocId(toolId, docId);

  await historyStore.upsert({
    id: docId,
    toolId,
    timestamp: updatedAt,
    summary: meta.summary,
    inputPreview: meta.inputPreview,
    outputPreview: meta.outputPreview,
    params: { doc: docId },
  });
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
