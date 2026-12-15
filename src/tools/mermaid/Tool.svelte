<script lang="ts">
  import { onDestroy, onMount } from "svelte";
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
    BEAUTIFUL_THEMES,
    renderWithBeautifulAnsi,
    renderWithBeautifulAscii,
    renderWithBeautifulSvg,
    renderWithMermaidLive,
    svgToPngBlob,
    type AsciiDensity,
    type MermaidLookOption,
    type MermaidThemeOption,
    type RenderEngineMode,
  } from "./mermaid-engine";
  import {
    DEFAULT_DIAGRAM_CODE,
    DEFAULT_MERMAID_CONFIG,
    MERMAID_SAMPLES,
    detectDiagramType,
    extractMermaidSource,
    type MermaidSample,
  } from "./samples";

  interface MermaidDocumentPayload {
    code: string;
    configJson: string;
    renderMode: RenderEngineMode;
    mermaidTheme: MermaidThemeOption;
    mermaidLook: MermaidLookOption;
    beautifulTheme: string;
    beautifulTransparent: boolean;
    asciiUseAscii: boolean;
    asciiColored: boolean;
    asciiDensity: AsciiDensity;
  }

  type ViewMode = "split" | "edit" | "preview";
  type EditorTab = "code" | "config";
  type AutoSaveState = "idle" | "saving" | "saved" | "error";

  const VIEW_MODE_KEY = "pwautil:mermaid:view_mode";

  function loadViewModePref(): ViewMode {
    if (typeof localStorage === "undefined") return "split";
    try {
      const v = localStorage.getItem(VIEW_MODE_KEY);
      if (v === "split" || v === "edit" || v === "preview") return v;
    } catch {
      // ignore
    }
    return "split";
  }

  let fileInput: HTMLInputElement | undefined = $state();
  let codeEditorEl: HTMLTextAreaElement | undefined = $state();
  let gutterEl: HTMLDivElement | undefined = $state();
  let workspaceEl: HTMLDivElement | undefined = $state();
  let samplesWrapEl: HTMLDivElement | undefined = $state();
  let exportWrapEl: HTMLDivElement | undefined = $state();

  // Document state
  let fileName = $state("Untitled");
  let code = $state(DEFAULT_DIAGRAM_CODE);
  let configJson = $state(DEFAULT_MERMAID_CONFIG);

  // Editor & layout state
  let viewMode = $state<ViewMode>(loadViewModePref());
  let editorTab = $state<EditorTab>("code");
  let autoSync = $state(true);
  let splitRatio = $state(42);
  let isResizing = $state(false);
  let samplesOpen = $state(false);
  let exportOpen = $state(false);
  let isDraggingFile = $state(false);

  // Render engine & options
  let renderMode = $state<RenderEngineMode>("live");
  let mermaidTheme = $state<MermaidThemeOption>("auto");
  let mermaidLook = $state<MermaidLookOption>("classic");
  let beautifulTheme = $state<string>("zinc-light");
  let beautifulTransparent = $state(false);
  let asciiUseAscii = $state(false);
  let asciiColored = $state(true);
  let asciiDensity = $state<AsciiDensity>("normal");

  // Canvas & pan/zoom state
  let panZoomEnabled = $state(true);
  let showGrid = $state(true);
  let zoom = $state(1);
  let panX = $state(0);
  let panY = $state(0);
  let isPanning = $state(false);
  let panStartX = 0;
  let panStartY = 0;
  let panOriginX = 0;
  let panOriginY = 0;

  // Render output state
  let renderedSvg = $state("");
  let renderedSvgBg = $state("");
  let renderedAsciiPlain = $state("");
  let renderedAsciiHtml = $state("");
  let renderedAsciiBg = $state("");
  let renderedAsciiFg = $state("");
  let renderError = $state("");
  let configError = $state("");
  let isRendering = $state(false);
  let renderTrigger = $state(0);

  // Status & cursor
  let saveState = $state<AutoSaveState>("idle");
  let statusMsg = $state("");
  let errorMsg = $state("");
  let copiedKind = $state<"" | "svg" | "ascii" | "code">("");
  let cursorLine = $state(1);
  let cursorCol = $state(1);

  // System theme detection
  let systemPrefersDark = $state(
    typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)").matches : false,
  );
  let isDarkTheme = $derived(
    themeStore.mode === "dark" || (themeStore.mode === "system" && systemPrefersDark),
  );

  // Derived metadata
  let diagramType = $derived(detectDiagramType(code));
  let lineCount = $derived(code ? code.split(/\r?\n/).length : 1);
  let lineNumbers = $derived.by(() => {
    const count = lineCount;
    const nums = new Array<number>(count);
    for (let i = 0; i < count; i++) nums[i] = i + 1;
    return nums;
  });
  let byteSize = $derived(new TextEncoder().encode(code).byteLength);

  // Persistence internals
  let currentDocId = "";
  let docCreatedAt = Date.now();
  let lastSavedSize = 0;
  let lastSavedLines = 0;
  let lastSavedCode = "";
  let isDirty = false;
  let isDestroyed = false;
  let isInitialized = false;
  let saveInFlight = false;
  let saveQueued = false;
  let renderSeq = 0;

  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  let saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let metaDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let renderDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdleSave: (() => void) | null = null;

  function defaultBlankName(): string {
    return i18n.locale === "zh-CN" ? "未命名图表" : "Untitled";
  }

  function stripMermaidExtension(name: string): string {
    return name.replace(/\.(mmd|mermaid|md|txt)$/i, "").trim() || defaultBlankName();
  }

  function flashStatus(msg: string) {
    statusMsg = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 2600);
  }

  function flashCopied(kind: "svg" | "ascii" | "code") {
    copiedKind = kind;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedKind = "";
    }, 1800);
  }

  function buildHistoryMeta(src: string, bytes: number): string {
    const typeLabel = detectDiagramType(src) || t("mermaid.diagramType.unknown");
    const lines = src ? src.split(/\r?\n/).length : 1;
    return `${typeLabel} · ${t("mermaid.linesCount", { count: String(lines) })} · ${formatByteSize(bytes)}`;
  }

  function buildHistoryPreview(src: string): string {
    return src
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join(" | ")
      .slice(0, 240);
  }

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

  function buildPayload(): MermaidDocumentPayload {
    return {
      code,
      configJson,
      renderMode,
      mermaidTheme,
      mermaidLook,
      beautifulTheme,
      beautifulTransparent,
      asciiUseAscii,
      asciiColored,
      asciiDensity,
    };
  }

  async function persistMermaidDocument(
    docId: string,
    name: string,
    createdAt: number,
    payload: MermaidDocumentPayload,
  ): Promise<void> {
    const now = Date.now();
    const cleanName = stripMermaidExtension(name);
    const bytes = new TextEncoder().encode(payload.code).byteLength;

    await saveDocument<MermaidDocumentPayload>({
      id: docId,
      toolId: "mermaid",
      fileName: cleanName,
      createdAt,
      updatedAt: now,
      size: bytes,
      payload,
    });

    await historyStore.upsert({
      id: docId,
      toolId: "mermaid",
      timestamp: now,
      summary: `${cleanName}.mmd`,
      inputPreview: buildHistoryMeta(payload.code, bytes),
      outputPreview: buildHistoryPreview(payload.code),
      params: { docId },
    });

    setLastOpenedDocId("mermaid", docId);
    if (docId === currentDocId) {
      lastSavedSize = bytes;
      lastSavedLines = payload.code ? payload.code.split(/\r?\n/).length : 1;
      lastSavedCode = payload.code;
    }
  }

  async function runContentAutoSave(): Promise<void> {
    if (!currentDocId || !isInitialized) return;
    if (saveInFlight) {
      saveQueued = true;
      return;
    }

    const targetDocId = currentDocId;
    const targetName = fileName;
    const targetCreatedAt = docCreatedAt;
    const payload = buildPayload();

    saveInFlight = true;
    isDirty = false;
    if (!isDestroyed) saveState = "saving";

    try {
      await persistMermaidDocument(targetDocId, targetName, targetCreatedAt, payload);
      if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
        saveState = "saved";
      }
    } catch (err) {
      console.warn("Mermaid auto-save failed:", err);
      if (!isDestroyed && targetDocId === currentDocId) {
        saveState = "error";
      }
    } finally {
      saveInFlight = false;
      if (saveQueued && !isDestroyed && isInitialized) {
        saveQueued = false;
        void runContentAutoSave();
      }
    }
  }

  function scheduleContentAutoSave(delayMs = 600) {
    if (!currentDocId || isDestroyed || !isInitialized) return;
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
    if (!currentDocId || isDestroyed || !isInitialized) return;
    if (isDirty) {
      scheduleContentAutoSave(delayMs);
      return;
    }
    saveState = "saving";
    if (metaDebounceTimer) clearTimeout(metaDebounceTimer);
    metaDebounceTimer = setTimeout(() => {
      metaDebounceTimer = null;
      const targetDocId = currentDocId;
      const cleanName = stripMermaidExtension(fileName);
      const now = Date.now();
      void updateDocumentMeta(targetDocId, { fileName: cleanName, updatedAt: now })
        .then(async (updated) => {
          const size = updated?.size ?? lastSavedSize;
          await historyStore.upsert({
            id: targetDocId,
            toolId: "mermaid",
            timestamp: now,
            summary: `${cleanName}.mmd`,
            inputPreview: buildHistoryMeta(lastSavedCode || code, size),
            outputPreview: buildHistoryPreview(lastSavedCode || code),
            params: { docId: targetDocId },
          });
          setLastOpenedDocId("mermaid", targetDocId);
          if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
            saveState = "saved";
          }
        })
        .catch((err) => {
          console.warn("Mermaid rename auto-save failed:", err);
          if (!isDestroyed && targetDocId === currentDocId) {
            saveState = "error";
          }
        });
    }, delayMs);
  }

  function flushAutoSaveNow() {
    clearScheduledSaves();
    if (!currentDocId || !isInitialized || !isDirty) return;
    void runContentAutoSave();
  }

  async function createNewDiagram(initialCode = DEFAULT_DIAGRAM_CODE, initialName?: string, statusText?: string) {
    flushAutoSaveNow();
    errorMsg = "";
    const docId = generateDocId("mermaid");
    const now = Date.now();
    const cleanName = initialName ? stripMermaidExtension(initialName) : defaultBlankName();

    currentDocId = docId;
    docCreatedAt = now;
    fileName = cleanName;
    code = initialCode;
    configJson = DEFAULT_MERMAID_CONFIG;
    configError = "";
    isDirty = false;
    saveState = "saving";
    resetView();
    setLastOpenedDocId("mermaid", docId);
    router.replaceQuery({ docId });

    isInitialized = true;
    renderTrigger += 1;

    try {
      await persistMermaidDocument(docId, cleanName, now, buildPayload());
      if (!isDestroyed && currentDocId === docId) {
        saveState = "saved";
      }
      if (statusText) flashStatus(statusText);
    } catch (err) {
      console.warn("Mermaid create auto-save failed:", err);
      if (!isDestroyed && currentDocId === docId) {
        saveState = "error";
      }
    }
  }

  async function initDocument() {
    // Pick default beautiful-mermaid theme matching system light/dark
    beautifulTheme = isDarkTheme ? "zinc-dark" : "zinc-light";

    try {
      const queryDocId = router.getQueryParams().get("docId");
      let stored = queryDocId ? await getDocument<MermaidDocumentPayload>(queryDocId) : null;
      if (!stored) {
        const lastId = getLastOpenedDocId("mermaid");
        if (lastId) {
          stored = await getDocument<MermaidDocumentPayload>(lastId);
        }
      }
      if (!stored) {
        stored = await getLatestDocument<MermaidDocumentPayload>("mermaid");
      }

      if (isDestroyed) return;

      if (stored && stored.toolId === "mermaid" && stored.payload && typeof stored.payload.code === "string") {
        currentDocId = stored.id;
        docCreatedAt = stored.createdAt;
        fileName = stored.fileName || defaultBlankName();
        code = stored.payload.code;
        configJson = stored.payload.configJson || DEFAULT_MERMAID_CONFIG;
        renderMode = stored.payload.renderMode || "live";
        mermaidTheme = stored.payload.mermaidTheme || "auto";
        mermaidLook = stored.payload.mermaidLook || "classic";
        beautifulTheme = stored.payload.beautifulTheme || (isDarkTheme ? "zinc-dark" : "zinc-light");
        beautifulTransparent = Boolean(stored.payload.beautifulTransparent);
        asciiUseAscii = Boolean(stored.payload.asciiUseAscii);
        asciiColored = stored.payload.asciiColored ?? true;
        asciiDensity = stored.payload.asciiDensity || "normal";

        lastSavedSize = stored.size;
        lastSavedLines = code ? code.split(/\r?\n/).length : 1;
        lastSavedCode = code;
        isDirty = false;
        saveState = "saved";
        isInitialized = true;

        setLastOpenedDocId("mermaid", stored.id);
        router.replaceQuery({ docId: stored.id });

        if (!historyStore.forTool("mermaid").some((e) => e.id === stored.id)) {
          void historyStore.upsert({
            id: stored.id,
            toolId: "mermaid",
            timestamp: stored.updatedAt,
            summary: `${stripMermaidExtension(fileName)}.mmd`,
            inputPreview: buildHistoryMeta(code, stored.size),
            outputPreview: buildHistoryPreview(code),
            params: { docId: stored.id },
          });
        }
        renderTrigger += 1;
        return;
      }

      await createNewDiagram(DEFAULT_DIAGRAM_CODE);
    } catch (err) {
      console.warn("Mermaid restore failed, falling back to default diagram:", err);
      if (!isDestroyed) {
        await createNewDiagram(DEFAULT_DIAGRAM_CODE);
      }
    }
  }

  // Validate JSON config reactively
  function validateConfigJson(raw: string): boolean {
    const trimmed = raw.trim();
    if (!trimmed) {
      configError = "";
      return true;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        configError = t("mermaid.configError", { error: "Root must be a JSON object" });
        return false;
      }
      configError = "";
      return true;
    } catch (err) {
      configError = t("mermaid.configError", {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  async function executeRender() {
    const seq = ++renderSeq;
    const src = code;
    const mode = renderMode;

    if (!src.trim()) {
      renderedSvg = "";
      renderedAsciiPlain = "";
      renderedAsciiHtml = "";
      renderError = "";
      isRendering = false;
      return;
    }

    if (mode === "live" && !validateConfigJson(configJson)) {
      isRendering = false;
      return;
    }

    isRendering = true;

    if (mode === "live") {
      const res = await renderWithMermaidLive(src, {
        configJson,
        theme: mermaidTheme,
        look: mermaidLook,
        isDark: isDarkTheme,
      });
      if (seq !== renderSeq || isDestroyed) return;
      isRendering = false;
      if (res.error) {
        renderError = res.error;
      } else {
        renderedSvg = res.svg;
        renderedSvgBg = "";
        renderError = "";
      }
    } else if (mode === "beautiful-svg") {
      const res = await renderWithBeautifulSvg(src, {
        themeId: beautifulTheme,
        transparent: beautifulTransparent,
      });
      if (seq !== renderSeq || isDestroyed) return;
      isRendering = false;
      if (res.error) {
        renderError = res.error;
        renderedSvg = "";
      } else {
        renderedSvg = res.svg;
        renderedSvgBg = beautifulTransparent ? "" : (res.bg || "");
        renderError = "";
      }
    } else {
      const res = await renderWithBeautifulAscii(src, {
        useAscii: asciiUseAscii,
        themeId: beautifulTheme,
        density: asciiDensity,
      });
      if (seq !== renderSeq || isDestroyed) return;
      isRendering = false;
      if (res.error) {
        renderError = res.error;
        renderedAsciiPlain = "";
        renderedAsciiHtml = "";
      } else {
        renderedAsciiPlain = res.plain;
        renderedAsciiHtml = res.html;
        renderedAsciiBg = res.bg;
        renderedAsciiFg = res.fg;
        renderError = "";
      }
    }
  }

  // Reactive debounced rendering
  $effect(() => {
    void code;
    void configJson;
    void renderMode;
    void mermaidTheme;
    void mermaidLook;
    void beautifulTheme;
    void beautifulTransparent;
    void asciiUseAscii;
    void asciiDensity;
    void isDarkTheme;
    const manualTick = renderTrigger;

    if (!isInitialized) return;
    if (!autoSync && manualTick === 0) return;

    if (renderDebounceTimer) clearTimeout(renderDebounceTimer);
    renderDebounceTimer = setTimeout(() => {
      renderDebounceTimer = null;
      void executeRender();
    }, 180);

    return () => {
      if (renderDebounceTimer) {
        clearTimeout(renderDebounceTimer);
        renderDebounceTimer = null;
      }
    };
  });

  function triggerManualSync() {
    renderTrigger += 1;
    void executeRender();
  }

  function handleCodeInput() {
    updateCursorPos();
    scheduleContentAutoSave(600);
  }

  function handleConfigInput() {
    validateConfigJson(configJson);
    scheduleContentAutoSave(600);
  }

  function handleOptionChange() {
    scheduleContentAutoSave(500);
  }

  function setRenderMode(mode: RenderEngineMode) {
    renderMode = mode;
    renderError = "";
    resetView();
    handleOptionChange();
  }

  function setViewMode(mode: ViewMode) {
    viewMode = mode;
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // ignore
    }
  }

  function loadSample(sample: MermaidSample) {
    samplesOpen = false;
    code = sample.code;
    resetView();
    scheduleContentAutoSave(400);
    if (!autoSync) triggerManualSync();
    flashStatus(t("mermaid.loadedSample", { name: t(sample.labelKey) }));
  }

  function formatConfigJson() {
    if (!validateConfigJson(configJson)) return;
    try {
      const parsed = JSON.parse(configJson.trim() || "{}");
      configJson = JSON.stringify(parsed, null, 2);
      scheduleContentAutoSave(400);
    } catch {
      // handled by validateConfigJson
    }
  }

  function resetConfigJson() {
    configJson = DEFAULT_MERMAID_CONFIG;
    configError = "";
    scheduleContentAutoSave(400);
  }

  // Editor ergonomics
  function updateCursorPos() {
    const el = codeEditorEl;
    if (!el) return;
    const pos = el.selectionStart ?? 0;
    const before = el.value.slice(0, pos);
    const lines = before.split("\n");
    cursorLine = lines.length;
    cursorCol = (lines[lines.length - 1]?.length ?? 0) + 1;
  }

  function syncGutterScroll() {
    if (gutterEl && codeEditorEl) {
      gutterEl.scrollTop = codeEditorEl.scrollTop;
    }
  }

  function handleEditorKeydown(event: KeyboardEvent) {
    if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const el = codeEditorEl;
      if (!el) return;
      event.preventDefault();
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const insert = "  ";
      code = code.slice(0, start) + insert + code.slice(end);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + insert.length;
        updateCursorPos();
      });
      scheduleContentAutoSave(600);
    }
  }

  // File open & drag-and-drop
  async function openMermaidFile(file: File) {
    try {
      const text = await file.text();
      const extracted = extractMermaidSource(text);
      await createNewDiagram(
        extracted,
        file.name,
        t("mermaid.openedFile", { name: file.name }),
      );
    } catch (err) {
      errorMsg = t("mermaid.openError", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) void openMermaidFile(file);
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    isDraggingFile = false;
    const file = event.dataTransfer?.files?.[0];
    if (file) void openMermaidFile(file);
  }

  // Pan & Zoom handlers
  function zoomIn() {
    zoom = Math.min(4, Number((zoom * 1.2).toFixed(2)));
  }

  function zoomOut() {
    zoom = Math.max(0.2, Number((zoom / 1.2).toFixed(2)));
  }

  function resetView() {
    zoom = 1;
    panX = 0;
    panY = 0;
  }

  function handleCanvasWheel(event: WheelEvent) {
    if (!panZoomEnabled) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoom = Math.min(4, Math.max(0.2, Number((zoom * factor).toFixed(3))));
  }

  function handleCanvasPointerDown(event: PointerEvent) {
    if (!panZoomEnabled || event.button !== 0) return;
    isPanning = true;
    panStartX = event.clientX;
    panStartY = event.clientY;
    panOriginX = panX;
    panOriginY = panY;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function handleCanvasPointerMove(event: PointerEvent) {
    if (!isPanning) return;
    panX = panOriginX + (event.clientX - panStartX);
    panY = panOriginY + (event.clientY - panStartY);
  }

  function handleCanvasPointerUp(event: PointerEvent) {
    if (!isPanning) return;
    isPanning = false;
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
  }

  // Split pane drag resize
  function startResize(event: PointerEvent) {
    event.preventDefault();
    isResizing = true;
    const onMove = (e: PointerEvent) => {
      if (!workspaceEl) return;
      const rect = workspaceEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      splitRatio = Math.min(75, Math.max(22, pct));
    };
    const onUp = () => {
      isResizing = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  // Export & Copy helpers
  function downloadBlob(blob: Blob, downloadName: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    flashStatus(t("mermaid.downloadedFile", { name: downloadName }));
  }

  async function handleCopyCode() {
    exportOpen = false;
    await copyToClipboard(code);
    flashCopied("code");
    flashStatus(t("mermaid.copiedCode"));
  }

  async function handleCopyMarkdown() {
    exportOpen = false;
    const md = "```mermaid\n" + code.trim() + "\n```";
    await copyToClipboard(md);
    flashCopied("code");
    flashStatus(t("mermaid.copiedMarkdown"));
  }

  async function handleCopySvg() {
    exportOpen = false;
    if (!renderedSvg) return;
    await copyToClipboard(renderedSvg);
    flashCopied("svg");
    flashStatus(t("mermaid.copiedSvg"));
  }

  function handleDownloadSvg() {
    exportOpen = false;
    if (!renderedSvg) return;
    const cleanName = stripMermaidExtension(fileName);
    const blob = new Blob([renderedSvg], { type: "image/svg+xml;charset=utf-8" });
    downloadBlob(blob, `${cleanName}.svg`);
  }

  async function handleDownloadPng() {
    exportOpen = false;
    if (!renderedSvg) return;
    try {
      const cleanName = stripMermaidExtension(fileName);
      const bgColor =
        renderMode === "beautiful-svg"
          ? (beautifulTransparent ? null : (renderedSvgBg || "#ffffff"))
          : (isDarkTheme ? "#0f172a" : "#ffffff");
      const blob = await svgToPngBlob(renderedSvg, { scale: 2, backgroundColor: bgColor });
      downloadBlob(blob, `${cleanName}.png`);
    } catch (err) {
      errorMsg = t("mermaid.pngError", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function handleDownloadMmd() {
    exportOpen = false;
    const cleanName = stripMermaidExtension(fileName);
    const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
    downloadBlob(blob, `${cleanName}.mmd`);
  }

  async function handleCopyAscii() {
    exportOpen = false;
    if (!renderedAsciiPlain) return;
    await copyToClipboard(renderedAsciiPlain);
    flashCopied("ascii");
    flashStatus(t("mermaid.copiedAscii"));
  }

  async function handleCopyAnsi() {
    exportOpen = false;
    try {
      const ansi = await renderWithBeautifulAnsi(code, {
        useAscii: asciiUseAscii,
        themeId: beautifulTheme,
        density: asciiDensity,
      });
      if (!ansi) return;
      await copyToClipboard(ansi);
      flashCopied("ascii");
      flashStatus(t("mermaid.copiedAnsi"));
    } catch {
      // ignore
    }
  }

  function handleDownloadTxt() {
    exportOpen = false;
    if (!renderedAsciiPlain) return;
    const cleanName = stripMermaidExtension(fileName);
    const blob = new Blob([renderedAsciiPlain], { type: "text/plain;charset=utf-8" });
    downloadBlob(blob, `${cleanName}.txt`);
  }

  // Global event listeners
  function handleWindowClick(event: MouseEvent) {
    const target = event.target as Node;
    if (samplesOpen && samplesWrapEl && !samplesWrapEl.contains(target)) {
      samplesOpen = false;
    }
    if (exportOpen && exportWrapEl && !exportWrapEl.contains(target)) {
      exportOpen = false;
    }
  }

  function handleGlobalKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      samplesOpen = false;
      exportOpen = false;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (isDirty) flushAutoSaveNow();
      flashStatus(t("mermaid.autoSaved"));
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === "hidden") {
      flushAutoSaveNow();
    }
  }

  onMount(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onMqChange = (e: MediaQueryListEvent) => {
      systemPrefersDark = e.matches;
    };
    mq.addEventListener("change", onMqChange);
    window.addEventListener("click", handleWindowClick);
    window.addEventListener("keydown", handleGlobalKeydown);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    void initDocument();

    return () => {
      mq.removeEventListener("change", onMqChange);
    };
  });

  onDestroy(() => {
    isDestroyed = true;
    flushAutoSaveNow();
    clearScheduledSaves();
    if (renderDebounceTimer) clearTimeout(renderDebounceTimer);
    if (statusTimer) clearTimeout(statusTimer);
    if (copiedTimer) clearTimeout(copiedTimer);
    window.removeEventListener("click", handleWindowClick);
    window.removeEventListener("keydown", handleGlobalKeydown);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  });
</script>

<input
  bind:this={fileInput}
  type="file"
  accept=".mmd,.mermaid,.md,.txt,text/plain,text/markdown"
  class="hidden-file-input"
  onchange={handleFileChange}
/>

<div
  class="mermaid-shell panel"
  class:is-resizing={isResizing}
  role="region"
  aria-label={t("tool.mermaid.name")}
  ondragover={(e) => {
    e.preventDefault();
    isDraggingFile = true;
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) isDraggingFile = false;
  }}
  ondrop={handleDrop}
>
  <!-- Top Toolbar -->
  <div class="mermaid-toolbar">
    <div class="toolbar-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => void createNewDiagram(DEFAULT_DIAGRAM_CODE, undefined, t("mermaid.createdNew"))}
        title={t("mermaid.newDiagram")}
      >
        <Icon name="file-plus" size={14} />
        <span class="hide-sm">{t("mermaid.newDiagram")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => fileInput?.click()}
        title={t("mermaid.openFile")}
      >
        <Icon name="folder-open" size={14} />
        <span class="hide-sm">{t("mermaid.openFile")}</span>
      </button>

      <!-- Sample Diagrams Dropdown -->
      <div class="dropdown-wrap" bind:this={samplesWrapEl}>
        <button
          type="button"
          class="btn btn-sm"
          class:active={samplesOpen}
          onclick={() => {
            samplesOpen = !samplesOpen;
            exportOpen = false;
          }}
        >
          <Icon name="sparkles" size={14} />
          <span>{t("mermaid.samples")}</span>
          <Icon name="chevron-down" size={13} />
        </button>
        {#if samplesOpen}
          <div class="dropdown-menu samples-menu" role="menu">
            {#each MERMAID_SAMPLES as sample (sample.id)}
              <button
                type="button"
                class="dropdown-item"
                role="menuitem"
                onclick={() => loadSample(sample)}
              >
                <span>{t(sample.labelKey)}</span>
                {#if sample.beautifulSupported}
                  <span class="bm-badge" title="Beautiful Mermaid SVG / ASCII">BM</span>
                {/if}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    </div>

    <!-- Filename + Auto-save Indicator -->
    <div class="filename-wrap">
      <Icon name="network" size={14} class="filename-icon" />
      <input
        type="text"
        class="filename-input"
        bind:value={fileName}
        oninput={() => scheduleMetaAutoSave(450)}
        aria-label={t("mermaid.fileName")}
        placeholder={t("mermaid.fileNamePlaceholder")}
      />
      <span class="filename-ext">.mmd</span>
      {#if saveState === "saving"}
        <span class="save-dot saving" title={t("mermaid.autoSaving")}></span>
      {:else if saveState === "saved"}
        <span class="save-dot saved" title={t("mermaid.autoSaved")}></span>
      {:else if saveState === "error"}
        <span class="save-dot error" title={t("mermaid.autoSaveError")}></span>
      {/if}
    </div>

    <div class="toolbar-spacer"></div>

    <!-- View Mode Switcher -->
    <div class="segmented-control" role="group" aria-label="View mode">
      <button
        type="button"
        class="seg-btn"
        class:active={viewMode === "split"}
        onclick={() => setViewMode("split")}
        title={t("mermaid.view.split")}
      >
        <Icon name="columns" size={13} />
        <span class="hide-md">{t("mermaid.view.split")}</span>
      </button>
      <button
        type="button"
        class="seg-btn"
        class:active={viewMode === "edit"}
        onclick={() => setViewMode("edit")}
        title={t("mermaid.view.edit")}
      >
        <Icon name="code" size={13} />
        <span class="hide-md">{t("mermaid.view.edit")}</span>
      </button>
      <button
        type="button"
        class="seg-btn"
        class:active={viewMode === "preview"}
        onclick={() => setViewMode("preview")}
        title={t("mermaid.view.preview")}
      >
        <Icon name="eye" size={13} />
        <span class="hide-md">{t("mermaid.view.preview")}</span>
      </button>
    </div>

    <!-- Primary Quick Copy & Export Dropdown -->
    <div class="toolbar-group">
      {#if renderMode === "beautiful-ascii"}
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => void handleCopyAscii()}
          disabled={!renderedAsciiPlain}
          title={t("mermaid.copyAscii")}
        >
          <Icon name={copiedKind === "ascii" ? "check" : "copy"} size={14} />
          <span class="hide-sm">{copiedKind === "ascii" ? t("common.copied") : t("mermaid.copyAscii")}</span>
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => void handleCopySvg()}
          disabled={!renderedSvg}
          title={t("mermaid.copySvg")}
        >
          <Icon name={copiedKind === "svg" ? "check" : "copy"} size={14} />
          <span class="hide-sm">{copiedKind === "svg" ? t("common.copied") : t("mermaid.copySvg")}</span>
        </button>
      {/if}

      <div class="dropdown-wrap" bind:this={exportWrapEl}>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={() => {
            exportOpen = !exportOpen;
            samplesOpen = false;
          }}
        >
          <Icon name="download" size={14} />
          <span>{t("mermaid.export")}</span>
          <Icon name="chevron-down" size={13} />
        </button>
        {#if exportOpen}
          <div class="dropdown-menu dropdown-menu-right" role="menu">
            {#if renderMode === "beautiful-ascii"}
              <button
                type="button"
                class="dropdown-item"
                role="menuitem"
                disabled={!renderedAsciiPlain}
                onclick={() => void handleCopyAscii()}
              >
                <Icon name="copy" size={14} />
                <span>{t("mermaid.copyAscii")}</span>
              </button>
              <button
                type="button"
                class="dropdown-item"
                role="menuitem"
                disabled={!renderedAsciiPlain}
                onclick={() => void handleCopyAnsi()}
              >
                <Icon name="code" size={14} />
                <span>{t("mermaid.copyAnsi")}</span>
              </button>
              <button
                type="button"
                class="dropdown-item"
                role="menuitem"
                disabled={!renderedAsciiPlain}
                onclick={handleDownloadTxt}
              >
                <Icon name="download" size={14} />
                <span>{t("mermaid.downloadTxt")}</span>
              </button>
            {:else}
              <button
                type="button"
                class="dropdown-item"
                role="menuitem"
                disabled={!renderedSvg}
                onclick={handleDownloadSvg}
              >
                <Icon name="download" size={14} />
                <span>{t("mermaid.downloadSvg")}</span>
              </button>
              <button
                type="button"
                class="dropdown-item"
                role="menuitem"
                disabled={!renderedSvg}
                onclick={() => void handleDownloadPng()}
              >
                <Icon name="image" size={14} />
                <span>{t("mermaid.downloadPng")}</span>
              </button>
              <button
                type="button"
                class="dropdown-item"
                role="menuitem"
                disabled={!renderedSvg}
                onclick={() => void handleCopySvg()}
              >
                <Icon name="copy" size={14} />
                <span>{t("mermaid.copySvg")}</span>
              </button>
            {/if}
            <div class="dropdown-divider"></div>
            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => void handleCopyCode()}
            >
              <Icon name="code" size={14} />
              <span>{t("mermaid.copyCode")}</span>
            </button>
            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => void handleCopyMarkdown()}
            >
              <Icon name="markdown" size={14} />
              <span>{t("mermaid.copyMarkdown")}</span>
            </button>
            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={handleDownloadMmd}
            >
              <Icon name="file-text" size={14} />
              <span>{t("mermaid.downloadMmd")}</span>
            </button>
          </div>
        {/if}
      </div>
    </div>
  </div>

  {#if errorMsg}
    <div class="alert alert-error mermaid-alert">
      <span>{errorMsg}</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => (errorMsg = "")} aria-label={t("nav.close")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  <!-- Main Workspace -->
  <div class="mermaid-workspace" bind:this={workspaceEl}>
    <!-- Left Pane: Code & Config Editor -->
    {#if viewMode !== "preview"}
      <div
        class="editor-pane"
        style={viewMode === "split" ? `flex: 0 0 ${splitRatio}%;` : "flex: 1 1 auto;"}
      >
        <div class="pane-header">
          <div class="pane-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={editorTab === "code"}
              class="pane-tab"
              class:active={editorTab === "code"}
              onclick={() => (editorTab = "code")}
            >
              <Icon name="code" size={13} />
              <span>{t("mermaid.tab.code")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={editorTab === "config"}
              class="pane-tab"
              class:active={editorTab === "config"}
              onclick={() => (editorTab = "config")}
            >
              <Icon name="settings" size={13} />
              <span>{t("mermaid.tab.config")}</span>
              {#if configError}
                <span class="tab-err-dot"></span>
              {/if}
            </button>
          </div>

          <div class="pane-actions">
            {#if editorTab === "code"}
              <label class="sync-toggle" title={t("mermaid.autoSync")}>
                <input type="checkbox" bind:checked={autoSync} />
                <span>{t("mermaid.autoSync")}</span>
              </label>
              {#if !autoSync}
                <button type="button" class="btn btn-xs btn-primary" onclick={triggerManualSync}>
                  <Icon name="play" size={12} />
                  <span>{t("mermaid.syncNow")}</span>
                </button>
              {/if}
            {:else}
              <button type="button" class="btn btn-xs btn-ghost" onclick={formatConfigJson}>
                {t("mermaid.formatConfig")}
              </button>
              <button type="button" class="btn btn-xs btn-ghost" onclick={resetConfigJson}>
                {t("mermaid.resetConfig")}
              </button>
            {/if}
          </div>
        </div>

        {#if editorTab === "code"}
          <div class="code-editor-wrap">
            <div class="line-gutter mono" bind:this={gutterEl} aria-hidden="true">
              {#each lineNumbers as num (num)}
                <div class="gutter-num" class:active-line={num === cursorLine}>{num}</div>
              {/each}
            </div>
            <textarea
              bind:this={codeEditorEl}
              bind:value={code}
              class="code-textarea mono"
              spellcheck="false"
              autocomplete="off"
              autocapitalize="off"
              wrap="off"
              oninput={handleCodeInput}
              onkeydown={handleEditorKeydown}
              onscroll={syncGutterScroll}
              onclick={updateCursorPos}
              onkeyup={updateCursorPos}
              aria-label={t("mermaid.tab.code")}
            ></textarea>
          </div>
        {:else}
          <div class="config-editor-wrap">
            <div class="config-hint">{t("mermaid.configHint")}</div>
            {#if configError}
              <div class="config-error-bar">{configError}</div>
            {/if}
            <textarea
              bind:value={configJson}
              class="config-textarea mono"
              spellcheck="false"
              autocomplete="off"
              oninput={handleConfigInput}
              aria-label={t("mermaid.tab.config")}
            ></textarea>
          </div>
        {/if}
      </div>
    {/if}

    <!-- Resizable Divider -->
    {#if viewMode === "split"}
      <div
        class="split-divider"
        role="separator"
        aria-orientation="vertical"
        onpointerdown={startResize}
      >
        <div class="split-handle"></div>
      </div>
    {/if}

    <!-- Right Pane: Visual Preview & Output Engine -->
    {#if viewMode !== "edit"}
      <div class="preview-pane">
        <!-- Renderer Mode Bar -->
        <div class="pane-header preview-header">
          <div class="pane-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={renderMode === "live"}
              class="pane-tab"
              class:active={renderMode === "live"}
              onclick={() => setRenderMode("live")}
            >
              <span>{t("mermaid.mode.live")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={renderMode === "beautiful-svg"}
              class="pane-tab"
              class:active={renderMode === "beautiful-svg"}
              onclick={() => setRenderMode("beautiful-svg")}
            >
              <Icon name="sparkles" size={12} />
              <span>{t("mermaid.mode.beautifulSvg")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={renderMode === "beautiful-ascii"}
              class="pane-tab"
              class:active={renderMode === "beautiful-ascii"}
              onclick={() => setRenderMode("beautiful-ascii")}
            >
              <Icon name="binary" size={12} />
              <span>{t("mermaid.mode.beautifulAscii")}</span>
            </button>
          </div>

          <!-- Engine-specific Controls -->
          <div class="pane-actions preview-controls">
            {#if renderMode === "live"}
              <select
                class="mini-select"
                bind:value={mermaidTheme}
                onchange={handleOptionChange}
                aria-label={t("mermaid.theme")}
                title={t("mermaid.theme")}
              >
                <option value="auto">{t("mermaid.theme.auto")}</option>
                <option value="default">Default</option>
                <option value="neutral">Neutral</option>
                <option value="dark">Dark</option>
                <option value="forest">Forest</option>
                <option value="base">Base</option>
              </select>

              <button
                type="button"
                class="btn btn-xs"
                class:btn-active={mermaidLook === "handDrawn"}
                onclick={() => {
                  mermaidLook = mermaidLook === "classic" ? "handDrawn" : "classic";
                  handleOptionChange();
                }}
                title={mermaidLook === "handDrawn" ? t("mermaid.look.handDrawn") : t("mermaid.look.classic")}
              >
                <Icon name="pencil" size={12} />
                <span class="hide-lg">
                  {mermaidLook === "handDrawn" ? t("mermaid.look.handDrawn") : t("mermaid.look.classic")}
                </span>
              </button>
            {:else if renderMode === "beautiful-svg"}
              <select
                class="mini-select"
                bind:value={beautifulTheme}
                onchange={handleOptionChange}
                aria-label={t("mermaid.theme")}
                title={t("mermaid.theme")}
              >
                {#each BEAUTIFUL_THEMES as th (th.id)}
                  <option value={th.id}>{th.label}</option>
                {/each}
              </select>

              <label class="mini-check" title={t("mermaid.transparent")}>
                <input
                  type="checkbox"
                  bind:checked={beautifulTransparent}
                  onchange={handleOptionChange}
                />
                <span class="hide-lg">{t("mermaid.transparent")}</span>
              </label>
            {:else}
              <div class="segmented-control compact">
                <button
                  type="button"
                  class="seg-btn"
                  class:active={!asciiUseAscii}
                  onclick={() => {
                    asciiUseAscii = false;
                    handleOptionChange();
                  }}
                >
                  {t("mermaid.ascii.unicode")}
                </button>
                <button
                  type="button"
                  class="seg-btn"
                  class:active={asciiUseAscii}
                  onclick={() => {
                    asciiUseAscii = true;
                    handleOptionChange();
                  }}
                >
                  {t("mermaid.ascii.ascii")}
                </button>
              </div>

              <button
                type="button"
                class="btn btn-xs"
                class:btn-active={asciiColored}
                onclick={() => {
                  asciiColored = !asciiColored;
                  handleOptionChange();
                }}
                title={asciiColored ? t("mermaid.ascii.colored") : t("mermaid.ascii.plain")}
              >
                <Icon name="palette" size={12} />
                <span class="hide-lg">{asciiColored ? t("mermaid.ascii.colored") : t("mermaid.ascii.plain")}</span>
              </button>

              {#if asciiColored}
                <select
                  class="mini-select"
                  bind:value={beautifulTheme}
                  onchange={handleOptionChange}
                  aria-label={t("mermaid.theme")}
                >
                  {#each BEAUTIFUL_THEMES as th (th.id)}
                    <option value={th.id}>{th.label}</option>
                  {/each}
                </select>
              {/if}

              <select
                class="mini-select"
                bind:value={asciiDensity}
                onchange={handleOptionChange}
                aria-label="Spacing"
              >
                <option value="compact">{t("mermaid.ascii.compact")}</option>
                <option value="normal">{t("mermaid.ascii.normal")}</option>
                <option value="spacious">{t("mermaid.ascii.spacious")}</option>
              </select>
            {/if}

            {#if renderMode !== "beautiful-ascii"}
              <button
                type="button"
                class="btn btn-xs btn-ghost"
                class:btn-active={showGrid}
                onclick={() => (showGrid = !showGrid)}
                title={t("mermaid.grid")}
                aria-label={t("mermaid.grid")}
              >
                <Icon name="table" size={13} />
              </button>
            {/if}
          </div>
        </div>

        <!-- Preview Stage -->
        <div class="preview-stage">
          {#if !code.trim()}
            <div class="empty-stage">
              <Icon name="network" size={32} />
              <p>{t("mermaid.emptyHint")}</p>
            </div>
          {:else if renderMode === "beautiful-ascii"}
            {#if renderError}
              <div class="error-card">
                <div class="error-card-title">{t("mermaid.beautifulUnsupported")}</div>
                <pre class="error-card-msg mono">{renderError}</pre>
                <p class="error-card-hint">{t("mermaid.beautifulHint")}</p>
                <button type="button" class="btn btn-sm btn-primary" onclick={() => setRenderMode("live")}>
                  {t("mermaid.switchToLive")}
                </button>
              </div>
            {:else}
              <div
                class="ascii-stage"
                style={asciiColored && renderedAsciiBg
                  ? `background: ${renderedAsciiBg}; color: ${renderedAsciiFg || "inherit"};`
                  : ""}
              >
                {#if asciiColored && renderedAsciiHtml}
                  <pre class="ascii-output mono">{@html renderedAsciiHtml}</pre>
                {:else}
                  <pre class="ascii-output mono">{renderedAsciiPlain}</pre>
                {/if}
              </div>
            {/if}
          {:else}
            <!-- SVG Canvas (Mermaid Live or Beautiful SVG) -->
            <div
              class="svg-canvas"
              class:has-grid={showGrid}
              class:can-pan={panZoomEnabled}
              class:is-panning={isPanning}
              style={renderMode === "beautiful-svg" && renderedSvgBg && !beautifulTransparent
                ? `background-color: ${renderedSvgBg};`
                : ""}
              role="application"
              aria-label="Mermaid diagram preview"
              onwheel={handleCanvasWheel}
              onpointerdown={handleCanvasPointerDown}
              onpointermove={handleCanvasPointerMove}
              onpointerup={handleCanvasPointerUp}
              onpointercancel={handleCanvasPointerUp}
            >
              {#if renderedSvg}
                <div
                  class="svg-transform-layer"
                  style="transform: translate({panX}px, {panY}px) scale({zoom});"
                >
                  {@html renderedSvg}
                </div>
              {/if}

              {#if renderError}
                <div class="error-overlay" class:floating={Boolean(renderedSvg)}>
                  <div class="error-card">
                    <div class="error-card-title">
                      {renderMode === "beautiful-svg"
                        ? t("mermaid.beautifulUnsupported")
                        : t("mermaid.syntaxError")}
                    </div>
                    <pre class="error-card-msg mono">{renderError}</pre>
                    {#if renderMode === "beautiful-svg"}
                      <p class="error-card-hint">{t("mermaid.beautifulHint")}</p>
                      <button type="button" class="btn btn-sm btn-primary" onclick={() => setRenderMode("live")}>
                        {t("mermaid.switchToLive")}
                      </button>
                    {/if}
                  </div>
                </div>
              {/if}

              <!-- Floating Pan & Zoom Controls -->
              <div class="canvas-controls">
                <button
                  type="button"
                  class="ctrl-btn"
                  class:active={panZoomEnabled}
                  onclick={() => (panZoomEnabled = !panZoomEnabled)}
                  title={t("mermaid.panZoom")}
                  aria-label={t("mermaid.panZoom")}
                >
                  <Icon name="hand" size={14} />
                </button>
                <span class="ctrl-sep"></span>
                <button
                  type="button"
                  class="ctrl-btn"
                  onclick={zoomOut}
                  title={t("mermaid.zoomOut")}
                  aria-label={t("mermaid.zoomOut")}
                >
                  <Icon name="zoom-out" size={14} />
                </button>
                <button
                  type="button"
                  class="ctrl-btn zoom-readout mono"
                  onclick={resetView}
                  title={t("mermaid.zoomReset")}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  class="ctrl-btn"
                  onclick={zoomIn}
                  title={t("mermaid.zoomIn")}
                  aria-label={t("mermaid.zoomIn")}
                >
                  <Icon name="zoom-in" size={14} />
                </button>
                <button
                  type="button"
                  class="ctrl-btn"
                  onclick={resetView}
                  title={t("mermaid.zoomReset")}
                  aria-label={t("mermaid.zoomReset")}
                >
                  <Icon name="maximize" size={14} />
                </button>
              </div>
            </div>
          {/if}

          {#if isRendering}
            <div class="rendering-pill">
              <span class="mini-spinner"></span>
            </div>
          {/if}
        </div>
      </div>
    {/if}

    {#if isDraggingFile}
      <div class="drop-overlay">
        <div class="drop-card">
          <Icon name="upload" size={28} />
          <span>{t("mermaid.dropHint")}</span>
        </div>
      </div>
    {/if}

    {#if statusMsg}
      <div class="status-toast" role="status">{statusMsg}</div>
    {/if}
  </div>

  <!-- Bottom Status Bar -->
  <div class="mermaid-statusbar mono">
    <div class="status-left">
      {#if diagramType}
        <span class="status-badge">{diagramType}</span>
      {/if}
      <span>Ln {cursorLine}, Col {cursorCol}</span>
      <span class="status-sep">·</span>
      <span>{t("mermaid.linesCount", { count: String(lineCount) })}</span>
      <span class="status-sep">·</span>
      <span>{formatByteSize(byteSize)}</span>
    </div>
    <div class="status-right">
      <span class="status-engine">
        {renderMode === "live"
          ? "mermaid-js"
          : renderMode === "beautiful-svg"
            ? `beautiful-mermaid SVG · ${beautifulTheme}`
            : `beautiful-mermaid ${asciiUseAscii ? "ASCII" : "Unicode"}`}
      </span>
      <span class="status-sep">·</span>
      <span>
        {#if saveState === "saving"}
          {t("mermaid.autoSaving")}
        {:else if saveState === "error"}
          {t("mermaid.autoSaveError")}
        {:else}
          {t("mermaid.autoSaved")}
        {/if}
      </span>
    </div>
  </div>
</div>

<style>
  .hidden-file-input {
    display: none;
  }

  .mermaid-shell {
    padding: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    height: calc(100vh - 116px);
    min-height: 580px;
  }

  .mermaid-shell.is-resizing {
    user-select: none;
    cursor: col-resize;
  }

  /* Toolbar */
  .mermaid-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
    flex-shrink: 0;
  }

  .toolbar-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .toolbar-spacer {
    flex: 1;
    min-width: 8px;
  }

  .filename-wrap {
    display: flex;
    align-items: center;
    gap: 5px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 2px 8px;
    min-width: 140px;
    max-width: 240px;
  }

  .filename-wrap:focus-within {
    border-color: var(--primary);
  }

  .filename-wrap :global(.filename-icon) {
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .filename-input {
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 13px;
    font-weight: 500;
    width: 100%;
    min-width: 56px;
    outline: none;
    padding: 2px 0;
  }

  .filename-ext {
    font-size: 12px;
    color: var(--text-muted);
    font-family: var(--font-mono);
    flex-shrink: 0;
  }

  .save-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    margin-left: 2px;
  }

  .save-dot.saving {
    background: var(--warning, #f59e0b);
    animation: pulse-dot 1s ease-in-out infinite;
  }

  .save-dot.saved {
    background: var(--success, #10b981);
  }

  .save-dot.error {
    background: var(--danger, #ef4444);
  }

  @keyframes pulse-dot {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.35;
    }
  }

  /* Segmented control */
  .segmented-control {
    display: inline-flex;
    align-items: center;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 2px;
    gap: 2px;
  }

  .seg-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    padding: 3px 8px;
    border-radius: calc(var(--radius-sm) - 2px);
    cursor: pointer;
    transition: background 0.12s, color 0.12s;
  }

  .segmented-control.compact .seg-btn {
    padding: 2px 7px;
    font-size: 11px;
  }

  .seg-btn:hover {
    color: var(--text);
  }

  .seg-btn.active {
    background: var(--bg-elevated);
    color: var(--primary);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }

  /* Dropdowns */
  .dropdown-wrap {
    position: relative;
  }

  .dropdown-menu {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    min-width: 210px;
    max-height: 360px;
    overflow-y: auto;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 4px;
    z-index: 40;
  }

  .dropdown-menu-right {
    left: auto;
    right: 0;
  }

  .dropdown-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    text-align: left;
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 13px;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .samples-menu .dropdown-item {
    justify-content: space-between;
  }

  .dropdown-item:hover:not(:disabled) {
    background: var(--bg-subtle);
  }

  .dropdown-item:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .dropdown-divider {
    height: 1px;
    background: var(--border);
    margin: 4px 0;
  }

  .bm-badge {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary);
    font-family: var(--font-mono);
  }

  .mermaid-alert {
    margin: 8px 12px 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  /* Workspace */
  .mermaid-workspace {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .editor-pane,
  .preview-pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .preview-pane {
    flex: 1 1 auto;
  }

  .pane-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    flex-shrink: 0;
    min-height: 36px;
    flex-wrap: wrap;
  }

  .pane-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .pane-tab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    padding: 4px 9px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: background 0.12s, color 0.12s, border-color 0.12s;
  }

  .pane-tab:hover {
    color: var(--text);
    background: var(--bg-elevated);
  }

  .pane-tab.active {
    background: var(--bg-elevated);
    color: var(--primary);
    border-color: var(--border);
  }

  .tab-err-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--danger, #ef4444);
  }

  .pane-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .sync-toggle,
  .mini-check {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--text-secondary);
    cursor: pointer;
    user-select: none;
  }

  .btn-xs {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 7px;
    font-size: 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    cursor: pointer;
  }

  .btn-xs:hover {
    color: var(--text);
    border-color: var(--border-strong);
  }

  .btn-xs.btn-active {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: var(--primary);
  }

  .btn-xs.btn-primary {
    background: var(--primary);
    color: #fff;
    border-color: var(--primary);
  }

  .btn-xs.btn-ghost {
    background: transparent;
    border-color: transparent;
  }

  .btn-xs.btn-ghost:hover {
    background: var(--bg-elevated);
  }

  .mini-select {
    font-size: 12px;
    padding: 3px 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text);
    outline: none;
    cursor: pointer;
  }

  .mini-select:focus {
    border-color: var(--primary);
  }

  /* Code Editor */
  .code-editor-wrap {
    flex: 1;
    min-height: 0;
    display: flex;
    background: var(--bg);
    overflow: hidden;
  }

  .line-gutter {
    width: 44px;
    flex-shrink: 0;
    padding: 12px 6px 12px 0;
    text-align: right;
    font-size: 13px;
    line-height: 1.6;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border-right: 1px solid var(--border);
    overflow: hidden;
    user-select: none;
  }

  .gutter-num {
    padding-right: 4px;
  }

  .gutter-num.active-line {
    color: var(--text);
    font-weight: 600;
  }

  .code-textarea {
    flex: 1;
    min-width: 0;
    border: none;
    resize: none;
    outline: none;
    padding: 12px;
    font-size: 13px;
    line-height: 1.6;
    background: var(--bg);
    color: var(--text);
    tab-size: 2;
    overflow: auto;
  }

  /* Config Editor */
  .config-editor-wrap {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg);
  }

  .config-hint {
    padding: 8px 12px;
    font-size: 12px;
    color: var(--text-muted);
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .config-error-bar {
    padding: 6px 12px;
    font-size: 12px;
    color: var(--danger, #ef4444);
    background: color-mix(in srgb, var(--danger, #ef4444) 10%, transparent);
    border-bottom: 1px solid color-mix(in srgb, var(--danger, #ef4444) 30%, transparent);
  }

  .config-textarea {
    flex: 1;
    border: none;
    resize: none;
    outline: none;
    padding: 12px;
    font-size: 13px;
    line-height: 1.6;
    background: var(--bg);
    color: var(--text);
    overflow: auto;
  }

  /* Split Divider */
  .split-divider {
    width: 7px;
    flex-shrink: 0;
    cursor: col-resize;
    background: var(--bg-subtle);
    border-left: 1px solid var(--border);
    border-right: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s;
  }

  .split-divider:hover {
    background: var(--primary-soft);
  }

  .split-handle {
    width: 3px;
    height: 32px;
    border-radius: 999px;
    background: var(--border-strong);
  }

  /* Preview Stage */
  .preview-stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--bg);
  }

  .svg-canvas {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    touch-action: none;
  }

  .svg-canvas.has-grid {
    background-image: radial-gradient(circle, color-mix(in srgb, var(--text-muted) 26%, transparent) 1px, transparent 1px);
    background-size: 18px 18px;
  }

  .svg-canvas.can-pan {
    cursor: grab;
  }

  .svg-canvas.is-panning {
    cursor: grabbing;
  }

  .svg-transform-layer {
    transform-origin: center center;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    will-change: transform;
  }

  .svg-transform-layer :global(svg) {
    max-width: none;
    height: auto;
    display: block;
    user-select: none;
  }

  /* Floating Zoom Controls */
  .canvas-controls {
    position: absolute;
    right: 12px;
    bottom: 12px;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-md, 0 4px 12px rgba(0, 0, 0, 0.12));
    z-index: 10;
  }

  .ctrl-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    padding: 5px 6px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    font-size: 11px;
  }

  .ctrl-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .ctrl-btn.active {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .zoom-readout {
    min-width: 44px;
    font-weight: 500;
  }

  .ctrl-sep {
    width: 1px;
    height: 16px;
    background: var(--border);
    margin: 0 2px;
  }

  /* ASCII Stage */
  .ascii-stage {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 20px 24px;
    background: var(--bg);
    color: var(--text);
  }

  .ascii-output {
    margin: 0;
    font-size: 13px;
    line-height: 1.35;
    white-space: pre;
    tab-size: 2;
  }

  /* Empty & Error States */
  .empty-stage {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-muted);
    padding: 24px;
    text-align: center;
  }

  .empty-stage p {
    margin: 0;
    font-size: 13px;
  }

  .error-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    z-index: 15;
  }

  .error-overlay.floating {
    inset: auto 12px 54px 12px;
    background: transparent;
    padding: 0;
    justify-content: flex-start;
  }

  .error-card {
    max-width: 560px;
    width: 100%;
    padding: 14px 16px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid color-mix(in srgb, var(--danger, #ef4444) 45%, var(--border));
    box-shadow: var(--shadow-md, 0 4px 16px rgba(0, 0, 0, 0.15));
    margin: auto;
  }

  .error-card-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--danger, #ef4444);
    margin-bottom: 6px;
  }

  .error-card-msg {
    margin: 0 0 8px;
    font-size: 12px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 140px;
    overflow: auto;
    color: var(--text);
    background: var(--bg-subtle);
    padding: 8px 10px;
    border-radius: var(--radius-sm);
  }

  .error-card-hint {
    margin: 0 0 10px;
    font-size: 12px;
    color: var(--text-secondary);
    line-height: 1.5;
  }

  .rendering-pill {
    position: absolute;
    top: 10px;
    right: 10px;
    padding: 5px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-sm);
    z-index: 12;
  }

  .mini-spinner {
    display: block;
    width: 14px;
    height: 14px;
    border: 2px solid var(--border-strong);
    border-top-color: var(--primary);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* Drop overlay & toast */
  .drop-overlay {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--primary) 12%, var(--bg));
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 30;
    pointer-events: none;
  }

  .drop-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 28px 36px;
    border-radius: var(--radius-md);
    border: 2px dashed var(--primary);
    background: var(--bg-elevated);
    color: var(--primary);
    font-weight: 500;
    font-size: 14px;
  }

  .status-toast {
    position: absolute;
    left: 50%;
    bottom: 14px;
    transform: translateX(-50%);
    padding: 6px 14px;
    border-radius: 999px;
    background: var(--text);
    color: var(--bg);
    font-size: 12px;
    font-weight: 500;
    box-shadow: var(--shadow-lg);
    z-index: 35;
    pointer-events: none;
  }

  /* Status bar */
  .mermaid-statusbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 5px 12px;
    border-top: 1px solid var(--border);
    background: var(--bg-elevated);
    font-size: 11px;
    color: var(--text-muted);
    flex-shrink: 0;
    flex-wrap: wrap;
  }

  .status-left,
  .status-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .status-badge {
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .status-sep {
    opacity: 0.5;
  }

  @media (max-width: 1100px) {
    .hide-lg {
      display: none;
    }
  }

  @media (max-width: 860px) {
    .hide-md {
      display: none;
    }
    .mermaid-workspace {
      flex-direction: column;
    }
    .editor-pane {
      flex: 0 0 42% !important;
    }
    .split-divider {
      display: none;
    }
    .editor-pane {
      border-bottom: 1px solid var(--border);
    }
  }

  @media (max-width: 640px) {
    .hide-sm {
      display: none;
    }
  }
</style>
