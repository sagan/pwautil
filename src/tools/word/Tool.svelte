<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { SuperDoc, type DocumentMode } from "superdoc";
  import "superdoc/style.css";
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

  const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  interface WordDocumentPayload {
    docx: ArrayBuffer;
    pages?: number;
    textPreview?: string;
  }

  type AutoSaveState = "idle" | "saving" | "saved" | "error";

  let toolbarHost: HTMLDivElement | undefined = $state();
  let editorHost: HTMLDivElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();

  let fileName = $state("Document");
  let documentMode = $state<DocumentMode>("editing");
  let showRuler = $state(false);
  let isReady = $state(false);
  let saveState = $state<AutoSaveState>("idle");
  let isDragging = $state(false);
  let loadingFile = $state(false);
  let exportingFile = $state(false);
  let totalPages = $state(1);
  let errorMsg = $state("");
  let statusMsg = $state("");

  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let readySettleTimer: ReturnType<typeof setTimeout> | null = null;
  let saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let metaDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdleSave: (() => void) | null = null;
  let superdoc: SuperDoc | null = null;
  let mountSeq = 0;
  let trackModifications = false;

  let currentDocId = "";
  let docCreatedAt = Date.now();
  let lastSavedSize = 0;
  let lastTextPreview = "";
  let isDirty = false;
  let isDestroyed = false;
  let saveInFlight = false;
  let saveQueued = false;

  function defaultBlankName(): string {
    return i18n.locale === "zh-CN" ? "未命名文档" : "Document";
  }

  function stripDocxExtension(name: string): string {
    return name.replace(/\.docx$/i, "").trim() || defaultBlankName();
  }

  function flashStatus(msg: string) {
    statusMsg = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 3000);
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

  function extractTextPreview(instance: SuperDoc | null): string {
    try {
      const editor = (instance as unknown as { activeEditor?: { getText?: () => string } } | null)?.activeEditor;
      if (editor && typeof editor.getText === "function") {
        const text = editor.getText().replace(/\s+/g, " ").trim();
        if (text) return text.slice(0, 240);
      }
    } catch {
      // Ignore editor text extraction errors
    }
    try {
      const text = editorHost?.textContent?.replace(/\s+/g, " ").trim() ?? "";
      if (text) return text.slice(0, 240);
    } catch {
      // Ignore DOM text extraction errors
    }
    return "";
  }

  async function persistWordBuffer(
    docId: string,
    name: string,
    createdAt: number,
    buffer: ArrayBuffer,
    pages: number,
    textPreview: string,
  ): Promise<void> {
    const now = Date.now();
    const cleanName = stripDocxExtension(name);

    await saveDocument<WordDocumentPayload>({
      id: docId,
      toolId: "word",
      fileName: cleanName,
      createdAt,
      updatedAt: now,
      size: buffer.byteLength,
      payload: {
        docx: buffer,
        pages,
        textPreview,
      },
    });

    await historyStore.upsert({
      id: docId,
      toolId: "word",
      timestamp: now,
      summary: `${cleanName}.docx`,
      inputPreview: `${t("word.pagesCount", { count: String(pages) })} · ${formatByteSize(buffer.byteLength)}`,
      outputPreview: textPreview,
      params: { docId },
    });

    setLastOpenedDocId("word", docId);
  }

  async function exportAndPersist(
    instance: SuperDoc,
    docId: string,
    name: string,
    createdAt: number,
    pages: number,
  ): Promise<void> {
    const blob = await instance.export({
      exportType: ["docx"],
      triggerDownload: false,
    });
    if (!blob) return;
    const buffer = await blob.arrayBuffer();
    const preview = extractTextPreview(instance);
    if (docId === currentDocId) {
      lastSavedSize = buffer.byteLength;
      lastTextPreview = preview;
    }
    await persistWordBuffer(docId, name, createdAt, buffer, pages, preview);
  }

  async function runContentAutoSave(): Promise<void> {
    if (!currentDocId || !superdoc || !isReady) return;
    if (saveInFlight) {
      saveQueued = true;
      return;
    }

    const instance = superdoc;
    const targetDocId = currentDocId;
    const targetName = fileName;
    const targetCreatedAt = docCreatedAt;
    const targetPages = totalPages;

    saveInFlight = true;
    isDirty = false;
    if (!isDestroyed) saveState = "saving";

    try {
      await exportAndPersist(instance, targetDocId, targetName, targetCreatedAt, targetPages);
      if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
        saveState = "saved";
      }
    } catch (err) {
      console.warn("Word auto-save failed:", err);
      if (!isDestroyed && targetDocId === currentDocId) {
        saveState = "error";
      }
    } finally {
      saveInFlight = false;
      if (saveQueued && !isDestroyed && superdoc && isReady) {
        saveQueued = false;
        void runContentAutoSave();
      }
    }
  }

  function scheduleContentAutoSave(delayMs = 1000) {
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

  function scheduleMetaAutoSave(delayMs = 500) {
    if (!currentDocId || isDestroyed) return;
    if (isDirty) {
      scheduleContentAutoSave(delayMs);
      return;
    }
    saveState = "saving";
    if (metaDebounceTimer) clearTimeout(metaDebounceTimer);
    metaDebounceTimer = setTimeout(() => {
      metaDebounceTimer = null;
      const targetDocId = currentDocId;
      const cleanName = stripDocxExtension(fileName);
      const now = Date.now();
      const pages = totalPages;
      void updateDocumentMeta(targetDocId, { fileName: cleanName, updatedAt: now })
        .then(async (updated) => {
          const size = updated?.size ?? lastSavedSize;
          await historyStore.upsert({
            id: targetDocId,
            toolId: "word",
            timestamp: now,
            summary: `${cleanName}.docx`,
            inputPreview: `${t("word.pagesCount", { count: String(pages) })} · ${formatByteSize(size)}`,
            outputPreview: lastTextPreview,
            params: { docId: targetDocId },
          });
          setLastOpenedDocId("word", targetDocId);
          if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
            saveState = "saved";
          }
        })
        .catch((err) => {
          console.warn("Word rename auto-save failed:", err);
          if (!isDestroyed && targetDocId === currentDocId) {
            saveState = "error";
          }
        });
    }, delayMs);
  }

  function flushAutoSaveNow() {
    clearScheduledSaves();
    if (!currentDocId || !superdoc || !isReady || !isDirty) return;
    void runContentAutoSave();
  }

  function destroyEditor(flushPending = false) {
    clearScheduledSaves();
    if (readySettleTimer) {
      clearTimeout(readySettleTimer);
      readySettleTimer = null;
    }
    const wasReady = isReady;
    trackModifications = false;
    isReady = false;
    const instance = superdoc;
    superdoc = null;
    if (instance) {
      if (flushPending && wasReady && isDirty && currentDocId) {
        const targetDocId = currentDocId;
        const targetName = fileName;
        const targetCreatedAt = docCreatedAt;
        const targetPages = totalPages;
        isDirty = false;
        void exportAndPersist(instance, targetDocId, targetName, targetCreatedAt, targetPages)
          .catch((err) => {
            console.warn("Word flush auto-save failed:", err);
          })
          .finally(() => {
            try {
              instance.destroy();
            } catch {
              // Ignore cleanup errors
            }
          });
      } else {
        try {
          instance.destroy();
        } catch {
          // Ignore cleanup errors
        }
      }
    }
    if (toolbarHost) toolbarHost.innerHTML = "";
    if (editorHost) editorHost.innerHTML = "";
  }

  function mountEditor(file?: File, options?: { persistOnReady?: boolean }) {
    if (!editorHost || !toolbarHost) return;
    const seq = ++mountSeq;
    destroyEditor(true);
    errorMsg = "";
    loadingFile = true;
    totalPages = 1;

    try {
      const instance = new SuperDoc({
        selector: editorHost,
        document: file ?? undefined,
        documentMode,
        appearance: themeStore.mode,
        contained: true,
        telemetry: { enabled: false },
        user: {
          name: "Local User",
          email: "local@pwautil.app",
        },
        ui: {
          toolbar: {
            container: toolbarHost,
          },
          search: true,
          ruler: showRuler,
        },
        onReady: () => {
          if (seq !== mountSeq) return;
          isReady = true;
          loadingFile = false;
          // Allow initial layout/hydration updates to settle before tracking edits
          readySettleTimer = setTimeout(() => {
            if (seq === mountSeq) {
              trackModifications = true;
              if (options?.persistOnReady) {
                cancelIdleSave = scheduleIdle(() => {
                  cancelIdleSave = null;
                  if (seq === mountSeq && !isDestroyed) {
                    void runContentAutoSave();
                  }
                });
              }
            }
          }, 400);
        },
        onEditorUpdate: () => {
          if (seq !== mountSeq || !trackModifications) return;
          scheduleContentAutoSave();
        },
        onCommentsUpdate: () => {
          if (seq !== mountSeq || !trackModifications) return;
          scheduleContentAutoSave();
        },
        onPaginationUpdate: ({ totalPages: pages }) => {
          if (seq !== mountSeq) return;
          if (typeof pages === "number" && pages > 0) {
            totalPages = pages;
          }
        },
        onContentError: ({ error }) => {
          if (seq !== mountSeq) return;
          loadingFile = false;
          const msg = error instanceof Error ? error.message : String(error ?? "Unknown error");
          errorMsg = t("word.openError", { error: msg });
        },
      });

      superdoc = instance;
    } catch (err) {
      if (seq !== mountSeq) return;
      loadingFile = false;
      errorMsg = t("word.openError", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function createBlankDocument(statusText?: string) {
    const docId = generateDocId("word");
    const now = Date.now();
    const blankName = defaultBlankName();
    currentDocId = docId;
    docCreatedAt = now;
    lastSavedSize = 0;
    lastTextPreview = "";
    isDirty = false;
    fileName = blankName;
    saveState = "saving";
    setLastOpenedDocId("word", docId);
    router.replaceQuery({ docId });
    mountEditor(undefined, { persistOnReady: true });
    if (statusText) flashStatus(statusText);
  }

  function handleNewBlank() {
    createBlankDocument(t("word.createdBlank"));
  }

  function openDocxFile(file: File) {
    if (!file.name.toLowerCase().endsWith(".docx") && file.type !== DOCX_MIME) {
      errorMsg = t("word.unsupportedFormat");
      return;
    }
    const docId = generateDocId("word");
    const now = Date.now();
    const cleanName = stripDocxExtension(file.name);
    currentDocId = docId;
    docCreatedAt = now;
    lastSavedSize = file.size;
    lastTextPreview = "";
    isDirty = false;
    fileName = cleanName;
    saveState = "saving";
    setLastOpenedDocId("word", docId);
    router.replaceQuery({ docId });

    mountEditor(file, { persistOnReady: false });
    flashStatus(t("word.openedFile", { name: file.name }));

    // Immediately persist the opened .docx bytes into IndexedDB in the background
    void file
      .arrayBuffer()
      .then((buffer) => persistWordBuffer(docId, cleanName, now, buffer, totalPages, ""))
      .then(() => {
        if (!isDestroyed && currentDocId === docId && !isDirty) {
          saveState = "saved";
        }
      })
      .catch((err) => {
        console.warn("Word open-file auto-save failed:", err);
        if (!isDestroyed && currentDocId === docId) {
          saveState = "error";
        }
      });
  }

  function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) {
      openDocxFile(file);
    }
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    isDragging = false;
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      openDocxFile(file);
    }
  }

  async function handleExportDocx() {
    if (!superdoc || !isReady || exportingFile) return;
    exportingFile = true;
    errorMsg = "";
    try {
      const cleanName = stripDocxExtension(fileName);
      await superdoc.export({
        exportType: ["docx"],
        exportedName: cleanName,
        triggerDownload: true,
      });
      flashStatus(t("word.savedFile", { name: `${cleanName}.docx` }));
    } catch (err) {
      errorMsg = t("word.saveError", {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      exportingFile = false;
    }
  }

  function handleModeChange(mode: DocumentMode) {
    documentMode = mode;
    if (superdoc && isReady) {
      try {
        superdoc.setDocumentMode(mode);
      } catch {
        // Ignore if not yet ready
      }
    }
  }

  function handleToggleRuler() {
    showRuler = !showRuler;
    if (superdoc && isReady) {
      try {
        superdoc.toggleRuler();
      } catch {
        // Ignore if ruler toggle unavailable
      }
    }
  }

  function handleGlobalKeydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (isDirty) {
        flushAutoSaveNow();
      }
      flashStatus(t("word.autoSaved"));
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === "hidden") {
      flushAutoSaveNow();
    }
  }

  async function initDocument() {
    loadingFile = true;
    try {
      const queryDocId = router.getQueryParams().get("docId");
      let stored = queryDocId ? await getDocument<WordDocumentPayload>(queryDocId) : null;
      if (!stored) {
        const lastId = getLastOpenedDocId("word");
        if (lastId) {
          stored = await getDocument<WordDocumentPayload>(lastId);
        }
      }
      if (!stored) {
        stored = await getLatestDocument<WordDocumentPayload>("word");
      }

      if (isDestroyed) return;

      if (stored && stored.toolId === "word" && stored.payload?.docx) {
        currentDocId = stored.id;
        docCreatedAt = stored.createdAt;
        fileName = stored.fileName || defaultBlankName();
        lastSavedSize = stored.size;
        lastTextPreview = stored.payload.textPreview ?? "";
        isDirty = false;
        saveState = "saved";
        setLastOpenedDocId("word", stored.id);
        router.replaceQuery({ docId: stored.id });

        const restoredFile = new File([stored.payload.docx], `${stripDocxExtension(fileName)}.docx`, {
          type: DOCX_MIME,
        });
        mountEditor(restoredFile, { persistOnReady: false });

        // Ensure history entry exists if IndexedDB document outlived history metadata
        if (!historyStore.forTool("word").some((e) => e.id === stored.id)) {
          const pages = stored.payload.pages ?? 1;
          void historyStore.upsert({
            id: stored.id,
            toolId: "word",
            timestamp: stored.updatedAt,
            summary: `${stripDocxExtension(fileName)}.docx`,
            inputPreview: `${t("word.pagesCount", { count: String(pages) })} · ${formatByteSize(stored.size)}`,
            outputPreview: lastTextPreview,
            params: { docId: stored.id },
          });
        }
        return;
      }

      createBlankDocument();
    } catch (err) {
      console.warn("Word restore failed, falling back to blank document:", err);
      if (!isDestroyed) {
        createBlankDocument();
      }
    }
  }

  // Sync SuperDoc UI appearance with PWAUtil theme mode
  $effect(() => {
    const mode = themeStore.mode;
    if (superdoc) {
      try {
        superdoc.setAppearance(mode);
      } catch {
        // Ignore if instance is not ready
      }
    }
  });

  onMount(() => {
    window.addEventListener("keydown", handleGlobalKeydown);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    void initDocument();
  });

  onDestroy(() => {
    isDestroyed = true;
    window.removeEventListener("keydown", handleGlobalKeydown);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    if (statusTimer) clearTimeout(statusTimer);
    destroyEditor(true);
  });
