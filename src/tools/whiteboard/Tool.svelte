<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import {
    formatByteSize,
    generateDocId,
    getDocument,
    getLastOpenedDocId,
    getLatestDocument,
    saveDocument,
    scheduleIdle,
    setLastOpenedDocId,
    updateDocumentMeta,
  } from "../../lib/storage/documents";
  import { themeStore } from "../../lib/theme/theme.svelte";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import {
    boundsIntersect,
    getCombinedBounds,
    getElementBounds,
    getHandleCursor,
    hitTestElement,
    hitTestSelectionHandle,
    measureTextBlock,
    normalizeElement,
    screenToWorld,
    worldToScreen,
  } from "./geometry";
  import { exportElementsToPngBlob, exportElementsToSvg, renderWhiteboardCanvas } from "./renderer";
  import {
    createElementId,
    createSeed,
    DEFAULT_STYLE,
    FILL_COLORS,
    getFontCss,
    resolveCanvasBackground,
    STROKE_COLORS,
    type Bounds,
    type CanvasBgMode,
    type FillStyle,
    type FontFamily,
    type GridMode,
    type ResizeHandle,
    type StrokeStyle,
    type StyleConfig,
    type ToolType,
    type Viewport,
    type WhiteboardDocumentPayload,
    type WhiteboardElement,
  } from "./types";

  type AutoSaveState = "idle" | "saving" | "saved" | "error";

  const MAX_UNDO = 80;
  const MIN_ZOOM = 0.15;
  const MAX_ZOOM = 5;

  let shellEl = $state<HTMLDivElement | undefined>(undefined);
  let canvasEl = $state<HTMLCanvasElement | undefined>(undefined);
  let stageEl = $state<HTMLDivElement | undefined>(undefined);
  let textInputEl = $state<HTMLTextAreaElement | undefined>(undefined);
  let imageInputEl = $state<HTMLInputElement | undefined>(undefined);
  let jsonInputEl = $state<HTMLInputElement | undefined>(undefined);

  // Document & auto-save state
  let fileName = $state(i18n.locale === "zh-CN" ? "未命名白板" : "Untitled Whiteboard");
  let saveState = $state<AutoSaveState>("idle");
  let statusMsg = $state("");
  let errorMsg = $state("");
  let exportMenuOpen = $state(false);
  let transparentExport = $state(false);
  let propsPanelOpen = $state(false);
  let isFullscreen = $state(false);
  let isDragOverFile = $state(false);

  // Board data state
  let elements = $state<WhiteboardElement[]>([]);
  let viewport = $state<Viewport>({ x: 0, y: 0, zoom: 1 });
  let gridMode = $state<GridMode>("dots");
  let canvasBg = $state<CanvasBgMode>("auto");

  // Interaction state
  let activeTool = $state<ToolType>("pen");
  let toolLocked = $state(true);
  let style = $state<StyleConfig>({ ...DEFAULT_STYLE });
  let selectedIds = $state<Set<string>>(new Set());
  let draftElement = $state<WhiteboardElement | null>(null);
  let marqueeBox = $state<Bounds | null>(null);
  let erasingIds = $state<Set<string>>(new Set());
  let spacePressed = $state(false);
  let hoverCursor = $state("crosshair");
  let isDarkTheme = $state(false);

  // Inline text editor state
  let editingText = $state<{
    id: string | null;
    worldX: number;
    worldY: number;
    value: string;
    fontSize: number;
    fontFamily: FontFamily;
    color: string;
  } | null>(null);

  // Undo / redo stacks
  let undoStack = $state<WhiteboardElement[][]>([]);
  let redoStack = $state<WhiteboardElement[][]>([]);
  let clipboardElements: WhiteboardElement[] = [];

  // Persistence bookkeeping
  let currentDocId = "";
  let docCreatedAt = Date.now();
  let lastSavedSize = 0;
  let isDirty = false;
  let isDestroyed = false;
  let saveInFlight = false;
  let saveQueued = false;
  let isReady = false;
  let rafId: number | null = null;
  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let metaDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdleSave: (() => void) | null = null;

  // Pointer tracking for mouse / touch / stylus / pinch-zoom
  const activePointers = new Map<number, { x: number; y: number }>();
  let pinchState: {
    startDist: number;
    startZoom: number;
    startMidWorld: { x: number; y: number };
  } | null = null;

  type DragMode =
    | { kind: "none" }
    | { kind: "pan"; startScreenX: number; startScreenY: number; startVpX: number; startVpY: number }
    | { kind: "draw"; startWorldX: number; startWorldY: number }
    | { kind: "move"; startWorldX: number; startWorldY: number; initialMap: Map<string, WhiteboardElement>; moved: boolean }
    | {
        kind: "resize";
        handle: ResizeHandle;
        startWorldX: number;
        startWorldY: number;
        startBounds: Bounds;
        initialMap: Map<string, WhiteboardElement>;
        moved: boolean;
      }
    | { kind: "marquee"; startWorldX: number; startWorldY: number }
    | { kind: "erase" };

  let dragMode: DragMode = { kind: "none" };

  let selectedElements = $derived(elements.filter((el) => selectedIds.has(el.id)));
  let hasSelection = $derived(selectedElements.length > 0);
  let canUndo = $derived(undoStack.length > 0);
  let canRedo = $derived(redoStack.length > 0);
  let canShowProperties = $derived(
    hasSelection ||
      activeTool === "pen" ||
      activeTool === "rect" ||
      activeTool === "diamond" ||
      activeTool === "ellipse" ||
      activeTool === "line" ||
      activeTool === "arrow" ||
      activeTool === "text",
  );
  let showProperties = $derived(propsPanelOpen && canShowProperties);

  // Keep reactive stroke style synced when single element is selected
  let effectiveStyle = $derived.by((): StyleConfig => {
    if (selectedElements.length === 1) {
      const el = selectedElements[0];
      return {
        strokeColor: el.strokeColor,
        fillColor: el.fillColor,
        fillStyle: el.fillStyle,
        strokeWidth: el.strokeWidth,
        strokeStyle: el.strokeStyle,
        roughness: el.roughness,
        opacity: el.opacity,
        fontSize: el.fontSize ?? style.fontSize,
        fontFamily: el.fontFamily ?? style.fontFamily,
        textAlign: el.textAlign ?? style.textAlign,
      };
    }
    return style;
  });

  function cloneElements(list: WhiteboardElement[]): WhiteboardElement[] {
    return list.map((el) => ({
      ...el,
      points: el.points ? el.points.map((p) => [p[0], p[1], p[2]] as [number, number, number]) : undefined,
      linePoints: el.linePoints ? el.linePoints.map((p) => [p[0], p[1]] as [number, number]) : undefined,
    }));
  }

  function defaultBlankName(): string {
    return i18n.locale === "zh-CN" ? "未命名白板" : "Untitled Whiteboard";
  }

  function cleanBoardName(name: string): string {
    return name.replace(/\.(whiteboard\.json|json|svg|png)$/i, "").trim() || defaultBlankName();
  }

  function flashStatus(msg: string) {
    statusMsg = msg;
    errorMsg = "";
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 2600);
  }

  function syncThemeDark() {
    if (typeof document === "undefined") return;
    const prevDark = isDarkTheme;
    isDarkTheme = document.documentElement.getAttribute("data-theme") === "dark";
    if (!prevDark && isDarkTheme && style.strokeColor === "#1e293b" && elements.length === 0) {
      style = { ...style, strokeColor: "#ffffff" };
    } else if (prevDark && !isDarkTheme && style.strokeColor === "#ffffff" && elements.length === 0) {
      style = { ...style, strokeColor: "#1e293b" };
    }
    scheduleRender();
  }

  function scheduleRender() {
    if (rafId !== null || typeof requestAnimationFrame === "undefined") return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (!canvasEl) return;
      renderWhiteboardCanvas(canvasEl, {
        elements,
        draftElement,
        selectedIds,
        editingTextId: editingText?.id ?? null,
        marqueeBox,
        erasingIds,
        viewport,
        gridMode,
        canvasBg,
        isDarkTheme,
        onImageLoad: scheduleRender,
      });
    });
  }

  $effect(() => {
    void themeStore.mode;
    syncThemeDark();
  });

  $effect(() => {
    void elements;
    void draftElement;
    void selectedIds;
    void editingText;
    void marqueeBox;
    void erasingIds;
    void viewport;
    void gridMode;
    void canvasBg;
    void isDarkTheme;
    scheduleRender();
  });

  // React to history drawer selection (?docId=...)
  let lastHandledQueryDocId = "";
  $effect(() => {
    void router.navigationTick;
    const qDocId = new URLSearchParams(router.search).get("docId") || "";
    if (isReady && qDocId && qDocId !== currentDocId && qDocId !== lastHandledQueryDocId) {
      lastHandledQueryDocId = qDocId;
      void openDocumentById(qDocId);
    }
  });

  // --- Undo / Redo ---
  function pushUndoSnapshot() {
    undoStack = [...undoStack.slice(-(MAX_UNDO - 1)), cloneElements(elements)];
    redoStack = [];
  }

  function undo() {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    undoStack = undoStack.slice(0, -1);
    redoStack = [...redoStack, cloneElements(elements)];
    elements = prev;
    selectedIds = new Set([...selectedIds].filter((id) => elements.some((e) => e.id === id)));
    scheduleContentAutoSave();
  }

  function redo() {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    redoStack = redoStack.slice(0, -1);
    undoStack = [...undoStack, cloneElements(elements)];
    elements = next;
    selectedIds = new Set([...selectedIds].filter((id) => elements.some((e) => e.id === id)));
    scheduleContentAutoSave();
  }

  // --- Auto-Save & History ---
  function clearScheduledSaves() {
    if (saveDebounceTimer) {
      clearTimeout(saveDebounceTimer);
      saveDebounceTimer = null;
    }
    if (metaDebounceTimer) {
      clearTimeout(metaDebounceTimer);
      metaDebounceTimer = null;
    }
    if (cancelIdleSave) {
      cancelIdleSave();
      cancelIdleSave = null;
    }
  }

  function buildHistoryPreview(list: WhiteboardElement[]): string {
    const texts = list
      .filter((el) => el.type === "text" && el.text?.trim())
      .map((el) => el.text!.trim().replace(/\s+/g, " "));
    if (texts.length > 0) {
      return texts.join(" · ").slice(0, 220);
    }
    if (list.length === 0) {
      return t("whiteboard.emptyPreview");
    }
    const counts = new Map<string, number>();
    for (const el of list) {
      counts.set(el.type, (counts.get(el.type) ?? 0) + 1);
    }
    return [...counts.entries()].map(([k, v]) => `${k}: ${v}`).join(", ");
  }

  function buildHistoryMeta(count: number, bytes: number): string {
    return `${t("whiteboard.elementsCount", { count: String(count) })} · ${formatByteSize(bytes)}`;
  }

  async function persistBoardDocument(
    docId: string,
    name: string,
    createdAt: number,
    payload: WhiteboardDocumentPayload,
  ): Promise<void> {
    const now = Date.now();
    const cleanName = cleanBoardName(name);
    const jsonStr = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(jsonStr).byteLength;

    await saveDocument<WhiteboardDocumentPayload>({
      id: docId,
      toolId: "whiteboard",
      fileName: cleanName,
      createdAt,
      updatedAt: now,
      size: bytes,
      payload,
    });

    await historyStore.upsert({
      id: docId,
      toolId: "whiteboard",
      timestamp: now,
      summary: cleanName,
      inputPreview: buildHistoryMeta(payload.elements.length, bytes),
      outputPreview: buildHistoryPreview(payload.elements),
      params: { docId },
    });

    setLastOpenedDocId("whiteboard", docId);
    if (docId === currentDocId) {
      lastSavedSize = bytes;
    }
  }

  async function runContentAutoSave(): Promise<void> {
    if (!currentDocId || !isReady) return;
    if (saveInFlight) {
      saveQueued = true;
      return;
    }

    const targetDocId = currentDocId;
    const targetName = fileName;
    const targetCreatedAt = docCreatedAt;
    const payload: WhiteboardDocumentPayload = {
      version: 1,
      elements: cloneElements(elements),
      viewport: { ...viewport },
      gridMode,
      canvasBg,
    };

    saveInFlight = true;
    isDirty = false;
    if (!isDestroyed) saveState = "saving";

    try {
      await persistBoardDocument(targetDocId, targetName, targetCreatedAt, payload);
      if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
        saveState = "saved";
      }
    } catch (err) {
      console.warn("Whiteboard auto-save failed:", err);
      if (!isDestroyed && targetDocId === currentDocId) {
        saveState = "error";
      }
    } finally {
      saveInFlight = false;
      if (saveQueued && !isDestroyed && isReady) {
        saveQueued = false;
        void runContentAutoSave();
      }
    }
  }

  function scheduleContentAutoSave(delayMs = 550) {
    if (!currentDocId || isDestroyed || !isReady) return;
    isDirty = true;
    saveState = "saving";
    clearScheduledSaves();
    saveDebounceTimer = setTimeout(() => {
      saveDebounceTimer = null;
      cancelIdleSave = scheduleIdle(() => {
        cancelIdleSave = null;
        void runContentAutoSave();
      });
    }, delayMs);
  }

  function scheduleMetaAutoSave(delayMs = 450) {
    if (!currentDocId || isDestroyed || !isReady) return;
    if (isDirty) {
      scheduleContentAutoSave(delayMs);
      return;
    }
    saveState = "saving";
    if (metaDebounceTimer) clearTimeout(metaDebounceTimer);
    metaDebounceTimer = setTimeout(() => {
      metaDebounceTimer = null;
      const targetDocId = currentDocId;
      const cleanName = cleanBoardName(fileName);
      const now = Date.now();
      const elSnapshot = elements;
      void updateDocumentMeta(targetDocId, { fileName: cleanName, updatedAt: now })
        .then(async (updated) => {
          const size = updated?.size ?? lastSavedSize;
          await historyStore.upsert({
            id: targetDocId,
            toolId: "whiteboard",
            timestamp: now,
            summary: cleanName,
            inputPreview: buildHistoryMeta(elSnapshot.length, size),
            outputPreview: buildHistoryPreview(elSnapshot),
            params: { docId: targetDocId },
          });
          setLastOpenedDocId("whiteboard", targetDocId);
          if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
            saveState = "saved";
          }
        })
        .catch((err) => {
          console.warn("Whiteboard rename auto-save failed:", err);
          if (!isDestroyed && targetDocId === currentDocId) {
            saveState = "error";
          }
        });
    }, delayMs);
  }

  function flushAutoSaveNow() {
    clearScheduledSaves();
    if (!currentDocId || !isReady || !isDirty) return;
    void runContentAutoSave();
  }

  async function createBlankBoard(statusText?: string) {
    commitEditingText();
    flushAutoSaveNow();

    const docId = generateDocId("whiteboard");
    const now = Date.now();
    const blankName = defaultBlankName();

    currentDocId = docId;
    lastHandledQueryDocId = docId;
    docCreatedAt = now;
    fileName = blankName;
    elements = [];
    selectedIds = new Set();
    undoStack = [];
    redoStack = [];
    viewport = { x: 0, y: 0, zoom: 1 };
    isDirty = false;
    saveState = "saving";

    setLastOpenedDocId("whiteboard", docId);
    router.replaceQuery({ docId });

    try {
      await persistBoardDocument(docId, blankName, now, {
        version: 1,
        elements: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        gridMode,
        canvasBg,
      });
      if (!isDestroyed && currentDocId === docId) {
        saveState = "saved";
      }
      if (statusText) flashStatus(statusText);
    } catch (err) {
      console.warn("Whiteboard create failed:", err);
      if (!isDestroyed && currentDocId === docId) {
        saveState = "error";
      }
    }
  }

  async function openDocumentById(docId: string): Promise<boolean> {
    commitEditingText();
    flushAutoSaveNow();
    const stored = await getDocument<WhiteboardDocumentPayload>(docId);
    if (!stored || stored.toolId !== "whiteboard" || !stored.payload) {
      return false;
    }

    currentDocId = stored.id;
    lastHandledQueryDocId = stored.id;
    docCreatedAt = stored.createdAt;
    lastSavedSize = stored.size;
    fileName = stored.fileName || defaultBlankName();
    elements = Array.isArray(stored.payload.elements) ? cloneElements(stored.payload.elements) : [];
    viewport = stored.payload.viewport ? { ...stored.payload.viewport } : { x: 0, y: 0, zoom: 1 };
    gridMode = stored.payload.gridMode ?? "dots";
    canvasBg = stored.payload.canvasBg ?? "auto";
    selectedIds = new Set();
    undoStack = [];
    redoStack = [];
    isDirty = false;
    saveState = "saved";
    setLastOpenedDocId("whiteboard", stored.id);
    router.replaceQuery({ docId: stored.id });

    if (!historyStore.forTool("whiteboard").some((e) => e.id === stored.id)) {
      void historyStore.upsert({
        id: stored.id,
        toolId: "whiteboard",
        timestamp: stored.updatedAt,
        summary: fileName,
        inputPreview: buildHistoryMeta(elements.length, stored.size),
        outputPreview: buildHistoryPreview(elements),
        params: { docId: stored.id },
      });
    }
    return true;
  }

  async function initBoardDocument() {
    const queryDocId = new URLSearchParams(router.search).get("docId");
    if (queryDocId && (await openDocumentById(queryDocId))) {
      isReady = true;
      return;
    }

    const lastId = getLastOpenedDocId("whiteboard");
    if (lastId && (await openDocumentById(lastId))) {
      isReady = true;
      return;
    }

    const latest = await getLatestDocument<WhiteboardDocumentPayload>("whiteboard");
    if (latest && (await openDocumentById(latest.id))) {
      isReady = true;
      return;
    }

    isReady = true;
    await createBlankBoard();
  }

  // --- Style & Selection Actions ---
  function updateStyle<K extends keyof StyleConfig>(key: K, value: StyleConfig[K]) {
    style = { ...style, [key]: value };
    if (selectedIds.size > 0) {
      pushUndoSnapshot();
      elements = elements.map((el) => {
        if (!selectedIds.has(el.id)) return el;
        const next: WhiteboardElement = { ...el, [key]: value };
        if (next.type === "text" && (key === "fontSize" || key === "fontFamily")) {
          const m = measureTextBlock(next.text ?? "", next.fontSize ?? 22, next.fontFamily);
          next.width = m.width;
          next.height = m.height;
        }
        return next;
      });
      scheduleContentAutoSave();
    }
  }

  function deleteSelected() {
    if (selectedIds.size === 0) return;
    pushUndoSnapshot();
    elements = elements.filter((el) => !selectedIds.has(el.id));
    selectedIds = new Set();
    scheduleContentAutoSave();
  }

  function duplicateSelected() {
    if (selectedIds.size === 0) return;
    pushUndoSnapshot();
    const clones: WhiteboardElement[] = [];
    const nextIds = new Set<string>();
    for (const el of elements) {
      if (!selectedIds.has(el.id)) continue;
      const copy: WhiteboardElement = {
        ...cloneElements([el])[0],
        id: createElementId(),
        seed: createSeed(),
        x: el.x + 24,
        y: el.y + 24,
      };
      clones.push(copy);
      nextIds.add(copy.id);
    }
    elements = [...elements, ...clones];
    selectedIds = nextIds;
    scheduleContentAutoSave();
  }

  function copySelectedElements() {
    if (selectedIds.size === 0) return;
    clipboardElements = cloneElements(elements.filter((el) => selectedIds.has(el.id)));
    flashStatus(t("whiteboard.copiedSelection"));
  }

  function pasteElements() {
    if (clipboardElements.length === 0) return;
    pushUndoSnapshot();
    const pasted: WhiteboardElement[] = [];
    const nextIds = new Set<string>();
    for (const el of clipboardElements) {
      const copy: WhiteboardElement = {
        ...cloneElements([el])[0],
        id: createElementId(),
        seed: createSeed(),
        x: el.x + 28,
        y: el.y + 28,
      };
      pasted.push(copy);
      nextIds.add(copy.id);
    }
    clipboardElements = cloneElements(pasted);
    elements = [...elements, ...pasted];
    selectedIds = nextIds;
    activeTool = "select";
    scheduleContentAutoSave();
  }

  function reorderSelected(direction: "front" | "back" | "forward" | "backward") {
    if (selectedIds.size === 0) return;
    pushUndoSnapshot();
    const list = [...elements];
    if (direction === "front") {
      const rest = list.filter((e) => !selectedIds.has(e.id));
      const sel = list.filter((e) => selectedIds.has(e.id));
      elements = [...rest, ...sel];
    } else if (direction === "back") {
      const rest = list.filter((e) => !selectedIds.has(e.id));
      const sel = list.filter((e) => selectedIds.has(e.id));
      elements = [...sel, ...rest];
    } else if (direction === "forward") {
      for (let i = list.length - 2; i >= 0; i--) {
        if (selectedIds.has(list[i].id) && !selectedIds.has(list[i + 1].id)) {
          [list[i], list[i + 1]] = [list[i + 1], list[i]];
        }
      }
      elements = list;
    } else if (direction === "backward") {
      for (let i = 1; i < list.length; i++) {
        if (selectedIds.has(list[i].id) && !selectedIds.has(list[i - 1].id)) {
          [list[i], list[i - 1]] = [list[i - 1], list[i]];
        }
      }
      elements = list;
    }
    scheduleContentAutoSave();
  }

  function clearCanvas() {
    if (elements.length === 0) return;
    commitEditingText();
    pushUndoSnapshot();
    elements = [];
    selectedIds = new Set();
    scheduleContentAutoSave();
    flashStatus(t("whiteboard.cleared"));
  }

  // --- Viewport / Zoom ---
  function zoomAt(factor: number, screenX?: number, screenY?: number) {
    if (!canvasEl) return;
    const rect = canvasEl.getBoundingClientRect();
    const cx = screenX ?? rect.width / 2;
    const cy = screenY ?? rect.height / 2;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, viewport.zoom * factor));
    const ratio = nextZoom / viewport.zoom;
    viewport = {
      x: cx - (cx - viewport.x) * ratio,
      y: cy - (cy - viewport.y) * ratio,
      zoom: nextZoom,
    };
  }

  function resetZoom() {
    viewport = { x: 0, y: 0, zoom: 1 };
  }

  function fitToContent() {
    if (!canvasEl || elements.length === 0) {
      resetZoom();
      return;
    }
    const bounds = getCombinedBounds(elements);
    if (!bounds) return;
    const rect = canvasEl.getBoundingClientRect();
    const pad = 64;
    const availW = Math.max(100, rect.width - pad * 2);
    const availH = Math.max(100, rect.height - pad * 2);
    const nextZoom = Math.max(
      MIN_ZOOM,
      Math.min(1.5, Math.min(availW / Math.max(1, bounds.width), availH / Math.max(1, bounds.height))),
    );
    viewport = {
      x: rect.width / 2 - (bounds.x + bounds.width / 2) * nextZoom,
      y: rect.height / 2 - (bounds.y + bounds.height / 2) * nextZoom,
      zoom: nextZoom,
    };
  }

  function cycleGridMode() {
    const order: GridMode[] = ["dots", "grid", "none"];
    gridMode = order[(order.indexOf(gridMode) + 1) % order.length];
    scheduleContentAutoSave();
  }

  function cycleCanvasBg() {
    const order: CanvasBgMode[] = ["auto", "white", "paper", "dark"];
    canvasBg = order[(order.indexOf(canvasBg) + 1) % order.length];
    scheduleContentAutoSave();
  }

  async function toggleFullscreen() {
    if (isFullscreen) {
      if (typeof document !== "undefined" && document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // ignore
        }
      }
      isFullscreen = false;
      scheduleRender();
      return;
    }

    isFullscreen = true;
    if (shellEl && typeof shellEl.requestFullscreen === "function") {
      try {
        await shellEl.requestFullscreen();
      } catch {
        // Fallback to CSS fixed fullscreen
      }
    }
    scheduleRender();
  }

  function handleFullscreenChange() {
    if (typeof document === "undefined") return;
    if (!document.fullscreenElement && isFullscreen) {
      isFullscreen = false;
    } else if (document.fullscreenElement === shellEl) {
      isFullscreen = true;
    }
    scheduleRender();
  }

  // --- Inline Text Editing ---
  let textEditOpening = false;

  function autoResizeTextOverlay() {
    if (!textInputEl || !editingText) return;
    const m = measureTextBlock(editingText.value || t("whiteboard.textPlaceholder"), editingText.fontSize, editingText.fontFamily);
    const w = Math.max(140, Math.ceil(m.width * viewport.zoom) + 24);
    const h = Math.max(36, Math.ceil(m.height * viewport.zoom) + 12);
    textInputEl.style.width = `${w}px`;
    textInputEl.style.height = `${h}px`;
  }

  async function startTextEdit(worldX: number, worldY: number, existing?: WhiteboardElement) {
    textEditOpening = true;
    if (existing) {
      editingText = {
        id: existing.id,
        worldX: existing.x,
        worldY: existing.y,
        value: existing.text ?? "",
        fontSize: existing.fontSize ?? 22,
        fontFamily: existing.fontFamily ?? "hand",
        color: existing.strokeColor,
      };
    } else {
      editingText = {
        id: null,
        worldX,
        worldY,
        value: "",
        fontSize: style.fontSize,
        fontFamily: style.fontFamily,
        color: style.strokeColor,
      };
    }
    await tick();
    autoResizeTextOverlay();
    requestAnimationFrame(() => {
      textInputEl?.focus();
      if (existing && textInputEl) {
        textInputEl.setSelectionRange(textInputEl.value.length, textInputEl.value.length);
      }
      textEditOpening = false;
    });
  }

  function commitEditingText() {
    if (!editingText || textEditOpening) return;
    const current = editingText;
    editingText = null;
    const trimmed = current.value.replace(/\s+$/, "");

    if (current.id) {
      if (!trimmed) {
        pushUndoSnapshot();
        elements = elements.filter((e) => e.id !== current.id);
        selectedIds = new Set();
        scheduleContentAutoSave();
        return;
      }
      const existing = elements.find((e) => e.id === current.id);
      if (existing && existing.text !== trimmed) {
        pushUndoSnapshot();
        const m = measureTextBlock(trimmed, current.fontSize, current.fontFamily);
        elements = elements.map((e) =>
          e.id === current.id ? { ...e, text: trimmed, width: m.width, height: m.height } : e,
        );
        scheduleContentAutoSave();
      }
    } else if (trimmed) {
      pushUndoSnapshot();
      const m = measureTextBlock(trimmed, current.fontSize, current.fontFamily);
      const newEl: WhiteboardElement = {
        id: createElementId(),
        type: "text",
        x: current.worldX,
        y: current.worldY,
        width: m.width,
        height: m.height,
        strokeColor: current.color,
        fillColor: "transparent",
        fillStyle: style.fillStyle,
        strokeWidth: style.strokeWidth,
        strokeStyle: "solid",
        roughness: 0,
        opacity: style.opacity,
        seed: createSeed(),
        text: trimmed,
        fontSize: current.fontSize,
        fontFamily: current.fontFamily,
        textAlign: style.textAlign,
      };
      elements = [...elements, newEl];
      selectedIds = new Set([newEl.id]);
      if (!toolLocked) activeTool = "select";
      scheduleContentAutoSave();
    }
  }

  // --- Image & JSON Import ---
  function insertImageFile(file: File, dropWorld?: { x: number; y: number }) {
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) return;
      const img = new Image();
      img.onload = () => {
        const maxDim = 480;
        let w = img.naturalWidth || 320;
        let h = img.naturalHeight || 240;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.round(w * ratio);
          h = Math.round(h * ratio);
        }
        let cx = dropWorld?.x;
        let cy = dropWorld?.y;
        if (cx === undefined || cy === undefined) {
          const rect = canvasEl?.getBoundingClientRect();
          const center = screenToWorld((rect?.width ?? 800) / 2, (rect?.height ?? 600) / 2, viewport);
          cx = center.x;
          cy = center.y;
        }
        pushUndoSnapshot();
        const el: WhiteboardElement = {
          id: createElementId(),
          type: "image",
          x: cx - w / 2,
          y: cy - h / 2,
          width: w,
          height: h,
          strokeColor: style.strokeColor,
          fillColor: "transparent",
          fillStyle: "solid",
          strokeWidth: 1,
          strokeStyle: "solid",
          roughness: 0,
          opacity: 1,
          seed: createSeed(),
          dataUrl,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
        };
        elements = [...elements, el];
        selectedIds = new Set([el.id]);
        activeTool = "select";
        scheduleContentAutoSave();
        flashStatus(t("whiteboard.imageInserted"));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  function handleImageInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) insertImageFile(file);
    input.value = "";
  }

  function handleJsonImportChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Partial<WhiteboardDocumentPayload>;
        if (!Array.isArray(parsed.elements)) {
          throw new Error("Invalid whiteboard JSON");
        }
        pushUndoSnapshot();
        elements = cloneElements(parsed.elements);
        if (parsed.viewport) viewport = { ...parsed.viewport };
        if (parsed.gridMode) gridMode = parsed.gridMode;
        if (parsed.canvasBg) canvasBg = parsed.canvasBg;
        selectedIds = new Set();
        scheduleContentAutoSave();
        flashStatus(t("whiteboard.importedJson"));
      } catch {
        errorMsg = t("whiteboard.invalidJson");
      }
    };
    reader.readAsText(file);
    input.value = "";
  }

  // --- Export & Copy PNG / SVG / JSON ---
  function getExportBg(): string {
    return resolveCanvasBackground(canvasBg, isDarkTheme).bg;
  }

  function triggerDownload(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleExportPng() {
    exportMenuOpen = false;
    try {
      const blob = await exportElementsToPngBlob(elements, {
        transparent: transparentExport,
        backgroundColor: getExportBg(),
        scale: 2,
      });
      triggerDownload(blob, `${cleanBoardName(fileName)}.png`);
      flashStatus(t("whiteboard.exportedPng"));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleCopyPng() {
    exportMenuOpen = false;
    try {
      const blob = await exportElementsToPngBlob(elements, {
        transparent: transparentExport,
        backgroundColor: getExportBg(),
        scale: 2,
      });
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        errorMsg = t("whiteboard.clipboardImageUnsupported");
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      flashStatus(t("whiteboard.copiedPng"));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("whiteboard.clipboardImageUnsupported");
    }
  }

  function handleExportSvg() {
    exportMenuOpen = false;
    try {
      const svgStr = exportElementsToSvg(elements, {
        transparent: transparentExport,
        backgroundColor: getExportBg(),
      });
      const blob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
      triggerDownload(blob, `${cleanBoardName(fileName)}.svg`);
      flashStatus(t("whiteboard.exportedSvg"));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleCopySvg() {
    exportMenuOpen = false;
    try {
      const svgStr = exportElementsToSvg(elements, {
        transparent: transparentExport,
        backgroundColor: getExportBg(),
      });
      const ok = await copyToClipboard(svgStr);
      if (ok) {
        flashStatus(t("whiteboard.copiedSvg"));
      } else {
        errorMsg = t("common.copyFailed");
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function handleExportJson() {
    exportMenuOpen = false;
    const payload: WhiteboardDocumentPayload = {
      version: 1,
      elements,
      viewport,
      gridMode,
      canvasBg,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    triggerDownload(blob, `${cleanBoardName(fileName)}.whiteboard.json`);
    flashStatus(t("whiteboard.exportedJson"));
  }

  // --- Pointer Events (Mouse / Touch / Stylus) ---
  function getLocalPoint(e: PointerEvent | MouseEvent | WheelEvent): { x: number; y: number } {
    const rect = canvasEl!.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  function getBaseCursor(): string {
    if (spacePressed || activeTool === "hand") return "grab";
    if (activeTool === "select") return "default";
    if (activeTool === "text") return "text";
    if (activeTool === "eraser") return "cell";
    return "crosshair";
  }

  function handlePointerDown(e: PointerEvent) {
    if (!canvasEl) return;
    exportMenuOpen = false;

    // Ignore secondary right-click
    if (e.button === 2) return;

    if (editingText) {
      commitEditingText();
      if (activeTool === "text") {
        e.preventDefault();
        return;
      }
    }

    const local = getLocalPoint(e);
    const world = screenToWorld(local.x, local.y, viewport);

    // Text tool: handle before setPointerCapture and preventDefault so textarea keeps focus
    if (activeTool === "text" && e.button !== 1 && !spacePressed && activePointers.size === 0) {
      e.preventDefault();
      const hit = findTopHit(world.x, world.y);
      if (hit && hit.type === "text") {
        void startTextEdit(hit.x, hit.y, hit);
      } else {
        void startTextEdit(world.x, world.y);
      }
      return;
    }

    canvasEl.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, local);

    // Two-finger pinch-zoom & pan on touchscreens
    if (activePointers.size === 2) {
      draftElement = null;
      marqueeBox = null;
      dragMode = { kind: "none" };
      const [p1, p2] = [...activePointers.values()];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      pinchState = {
        startDist: Math.max(10, dist),
        startZoom: viewport.zoom,
        startMidWorld: screenToWorld(midX, midY, viewport),
      };
      return;
    }

    if (activePointers.size > 2) return;

    // Pan mode (middle button, spacebar, or hand tool)
    if (e.button === 1 || spacePressed || activeTool === "hand") {
      dragMode = {
        kind: "pan",
        startScreenX: local.x,
        startScreenY: local.y,
        startVpX: viewport.x,
        startVpY: viewport.y,
      };
      hoverCursor = "grabbing";
      return;
    }

    // Eraser tool
    if (activeTool === "eraser") {
      dragMode = { kind: "erase" };
      const hit = findTopHit(world.x, world.y);
      if (hit) {
        erasingIds = new Set([...erasingIds, hit.id]);
      }
      return;
    }

    // Select tool
    if (activeTool === "select") {
      const handle = hitTestSelectionHandle(selectedElements, world.x, world.y, viewport.zoom);
      if (handle) {
        const startBounds = getCombinedBounds(selectedElements)!;
        const initialMap = new Map<string, WhiteboardElement>();
        for (const el of selectedElements) {
          initialMap.set(el.id, cloneElements([el])[0]);
        }
        dragMode = {
          kind: "resize",
          handle,
          startWorldX: world.x,
          startWorldY: world.y,
          startBounds,
          initialMap,
          moved: false,
        };
        return;
      }

      const hit = findTopHit(world.x, world.y);
      if (hit) {
        if (e.shiftKey) {
          const next = new Set(selectedIds);
          if (next.has(hit.id)) next.delete(hit.id);
          else next.add(hit.id);
          selectedIds = next;
        } else if (!selectedIds.has(hit.id)) {
          selectedIds = new Set([hit.id]);
        }
        const initialMap = new Map<string, WhiteboardElement>();
        for (const el of elements) {
          if (selectedIds.has(el.id)) {
            initialMap.set(el.id, cloneElements([el])[0]);
          }
        }
        dragMode = {
          kind: "move",
          startWorldX: world.x,
          startWorldY: world.y,
          initialMap,
          moved: false,
        };
        return;
      }

      if (!e.shiftKey) {
        selectedIds = new Set();
      }
      dragMode = { kind: "marquee", startWorldX: world.x, startWorldY: world.y };
      marqueeBox = { x: world.x, y: world.y, width: 0, height: 0 };
      return;
    }

    // Drawing tools: pen, rect, diamond, ellipse, line, arrow
    selectedIds = new Set();
    const id = createElementId();
    const seed = createSeed();
    const pressure = e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5;

    if (activeTool === "pen") {
      draftElement = {
        id,
        type: "pen",
        x: world.x,
        y: world.y,
        width: 0,
        height: 0,
        strokeColor: style.strokeColor,
        fillColor: "transparent",
        fillStyle: style.fillStyle,
        strokeWidth: style.strokeWidth,
        strokeStyle: "solid",
        roughness: style.roughness,
        opacity: style.opacity,
        seed,
        points: [[0, 0, pressure]],
      };
    } else if (activeTool === "line" || activeTool === "arrow") {
      draftElement = {
        id,
        type: activeTool,
        x: world.x,
        y: world.y,
        width: 0,
        height: 0,
        strokeColor: style.strokeColor,
        fillColor: "transparent",
        fillStyle: style.fillStyle,
        strokeWidth: style.strokeWidth,
        strokeStyle: style.strokeStyle,
        roughness: style.roughness,
        opacity: style.opacity,
        seed,
        linePoints: [
          [0, 0],
          [0, 0],
        ],
      };
    } else {
      draftElement = {
        id,
        type: activeTool,
        x: world.x,
        y: world.y,
        width: 0,
        height: 0,
        strokeColor: style.strokeColor,
        fillColor: style.fillColor,
        fillStyle: style.fillStyle,
        strokeWidth: style.strokeWidth,
        strokeStyle: style.strokeStyle,
        roughness: style.roughness,
        opacity: style.opacity,
        seed,
      };
    }

    dragMode = { kind: "draw", startWorldX: world.x, startWorldY: world.y };
  }

  function handlePointerMove(e: PointerEvent) {
    if (!canvasEl) return;
    const local = getLocalPoint(e);

    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, local);
    }

    // Two-finger pinch zoom & pan
    if (pinchState && activePointers.size === 2) {
      const [p1, p2] = [...activePointers.values()];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, pinchState.startZoom * (dist / pinchState.startDist)));
      viewport = {
        x: midX - pinchState.startMidWorld.x * nextZoom,
        y: midY - pinchState.startMidWorld.y * nextZoom,
        zoom: nextZoom,
      };
      return;
    }

    const world = screenToWorld(local.x, local.y, viewport);

    if (dragMode.kind === "none") {
      if (activeTool === "select" && !spacePressed) {
        const handle = hitTestSelectionHandle(selectedElements, world.x, world.y, viewport.zoom);
        if (handle) {
          hoverCursor = getHandleCursor(handle);
        } else if (findTopHit(world.x, world.y)) {
          hoverCursor = "move";
        } else {
          hoverCursor = "default";
        }
      } else {
        hoverCursor = getBaseCursor();
      }
      return;
    }

    if (dragMode.kind === "pan") {
      viewport = {
        ...viewport,
        x: dragMode.startVpX + (local.x - dragMode.startScreenX),
        y: dragMode.startVpY + (local.y - dragMode.startScreenY),
      };
      return;
    }

    if (dragMode.kind === "erase") {
      const hit = findTopHit(world.x, world.y);
      if (hit && !erasingIds.has(hit.id)) {
        erasingIds = new Set([...erasingIds, hit.id]);
      }
      return;
    }

    if (dragMode.kind === "marquee") {
      const x = Math.min(dragMode.startWorldX, world.x);
      const y = Math.min(dragMode.startWorldY, world.y);
      const w = Math.abs(world.x - dragMode.startWorldX);
      const h = Math.abs(world.y - dragMode.startWorldY);
      marqueeBox = { x, y, width: w, height: h };
      const matched = new Set<string>();
      for (const el of elements) {
        if (boundsIntersect(marqueeBox, getElementBounds(el))) {
          matched.add(el.id);
        }
      }
      selectedIds = matched;
      return;
    }

    if (dragMode.kind === "move") {
      const dx = world.x - dragMode.startWorldX;
      const dy = world.y - dragMode.startWorldY;
      if (!dragMode.moved && Math.hypot(dx, dy) > 1.5 / viewport.zoom) {
        pushUndoSnapshot();
        dragMode.moved = true;
      }
      if (dragMode.moved) {
        elements = elements.map((el) => {
          const init = dragMode.kind === "move" ? dragMode.initialMap.get(el.id) : undefined;
          if (!init) return el;
          return { ...el, x: init.x + dx, y: init.y + dy };
        });
      }
      return;
    }

    if (dragMode.kind === "resize") {
      const dx = world.x - dragMode.startWorldX;
      const dy = world.y - dragMode.startWorldY;
      if (!dragMode.moved && Math.hypot(dx, dy) > 1.5 / viewport.zoom) {
        pushUndoSnapshot();
        dragMode.moved = true;
      }
      if (!dragMode.moved) return;

      const { handle, startBounds, initialMap } = dragMode;

      // Line / Arrow endpoint drag
      if (handle === "start" || handle === "end") {
        const init = [...initialMap.values()][0];
        if (!init || !init.linePoints) return;
        const pts = init.linePoints.map((p) => [p[0], p[1]] as [number, number]);
        let targetX = world.x - init.x;
        let targetY = world.y - init.y;
        if (e.shiftKey) {
          const anchor = handle === "start" ? pts[pts.length - 1] : pts[0];
          const adx = targetX - anchor[0];
          const ady = targetY - anchor[1];
          const angle = Math.round(Math.atan2(ady, adx) / (Math.PI / 12)) * (Math.PI / 12);
          const len = Math.hypot(adx, ady);
          targetX = anchor[0] + Math.cos(angle) * len;
          targetY = anchor[1] + Math.sin(angle) * len;
        }
        if (handle === "start") {
          pts[0] = [targetX, targetY];
        } else {
          pts[pts.length - 1] = [targetX, targetY];
        }
        elements = elements.map((el) => (el.id === init.id ? { ...el, linePoints: pts } : el));
        return;
      }

      // Bounding box resize
      let newX = startBounds.x;
      let newY = startBounds.y;
      let newW = startBounds.width;
      let newH = startBounds.height;

      if (handle.includes("e")) newW = Math.max(10, startBounds.width + dx);
      if (handle.includes("s")) newH = Math.max(10, startBounds.height + dy);
      if (handle.includes("w")) {
        const clampedDx = Math.min(dx, startBounds.width - 10);
        newX = startBounds.x + clampedDx;
        newW = startBounds.width - clampedDx;
      }
      if (handle.includes("n")) {
        const clampedDy = Math.min(dy, startBounds.height - 10);
        newY = startBounds.y + clampedDy;
        newH = startBounds.height - clampedDy;
      }

      const scaleX = newW / Math.max(1, startBounds.width);
      const scaleY = newH / Math.max(1, startBounds.height);

      elements = elements.map((el) => {
        const init = initialMap.get(el.id);
        if (!init) return el;
        const relX = (init.x - startBounds.x) * scaleX + newX;
        const relY = (init.y - startBounds.y) * scaleY + newY;

        if (init.type === "pen" && init.points) {
          return {
            ...el,
            x: relX,
            y: relY,
            points: init.points.map(([px, py, p]) => [px * scaleX, py * scaleY, p]),
          };
        }
        if ((init.type === "line" || init.type === "arrow") && init.linePoints) {
          return {
            ...el,
            x: relX,
            y: relY,
            linePoints: init.linePoints.map(([px, py]) => [px * scaleX, py * scaleY]),
          };
        }
        if (init.type === "text") {
          const avgScale = (scaleX + scaleY) / 2;
          const nextSize = Math.max(10, Math.min(160, Math.round((init.fontSize ?? 22) * avgScale)));
          const m = measureTextBlock(init.text ?? "", nextSize, init.fontFamily);
          return {
            ...el,
            x: relX,
            y: relY,
            fontSize: nextSize,
            width: m.width,
            height: m.height,
          };
        }
        return {
          ...el,
          x: relX,
          y: relY,
          width: Math.max(8, init.width * scaleX),
          height: Math.max(8, init.height * scaleY),
        };
      });
      return;
    }

    if (dragMode.kind === "draw" && draftElement) {
      if (draftElement.type === "pen" && draftElement.points) {
        const dx = world.x - draftElement.x;
        const dy = world.y - draftElement.y;
        const last = draftElement.points[draftElement.points.length - 1];
        if (!last || Math.hypot(dx - last[0], dy - last[1]) >= 1.2 / viewport.zoom) {
          const pressure = e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5;
          draftElement = {
            ...draftElement,
            points: [...draftElement.points, [dx, dy, pressure]],
          };
        }
      } else if ((draftElement.type === "line" || draftElement.type === "arrow") && draftElement.linePoints) {
        let dx = world.x - dragMode.startWorldX;
        let dy = world.y - dragMode.startWorldY;
        if (e.shiftKey) {
          const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
          const len = Math.hypot(dx, dy);
          dx = Math.cos(angle) * len;
          dy = Math.sin(angle) * len;
        }
        draftElement = {
          ...draftElement,
          linePoints: [
            [0, 0],
            [dx, dy],
          ],
        };
      } else {
        let w = world.x - dragMode.startWorldX;
        let h = world.y - dragMode.startWorldY;
        if (e.shiftKey) {
          const size = Math.max(Math.abs(w), Math.abs(h));
          w = Math.sign(w || 1) * size;
          h = Math.sign(h || 1) * size;
        }
        draftElement = {
          ...draftElement,
          width: w,
          height: h,
        };
      }
    }
  }

  function handlePointerUp(e: PointerEvent) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) {
      pinchState = null;
    }

    if (dragMode.kind === "pan") {
      dragMode = { kind: "none" };
      hoverCursor = getBaseCursor();
      return;
    }

    if (dragMode.kind === "erase") {
      if (erasingIds.size > 0) {
        pushUndoSnapshot();
        elements = elements.filter((el) => !erasingIds.has(el.id));
        selectedIds = new Set([...selectedIds].filter((id) => !erasingIds.has(id)));
        erasingIds = new Set();
        scheduleContentAutoSave();
      }
      dragMode = { kind: "none" };
      return;
    }

    if (dragMode.kind === "marquee") {
      marqueeBox = null;
      dragMode = { kind: "none" };
      return;
    }

    if (dragMode.kind === "move" || dragMode.kind === "resize") {
      if (dragMode.moved) {
        scheduleContentAutoSave();
      }
      dragMode = { kind: "none" };
      return;
    }

    if (dragMode.kind === "draw" && draftElement) {
      const finished = normalizeElement(draftElement);
      draftElement = null;
      dragMode = { kind: "none" };

      const isTinyShape =
        (finished.type === "rect" || finished.type === "diamond" || finished.type === "ellipse") &&
        finished.width < 4 &&
        finished.height < 4;
      const isTinyLine =
        (finished.type === "line" || finished.type === "arrow") &&
        finished.linePoints &&
        Math.hypot(finished.linePoints[1][0], finished.linePoints[1][1]) < 4;

      if (!isTinyShape && !isTinyLine) {
        pushUndoSnapshot();
        elements = [...elements, finished];
        if (!toolLocked && finished.type !== "pen") {
          selectedIds = new Set([finished.id]);
          activeTool = "select";
        }
        scheduleContentAutoSave();
      }
    }
  }

  function handleDoubleClick(e: MouseEvent) {
    if (!canvasEl) return;
    const local = getLocalPoint(e);
    const world = screenToWorld(local.x, local.y, viewport);
    const hit = findTopHit(world.x, world.y);
    if (hit && hit.type === "text") {
      void startTextEdit(hit.x, hit.y, hit);
    } else if (activeTool === "select") {
      void startTextEdit(world.x, world.y);
    }
  }

  function handleWheel(e: WheelEvent) {
    if (!canvasEl) return;
    e.preventDefault();
    const local = getLocalPoint(e);
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaX) < 1) {
      const factor = Math.exp(-e.deltaY * 0.0018);
      zoomAt(factor, local.x, local.y);
    } else {
      viewport = {
        ...viewport,
        x: viewport.x - e.deltaX,
        y: viewport.y - e.deltaY,
      };
    }
  }

  function findTopHit(wx: number, wy: number): WhiteboardElement | null {
    for (let i = elements.length - 1; i >= 0; i--) {
      if (hitTestElement(elements[i], wx, wy, viewport.zoom)) {
        return elements[i];
      }
    }
    return null;
  }

  // --- Keyboard & Clipboard ---
  function isInputFocused(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (editingText) {
      if (e.key === "Escape") {
        e.preventDefault();
        commitEditingText();
      }
      return;
    }

    if (isInputFocused(e.target)) return;

    const mod = e.ctrlKey || e.metaKey;

    if (e.code === "Space" && !e.repeat) {
      e.preventDefault();
      spacePressed = true;
      hoverCursor = "grab";
      return;
    }

    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      selectedIds = new Set(elements.map((el) => el.id));
      activeTool = "select";
      return;
    }
    if (mod && e.key.toLowerCase() === "c" && selectedIds.size > 0) {
      e.preventDefault();
      copySelectedElements();
      return;
    }
    if (mod && e.key.toLowerCase() === "d" && selectedIds.size > 0) {
      e.preventDefault();
      duplicateSelected();
      return;
    }

    if (e.key === "Delete" || e.key === "Backspace") {
      if (selectedIds.size > 0) {
        e.preventDefault();
        deleteSelected();
      }
      return;
    }

    if (e.key === "Escape") {
      if (exportMenuOpen) {
        exportMenuOpen = false;
      } else if (selectedIds.size > 0) {
        selectedIds = new Set();
      } else if (isFullscreen) {
        void toggleFullscreen();
      } else {
        activeTool = "select";
      }
      return;
    }

    if (mod) return;

    const key = e.key.toLowerCase();
    const toolMap: Record<string, ToolType> = {
      v: "select",
      "1": "select",
      h: "hand",
      p: "pen",
      "2": "pen",
      r: "rect",
      "3": "rect",
      d: "diamond",
      "4": "diamond",
      o: "ellipse",
      "5": "ellipse",
      l: "line",
      "6": "line",
      a: "arrow",
      "7": "arrow",
      t: "text",
      "8": "text",
      e: "eraser",
      "9": "eraser",
    };

    if (toolMap[key]) {
      e.preventDefault();
      activeTool = toolMap[key];
      return;
    }

    if (key === "f") {
      e.preventDefault();
      void toggleFullscreen();
      return;
    }

    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomAt(1.15);
    } else if (e.key === "-") {
      e.preventDefault();
      zoomAt(1 / 1.15);
    } else if (e.key === "0") {
      e.preventDefault();
      resetZoom();
    }
  }

  function handleKeyUp(e: KeyboardEvent) {
    if (e.code === "Space") {
      spacePressed = false;
      hoverCursor = getBaseCursor();
    }
  }

  function handlePaste(e: ClipboardEvent) {
    if (editingText || isInputFocused(e.target)) return;
    const items = e.clipboardData?.items;
    if (items) {
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            insertImageFile(file);
            return;
          }
        }
      }
    }
    if (clipboardElements.length > 0) {
      e.preventDefault();
      pasteElements();
    }
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragOverFile = false;
    const file = e.dataTransfer?.files?.[0];
    if (!file || !canvasEl) return;
    if (file.type.startsWith("image/")) {
      const rect = canvasEl.getBoundingClientRect();
      const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, viewport);
      insertImageFile(file, world);
    }
  }

  // Computed screen position for inline text overlay
  let textOverlayStyle = $derived.by(() => {
    if (!editingText) return "";
    const pos = worldToScreen(editingText.worldX, editingText.worldY, viewport);
    const scaledSize = Math.max(10, editingText.fontSize * viewport.zoom);
    return `left:${pos.x}px;top:${pos.y}px;font-size:${scaledSize}px;line-height:1.35;color:${editingText.color};font-family:${getFontCss(editingText.fontFamily)};`;
  });

  // --- Lifecycle ---
  let resizeObserver: ResizeObserver | null = null;
  let themeObserver: MutationObserver | null = null;

  onMount(() => {
    syncThemeDark();
    void initBoardDocument();

    if (stageEl && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => scheduleRender());
      resizeObserver.observe(stageEl);
    }

    if (typeof MutationObserver !== "undefined") {
      themeObserver = new MutationObserver(() => syncThemeDark());
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    }

    window.addEventListener("beforeunload", flushAutoSaveNow);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
  });

  onDestroy(() => {
    isDestroyed = true;
    flushAutoSaveNow();
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (statusTimer) clearTimeout(statusTimer);
    resizeObserver?.disconnect();
    themeObserver?.disconnect();
    window.removeEventListener("beforeunload", flushAutoSaveNow);
    document.removeEventListener("fullscreenchange", handleFullscreenChange);
  });

  const TOOLS_DOCK: Array<{ id: ToolType; shortcut: string; labelKey: string }> = [
    { id: "select", shortcut: "V", labelKey: "whiteboard.tool.select" },
    { id: "hand", shortcut: "H", labelKey: "whiteboard.tool.hand" },
    { id: "pen", shortcut: "P", labelKey: "whiteboard.tool.pen" },
    { id: "rect", shortcut: "R", labelKey: "whiteboard.tool.rect" },
    { id: "diamond", shortcut: "D", labelKey: "whiteboard.tool.diamond" },
    { id: "ellipse", shortcut: "O", labelKey: "whiteboard.tool.ellipse" },
    { id: "line", shortcut: "L", labelKey: "whiteboard.tool.line" },
    { id: "arrow", shortcut: "A", labelKey: "whiteboard.tool.arrow" },
    { id: "text", shortcut: "T", labelKey: "whiteboard.tool.text" },
    { id: "eraser", shortcut: "E", labelKey: "whiteboard.tool.eraser" },
  ];
