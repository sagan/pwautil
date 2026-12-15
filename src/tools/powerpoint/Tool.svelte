<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import {
    PptxEditor,
    PptxViewer,
    PresentationDocument,
    exportOdp,
    exportPptx,
    type SlideTransition,
  } from "@meshesha/pptxjs";
  import "@meshesha/pptxjs/style.css";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { formatRelativeTime } from "../../lib/utils/clipboard";
  import { createBlankPptx } from "./blank-pptx";
  import {
    deletePresentationRecord,
    findExistingHandleRecord,
    generateDeckId,
    getLastOpenedDeckId,
    getPresentationRecord,
    listPresentationRecords,
    openPptxWithPicker,
    persistBytesToBrowserStorage,
    readFileFromHandle,
    readFileFromOpfs,
    savePresentationRecord,
    savePptxWithPicker,
    setLastOpenedDeckId,
    supportsFileSystemAccess,
    supportsSaveFilePicker,
    writeBytesToHandle,
    type PptxStorageMode,
    type StoredPresentationRecord,
  } from "./pptx-storage";

  const TOOL_ID = "powerpoint";
  type ViewMode = "edit" | "slideshow" | "list";

  interface PendingPermissionDeck {
    record: StoredPresentationRecord;
  }

  let editorHost: HTMLDivElement | undefined = $state();
  let viewerHost: HTMLDivElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();

  const hasFsa = supportsFileSystemAccess();
  const hasSavePicker = supportsSaveFilePicker();

  let hasDeck = $state(false);
  let viewMode = $state<ViewMode>("edit");
  let activeDeckId = $state<string | null>(null);
  let activeStorageMode = $state<PptxStorageMode>("memory");
  let activeFileHandle = $state<FileSystemFileHandle | null>(null);
  let fileName = $state("Presentation.pptx");
  let fileSize = $state(0);
  let slideCount = $state(0);
  let currentSlide = $state(0);
  let currentNotes = $state("");
  let isDirty = $state(false);
  let deckCreatedAt = $state(Date.now());

  let loading = $state(false);
  let saving = $state(false);
  let isDragging = $state(false);
  let errorMsg = $state("");
  let statusMsg = $state("");
  let showNotes = $state(true);

  let transition = $state<SlideTransition>("fade");
  let autoplaySeconds = $state<number>(0);
  let loopSlideshow = $state(false);

  let savedDecks = $state<StoredPresentationRecord[]>([]);
  let pendingPermission = $state<PendingPermissionDeck | null>(null);

  let currentDoc: PresentationDocument | null = null;
  let editor: PptxEditor | null = null;
  let viewer: PptxViewer | null = null;
  let editorUnsubs: Array<() => void> = [];
  let viewerUnsubs: Array<() => void> = [];
  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let openSeq = 0;

  function defaultBlankFileName(): string {
    return i18n.locale === "zh-CN" ? "未命名演示文稿.pptx" : "Untitled Presentation.pptx";
  }

  function ensurePptxExtension(name: string): string {
    const trimmed = name.trim() || defaultBlankFileName();
    return trimmed.toLowerCase().endsWith(".pptx") ? trimmed : `${trimmed}.pptx`;
  }

  function stripPptxExtension(name: string): string {
    return name.replace(/\.pptx$/i, "").trim() || "presentation";
  }

  function flashStatus(msg: string) {
    statusMsg = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 3200);
  }

  function storageModeLabel(mode: PptxStorageMode): string {
    switch (mode) {
      case "fsa":
        return t("ppt.badgeFsa");
      case "opfs":
      case "idb":
        return t("ppt.badgeStored");
      default:
        return t("ppt.badgeMemory");
    }
  }

  async function refreshSavedDecks() {
    savedDecks = await listPresentationRecords();
  }

  async function syncDeckToHistory(record: StoredPresentationRecord) {
    const storageTag = storageModeLabel(record.storageMode);
    await historyStore.upsert({
      id: record.id,
      toolId: TOOL_ID,
      timestamp: record.updatedAt,
      summary: record.fileName,
      inputPreview: `PPTX · ${formatByteSize(record.fileSize)} · ${storageTag}`,
      outputPreview: t("ppt.slidesSummary", { count: record.slideCount }),
      params: { deckId: record.id },
    });
  }

  function destroyViewer() {
    for (const unsub of viewerUnsubs) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
    viewerUnsubs = [];
    if (viewer) {
      try {
        viewer.destroy();
      } catch {
        // ignore
      }
      viewer = null;
    }
  }

  function destroyEditor() {
    for (const unsub of editorUnsubs) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
    editorUnsubs = [];
    if (editor) {
      try {
        editor.destroy();
      } catch {
        // ignore
      }
      editor = null;
    }
  }

  function updateNotesForSlide(index: number) {
    if (!currentDoc) {
      currentNotes = "";
      return;
    }
    try {
      currentNotes = currentDoc.getNotes(index).trim();
    } catch {
      currentNotes = "";
    }
  }

  async function mountEditorWithDoc(doc: PresentationDocument, startSlide = 0) {
    destroyEditor();
    await tick();
    if (!editorHost) return;

    const instance = new PptxEditor(editorHost, {
      fileName: stripPptxExtension(fileName),
      toolbar: true,
      thumbnails: true,
      scale: "contain",
    });

    editorUnsubs.push(
      instance.on("slidechange", ({ index }) => {
        currentSlide = index;
        updateNotesForSlide(index);
      }),
      instance.on("change", () => {
        isDirty = true;
        if (currentDoc) {
          slideCount = currentDoc.slideCount;
          updateNotesForSlide(currentSlide);
        }
      }),
      instance.on("error", ({ error }) => {
        errorMsg = error.message || t("ppt.loadError");
      }),
    );

    editor = instance;
    await instance.open(doc);
    slideCount = doc.slideCount;
    const clamped = Math.max(0, Math.min(startSlide, Math.max(0, doc.slideCount - 1)));
    currentSlide = clamped;
    if (clamped > 0) {
      instance.goToSlide(clamped);
    }
    updateNotesForSlide(clamped);
  }

  async function mountViewerWithDoc(mode: "slideshow" | "list", enterFullscreen = false) {
    destroyViewer();
    if (!currentDoc) return;
    await tick();
    if (!viewerHost) return;

    const instance = new PptxViewer(viewerHost, {
      mode,
      scale: mode === "slideshow" ? "contain" : "fit",
      keyboard: mode === "slideshow" ? "global" : true,
      showProgress: true,
      slideshow: {
        first: currentSlide + 1,
        nav: true,
        showSlideNumber: true,
        transition,
        transitionDuration: 0.35,
        autoplay: autoplaySeconds > 0 ? autoplaySeconds : false,
        loop: loopSlideshow,
        background: "#0f172a",
      },
    });

    viewerUnsubs.push(
      instance.on("slidechange", ({ index }) => {
        currentSlide = index;
        updateNotesForSlide(index);
      }),
      instance.on("error", ({ error }) => {
        errorMsg = error.message || t("ppt.loadError");
      }),
    );

    viewer = instance;
    await instance.renderPackage(currentDoc.pkg, { startIndex: currentSlide });
    updateNotesForSlide(currentSlide);

    if (enterFullscreen && mode === "slideshow") {
      try {
        await instance.enterFullscreen();
      } catch {
        // Fullscreen may be blocked if not directly triggered by user gesture
      }
    }
  }

  async function switchViewMode(nextMode: ViewMode, enterFullscreen = false) {
    if (!hasDeck || !currentDoc) return;
    if (nextMode === viewMode && !enterFullscreen) return;

    viewMode = nextMode;
    if (nextMode === "edit") {
      destroyViewer();
      await tick();
      if (editor) {
        editor.goToSlide(currentSlide);
      } else {
        await mountEditorWithDoc(currentDoc, currentSlide);
      }
    } else {
      await mountViewerWithDoc(nextMode, enterFullscreen);
    }
  }

  function applyViewerOptions() {
    if (!viewer || viewMode !== "slideshow") return;
    viewer.setOptions({
      slideshow: {
        first: currentSlide + 1,
        nav: true,
        showSlideNumber: true,
        transition,
        transitionDuration: 0.35,
        autoplay: autoplaySeconds > 0 ? autoplaySeconds : false,
        loop: loopSlideshow,
        background: "#0f172a",
      },
    });
  }

  async function loadPresentationSource(params: {
    source: File | Uint8Array | ArrayBuffer;
    name: string;
    size: number;
    storageMode: PptxStorageMode;
    deckId: string | null;
    fileHandle: FileSystemFileHandle | null;
    createdAt?: number;
    autoPersistFsa?: boolean;
  }) {
    const seq = ++openSeq;
    loading = true;
    errorMsg = "";
    pendingPermission = null;

    try {
      const doc = await PresentationDocument.load(params.source);
      if (seq !== openSeq) return;

      destroyViewer();
      currentDoc = doc;
      fileName = ensurePptxExtension(params.name);
      fileSize = params.size;
      slideCount = doc.slideCount;
      currentSlide = 0;
      activeStorageMode = params.storageMode;
      activeFileHandle = params.fileHandle;
      activeDeckId = params.deckId;
      deckCreatedAt = params.createdAt ?? Date.now();
      isDirty = false;
      hasDeck = true;
      viewMode = "edit";

      await mountEditorWithDoc(doc, 0);
      if (seq !== openSeq) return;

      if (params.storageMode === "fsa" && params.fileHandle && params.autoPersistFsa) {
        const id = params.deckId ?? generateDeckId();
        const now = Date.now();
        const record: StoredPresentationRecord = {
          id,
          fileName,
          fileSize,
          slideCount: doc.slideCount,
          storageMode: "fsa",
          fileHandle: params.fileHandle,
          createdAt: deckCreatedAt,
          updatedAt: now,
        };
        await savePresentationRecord(record);
        await syncDeckToHistory(record);
        activeDeckId = id;
        setLastOpenedDeckId(id);
        router.replaceQuery({ deckId: id });
        await refreshSavedDecks();
        flashStatus(t("ppt.statusFsaSaved"));
      } else if (params.storageMode !== "memory" && params.deckId) {
        setLastOpenedDeckId(params.deckId);
        router.replaceQuery({ deckId: params.deckId });
      } else {
        router.replaceQuery({});
      }
    } catch (err) {
      if (seq !== openSeq) return;
      errorMsg = err instanceof Error ? err.message : t("ppt.loadError");
    } finally {
      if (seq === openSeq) {
        loading = false;
      }
    }
  }

  async function handleOpenFileClick() {
    errorMsg = "";
    if (hasFsa) {
      try {
        const picked = await openPptxWithPicker();
        if (!picked) return;
        const existing = await findExistingHandleRecord(picked.handle);
        await loadPresentationSource({
          source: picked.file,
          name: picked.file.name,
          size: picked.file.size,
          storageMode: "fsa",
          deckId: existing?.id ?? generateDeckId(),
          fileHandle: picked.handle,
          createdAt: existing?.createdAt ?? Date.now(),
          autoPersistFsa: true,
        });
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : t("ppt.loadError");
      }
      return;
    }

    // Fallback for browsers without File System Access API
    fileInput?.click();
  }

  async function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    await openMemoryFile(file);
  }

  async function openMemoryFile(file: File) {
    if (!file.name.toLowerCase().endsWith(".pptx")) {
      errorMsg = t("ppt.unsupportedFormat");
      return;
    }
    await loadPresentationSource({
      source: file,
      name: file.name,
      size: file.size,
      storageMode: "memory",
      deckId: null,
      fileHandle: null,
      createdAt: Date.now(),
      autoPersistFsa: false,
    });
    flashStatus(t("ppt.statusOpenedMemory"));
  }

  async function handleCreateBlank() {
    errorMsg = "";
    const blankTitle = i18n.locale === "zh-CN" ? "演示文稿标题" : "Presentation Title";
    const blankSubtitle =
      i18n.locale === "zh-CN" ? "双击文本框即可开始编辑内容" : "Double-click any text box to start editing";
    const bytes = createBlankPptx({ title: blankTitle, subtitle: blankSubtitle });
    await loadPresentationSource({
      source: bytes,
      name: defaultBlankFileName(),
      size: bytes.byteLength,
      storageMode: "memory",
      deckId: null,
      fileHandle: null,
      createdAt: Date.now(),
      autoPersistFsa: false,
    });
    isDirty = true;
    flashStatus(t("ppt.statusCreatedBlank"));
  }

  async function handleSave() {
    if (!currentDoc || saving) return;
    saving = true;
    errorMsg = "";

    try {
      const bytes = currentDoc.toPptx();
      const normalizedName = ensurePptxExtension(fileName);
      fileName = normalizedName;

      if (activeStorageMode === "fsa" && activeFileHandle) {
        await writeBytesToHandle(activeFileHandle, bytes);
        const id = activeDeckId ?? generateDeckId();
        const now = Date.now();
        const record: StoredPresentationRecord = {
          id,
          fileName: activeFileHandle.name || normalizedName,
          fileSize: bytes.byteLength,
          slideCount: currentDoc.slideCount,
          storageMode: "fsa",
          fileHandle: activeFileHandle,
          createdAt: deckCreatedAt,
          updatedAt: now,
        };
        await savePresentationRecord(record);
        await syncDeckToHistory(record);
        activeDeckId = id;
        fileSize = bytes.byteLength;
        isDirty = false;
        setLastOpenedDeckId(id);
        router.replaceQuery({ deckId: id });
        await refreshSavedDecks();
        flashStatus(t("ppt.statusSavedToFile"));
      } else {
        const id = activeDeckId ?? generateDeckId();
        const record = await persistBytesToBrowserStorage({
          id,
          fileName: normalizedName,
          slideCount: currentDoc.slideCount,
          bytes,
          createdAt: deckCreatedAt,
        });
        await syncDeckToHistory(record);
        activeDeckId = record.id;
        activeStorageMode = record.storageMode;
        fileSize = record.fileSize;
        isDirty = false;
        setLastOpenedDeckId(record.id);
        router.replaceQuery({ deckId: record.id });
        await refreshSavedDecks();
        flashStatus(t("ppt.statusSavedToBrowser"));
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("ppt.saveError");
    } finally {
      saving = false;
    }
  }

  function triggerBlobDownload(blob: Blob, downloadName: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleExportPptx() {
    if (!currentDoc) return;
    errorMsg = "";
    try {
      const normalizedName = ensurePptxExtension(fileName);
      if (hasSavePicker) {
        const bytes = currentDoc.toPptx();
        const handle = await savePptxWithPicker(normalizedName, bytes);
        if (!handle) return;
        // Also link the newly saved local file handle in IndexedDB + History
        const existing = await findExistingHandleRecord(handle);
        const id = existing?.id ?? activeDeckId ?? generateDeckId();
        const now = Date.now();
        const record: StoredPresentationRecord = {
          id,
          fileName: handle.name || normalizedName,
          fileSize: bytes.byteLength,
          slideCount: currentDoc.slideCount,
          storageMode: "fsa",
          fileHandle: handle,
          createdAt: existing?.createdAt ?? deckCreatedAt,
          updatedAt: now,
        };
        await savePresentationRecord(record);
        await syncDeckToHistory(record);
        activeDeckId = id;
        activeStorageMode = "fsa";
        activeFileHandle = handle;
        fileName = record.fileName;
        fileSize = record.fileSize;
        isDirty = false;
        setLastOpenedDeckId(id);
        router.replaceQuery({ deckId: id });
        await refreshSavedDecks();
        flashStatus(t("ppt.statusSavedAsFile"));
      } else {
        const blob = exportPptx(currentDoc);
        triggerBlobDownload(blob, normalizedName);
        flashStatus(t("ppt.statusExportedPptx"));
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("ppt.exportError");
    }
  }

  function handleExportOdp() {
    if (!currentDoc) return;
    errorMsg = "";
    try {
      const blob = exportOdp(currentDoc);
      const odpName = `${stripPptxExtension(fileName)}.odp`;
      triggerBlobDownload(blob, odpName);
      flashStatus(t("ppt.statusExportedOdp"));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("ppt.exportError");
    }
  }

  async function openSavedRecord(record: StoredPresentationRecord, requestPermission = false) {
    errorMsg = "";
    pendingPermission = null;

    if (record.storageMode === "fsa") {
      if (!record.fileHandle) {
        errorMsg = t("ppt.handleMissing");
        return;
      }
      try {
        const res = await readFileFromHandle(record.fileHandle, requestPermission);
        if ("needsPermission" in res) {
          pendingPermission = { record };
          return;
        }
        await loadPresentationSource({
          source: res.file,
          name: res.file.name || record.fileName,
          size: res.file.size,
          storageMode: "fsa",
          deckId: record.id,
          fileHandle: record.fileHandle,
          createdAt: record.createdAt,
          autoPersistFsa: true,
        });
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : t("ppt.loadError");
      }
      return;
    }

    if (record.storageMode === "opfs" && record.opfsFileName) {
      const file = await readFileFromOpfs(record.opfsFileName, record.fileName);
      if (!file) {
        errorMsg = t("ppt.storedFileMissing");
        return;
      }
      await loadPresentationSource({
        source: file,
        name: record.fileName,
        size: file.size,
        storageMode: "opfs",
        deckId: record.id,
        fileHandle: null,
        createdAt: record.createdAt,
      });
      return;
    }

    if (record.storageMode === "idb" && record.fileData) {
      await loadPresentationSource({
        source: record.fileData,
        name: record.fileName,
        size: record.fileData.byteLength,
        storageMode: "idb",
        deckId: record.id,
        fileHandle: null,
        createdAt: record.createdAt,
      });
      return;
    }

    errorMsg = t("ppt.storedFileMissing");
  }

  async function handleGrantPermission() {
    if (!pendingPermission) return;
    await openSavedRecord(pendingPermission.record, true);
  }

  async function handleDeleteSavedDeck(id: string) {
    await historyStore.remove(id);
    await deletePresentationRecord(id);
    if (activeDeckId === id) {
      activeDeckId = null;
      activeStorageMode = "memory";
      activeFileHandle = null;
    }
    if (pendingPermission?.record.id === id) {
      pendingPermission = null;
    }
    await refreshSavedDecks();
  }

  function handleCloseDeck() {
    destroyViewer();
    destroyEditor();
    currentDoc = null;
    hasDeck = false;
    activeDeckId = null;
    activeFileHandle = null;
    activeStorageMode = "memory";
    isDirty = false;
    currentSlide = 0;
    slideCount = 0;
    currentNotes = "";
    pendingPermission = null;
    router.replaceQuery({});
    void refreshSavedDecks();
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragging = false;
    errorMsg = "";

    const items = e.dataTransfer?.items;
    if (hasFsa && items && items.length > 0) {
      for (const item of Array.from(items)) {
        const withHandle = item as DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
        };
        if (typeof withHandle.getAsFileSystemHandle === "function") {
          try {
            const handle = await withHandle.getAsFileSystemHandle();
            if (handle && handle.kind === "file") {
              const fileHandle = handle as FileSystemFileHandle;
              const file = await fileHandle.getFile();
              if (!file.name.toLowerCase().endsWith(".pptx")) {
                errorMsg = t("ppt.unsupportedFormat");
                return;
              }
              const existing = await findExistingHandleRecord(fileHandle);
              await loadPresentationSource({
                source: file,
                name: file.name,
                size: file.size,
                storageMode: "fsa",
                deckId: existing?.id ?? generateDeckId(),
                fileHandle,
                createdAt: existing?.createdAt ?? Date.now(),
                autoPersistFsa: true,
              });
              return;
            }
          } catch {
            // Fall through to standard file drop
          }
        }
      }
    }

    const file = e.dataTransfer?.files?.[0];
    if (file) {
      await openMemoryFile(file);
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      if (hasDeck) {
        e.preventDefault();
        void handleSave();
      }
    }
  }

  onMount(async () => {
    await refreshSavedDecks();
    const queryDeckId = router.getQueryParams().get("deckId");
    if (queryDeckId) {
      const rec = await getPresentationRecord(queryDeckId);
      if (rec) {
        await openSavedRecord(rec, false);
        return;
      }
    }
    const lastId = getLastOpenedDeckId();
    if (lastId) {
      const rec = await getPresentationRecord(lastId);
      if (rec && rec.storageMode !== "fsa") {
        await openSavedRecord(rec, false);
      }
    }
  });

  onDestroy(() => {
    if (statusTimer) clearTimeout(statusTimer);
    destroyViewer();
    destroyEditor();
    currentDoc = null;
  });
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<input
  bind:this={fileInput}
  type="file"
  accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
  class="sr-only"
  onchange={handleFileInputChange}
/>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="ppt-tool"
  class:is-dragging={isDragging}
  ondragover={(e) => {
    e.preventDefault();
    isDragging = true;
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) isDragging = false;
  }}
  ondrop={handleDrop}
>
  {#if pendingPermission}
    <div class="permission-banner panel">
      <div class="permission-info">
        <Icon name="lock" size={20} />
        <div>
          <div class="permission-title">{t("ppt.permissionTitle", { name: pendingPermission.record.fileName })}</div>
          <div class="permission-desc">{t("ppt.permissionDesc")}</div>
        </div>
      </div>
      <div class="permission-actions">
        <button type="button" class="btn btn-primary" onclick={handleGrantPermission}>
          <Icon name="unlock" size={15} />
          <span>{t("ppt.grantAndOpen")}</span>
        </button>
        <button
          type="button"
          class="btn btn-ghost"
          onclick={() => {
            pendingPermission = null;
          }}
        >
          {t("common.cancel")}
        </button>
      </div>
    </div>
  {/if}

  {#if errorMsg}
    <div class="alert alert-danger" role="alert">
      <span>{errorMsg}</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => (errorMsg = "")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  {#if statusMsg}
    <div class="alert alert-success" role="status">
      <Icon name="check" size={15} />
      <span>{statusMsg}</span>
    </div>
  {/if}

  {#if !hasDeck}
    <div class="welcome-layout">
      <div class="dropzone panel" class:dropzone-active={isDragging}>
        <div class="dropzone-icon">
          <Icon name="presentation" size={44} />
        </div>
        <h2 class="dropzone-title">{t("ppt.welcomeTitle")}</h2>
        <p class="dropzone-desc">{t("ppt.welcomeDesc")}</p>

        <div class="dropzone-actions">
          <button type="button" class="btn btn-primary" onclick={handleOpenFileClick} disabled={loading}>
            <Icon name="upload" size={16} />
            <span>{t("ppt.openFile")}</span>
          </button>
          <button type="button" class="btn" onclick={handleCreateBlank} disabled={loading}>
            <Icon name="file-plus" size={16} />
            <span>{t("ppt.newDeck")}</span>
          </button>
        </div>

        <div class="storage-hint">
          {#if hasFsa}
            <span class="badge badge-fsa">{t("ppt.badgeFsa")}</span>
            <span>{t("ppt.fsaHint")}</span>
          {:else}
            <span class="badge badge-memory">{t("ppt.badgeMemory")}</span>
            <span>{t("ppt.memoryHint")}</span>
          {/if}
        </div>
      </div>

      {#if savedDecks.length > 0}
        <div class="saved-panel panel">
          <div class="saved-header">
            <h3>{t("ppt.recentDecks")}</h3>
            <span class="badge">{savedDecks.length}</span>
          </div>
          <div class="saved-list">
            {#each savedDecks as deck (deck.id)}
              <div class="saved-item">
                <button type="button" class="saved-main" onclick={() => openSavedRecord(deck, true)}>
                  <div class="saved-name">
                    <Icon name="presentation" size={16} />
                    <span>{deck.fileName}</span>
                  </div>
                  <div class="saved-meta">
                    <span class="badge" class:badge-fsa={deck.storageMode === "fsa"} class:badge-stored={deck.storageMode !== "fsa"}>
                      {storageModeLabel(deck.storageMode)}
                    </span>
                    <span>{t("ppt.slidesSummary", { count: deck.slideCount })}</span>
                    <span>{formatByteSize(deck.fileSize)}</span>
                    <span>{formatRelativeTime(deck.updatedAt, i18n.locale)}</span>
                  </div>
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  onclick={() => handleDeleteSavedDeck(deck.id)}
                  aria-label={t("common.delete")}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  {:else}
    <div class="workspace panel">
      <div class="workspace-toolbar">
        <div class="toolbar-left">
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            onclick={handleCloseDeck}
            title={t("ppt.backToHome")}
          >
            <Icon name="x" size={15} />
          </button>

          {#if activeStorageMode === "fsa"}
            <span class="file-title-static" title={fileName}>{fileName}</span>
          {:else}
            <input
              type="text"
              class="file-name-input"
              bind:value={fileName}
              aria-label={t("ppt.fileNameLabel")}
              onchange={() => {
                fileName = ensurePptxExtension(fileName);
                isDirty = true;
              }}
            />
          {/if}

          <span
            class="badge"
            class:badge-fsa={activeStorageMode === "fsa"}
            class:badge-stored={activeStorageMode === "opfs" || activeStorageMode === "idb"}
            class:badge-memory={activeStorageMode === "memory"}
          >
            {storageModeLabel(activeStorageMode)}
          </span>

          {#if isDirty}
            <span class="dirty-dot" title={t("ppt.unsavedChanges")}>● {t("ppt.unsaved")}</span>
          {/if}
        </div>

        <div class="mode-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            class="mode-tab"
            class:active={viewMode === "edit"}
            aria-selected={viewMode === "edit"}
            onclick={() => switchViewMode("edit")}
          >
            {t("ppt.modeEdit")}
          </button>
          <button
            type="button"
            role="tab"
            class="mode-tab"
            class:active={viewMode === "slideshow"}
            aria-selected={viewMode === "slideshow"}
            onclick={() => switchViewMode("slideshow")}
          >
            {t("ppt.modeSlideshow")}
          </button>
          <button
            type="button"
            role="tab"
            class="mode-tab"
            class:active={viewMode === "list"}
            aria-selected={viewMode === "list"}
            onclick={() => switchViewMode("list")}
          >
            {t("ppt.modeList")}
          </button>
        </div>

        <div class="toolbar-right">
          <button type="button" class="btn btn-sm" onclick={handleOpenFileClick} disabled={loading}>
            <Icon name="upload" size={14} />
            <span>{t("ppt.openShort")}</span>
          </button>

          <button type="button" class="btn btn-sm" onclick={handleCreateBlank} disabled={loading}>
            <Icon name="file-plus" size={14} />
            <span>{t("ppt.newShort")}</span>
          </button>

          <button
            type="button"
            class="btn btn-sm"
            class:btn-primary={isDirty || activeStorageMode === "memory"}
            onclick={handleSave}
            disabled={saving}
            title={activeStorageMode === "fsa" ? t("ppt.saveFsaTip") : t("ppt.saveBrowserTip")}
          >
            <Icon name="check" size={14} />
            <span>{saving ? t("ppt.saving") : t("ppt.save")}</span>
          </button>

          <button type="button" class="btn btn-sm" onclick={handleExportPptx} title={t("ppt.exportPptx")}>
            <Icon name="download" size={14} />
            <span>PPTX</span>
          </button>

          <button type="button" class="btn btn-sm" onclick={handleExportOdp} title={t("ppt.exportOdp")}>
            <Icon name="download" size={14} />
            <span>ODP</span>
          </button>

          <button
            type="button"
            class="btn btn-sm btn-primary"
            onclick={() => switchViewMode("slideshow", true)}
            title={t("ppt.presentFullscreen")}
          >
            <Icon name="play" size={14} />
            <span>{t("ppt.present")}</span>
          </button>
        </div>
      </div>

      {#if viewMode === "slideshow"}
        <div class="slideshow-controls">
          <label class="control-item">
            <span>{t("ppt.transition")}</span>
            <select bind:value={transition} onchange={applyViewerOptions}>
              <option value="fade">{t("ppt.transFade")}</option>
              <option value="slide">{t("ppt.transSlide")}</option>
              <option value="zoom">{t("ppt.transZoom")}</option>
              <option value="none">{t("ppt.transNone")}</option>
            </select>
          </label>

          <label class="control-item">
            <span>{t("ppt.autoplay")}</span>
            <select bind:value={autoplaySeconds} onchange={applyViewerOptions}>
              <option value={0}>{t("ppt.autoplayOff")}</option>
              <option value={3}>3s</option>
              <option value={5}>5s</option>
              <option value={10}>10s</option>
            </select>
          </label>

          <label class="control-checkbox">
            <input type="checkbox" bind:checked={loopSlideshow} onchange={applyViewerOptions} />
            <span>{t("ppt.loop")}</span>
          </label>

          <button type="button" class="btn btn-sm" onclick={() => viewer?.toggleFullscreen()}>
            <Icon name="monitor" size={14} />
            <span>{t("ppt.fullscreen")}</span>
          </button>
        </div>
      {/if}

      <div class="stage-container">
        {#if loading}
          <div class="loading-overlay">
            <span>{t("ppt.loading")}</span>
          </div>
        {/if}

        <div class="editor-host" class:is-hidden={viewMode !== "edit"} bind:this={editorHost}></div>

        {#if viewMode !== "edit"}
          <div
            class="viewer-host"
            class:viewer-slideshow={viewMode === "slideshow"}
            class:viewer-list={viewMode === "list"}
            bind:this={viewerHost}
          ></div>
        {/if}
      </div>

      <div class="workspace-footer">
        <div class="footer-meta">
          <span>{t("ppt.slidePosition", { current: currentSlide + 1, total: Math.max(1, slideCount) })}</span>
          {#if fileSize > 0}
            <span>·</span>
            <span>{formatByteSize(fileSize)}</span>
          {/if}
        </div>

        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onclick={() => {
            showNotes = !showNotes;
          }}
        >
          <span>{t("ppt.speakerNotes")}</span>
          {#if currentNotes}
            <span class="badge">1</span>
          {/if}
        </button>
      </div>

      {#if showNotes && currentNotes}
        <div class="notes-panel">
          <div class="notes-label">{t("ppt.speakerNotes")}</div>
          <div class="notes-text">{currentNotes}</div>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .ppt-tool {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-height: calc(100vh - var(--header-height) - 96px);
  }

  .alert {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 14px;
    border-radius: var(--radius-md);
    font-size: 13px;
  }

  .alert-danger {
    background: var(--danger-soft);
    color: var(--danger);
    border: 1px solid var(--danger);
  }

  .alert-success {
    background: var(--success-soft);
    color: var(--success);
    border: 1px solid var(--success);
    justify-content: flex-start;
  }

  .permission-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
    padding: 14px 16px;
    border-color: var(--warning);
    background: var(--warning-soft);
  }

  .permission-info {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .permission-title {
    font-weight: 600;
    color: var(--text);
  }

  .permission-desc {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .permission-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .welcome-layout {
    display: flex;
    flex-direction: column;
    gap: 16px;
    max-width: 820px;
    width: 100%;
    margin: 12px auto;
  }

  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 40px 24px;
    border: 2px dashed var(--border-strong);
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .dropzone-active,
  .ppt-tool.is-dragging .dropzone {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .dropzone-icon {
    color: var(--primary);
    margin-bottom: 12px;
  }

  .dropzone-title {
    margin: 0 0 6px;
    font-size: 20px;
    font-weight: 700;
  }

  .dropzone-desc {
    margin: 0 0 20px;
    color: var(--text-secondary);
    max-width: 520px;
  }

  .dropzone-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-bottom: 18px;
  }

  .storage-hint {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-muted);
    max-width: 580px;
  }

  .saved-panel {
    padding: 16px;
  }

  .saved-header {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
  }

  .saved-header h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .saved-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .saved-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  .saved-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    background: transparent;
    border: 0;
    text-align: left;
    padding: 2px 4px;
  }

  .saved-main:hover .saved-name {
    color: var(--primary);
  }

  .saved-name {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .saved-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .badge-fsa {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .badge-stored {
    background: var(--success-soft);
    color: var(--success);
  }

  .badge-memory {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .workspace {
    display: flex;
    flex-direction: column;
    flex: none;
    height: clamp(540px, calc(100vh - var(--header-height) - 116px), 100vh);
    overflow: hidden;
    padding: 0;
  }

  .workspace-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .toolbar-left,
  .toolbar-right {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .file-title-static {
    font-weight: 600;
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-name-input {
    width: 190px;
    height: 30px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-weight: 600;
    font-size: 13px;
  }

  .file-name-input:focus {
    outline: none;
    border-color: var(--primary);
  }

  .dirty-dot {
    font-size: 12px;
    color: var(--warning);
    font-weight: 500;
  }

  .mode-tabs {
    display: inline-flex;
    padding: 2px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .mode-tab {
    padding: 4px 10px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 600;
  }

  .mode-tab.active {
    background: var(--bg-elevated);
    color: var(--primary);
    box-shadow: var(--shadow-sm);
  }

  .slideshow-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 12px;
  }

  .control-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-secondary);
  }

  .control-item select {
    height: 26px;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    font-size: 12px;
  }

  .control-checkbox {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .stage-container {
    position: relative;
    flex: 1 1 0%;
    min-height: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    background: var(--bg-subtle);
  }

  .loading-overlay {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(15, 23, 42, 0.35);
    color: #fff;
    font-weight: 600;
  }

  .editor-host {
    flex: 1 1 0%;
    min-height: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .editor-host.is-hidden {
    display: none;
  }

  .viewer-host {
    flex: 1 1 0%;
    min-height: 0;
    height: 100%;
    overflow: auto;
    padding: 16px;
  }

  .viewer-host.viewer-slideshow {
    display: flex;
    flex-direction: column;
    justify-content: center;
    overflow: hidden;
    background: #0f172a;
    padding: 12px;
  }

  .workspace-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 12px;
    border-top: 1px solid var(--border);
    background: var(--bg-elevated);
    font-size: 12px;
    color: var(--text-muted);
  }

  .footer-meta {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .notes-panel {
    padding: 8px 12px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
    max-height: 110px;
    overflow-y: auto;
  }

  .notes-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    margin-bottom: 2px;
  }

  .notes-text {
    font-size: 13px;
    white-space: pre-wrap;
    color: var(--text);
  }

  /* Integrate PPTXjs editor & viewer styling with PWAUtil light/dark theme */
  .editor-host :global(.pptxjs-editor) {
    flex: 1 1 0%;
    width: 100%;
    height: 100%;
    min-height: 0;
    border: 0;
    border-radius: 0;
    background: var(--bg-subtle);
    color: var(--text);
  }

  .editor-host :global(.pptxjs-editor-body) {
    flex: 1 1 0%;
    min-height: 0;
    overflow: hidden;
  }

  .editor-host :global(.pptxjs-editor-stage) {
    flex: 1 1 0%;
    min-width: 0;
    min-height: 0;
    height: 100%;
    overflow: hidden;
  }

  .editor-host :global(.pptxjs-editor-toolbar) {
    background: var(--bg-elevated);
    border-bottom-color: var(--border);
  }

  .editor-host :global(.pptxjs-tb-group) {
    border-right-color: var(--border);
  }

  .editor-host :global(.pptxjs-tb-btn:hover:not(:disabled)) {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }

  .editor-host :global(.pptxjs-tb-btn.pptxjs-on) {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .editor-host :global(.pptxjs-tb-select),
  .editor-host :global(.pptxjs-tb-num),
  .editor-host :global(.pptxjs-tb-color) {
    background: var(--bg);
    color: var(--text);
    border-color: var(--border-strong);
  }

  .editor-host :global(.pptxjs-tb-label) {
    color: var(--text-muted);
  }

  .editor-host :global(.pptxjs-editor-thumbs) {
    background: var(--bg);
    border-right-color: var(--border);
  }

  .editor-host :global(.pptxjs-thumb-num) {
    color: var(--text-muted);
  }

  .viewer-host.viewer-slideshow :global(.pptxjs-viewer) {
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }

  .viewer-host.viewer-slideshow :global(.pptxjs-counter) {
    color: #e2e8f0;
  }
</style>