</script>

<input
  bind:this={fileInput}
  type="file"
  accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  class="hidden-file-input"
  onchange={handleFileChange}
/>

<div
  class="word-shell panel"
  role="region"
  aria-label={t("tool.word.name")}
  ondragover={(e) => {
    e.preventDefault();
    isDragging = true;
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) isDragging = false;
  }}
  ondrop={handleDrop}
>
  <!-- Primary File Toolbar -->
  <div class="word-toolbar">
    <div class="toolbar-group">
      <button type="button" class="btn btn-sm" onclick={handleNewBlank} title={t("word.newBlank")}>
        <Icon name="file-plus" size={14} />
        <span>{t("word.newBlank")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => fileInput?.click()}
        disabled={loadingFile}
        title={t("word.openFile")}
      >
        <Icon name="folder-open" size={14} />
        <span>{loadingFile ? t("word.opening") : t("word.openFile")}</span>
      </button>
    </div>

    <div class="filename-wrap">
      <Icon name="file-text" size={14} class="filename-icon" />
      <input
        type="text"
        class="filename-input"
        bind:value={fileName}
        oninput={() => scheduleMetaAutoSave(500)}
        aria-label={t("word.fileName")}
        placeholder={t("word.fileNamePlaceholder")}
      />
      <span class="filename-ext">.docx</span>
      {#if saveState === "saving"}
        <span class="save-dot saving" title={t("word.autoSaving")}></span>
      {:else if saveState === "saved"}
        <span class="save-dot saved" title={t("word.autoSaved")}></span>
      {:else if saveState === "error"}
        <span class="save-dot error" title={t("word.autoSaveError")}></span>
      {/if}
    </div>

    <div class="toolbar-spacer"></div>

    <div class="toolbar-group">
      <div class="mode-switch" role="group" aria-label="Document mode">
        <button
          type="button"
          class="mode-btn"
          class:active={documentMode === "editing"}
          onclick={() => handleModeChange("editing")}
        >
          <Icon name="pencil" size={12} />
          <span>{t("word.modeEditing")}</span>
        </button>
        <button
          type="button"
          class="mode-btn"
          class:active={documentMode === "suggesting"}
          onclick={() => handleModeChange("suggesting")}
        >
          <Icon name="diff" size={12} />
          <span>{t("word.modeSuggesting")}</span>
        </button>
        <button
          type="button"
          class="mode-btn"
          class:active={documentMode === "viewing"}
          onclick={() => handleModeChange("viewing")}
        >
          <Icon name="eye" size={12} />
          <span>{t("word.modeViewing")}</span>
        </button>
      </div>

      <button
        type="button"
        class="btn btn-sm"
        class:btn-active={showRuler}
        onclick={handleToggleRuler}
        title={t("word.ruler")}
      >
        <Icon name="ruler" size={14} />
        <span class="hide-sm">{t("word.ruler")}</span>
      </button>

      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={handleExportDocx}
        disabled={!isReady || exportingFile}
      >
        <Icon name="download" size={14} />
        <span>{exportingFile ? t("word.saving") : t("word.saveDocx")}</span>
      </button>
    </div>
  </div>

  {#if errorMsg}
    <div class="alert alert-error word-alert">
      <span>{errorMsg}</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => (errorMsg = "")} aria-label={t("nav.close")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  <!-- SuperDoc Built-in Formatting Toolbar -->
  <div class="sd-toolbar-wrap" bind:this={toolbarHost}></div>

  <!-- SuperDoc Editor Stage -->
  <div class="word-stage">
    <div class="sd-editor-host" bind:this={editorHost}></div>

    {#if loadingFile && !isReady}
      <div class="loading-overlay">
        <div class="spinner"></div>
        <span>{t("word.loading")}</span>
      </div>
    {/if}

    {#if isDragging}
      <div class="drop-overlay">
        <div class="drop-card">
          <Icon name="upload" size={28} />
          <p>{t("word.dropHint")}</p>
        </div>
      </div>
    {/if}
  </div>

  <!-- Status Bar -->
  <div class="word-statusbar">
    <div class="status-left">
      <span class="status-item">{t("word.pagesCount", { count: String(totalPages) })}</span>
      <span class="status-dot">·</span>
      <span class="status-item">
        {documentMode === "editing"
          ? t("word.modeEditing")
          : documentMode === "suggesting"
            ? t("word.modeSuggesting")
            : t("word.modeViewing")}
      </span>
      {#if saveState === "saving"}
        <span class="status-dot">·</span>
        <span class="status-item status-saving">{t("word.autoSaving")}</span>
      {:else if saveState === "saved"}
        <span class="status-dot">·</span>
        <span class="status-item status-saved">{t("word.autoSaved")}</span>
      {:else if saveState === "error"}
        <span class="status-dot">·</span>
        <span class="status-item status-error">{t("word.autoSaveError")}</span>
      {/if}
      {#if statusMsg}
        <span class="status-dot">·</span>
        <span class="status-item status-ok">{statusMsg}</span>
      {/if}
    </div>

    <div class="status-right">
      <span class="status-item status-hint">{t("word.dropShortHint")}</span>
    </div>
  </div>
</div>

<style>
  .hidden-file-input {
    display: none;
  }

  .word-shell {
    position: relative;
    display: flex;
    flex-direction: column;
    padding: 0;
    overflow: hidden;
    height: calc(100vh - var(--header-height) - 128px);
    min-height: 580px;
  }

  .word-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .toolbar-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .filename-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    min-width: 160px;
    max-width: 260px;
  }

  .filename-wrap :global(.filename-icon) {
    color: var(--primary);
    flex-shrink: 0;
  }

  .filename-input {
    border: none;
    background: transparent;
    outline: none;
    font-size: 13px;
    font-weight: 500;
    width: 100%;
    min-width: 72px;
    color: var(--text);
  }

  .filename-ext {
    font-size: 12px;
    color: var(--text-muted);
    flex-shrink: 0;
    user-select: none;
  }

  .save-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .save-dot.saving {
    background: var(--warning);
  }

  .save-dot.saved {
    background: var(--success);
  }

  .save-dot.error {
    background: var(--danger);
  }

  .mode-switch {
    display: inline-flex;
    align-items: center;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    padding: 2px;
    gap: 2px;
  }

  .mode-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    transition: background 0.15s, color 0.15s;
  }

  .mode-btn:hover {
    color: var(--text);
    background: var(--bg-hover);
  }

  .mode-btn.active {
    background: var(--bg-elevated);
    color: var(--primary);
    box-shadow: var(--shadow-sm);
  }

  .btn-active {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: color-mix(in srgb, var(--primary) 40%, var(--border));
  }

  .word-alert {
    margin: 8px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .sd-toolbar-wrap {
    flex-shrink: 0;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
    min-height: 40px;
    overflow-x: auto;
  }

  .word-stage {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background: var(--bg-subtle);
  }

  .sd-editor-host {
    width: 100%;
    height: 100%;
    overflow: hidden;
  }

  .loading-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    background: color-mix(in srgb, var(--bg-subtle) 85%, transparent);
    color: var(--text-secondary);
    font-size: 13px;
    z-index: 15;
    pointer-events: none;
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
    background: color-mix(in srgb, var(--primary) 12%, var(--bg-elevated) 85%);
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
    padding: 28px 40px;
    border: 2px dashed var(--primary);
    border-radius: var(--radius-lg);
    background: var(--bg-elevated);
    color: var(--primary);
    font-weight: 500;
    box-shadow: var(--shadow-md);
  }

  .drop-card p {
    margin: 0;
    font-size: 14px;
  }

  .word-statusbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 14px;
    border-top: 1px solid var(--border);
    background: var(--bg-elevated);
    font-size: 12px;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .status-left,
  .status-right {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .status-item {
    white-space: nowrap;
  }

  .status-dot {
    color: var(--text-muted);
  }

  .status-saving {
    color: var(--warning);
    font-weight: 500;
  }

  .status-saved {
    color: var(--success);
    font-weight: 500;
  }

  .status-error {
    color: var(--danger);
    font-weight: 500;
  }

  .status-ok {
    color: var(--success);
    font-weight: 500;
  }

  .status-hint {
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
  }

  @media (max-width: 768px) {
    .word-shell {
      height: calc(100vh - var(--header-height) - 96px);
      min-height: 480px;
    }

    .hide-sm {
      display: none;
    }

    .status-right {
      display: none;
    }
  }
</style>
