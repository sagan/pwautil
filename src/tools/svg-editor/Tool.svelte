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
  import { copyToClipboard } from "../../lib/utils/clipboard";

  interface SvgDocumentPayload {
    svg: string;
    width: number;
    height: number;
    elementCount: number;
  }

  interface SvgStats {
    width: number;
    height: number;
    elementCount: number;
  }

  interface SvgEditorBridge {
    ready: boolean;
    getSvgString: () => string;
    getExportSvgString: () => string;
    getStats: () => SvgStats;
    setTitle: (title: string) => void;
    loadSvgString: (svgStr: string) => Promise<SvgStats>;
    clearCanvas: (width?: number, height?: number) => SvgStats;
    setLang: (lang: string) => void;
  }

  type AutoSaveState = "idle" | "saving" | "saved" | "error";

  const DEFAULT_WIDTH = 640;
  const DEFAULT_HEIGHT = 480;

  let iframeEl: HTMLIFrameElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();

  let fileName = $state("Untitled");
  let canvasWidth = $state(DEFAULT_WIDTH);
  let canvasHeight = $state(DEFAULT_HEIGHT);
  let elementCount = $state(0);
  let isReady = $state(false);
  let saveState = $state<AutoSaveState>("idle");
  let isDragging = $state(false);
  let errorMsg = $state("");
  let statusMsg = $state("");
  let copied = $state(false);

  const initialIframeSrc = `/assets/svgedit/host.html?lang=${encodeURIComponent(
    i18n.locale === "zh-CN" ? "zh-CN" : "en",
  )}`;

  let currentDocId = "";
  let docCreatedAt = Date.now();
  let lastSavedSize = 0;
  let lastSavedSvg = "";
  let isDirty = false;
  let isDestroyed = false;
  let saveInFlight = false;
  let saveQueued = false;

  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  let saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let metaDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdleSave: (() => void) | null = null;

  function getBridge(): SvgEditorBridge | null {
    try {
      const win = iframeEl?.contentWindow as (Window & { __pwautilSvgEditor?: SvgEditorBridge }) | null;
      return win?.__pwautilSvgEditor ?? null;
    } catch {
      return null;
    }
  }

  function defaultBlankName(): string {
    return i18n.locale === "zh-CN" ? "未命名图形" : "Untitled";
  }

  function stripSvgExtension(name: string): string {
    return name.replace(/\.svg$/i, "").trim() || defaultBlankName();
  }

  function flashStatus(msg: string) {
    statusMsg = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 2800);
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

  function buildHistoryPreview(svg: string): string {
    return svg
      .replace(/<\?xml[\s\S]*?\?>/gi, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240);
  }

  function buildHistoryMeta(width: number, height: number, count: number, bytes: number): string {
    return `${width} × ${height} · ${t("svgEditor.elementsCount", { count: String(count) })} · ${formatByteSize(bytes)}`;
  }

  async function persistSvgDocument(
    docId: string,
    name: string,
    createdAt: number,
    svg: string,
    stats: SvgStats,
  ): Promise<void> {
    const now = Date.now();
    const cleanName = stripSvgExtension(name);
    const bytes = new TextEncoder().encode(svg).byteLength;

    await saveDocument<SvgDocumentPayload>({
      id: docId,
      toolId: "svg-editor",
      fileName: cleanName,
      createdAt,
      updatedAt: now,
      size: bytes,
      payload: {
        svg,
        width: stats.width,
        height: stats.height,
        elementCount: stats.elementCount,
      },
    });

    await historyStore.upsert({
      id: docId,
      toolId: "svg-editor",
      timestamp: now,
      summary: `${cleanName}.svg`,
      inputPreview: buildHistoryMeta(stats.width, stats.height, stats.elementCount, bytes),
      outputPreview: buildHistoryPreview(svg),
      params: { docId },
    });

    setLastOpenedDocId("svg-editor", docId);
    if (docId === currentDocId) {
      lastSavedSize = bytes;
      lastSavedSvg = svg;
    }
  }

  async function runContentAutoSave(): Promise<void> {
    const bridge = getBridge();
    if (!currentDocId || !bridge || !bridge.ready) return;
    if (saveInFlight) {
      saveQueued = true;
      return;
    }

    const targetDocId = currentDocId;
    const targetName = fileName;
    const targetCreatedAt = docCreatedAt;

    saveInFlight = true;
    isDirty = false;
    if (!isDestroyed) saveState = "saving";

    try {
      const svg = bridge.getSvgString();
      if (!svg) return;
      const stats = bridge.getStats();
      if (!isDestroyed && targetDocId === currentDocId) {
        canvasWidth = stats.width;
        canvasHeight = stats.height;
        elementCount = stats.elementCount;
      }
      await persistSvgDocument(targetDocId, targetName, targetCreatedAt, svg, stats);
      if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
        saveState = "saved";
      }
    } catch (err) {
      console.warn("SVG auto-save failed:", err);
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

  function scheduleContentAutoSave(delayMs = 600) {
    if (!currentDocId || isDestroyed) return;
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
    if (!currentDocId || isDestroyed) return;
    const bridge = getBridge();
    if (bridge?.ready) {
      bridge.setTitle(stripSvgExtension(fileName));
    }
    if (isDirty) {
      scheduleContentAutoSave(delayMs);
      return;
    }
    saveState = "saving";
    if (metaDebounceTimer) clearTimeout(metaDebounceTimer);
    metaDebounceTimer = setTimeout(() => {
      metaDebounceTimer = null;
      const targetDocId = currentDocId;
      const cleanName = stripSvgExtension(fileName);
      const now = Date.now();
      const w = canvasWidth;
      const h = canvasHeight;
      const count = elementCount;
      void updateDocumentMeta(targetDocId, { fileName: cleanName, updatedAt: now })
        .then(async (updated) => {
          const size = updated?.size ?? lastSavedSize;
          await historyStore.upsert({
            id: targetDocId,
            toolId: "svg-editor",
            timestamp: now,
            summary: `${cleanName}.svg`,
            inputPreview: buildHistoryMeta(w, h, count, size),
            outputPreview: buildHistoryPreview(lastSavedSvg),
            params: { docId: targetDocId },
          });
          setLastOpenedDocId("svg-editor", targetDocId);
          if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
            saveState = "saved";
          }
        })
        .catch((err) => {
          console.warn("SVG rename auto-save failed:", err);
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

  async function createBlankDocument(statusText?: string) {
    flushAutoSaveNow();
    const bridge = getBridge();
    if (!bridge || !bridge.ready) return;

    errorMsg = "";
    const docId = generateDocId("svg-editor");
    const now = Date.now();
    const blankName = defaultBlankName();

    currentDocId = docId;
    docCreatedAt = now;
    fileName = blankName;
    isDirty = false;
    saveState = "saving";
    setLastOpenedDocId("svg-editor", docId);
    router.replaceQuery({ docId });

    const stats = bridge.clearCanvas(DEFAULT_WIDTH, DEFAULT_HEIGHT);
    bridge.setTitle(blankName);
    canvasWidth = stats.width;
    canvasHeight = stats.height;
    elementCount = stats.elementCount;

    try {
      const svg = bridge.getSvgString();
      await persistSvgDocument(docId, blankName, now, svg, stats);
      if (!isDestroyed && currentDocId === docId) {
        saveState = "saved";
      }
      if (statusText) flashStatus(statusText);
    } catch (err) {
      console.warn("SVG blank create auto-save failed:", err);
      if (!isDestroyed && currentDocId === docId) {
        saveState = "error";
      }
    }
  }

  async function openSvgContent(svgText: string, sourceFileName: string, alreadyLoadedInCanvas = false) {
    if (!alreadyLoadedInCanvas) {
      flushAutoSaveNow();
    }
    const bridge = getBridge();
    if (!bridge || !bridge.ready) return;

    errorMsg = "";
    const cleanName = stripSvgExtension(sourceFileName);
    const docId = generateDocId("svg-editor");
    const now = Date.now();

    try {
      let stats: SvgStats;
      if (alreadyLoadedInCanvas) {
        stats = bridge.getStats();
      } else {
        stats = await bridge.loadSvgString(svgText);
      }

      currentDocId = docId;
      docCreatedAt = now;
      fileName = cleanName;
      canvasWidth = stats.width;
      canvasHeight = stats.height;
      elementCount = stats.elementCount;
      isDirty = false;
      saveState = "saving";
      bridge.setTitle(cleanName);
      setLastOpenedDocId("svg-editor", docId);
      router.replaceQuery({ docId });

      const normalizedSvg = bridge.getSvgString() || svgText;
      await persistSvgDocument(docId, cleanName, now, normalizedSvg, stats);
      if (!isDestroyed && currentDocId === docId) {
        saveState = "saved";
      }
      flashStatus(t("svgEditor.openedFile", { name: `${cleanName}.svg` }));
    } catch (err) {
      errorMsg = t("svgEditor.openError", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function openSvgFile(file: File) {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".svg") && !file.type.includes("svg")) {
      errorMsg = t("svgEditor.unsupportedFormat");
      return;
    }
    try {
      const text = await file.text();
      if (!text.includes("<svg")) {
        errorMsg = t("svgEditor.unsupportedFormat");
        return;
      }
      await openSvgContent(text, file.name, false);
    } catch (err) {
      errorMsg = t("svgEditor.openError", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) {
      void openSvgFile(file);
    }
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    isDragging = false;
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void openSvgFile(file);
    }
  }

  async function handleCopySvg() {
    const bridge = getBridge();
    if (!bridge || !bridge.ready) return;
    const svg = bridge.getExportSvgString();
    if (!svg) return;
    await copyToClipboard(svg);
    copied = true;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copied = false;
    }, 1800);
    flashStatus(t("svgEditor.copiedSvg"));
  }

  function handleDownloadSvg() {
    const bridge = getBridge();
    if (!bridge || !bridge.ready) return;
    const svg = bridge.getExportSvgString();
    if (!svg) return;

    const cleanName = stripSvgExtension(fileName);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${cleanName}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    flashStatus(t("svgEditor.downloadedFile", { name: `${cleanName}.svg` }));
  }

  async function initDocumentAfterReady() {
    const bridge = getBridge();
    if (!bridge || !bridge.ready || isDestroyed) return;

    try {
      const queryDocId = router.getQueryParams().get("docId");
      let stored = queryDocId ? await getDocument<SvgDocumentPayload>(queryDocId) : null;
      if (!stored) {
        const lastId = getLastOpenedDocId("svg-editor");
        if (lastId) {
          stored = await getDocument<SvgDocumentPayload>(lastId);
        }
      }
      if (!stored) {
        stored = await getLatestDocument<SvgDocumentPayload>("svg-editor");
      }

      if (isDestroyed) return;

      if (stored && stored.toolId === "svg-editor" && stored.payload?.svg) {
        currentDocId = stored.id;
        docCreatedAt = stored.createdAt;
        fileName = stored.fileName || defaultBlankName();
        lastSavedSize = stored.size;
        lastSavedSvg = stored.payload.svg;
        isDirty = false;
        saveState = "saved";
        setLastOpenedDocId("svg-editor", stored.id);
        router.replaceQuery({ docId: stored.id });

        const stats = await bridge.loadSvgString(stored.payload.svg);
        bridge.setTitle(fileName);
        canvasWidth = stats.width;
        canvasHeight = stats.height;
        elementCount = stats.elementCount;

        if (!historyStore.forTool("svg-editor").some((e) => e.id === stored.id)) {
          void historyStore.upsert({
            id: stored.id,
            toolId: "svg-editor",
            timestamp: stored.updatedAt,
            summary: `${stripSvgExtension(fileName)}.svg`,
            inputPreview: buildHistoryMeta(stats.width, stats.height, stats.elementCount, stored.size),
            outputPreview: buildHistoryPreview(stored.payload.svg),
            params: { docId: stored.id },
          });
        }
        return;
      }

      await createBlankDocument();
    } catch (err) {
      console.warn("SVG restore failed, falling back to blank canvas:", err);
      if (!isDestroyed) {
        await createBlankDocument();
      }
    }
  }

  function handleIframeMessage(event: MessageEvent) {
    if (event.origin !== window.location.origin) return;
    if (!iframeEl || event.source !== iframeEl.contentWindow) return;
    const data = event.data as {
      type?: string;
      name?: string;
      svg?: string;
      dimensions?: { width: number; height: number };
      elementCount?: number;
      stats?: SvgStats;
    } | null;
    if (!data || typeof data.type !== "string") return;

    if (data.type === "pwautil-svgedit:ready") {
      isReady = true;
      void initDocumentAfterReady();
    } else if (data.type === "pwautil-svgedit:changed") {
      if (data.dimensions) {
        canvasWidth = data.dimensions.width;
        canvasHeight = data.dimensions.height;
      }
      if (typeof data.elementCount === "number") {
        elementCount = data.elementCount;
      }
      scheduleContentAutoSave(600);
    } else if (data.type === "pwautil-svgedit:opened") {
      const openedName = data.name || defaultBlankName();
      const openedSvg = data.svg || getBridge()?.getSvgString() || "";
      if (openedSvg) {
        void openSvgContent(openedSvg, openedName, true);
      }
    } else if (data.type === "pwautil-svgedit:shortcut-save") {
      if (isDirty) {
        flushAutoSaveNow();
      }
      flashStatus(t("svgEditor.autoSaved"));
    }
  }

  function handleGlobalKeydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (isDirty) {
        flushAutoSaveNow();
      }
      flashStatus(t("svgEditor.autoSaved"));
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === "hidden") {
      flushAutoSaveNow();
    }
  }

  $effect(() => {
    const lang = i18n.locale;
    if (isReady) {
      getBridge()?.setLang(lang);
    }
  });

  onMount(() => {
    window.addEventListener("message", handleIframeMessage);
    window.addEventListener("keydown", handleGlobalKeydown);
    document.addEventListener("visibilitychange", handleVisibilityChange);
  });

  onDestroy(() => {
    isDestroyed = true;
    flushAutoSaveNow();
    clearScheduledSaves();
    if (statusTimer) clearTimeout(statusTimer);
    if (copiedTimer) clearTimeout(copiedTimer);
    window.removeEventListener("message", handleIframeMessage);
    window.removeEventListener("keydown", handleGlobalKeydown);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  });
</script>

<input
  bind:this={fileInput}
  type="file"
  accept=".svg,image/svg+xml"
  class="hidden-file-input"
  onchange={handleFileChange}
/>

<div
  class="svg-shell panel"
  role="region"
  aria-label={t("tool.svg-editor.name")}
  ondragover={(e) => {
    e.preventDefault();
    isDragging = true;
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) isDragging = false;
  }}
  ondrop={handleDrop}
>
  <div class="svg-toolbar">
    <div class="toolbar-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => void createBlankDocument(t("svgEditor.createdBlank"))}
        disabled={!isReady}
        title={t("svgEditor.newBlank")}
      >
        <Icon name="file-plus" size={14} />
        <span>{t("svgEditor.newBlank")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => fileInput?.click()}
        disabled={!isReady}
        title={t("svgEditor.openFile")}
      >
        <Icon name="folder-open" size={14} />
        <span>{t("svgEditor.openFile")}</span>
      </button>
    </div>

    <div class="filename-wrap">
      <Icon name="pen-tool" size={14} class="filename-icon" />
      <input
        type="text"
        class="filename-input"
        bind:value={fileName}
        oninput={() => scheduleMetaAutoSave(450)}
        aria-label={t("svgEditor.fileName")}
        placeholder={t("svgEditor.fileNamePlaceholder")}
      />
      <span class="filename-ext">.svg</span>
      {#if saveState === "saving"}
        <span class="save-dot saving" title={t("svgEditor.autoSaving")}></span>
      {:else if saveState === "saved"}
        <span class="save-dot saved" title={t("svgEditor.autoSaved")}></span>
      {:else if saveState === "error"}
        <span class="save-dot error" title={t("svgEditor.autoSaveError")}></span>
      {/if}
    </div>

    <span class="dim-badge mono" title={t("svgEditor.canvasSize")}>
      {canvasWidth} × {canvasHeight}
    </span>

    <div class="toolbar-spacer"></div>

    <div class="toolbar-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => void handleCopySvg()}
        disabled={!isReady}
        title={t("svgEditor.copySvg")}
      >
        <Icon name={copied ? "check" : "copy"} size={14} />
        <span class="hide-sm">{copied ? t("common.copied") : t("svgEditor.copySvg")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={handleDownloadSvg}
        disabled={!isReady}
      >
        <Icon name="download" size={14} />
        <span>{t("svgEditor.downloadSvg")}</span>
      </button>
    </div>
  </div>

  {#if errorMsg}
    <div class="alert alert-error svg-alert">
      <span>{errorMsg}</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => (errorMsg = "")} aria-label={t("nav.close")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  <div class="svg-stage">
    <iframe
      bind:this={iframeEl}
      src={initialIframeSrc}
      title={t("tool.svg-editor.name")}
      class="svgedit-frame"
    ></iframe>

    {#if !isReady}
      <div class="loading-overlay">
        <div class="spinner"></div>
        <span>{t("svgEditor.loading")}</span>
      </div>
    {/if}

    {#if isDragging}
      <div class="drop-overlay">
        <div class="drop-card">
          <Icon name="upload" size={28} />
          <span>{t("svgEditor.dropHint")}</span>
        </div>
      </div>
    {/if}

    {#if statusMsg}
      <div class="status-toast" role="status">{statusMsg}</div>
    {/if}
  </div>
</div>

<style>
  .hidden-file-input {
    display: none;
  }

  .svg-shell {
    padding: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    height: calc(100vh - 116px);
    min-height: 600px;
  }

  .svg-toolbar {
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
    min-width: 150px;
    max-width: 260px;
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
    min-width: 60px;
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
    0%, 100% { opacity: 1; }
    50% { opacity: 0.35; }
  }

  .dim-badge {
    font-size: 11.5px;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 3px 7px;
    white-space: nowrap;
  }

  .svg-alert {
    margin: 8px 12px 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }

  .svg-stage {
    position: relative;
    flex: 1;
    min-height: 0;
    background: var(--bg);
  }

  .svgedit-frame {
    width: 100%;
    height: 100%;
    border: none;
    display: block;
    background: #fff;
  }

  .loading-overlay {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--bg-elevated) 92%, transparent);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-secondary);
    font-size: 13px;
    z-index: 10;
  }

  .spinner {
    width: 18px;
    height: 18px;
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

  .drop-overlay {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--primary) 14%, rgba(15, 23, 42, 0.45));
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 20;
    pointer-events: none;
  }

  .drop-card {
    background: var(--bg-elevated);
    border: 2px dashed var(--primary);
    border-radius: var(--radius-lg);
    padding: 24px 36px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: var(--primary);
    font-weight: 600;
    font-size: 14px;
    box-shadow: var(--shadow-lg);
  }

  .status-toast {
    position: absolute;
    right: 16px;
    bottom: 16px;
    z-index: 15;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    color: var(--text);
    padding: 7px 12px;
    border-radius: var(--radius-md);
    font-size: 12.5px;
    box-shadow: var(--shadow-md);
    pointer-events: none;
  }

  @media (max-width: 720px) {
    .svg-shell {
      height: calc(100vh - 140px);
      min-height: 500px;
    }

    .dim-badge,
    .hide-sm {
      display: none;
    }

    .filename-wrap {
      min-width: 120px;
      flex: 1;
      max-width: none;
    }
  }
</style>