</script>

<svelte:window
  onkeydown={handleKeyDown}
  onkeyup={handleKeyUp}
  onpaste={handlePaste}
  onclick={(e) => {
    if (exportMenuOpen && !(e.target as HTMLElement)?.closest(".export-dropdown-wrap")) {
      exportMenuOpen = false;
    }
  }}
/>

<div class="wb-shell" class:fullscreen={isFullscreen} bind:this={shellEl}>
  <!-- Top Document & Export Bar -->
  <div class="wb-topbar">
    <div class="wb-doc-group">
      <input
        type="text"
        class="wb-title-input"
        bind:value={fileName}
        oninput={() => scheduleMetaAutoSave()}
        aria-label={t("whiteboard.boardName")}
        placeholder={defaultBlankName()}
      />
      <span class="wb-save-badge" class:saving={saveState === "saving"} class:error={saveState === "error"}>
        {#if saveState === "saving"}
          {t("whiteboard.saving")}
        {:else if saveState === "error"}
          {t("whiteboard.saveError")}
        {:else}
          {t("whiteboard.saved")}
        {/if}
      </span>
    </div>

    <div class="wb-top-actions">
      <button type="button" class="btn btn-sm" onclick={() => createBlankBoard(t("whiteboard.newCreated"))}>
        <Icon name="plus" size={15} />
        <span>{t("whiteboard.newBoard")}</span>
      </button>

      <button type="button" class="btn btn-sm" onclick={() => imageInputEl?.click()} title={t("whiteboard.insertImage")}>
        <Icon name="image" size={15} />
        <span class="hide-sm">{t("whiteboard.insertImage")}</span>
      </button>

      <button type="button" class="btn btn-sm" onclick={() => jsonInputEl?.click()} title={t("whiteboard.importJson")}>
        <Icon name="upload" size={15} />
        <span class="hide-md">{t("whiteboard.import")}</span>
      </button>

      <div class="export-dropdown-wrap">
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={(e) => {
            e.stopPropagation();
            exportMenuOpen = !exportMenuOpen;
          }}
        >
          <Icon name="download" size={15} />
          <span>{t("whiteboard.exportCopy")}</span>
        </button>

        {#if exportMenuOpen}
          <div class="export-menu">
            <label class="export-toggle">
              <input type="checkbox" bind:checked={transparentExport} />
              <span>{t("whiteboard.transparentBg")}</span>
            </label>
            <div class="menu-divider"></div>
            <button type="button" class="menu-item" onclick={handleExportPng}>
              <Icon name="download" size={15} />
              <span>{t("whiteboard.exportPng")}</span>
            </button>
            <button type="button" class="menu-item" onclick={handleCopyPng}>
              <Icon name="copy" size={15} />
              <span>{t("whiteboard.copyPng")}</span>
            </button>
            <div class="menu-divider"></div>
            <button type="button" class="menu-item" onclick={handleExportSvg}>
              <Icon name="download" size={15} />
              <span>{t("whiteboard.exportSvg")}</span>
            </button>
            <button type="button" class="menu-item" onclick={handleCopySvg}>
              <Icon name="copy" size={15} />
              <span>{t("whiteboard.copySvg")}</span>
            </button>
            <div class="menu-divider"></div>
            <button type="button" class="menu-item" onclick={handleExportJson}>
              <Icon name="file-json" size={15} />
              <span>{t("whiteboard.exportJson")}</span>
            </button>
          </div>
        {/if}
      </div>

      <button
        type="button"
        class="btn btn-sm"
        onclick={toggleFullscreen}
        title={isFullscreen ? t("whiteboard.exitFullscreen") : t("whiteboard.fullscreen")}
      >
        <Icon name={isFullscreen ? "minimize" : "maximize"} size={15} />
        <span class="hide-md">{isFullscreen ? t("whiteboard.exitFullscreen") : t("whiteboard.fullscreen")}</span>
      </button>

      <button
        type="button"
        class="btn btn-sm btn-ghost-danger"
        onclick={clearCanvas}
        disabled={elements.length === 0}
        title={t("whiteboard.clearCanvas")}
      >
        <Icon name="trash" size={15} />
      </button>
    </div>
  </div>

  <!-- Hidden file inputs -->
  <input
    bind:this={imageInputEl}
    type="file"
    accept="image/*"
    class="sr-only"
    onchange={handleImageInputChange}
  />
  <input
    bind:this={jsonInputEl}
    type="file"
    accept=".json,application/json"
    class="sr-only"
    onchange={handleJsonImportChange}
  />

  <!-- Main Interactive Stage -->
  <div
    class="wb-stage"
    class:drag-over={isDragOverFile}
    role="application"
    aria-label={t("tool.whiteboard.name")}
    bind:this={stageEl}
    ondragover={(e) => {
      e.preventDefault();
      isDragOverFile = true;
    }}
    ondragleave={() => (isDragOverFile = false)}
    ondrop={handleDrop}
  >
    <canvas
      bind:this={canvasEl}
      class="wb-canvas"
      style:cursor={hoverCursor}
      onpointerdown={handlePointerDown}
      onpointermove={handlePointerMove}
      onpointerup={handlePointerUp}
      onpointercancel={handlePointerUp}
      ondblclick={handleDoubleClick}
      onwheel={handleWheel}
      oncontextmenu={(e) => e.preventDefault()}
    ></canvas>

    <!-- Inline Text Editor Overlay -->
    {#if editingText}
      <textarea
        bind:this={textInputEl}
        bind:value={editingText.value}
        class="wb-text-overlay"
        style={textOverlayStyle}
        rows="1"
        placeholder={t("whiteboard.textPlaceholder")}
        oninput={autoResizeTextOverlay}
        onpointerdown={(e) => e.stopPropagation()}
        onblur={commitEditingText}
        onkeydown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            commitEditingText();
          }
        }}
      ></textarea>
    {/if}

    <!-- Floating Top-Center Tool Dock -->
    <div class="wb-dock" role="toolbar" aria-label={t("tool.whiteboard.name")}>
      {#each TOOLS_DOCK as item}
        <button
          type="button"
          class="dock-btn"
          class:active={activeTool === item.id}
          title={`${t(item.labelKey)} (${item.shortcut})`}
          onclick={() => (activeTool = item.id)}
        >
          {#if item.id === "select"}
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 4 7.07 17 2.51-7.39L21 11.07z" /></svg>
          {:else if item.id === "hand"}
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2" /><path d="M14 10V4a2 2 0 0 0-2-2 2 2 0 0 0-2 2v2" /><path d="M10 10.5V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2v8" /><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" /></svg>
          {:else if item.id === "pen"}
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /></svg>
          {:else if item.id === "rect"}
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /></svg>
          {:else if item.id === "diamond"}
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 22 12 12 22 2 12Z" /></svg>
          {:else if item.id === "ellipse"}
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="9" ry="7" /></svg>
          {:else if item.id === "line"}
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="20" x2="20" y2="4" /></svg>
          {:else if item.id === "arrow"}
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="19" x2="19" y2="5" /><polyline points="9 5 19 5 19 15" /></svg>
          {:else if item.id === "text"}
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 7 4 4 20 4 20 7" /><line x1="9" y1="20" x2="15" y2="20" /><line x1="12" y1="4" x2="12" y2="20" /></svg>
          {:else if item.id === "eraser"}
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" /><path d="M22 21H7" /><path d="m5 11 9 9" /></svg>
          {/if}
          <span class="dock-key">{item.shortcut}</span>
        </button>
      {/each}

      <span class="dock-sep"></span>

      <button
        type="button"
        class="dock-btn"
        class:active={toolLocked}
        title={t("whiteboard.keepToolActive")}
        onclick={() => (toolLocked = !toolLocked)}
      >
        <Icon name="lock" size={15} />
      </button>

      <button
        type="button"
        class="dock-btn"
        class:active={propsPanelOpen}
        title={t("whiteboard.toggleStylePanel")}
        onclick={() => (propsPanelOpen = !propsPanelOpen)}
      >
        <Icon name="palette" size={15} />
      </button>
    </div>

    <!-- Floating Left Style & Properties Panel (Collapsible) -->
    {#if showProperties}
      <aside class="wb-props" aria-label={t("whiteboard.stylePanel")}>
        <div class="wb-props-header">
          <span class="wb-props-title">{t("whiteboard.stylePanel")}</span>
          <button
            type="button"
            class="wb-props-collapse"
            onclick={() => (propsPanelOpen = false)}
            title={t("whiteboard.collapseStylePanel")}
            aria-label={t("whiteboard.collapseStylePanel")}
          >
            <Icon name="chevron-left" size={15} />
          </button>
        </div>

        <!-- Stroke Color -->
        <div class="prop-section">
          <span class="prop-label">{t("whiteboard.strokeColor")}</span>
          <div class="swatch-row">
            {#each STROKE_COLORS as color}
              <button
                type="button"
                class="swatch"
                class:active={effectiveStyle.strokeColor === color}
                style:background={color}
                title={color}
                onclick={() => updateStyle("strokeColor", color)}
              ></button>
            {/each}
            <label class="swatch swatch-picker" title={t("whiteboard.customColor")}>
              <input
                type="color"
                value={effectiveStyle.strokeColor}
                oninput={(e) => updateStyle("strokeColor", (e.currentTarget as HTMLInputElement).value)}
              />
              <span>+</span>
            </label>
          </div>
        </div>

        <!-- Fill Color (shapes) -->
        {#if activeTool === "rect" || activeTool === "diamond" || activeTool === "ellipse" || selectedElements.some((e) => e.type === "rect" || e.type === "diamond" || e.type === "ellipse")}
          <div class="prop-section">
            <span class="prop-label">{t("whiteboard.fillColor")}</span>
            <div class="swatch-row">
              {#each FILL_COLORS as color}
                <button
                  type="button"
                  class="swatch"
                  class:transparent-swatch={color === "transparent"}
                  class:active={effectiveStyle.fillColor === color}
                  style:background={color === "transparent" ? undefined : color}
                  title={color === "transparent" ? t("whiteboard.noFill") : color}
                  onclick={() => updateStyle("fillColor", color)}
                ></button>
              {/each}
            </div>
          </div>

          {#if effectiveStyle.fillColor !== "transparent"}
            <div class="prop-section">
              <span class="prop-label">{t("whiteboard.fillStyle")}</span>
              <div class="seg-row">
                {#each [["hachure", "whiteboard.fillHachure"], ["solid", "whiteboard.fillSolid"], ["cross-hatch", "whiteboard.fillCross"]] as [val, key]}
                  <button
                    type="button"
                    class="seg-btn"
                    class:active={effectiveStyle.fillStyle === val}
                    onclick={() => updateStyle("fillStyle", val as FillStyle)}
                  >
                    {t(key)}
                  </button>
                {/each}
              </div>
            </div>
          {/if}
        {/if}

        <!-- Stroke Width -->
        {#if activeTool !== "text" && !(selectedElements.length > 0 && selectedElements.every((e) => e.type === "text" || e.type === "image"))}
          <div class="prop-section">
            <span class="prop-label">{t("whiteboard.strokeWidth")}</span>
            <div class="seg-row">
              {#each [1.5, 2.5, 4.5, 8] as w}
                <button
                  type="button"
                  class="seg-btn"
                  class:active={effectiveStyle.strokeWidth === w}
                  onclick={() => updateStyle("strokeWidth", w)}
                  title={`${w}px`}
                >
                  <span class="width-dot" style:height={`${Math.min(7, w)}px`}></span>
                </button>
              {/each}
            </div>
          </div>
        {/if}

        <!-- Stroke Style & Roughness (non-pen, non-text) -->
        {#if activeTool !== "pen" && activeTool !== "text" && !(selectedElements.length > 0 && selectedElements.every((e) => e.type === "pen" || e.type === "text" || e.type === "image"))}
          <div class="prop-section">
            <span class="prop-label">{t("whiteboard.strokeStyle")}</span>
            <div class="seg-row">
              {#each [["solid", "—"], ["dashed", "- -"], ["dotted", "···"]] as [val, glyph]}
                <button
                  type="button"
                  class="seg-btn"
                  class:active={effectiveStyle.strokeStyle === val}
                  onclick={() => updateStyle("strokeStyle", val as StrokeStyle)}
                >
                  {glyph}
                </button>
              {/each}
            </div>
          </div>

          <div class="prop-section">
            <span class="prop-label">{t("whiteboard.sloppiness")}</span>
            <div class="seg-row">
              {#each [[0, "whiteboard.roughClean"], [1.2, "whiteboard.roughSketch"], [2.4, "whiteboard.roughHand"]] as const as [val, key]}
                <button
                  type="button"
                  class="seg-btn"
                  class:active={Math.abs(effectiveStyle.roughness - val) < 0.2}
                  onclick={() => updateStyle("roughness", val)}
                >
                  {t(key)}
                </button>
              {/each}
            </div>
          </div>
        {/if}

        <!-- Text Options -->
        {#if activeTool === "text" || selectedElements.some((e) => e.type === "text")}
          <div class="prop-section">
            <span class="prop-label">{t("whiteboard.fontSize")}</span>
            <div class="seg-row">
              {#each [[16, "S"], [22, "M"], [30, "L"], [42, "XL"]] as [sz, lbl]}
                <button
                  type="button"
                  class="seg-btn"
                  class:active={effectiveStyle.fontSize === sz}
                  onclick={() => updateStyle("fontSize", sz as number)}
                >
                  {lbl}
                </button>
              {/each}
            </div>
          </div>

          <div class="prop-section">
            <span class="prop-label">{t("whiteboard.fontFamily")}</span>
            <div class="seg-row">
              {#each [["hand", "whiteboard.fontHand"], ["sans", "whiteboard.fontSans"], ["mono", "whiteboard.fontMono"]] as [fam, key]}
                <button
                  type="button"
                  class="seg-btn"
                  class:active={effectiveStyle.fontFamily === fam}
                  onclick={() => updateStyle("fontFamily", fam as FontFamily)}
                >
                  {t(key)}
                </button>
              {/each}
            </div>
          </div>
        {/if}

        <!-- Opacity -->
        <div class="prop-section">
          <div class="prop-label-row">
            <span class="prop-label">{t("whiteboard.opacity")}</span>
            <span class="prop-val">{Math.round(effectiveStyle.opacity * 100)}%</span>
          </div>
          <input
            type="range"
            min="0.1"
            max="1"
            step="0.05"
            value={effectiveStyle.opacity}
            oninput={(e) => updateStyle("opacity", Number((e.currentTarget as HTMLInputElement).value))}
          />
        </div>

        <!-- Layer & Element Actions -->
        {#if hasSelection}
          <div class="prop-section">
            <span class="prop-label">{t("whiteboard.actions")}</span>
            <div class="action-grid">
              <button type="button" class="seg-btn" onclick={() => reorderSelected("back")} title={t("whiteboard.sendToBack")}>
                ⤓
              </button>
              <button type="button" class="seg-btn" onclick={() => reorderSelected("backward")} title={t("whiteboard.sendBackward")}>
                ↓
              </button>
              <button type="button" class="seg-btn" onclick={() => reorderSelected("forward")} title={t("whiteboard.bringForward")}>
                ↑
              </button>
              <button type="button" class="seg-btn" onclick={() => reorderSelected("front")} title={t("whiteboard.bringToFront")}>
                ⤒
              </button>
            </div>
            <div class="seg-row" style="margin-top:6px;">
              <button type="button" class="seg-btn" onclick={duplicateSelected}>
                {t("whiteboard.duplicate")}
              </button>
              <button type="button" class="seg-btn danger-btn" onclick={deleteSelected}>
                {t("common.delete")}
              </button>
            </div>
          </div>
        {/if}
      </aside>
    {:else if canShowProperties}
      <button
        type="button"
        class="wb-props-toggle"
        onclick={() => (propsPanelOpen = true)}
        title={t("whiteboard.expandStylePanel")}
        aria-label={t("whiteboard.expandStylePanel")}
      >
        <span class="props-toggle-dot" style:background={effectiveStyle.strokeColor}></span>
        <Icon name="palette" size={15} />
        <Icon name="chevron-right" size={13} />
      </button>
    {/if}

    <!-- Floating Bottom-Left Zoom & Undo/Redo Bar -->
    <div class="wb-bottom-left">
      <div class="wb-pill">
        <button type="button" class="pill-btn" onclick={undo} disabled={!canUndo} title={`${t("whiteboard.undo")} (Ctrl+Z)`}>
          <Icon name="undo" size={15} />
        </button>
        <button type="button" class="pill-btn" onclick={redo} disabled={!canRedo} title={`${t("whiteboard.redo")} (Ctrl+Y)`}>
          <Icon name="redo" size={15} />
        </button>
      </div>

      <div class="wb-pill">
        <button type="button" class="pill-btn" onclick={() => zoomAt(1 / 1.2)} title={t("whiteboard.zoomOut")}>−</button>
        <button type="button" class="pill-btn zoom-label" onclick={resetZoom} title={t("whiteboard.resetZoom")}>
          {Math.round(viewport.zoom * 100)}%
        </button>
        <button type="button" class="pill-btn" onclick={() => zoomAt(1.2)} title={t("whiteboard.zoomIn")}>+</button>
        <button type="button" class="pill-btn" onclick={fitToContent} title={t("whiteboard.fitContent")}>
          <Icon name="maximize" size={14} />
        </button>
      </div>

      <div class="wb-pill">
        <button type="button" class="pill-btn" onclick={cycleGridMode} title={t("whiteboard.toggleGrid")}>
          {gridMode === "dots" ? "⋯" : gridMode === "grid" ? "▦" : "▢"}
        </button>
        <button type="button" class="pill-btn" onclick={cycleCanvasBg} title={t("whiteboard.toggleBg")}>
          {canvasBg === "auto" ? "◐" : canvasBg === "white" ? "☀" : canvasBg === "paper" ? "▤" : "☾"}
        </button>
      </div>
    </div>

    <!-- Floating Bottom-Right Info & Toast -->
    <div class="wb-bottom-right">
      {#if errorMsg}
        <div class="wb-toast error">{errorMsg}</div>
      {:else if statusMsg}
        <div class="wb-toast">{statusMsg}</div>
      {:else}
        <div class="wb-hint">
          {t("whiteboard.elementsCount", { count: String(elements.length) })}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .wb-shell {
    display: flex;
    flex-direction: column;
    height: calc(100vh - var(--header-height) - 96px);
    min-height: 520px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--bg-elevated);
    overflow: hidden;
    box-shadow: var(--shadow-sm);
  }

  .wb-shell.fullscreen {
    position: fixed;
    inset: 0;
    width: 100vw;
    height: 100dvh;
    min-height: 100dvh;
    border: none;
    border-radius: 0;
    z-index: 9999;
    box-shadow: none;
  }

  .wb-topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
    flex-wrap: wrap;
    z-index: 15;
  }

  .wb-doc-group {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1 1 200px;
  }

  .wb-title-input {
    width: 100%;
    max-width: 240px;
    padding: 5px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-weight: 600;
    font-size: 13.5px;
    outline: none;
  }

  .wb-title-input:focus {
    border-color: var(--primary);
  }

  .wb-save-badge {
    font-size: 12px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .wb-save-badge.saving {
    color: var(--warning);
  }

  .wb-save-badge.error {
    color: var(--danger);
  }

  .wb-top-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .export-dropdown-wrap {
    position: relative;
  }

  .export-menu {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    min-width: 210px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 6px;
    z-index: 50;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .export-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    font-size: 12.5px;
    color: var(--text-secondary);
    cursor: pointer;
    border-radius: var(--radius-sm);
  }

  .export-toggle:hover {
    background: var(--bg-subtle);
  }

  .menu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px 10px;
    border: none;
    background: transparent;
    border-radius: var(--radius-sm);
    font-size: 13px;
    text-align: left;
    color: var(--text);
  }

  .menu-item:hover {
    background: var(--bg-subtle);
  }

  .menu-divider {
    height: 1px;
    background: var(--border);
    margin: 4px 2px;
  }

  .btn-ghost-danger {
    color: var(--danger);
  }

  .wb-stage {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    user-select: none;
    -webkit-user-select: none;
  }

  .wb-stage.drag-over::after {
    content: "";
    position: absolute;
    inset: 8px;
    border: 2px dashed var(--primary);
    border-radius: var(--radius-md);
    background: var(--primary-soft);
    pointer-events: none;
    z-index: 40;
  }

  .wb-canvas {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
  }

  .wb-text-overlay {
    position: absolute;
    min-width: 140px;
    min-height: 36px;
    padding: 4px 6px;
    border: 1.5px dashed var(--primary);
    border-radius: 6px;
    background: rgba(37, 99, 235, 0.05);
    box-shadow: 0 2px 10px rgba(37, 99, 235, 0.14);
    outline: none;
    resize: both;
    overflow: hidden;
    white-space: pre;
    z-index: 30;
  }

  /* Floating Top-Center Tool Dock */
  .wb-dock {
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 5px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
    z-index: 20;
    max-width: calc(100% - 24px);
    overflow-x: auto;
  }

  .dock-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    flex-shrink: 0;
    transition: background 0.12s ease, color 0.12s ease;
  }

  .dock-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .dock-btn.active {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .dock-key {
    position: absolute;
    right: 3px;
    bottom: 2px;
    font-size: 9px;
    opacity: 0.55;
    line-height: 1;
    pointer-events: none;
  }

  .dock-sep {
    width: 1px;
    height: 22px;
    background: var(--border);
    margin: 0 3px;
    flex-shrink: 0;
  }

  /* Floating Left Properties Panel */
  .wb-props {
    position: absolute;
    top: 64px;
    left: 12px;
    width: 194px;
    max-height: calc(100% - 126px);
    overflow-y: auto;
    padding: 8px 10px 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
    display: flex;
    flex-direction: column;
    gap: 9px;
    z-index: 20;
  }

  .wb-props-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 4px;
    border-bottom: 1px solid var(--border);
  }

  .wb-props-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
  }

  .wb-props-collapse {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-muted);
  }

  .wb-props-collapse:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .wb-props-toggle {
    position: absolute;
    top: 64px;
    left: 12px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 8px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-sm);
    color: var(--text-secondary);
    z-index: 20;
  }

  .wb-props-toggle:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .props-toggle-dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 1.5px solid var(--border-strong);
    display: inline-block;
  }

  .prop-section {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .prop-label-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .prop-label {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-muted);
  }

  .prop-val {
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .swatch-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .swatch {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    border: 1.5px solid var(--border-strong);
    padding: 0;
    cursor: pointer;
    transition: transform 0.1s ease;
  }

  .swatch:hover {
    transform: scale(1.08);
  }

  .swatch.active {
    outline: 2px solid var(--primary);
    outline-offset: 1px;
  }

  .transparent-swatch {
    background:
      linear-gradient(45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(-45deg, #cbd5e1 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #cbd5e1 75%),
      linear-gradient(-45deg, transparent 75%, #cbd5e1 75%);
    background-size: 8px 8px;
    background-position: 0 0, 0 4px, 4px -4px, -4px 0;
  }

  .swatch-picker {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--bg-subtle);
    font-size: 13px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .swatch-picker input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }

  .seg-row,
  .action-grid {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 4px;
  }

  .seg-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 5px 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-size: 11.5px;
    color: var(--text-secondary);
    min-height: 28px;
  }

  .seg-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .seg-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 600;
  }

  .seg-btn.danger-btn {
    color: var(--danger);
  }

  .width-dot {
    width: 18px;
    border-radius: 99px;
    background: currentColor;
    display: block;
  }

  /* Bottom Floating Controls */
  .wb-bottom-left {
    position: absolute;
    left: 12px;
    bottom: 12px;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    z-index: 20;
  }

  .wb-pill {
    display: inline-flex;
    align-items: center;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-sm);
    padding: 2px;
  }

  .pill-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 30px;
    height: 30px;
    padding: 0 7px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: 13px;
  }

  .pill-btn:hover:not(:disabled) {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .pill-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .zoom-label {
    font-family: var(--font-mono);
    font-size: 12px;
    min-width: 48px;
  }

  .wb-bottom-right {
    position: absolute;
    right: 12px;
    bottom: 12px;
    z-index: 20;
    pointer-events: none;
  }

  .wb-toast,
  .wb-hint {
    padding: 5px 10px;
    border-radius: var(--radius-md);
    font-size: 12px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-sm);
    color: var(--text-secondary);
  }

  .wb-toast {
    color: var(--primary);
    border-color: var(--primary);
  }

  .wb-toast.error {
    color: var(--danger);
    border-color: var(--danger);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }

  @media (max-width: 760px) {
    .wb-shell {
      height: calc(100vh - var(--header-height) - 70px);
    }
    .hide-sm {
      display: none;
    }
    .wb-props {
      width: 182px;
      top: 58px;
    }
  }

  @media (max-width: 960px) {
    .hide-md {
      display: none;
    }
  }
</style>
