<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import { copyToClipboard, formatRelativeTime } from "../../lib/utils/clipboard";
  import ColorPickerOverlay from "./ColorPickerOverlay.svelte";
  import ImageStage from "./ImageStage.svelte";
  import LazyThumb from "./LazyThumb.svelte";
  import MetadataDrawer from "./MetadataDrawer.svelte";
  import {
    ImagePixelSampler,
    type PickedColor,
    type SampleResult,
  } from "./color-picker";
  import {
    ImageSourceManager,
    buildItemsFromFileHandles,
    buildItemsFromFiles,
    extractDroppedItems,
    isArchiveFileName,
    scanDirectoryHandle,
    sortImageItems,
  } from "./image-loader";
  import { parseImageMetadata } from "./metadata-parser";
  import type {
    GridDensity,
    ImageItem,
    ImageViewerSessionRecord,
    MangaDirection,
    MangaLayout,
    ParsedImageMetadata,
    SortBy,
    SourceKind,
    ViewMode,
  } from "./types";
  import {
    deleteViewerSession,
    ensureHandlePermission,
    findExistingSessionByDirHandle,
    findExistingSessionByFileHandle,
    generateSessionId,
    getViewerSession,
    listViewerSessions,
    loadViewerSettings,
    pickArchiveFileWithFsa,
    pickDirectoryWithFsa,
    pickImageFilesWithFsa,
    readFileFromOpfs,
    saveFileToOpfs,
    saveViewerSession,
    saveViewerSettings,
    supportsDirectoryPicker,
    supportsOpenFilePicker,
  } from "./viewer-storage";

  const TOOL_ID = "image-viewer";

  const sourceManager = new ImageSourceManager();
  let settings = $state(loadViewerSettings());

  // Loaded image list & active state
  let rawItems = $state<ImageItem[]>([]);
  let sortBy = $state<SortBy>("name-asc");
  let searchQuery = $state("");
  let currentIndex = $state(0);
  let viewMode = $state<ViewMode>(settings.defaultViewMode);
  let returnModeAfterStage = $state<"grid" | "waterfall" | null>(null);

  // Session & recent sessions (use $state.raw so FileSystemHandles are never deep-proxied)
  let currentSession = $state.raw<ImageViewerSessionRecord | null>(null);
  let recentSessions = $state.raw<ImageViewerSessionRecord[]>([]);
  let pendingPermissionSession = $state.raw<ImageViewerSessionRecord | null>(null);

  // Loading, errors, drag-and-drop
  let busyMessage = $state("");
  let errorMessage = $state("");
  let isDragOver = $state(false);
  let isFullscreen = $state(false);
  let fullscreenControlsVisible = $state(false);

  // Archive password prompt
  let pendingArchiveFile = $state<File | null>(null);
  let pendingArchiveMeta = $state<{
    fileHandle?: FileSystemFileHandle;
    existingSession?: ImageViewerSessionRecord | null;
  } | null>(null);
  let archivePasswordInput = $state("");
  let archivePasswordError = $state("");

  // Metadata panel
  let metadataOpen = $state(settings.showMetadataPanel);
  let metadataLoading = $state(false);
  let currentMetadata = $state<ParsedImageMetadata | null>(null);
  const metadataCache = new Map<string, ParsedImageMetadata>();

  // Color picker (eyedropper) state
  const pixelSampler = new ImagePixelSampler();
  let colorPickerActive = $state(false);
  let hoverSample = $state<SampleResult | null>(null);
  let pickerPointerPos = $state<{ x: number; y: number } | null>(null);
  let pickedColor = $state<PickedColor | null>(null);
  let pickedHistory = $state<PickedColor[]>([]);
  let autoCopiedHex = $state("");
  let autoCopiedTimer: ReturnType<typeof setTimeout> | null = null;

  // Element refs
  let rootEl = $state<HTMLElement | null>(null);
  let mainAreaEl = $state<HTMLElement | null>(null);
  let stageRef = $state<ImageStage | null>(null);
  let collectionScrollEl = $state<HTMLElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let folderInputEl = $state<HTMLInputElement | null>(null);
  let archiveInputEl = $state<HTMLInputElement | null>(null);

  // Debounced persistence & scroll tracking timers
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let scrollTrackTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingScrollToIndex: number | null = null;

  // Derived sorted & filtered items
  let sortedItems = $derived(sortImageItems(rawItems, sortBy));
  let displayedItems = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedItems;
    return sortedItems.filter(
      (it) =>
        it.name.toLowerCase().includes(q) || it.relPath.toLowerCase().includes(q),
    );
  });

  let activeItem = $derived(
    displayedItems.length > 0
      ? displayedItems[Math.max(0, Math.min(currentIndex, displayedItems.length - 1))]
      : null,
  );

  // Keep currentIndex within bounds when filter changes
  $effect(() => {
    if (displayedItems.length === 0) {
      currentIndex = 0;
    } else if (currentIndex >= displayedItems.length) {
      currentIndex = displayedItems.length - 1;
    }
  });

  // Save settings whenever they change
  $effect(() => {
    saveViewerSettings({
      ...settings,
      showMetadataPanel: metadataOpen,
    });
  });

  // Load metadata for activeItem when panel is open
  $effect(() => {
    const item = activeItem;
    const isOpen = metadataOpen;
    if (!isOpen || !item) {
      if (!item) currentMetadata = null;
      return;
    }

    const cached = metadataCache.get(item.id);
    if (cached) {
      currentMetadata = cached;
      metadataLoading = false;
      return;
    }

    let cancelled = false;
    metadataLoading = true;
    sourceManager
      .getBlob(item)
      .then((blob) =>
        parseImageMetadata(blob, {
          fileName: item.name,
          relPath: item.relPath,
          lastModified: item.lastModified,
          naturalWidth: item.width,
          naturalHeight: item.height,
        }),
      )
      .then((parsed) => {
        if (!cancelled) {
          metadataCache.set(item.id, parsed);
          currentMetadata = parsed;
          metadataLoading = false;
        }
      })
      .catch(() => {
        if (!cancelled) {
          currentMetadata = null;
          metadataLoading = false;
        }
      });

    return () => {
      cancelled = true;
    };
  });

  async function refreshRecentSessions() {
    recentSessions = await listViewerSessions();
  }

  function sourceKindLabel(kind: SourceKind): string {
    switch (kind) {
      case "folder":
        return t("iv.badge.folder");
      case "archive":
        return t("iv.badge.archive");
      case "files":
        return t("iv.badge.files");
      default:
        return t("iv.badge.single");
    }
  }

  function viewModeLabel(m: ViewMode): string {
    switch (m) {
      case "grid":
        return t("iv.mode.grid");
      case "waterfall":
        return t("iv.mode.waterfall");
      case "slideshow":
        return t("iv.mode.slideshow");
      case "manga":
        return t("iv.mode.manga");
    }
  }

  async function syncSessionToHistory(session: ImageViewerSessionRecord) {
    const progressText =
      session.totalImages > 0
        ? `${Math.min(session.currentIndex + 1, session.totalImages)} / ${session.totalImages}`
        : "0";
    await historyStore.upsert({
      id: session.id,
      toolId: TOOL_ID,
      timestamp: session.lastViewedAt,
      summary: session.name,
      inputPreview: `${sourceKindLabel(session.kind)} · ${session.totalImages} ${t("iv.imagesUnit")}`,
      outputPreview: `${viewModeLabel(session.viewMode)} · ${progressText}${session.currentRelPath ? ` · ${session.currentRelPath}` : ""}`,
      params: { sessionId: session.id },
    });
  }

  function schedulePersistProgress() {
    if (!currentSession) return;
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      void persistCurrentSessionNow();
    }, 600);
  }

  async function persistCurrentSessionNow() {
    if (!currentSession) return;
    const item = activeItem;
    const updated: ImageViewerSessionRecord = {
      ...currentSession,
      totalImages: rawItems.length,
      currentIndex: Math.max(0, Math.min(currentIndex, Math.max(0, displayedItems.length - 1))),
      currentRelPath: item?.relPath ?? currentSession.currentRelPath,
      viewMode,
      mangaDirection: settings.mangaDirection,
      mangaLayout: settings.mangaLayout,
      mangaCoverOffset: settings.mangaCoverOffset,
      sortBy,
      lastViewedAt: Date.now(),
    };
    currentSession = updated;
    try {
      await saveViewerSession(updated);
    } catch {
      // ignore IndexedDB errors
    }
    try {
      await syncSessionToHistory(updated);
      await refreshRecentSessions();
    } catch {
      // ignore history errors
    }
  }

  // Persist whenever index, mode, or sort changes during an active session
  $effect(() => {
    void currentIndex;
    void viewMode;
    void sortBy;
    void settings.mangaDirection;
    void settings.mangaLayout;
    void settings.mangaCoverOffset;
    if (currentSession && rawItems.length > 0) {
      schedulePersistProgress();
    }
  });

  function clearActiveViewer() {
    sourceManager.resetCaches();
    metadataCache.clear();
    pixelSampler.clear();
    closeColorPicker();
    rawItems = [];
    currentIndex = 0;
    searchQuery = "";
    currentMetadata = null;
    returnModeAfterStage = null;
    errorMessage = "";
    pendingPermissionSession = null;
  }

  async function applyLoadedItems(
    items: ImageItem[],
    session: ImageViewerSessionRecord,
    preferSingleMode = false,
  ) {
    metadataCache.clear();
    rawItems = items;
    sortBy = session.sortBy;
    searchQuery = "";
    returnModeAfterStage = null;

    const sorted = sortImageItems(items, session.sortBy);
    let restoredIdx = session.currentIndex;
    if (session.currentRelPath) {
      const found = sorted.findIndex((i) => i.relPath === session.currentRelPath);
      if (found !== -1) restoredIdx = found;
    }
    currentIndex = Math.max(0, Math.min(restoredIdx, Math.max(0, sorted.length - 1)));

    if (preferSingleMode && items.length === 1) {
      viewMode = "slideshow";
    } else {
      viewMode = session.viewMode;
    }

    settings.mangaDirection = session.mangaDirection;
    settings.mangaLayout = session.mangaLayout;
    settings.mangaCoverOffset = session.mangaCoverOffset;

    const savedSession: ImageViewerSessionRecord = {
      ...session,
      totalImages: items.length,
      currentIndex,
      currentRelPath: sorted[currentIndex]?.relPath ?? "",
      viewMode,
      lastViewedAt: Date.now(),
    };
    currentSession = savedSession;
    pendingPermissionSession = null;

    router.replaceQuery({ sessionId: savedSession.id });
    if ((viewMode === "grid" || viewMode === "waterfall") && currentIndex > 0) {
      pendingScrollToIndex = currentIndex;
    }
    await saveViewerSession(savedSession);
    await syncSessionToHistory(savedSession);
    await refreshRecentSessions();
  }

  /* ===========================
   * Open Handlers (Files / Folder / Archive / Drop)
   * =========================== */

  async function openArchiveFile(
    file: File,
    opts?: {
      fileHandle?: FileSystemFileHandle;
      password?: string;
      existingSession?: ImageViewerSessionRecord | null;
    },
  ) {
    busyMessage = t("iv.loadingArchive", { name: file.name });
    errorMessage = "";
    archivePasswordError = "";

    try {
      const { needsPassword, items } = await sourceManager.openArchive(file, opts?.password);
      if (needsPassword) {
        busyMessage = "";
        pendingArchiveFile = file;
        pendingArchiveMeta = {
          fileHandle: opts?.fileHandle,
          existingSession: opts?.existingSession,
        };
        archivePasswordError = opts?.password ? t("iv.archive.wrongPassword") : "";
        return;
      }

      pendingArchiveFile = null;
      pendingArchiveMeta = null;
      archivePasswordInput = "";

      if (items.length === 0) {
        errorMessage = t("iv.noImagesInArchive");
        busyMessage = "";
        return;
      }

      let existing = opts?.existingSession ?? null;
      if (!existing && opts?.fileHandle) {
        existing = await findExistingSessionByFileHandle(opts.fileHandle, "archive");
      }

      const id = existing?.id ?? generateSessionId();
      let storageMode: ImageViewerSessionRecord["storageMode"] = opts?.fileHandle ? "fsa" : "memory";
      let opfsFileName = existing?.opfsFileName;

      if (!opts?.fileHandle && !opfsFileName) {
        const saved = await saveFileToOpfs(id, file);
        if (saved) {
          opfsFileName = saved;
          storageMode = "opfs";
        }
      }

      const session: ImageViewerSessionRecord = existing
        ? {
            ...existing,
            fileHandles: opts?.fileHandle ? [opts.fileHandle] : existing.fileHandles,
            opfsFileName,
            storageMode,
          }
        : {
            id,
            kind: "archive",
            name: file.name,
            storageMode,
            fileHandles: opts?.fileHandle ? [opts.fileHandle] : undefined,
            opfsFileName,
            totalImages: items.length,
            currentIndex: 0,
            currentRelPath: "",
            viewMode: settings.defaultViewMode,
            mangaDirection: settings.mangaDirection,
            mangaLayout: settings.mangaLayout,
            mangaCoverOffset: settings.mangaCoverOffset,
            sortBy: "name-asc",
            createdAt: Date.now(),
            lastViewedAt: Date.now(),
          };

      await applyLoadedItems(items, session, false);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busyMessage = "";
    }
  }

  async function submitArchivePassword(e: Event) {
    e.preventDefault();
    if (!pendingArchiveFile) return;
    await openArchiveFile(pendingArchiveFile, {
      fileHandle: pendingArchiveMeta?.fileHandle,
      existingSession: pendingArchiveMeta?.existingSession,
      password: archivePasswordInput,
    });
  }

  function cancelArchivePassword() {
    pendingArchiveFile = null;
    pendingArchiveMeta = null;
    archivePasswordInput = "";
    archivePasswordError = "";
  }

  async function openDirectoryHandle(
    dirHandle: FileSystemDirectoryHandle,
    existingSession?: ImageViewerSessionRecord | null,
  ) {
    busyMessage = t("iv.scanningFolder", { name: dirHandle.name });
    errorMessage = "";
    try {
      sourceManager.resetCaches();
      const items = await scanDirectoryHandle(dirHandle);
      if (items.length === 0) {
        errorMessage = t("iv.noImagesFound");
        return;
      }

      const existing = existingSession ?? (await findExistingSessionByDirHandle(dirHandle));
      const session: ImageViewerSessionRecord = existing
        ? { ...existing, dirHandle, storageMode: "fsa" }
        : {
            id: generateSessionId(),
            kind: "folder",
            name: dirHandle.name,
            storageMode: "fsa",
            dirHandle,
            totalImages: items.length,
            currentIndex: 0,
            currentRelPath: "",
            viewMode: settings.defaultViewMode,
            mangaDirection: settings.mangaDirection,
            mangaLayout: settings.mangaLayout,
            mangaCoverOffset: settings.mangaCoverOffset,
            sortBy: "name-asc",
            createdAt: Date.now(),
            lastViewedAt: Date.now(),
          };

      await applyLoadedItems(items, session, false);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busyMessage = "";
    }
  }

  async function openFileHandles(
    handles: FileSystemFileHandle[],
    existingSession?: ImageViewerSessionRecord | null,
  ) {
    if (handles.length === 0) return;

    // Single archive file?
    if (handles.length === 1 && isArchiveFileName(handles[0].name)) {
      const f = await handles[0].getFile();
      await openArchiveFile(f, { fileHandle: handles[0], existingSession });
      return;
    }

    busyMessage = t("iv.loadingImages");
    errorMessage = "";
    try {
      sourceManager.resetCaches();
      const items = await buildItemsFromFileHandles(handles);
      if (items.length === 0) {
        errorMessage = t("iv.noImagesFound");
        return;
      }

      const kind: SourceKind = items.length === 1 ? "single" : "files";
      let existing = existingSession ?? null;
      if (!existing && kind === "single") {
        existing = await findExistingSessionByFileHandle(handles[0], "single");
      }

      const session: ImageViewerSessionRecord = existing
        ? { ...existing, fileHandles: handles, storageMode: "fsa" }
        : {
            id: generateSessionId(),
            kind,
            name:
              items.length === 1
                ? items[0].name
                : `${items[0].name} (+${items.length - 1})`,
            storageMode: "fsa",
            fileHandles: handles,
            totalImages: items.length,
            currentIndex: 0,
            currentRelPath: "",
            viewMode: items.length === 1 ? "slideshow" : settings.defaultViewMode,
            mangaDirection: settings.mangaDirection,
            mangaLayout: settings.mangaLayout,
            mangaCoverOffset: settings.mangaCoverOffset,
            sortBy: "name-asc",
            createdAt: Date.now(),
            lastViewedAt: Date.now(),
          };

      await applyLoadedItems(items, session, items.length === 1);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busyMessage = "";
    }
  }

  async function openPlainFiles(files: File[], folderName?: string) {
    if (files.length === 0) return;
    if (files.length === 1 && isArchiveFileName(files[0].name)) {
      await openArchiveFile(files[0]);
      return;
    }

    busyMessage = t("iv.loadingImages");
    errorMessage = "";
    try {
      sourceManager.resetCaches();
      const items = buildItemsFromFiles(files);
      if (items.length === 0) {
        errorMessage = t("iv.noImagesFound");
        return;
      }

      const kind: SourceKind = folderName
        ? "folder"
        : items.length === 1
          ? "single"
          : "files";
      const id = generateSessionId();
      let storageMode: ImageViewerSessionRecord["storageMode"] = "memory";
      let opfsFileName: string | undefined;

      if (kind === "single" && items[0].file) {
        const saved = await saveFileToOpfs(id, items[0].file);
        if (saved) {
          opfsFileName = saved;
          storageMode = "opfs";
        }
      }

      const session: ImageViewerSessionRecord = {
        id,
        kind,
        name:
          folderName ||
          (items.length === 1 ? items[0].name : `${items[0].name} (+${items.length - 1})`),
        storageMode,
        opfsFileName,
        totalImages: items.length,
        currentIndex: 0,
        currentRelPath: "",
        viewMode: items.length === 1 ? "slideshow" : settings.defaultViewMode,
        mangaDirection: settings.mangaDirection,
        mangaLayout: settings.mangaLayout,
        mangaCoverOffset: settings.mangaCoverOffset,
        sortBy: "name-asc",
        createdAt: Date.now(),
        lastViewedAt: Date.now(),
      };

      await applyLoadedItems(items, session, items.length === 1);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busyMessage = "";
    }
  }

  async function handlePickFiles() {
    if (supportsOpenFilePicker()) {
      const handles = await pickImageFilesWithFsa(true);
      if (handles && handles.length > 0) {
        await openFileHandles(handles);
      }
      return;
    }
    fileInputEl?.click();
  }

  async function handlePickFolder() {
    if (supportsDirectoryPicker()) {
      const dir = await pickDirectoryWithFsa();
      if (dir) {
        await openDirectoryHandle(dir);
      }
      return;
    }
    folderInputEl?.click();
  }

  async function handlePickArchive() {
    if (supportsOpenFilePicker()) {
      const handle = await pickArchiveFileWithFsa();
      if (handle) {
        const f = await handle.getFile();
        await openArchiveFile(f, { fileHandle: handle });
      }
      return;
    }
    archiveInputEl?.click();
  }

  async function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length > 0) {
      await openPlainFiles(files);
    }
  }

  async function handleFolderInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length > 0) {
      const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
      const folderName = firstRel?.split("/")[0] || t("iv.badge.folder");
      await openPlainFiles(files, folderName);
    }
  }

  async function handleArchiveInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) {
      await openArchiveFile(file);
    }
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragOver = false;
    if (!e.dataTransfer) return;

    const dropped = await extractDroppedItems(e.dataTransfer);
    if (dropped.fsaDirHandle) {
      await openDirectoryHandle(dropped.fsaDirHandle);
    } else if (dropped.fsaFileHandles && dropped.fsaFileHandles.length > 0) {
      await openFileHandles(dropped.fsaFileHandles);
    } else if (dropped.files.length > 0) {
      await openPlainFiles(dropped.files, dropped.folderName);
    }
  }

  /* ===========================
   * Resume Session from History / Recent List
   * =========================== */

  async function resumeSession(session: ImageViewerSessionRecord, requestPermission = false) {
    errorMessage = "";
    pendingPermissionSession = null;

    if (session.storageMode === "fsa") {
      if (session.kind === "folder" && session.dirHandle) {
        const granted = await ensureHandlePermission(session.dirHandle, requestPermission);
        if (!granted) {
          pendingPermissionSession = session;
          return;
        }
        await openDirectoryHandle(session.dirHandle, session);
        return;
      }

      if (session.fileHandles && session.fileHandles.length > 0) {
        for (const h of session.fileHandles) {
          const granted = await ensureHandlePermission(h, requestPermission);
          if (!granted) {
            pendingPermissionSession = session;
            return;
          }
        }
        await openFileHandles(session.fileHandles, session);
        return;
      }
    }

    if (session.storageMode === "opfs" && session.opfsFileName) {
      const file = await readFileFromOpfs(session.opfsFileName, session.name);
      if (!file) {
        errorMessage = t("iv.sessionExpired");
        return;
      }
      if (session.kind === "archive") {
        await openArchiveFile(file, { existingSession: session });
      } else {
        const items = buildItemsFromFiles([file]);
        if (items.length > 0) {
          await applyLoadedItems(items, session, true);
        }
      }
      return;
    }

    errorMessage = t("iv.sessionMemoryOnly");
  }

  async function handleDeleteSession(id: string) {
    await deleteViewerSession(id);
    await historyStore.remove(id);
    if (currentSession?.id === id) {
      currentSession = null;
    }
    if (pendingPermissionSession?.id === id) {
      pendingPermissionSession = null;
    }
    await refreshRecentSessions();
  }

  /* ===========================
   * Actions & Keyboard Shortcuts
   * =========================== */

  function openItemFromCollection(idx: number) {
    if (viewMode === "grid" || viewMode === "waterfall") {
      returnModeAfterStage = viewMode;
    }
    currentIndex = idx;
    viewMode = "slideshow";
  }

  function handleBackToCollection() {
    if (returnModeAfterStage) {
      viewMode = returnModeAfterStage;
      returnModeAfterStage = null;
    } else {
      viewMode = "grid";
    }
  }

  async function handleDownloadCurrent() {
    const item = activeItem;
    if (!item) return;
    try {
      const blob = await sourceManager.getBlob(item);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // ignore
    }
  }

  async function toggleFullscreen() {
    if (!rootEl) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await rootEl.requestFullscreen();
      }
    } catch {
      // ignore
    }
  }

  function handleFullscreenChange() {
    const entering = Boolean(document.fullscreenElement);
    isFullscreen = entering;
    if (entering) {
      fullscreenControlsVisible = false;
    }
  }

  function handleCollectionClick(e: MouseEvent) {
    if (!isFullscreen || colorPickerActive) return;
    if ((e.target as HTMLElement)?.closest("button, input, select")) return;
    fullscreenControlsVisible = !fullscreenControlsVisible;
  }

  /* ===========================
   * Color Picker (Eyedropper)
   * =========================== */

  function toggleColorPicker() {
    colorPickerActive = !colorPickerActive;
    if (!colorPickerActive) {
      hoverSample = null;
      pickerPointerPos = null;
    }
  }

  function closeColorPicker() {
    colorPickerActive = false;
    hoverSample = null;
    pickerPointerPos = null;
    pickedColor = null;
    autoCopiedHex = "";
    if (autoCopiedTimer) {
      clearTimeout(autoCopiedTimer);
      autoCopiedTimer = null;
    }
  }

  function getStageTransform() {
    if ((viewMode === "slideshow" || viewMode === "manga") && stageRef) {
      return stageRef.getTransformState();
    }
    return null;
  }

  const PICKER_IGNORE_SELECTOR =
    ".cp-panel, .stage-controls, .filmstrip, .manga-scrubber, .nav-arrow, .iv-statusbar, .card-info-btn, button, input, select";

  function handleMainPointerMove(e: PointerEvent) {
    if (!colorPickerActive || !mainAreaEl) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(PICKER_IGNORE_SELECTOR)) {
      hoverSample = null;
      pickerPointerPos = null;
      return;
    }

    const sample = pixelSampler.sampleAtClientPoint(
      mainAreaEl,
      e.clientX,
      e.clientY,
      getStageTransform(),
    );
    hoverSample = sample;
    pickerPointerPos = sample ? { x: e.clientX, y: e.clientY } : null;
  }

  function handleMainPointerLeave() {
    hoverSample = null;
    pickerPointerPos = null;
  }

  async function handleMainPointerDown(e: PointerEvent) {
    if (!colorPickerActive || !mainAreaEl || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(PICKER_IGNORE_SELECTOR)) return;

    const sample = pixelSampler.sampleAtClientPoint(
      mainAreaEl,
      e.clientX,
      e.clientY,
      getStageTransform(),
    );
    if (!sample) return;

    e.preventDefault();
    e.stopPropagation();

    const color = sample.color;
    pickedColor = color;
    if (e.pointerType === "touch") {
      hoverSample = null;
      pickerPointerPos = null;
    } else {
      hoverSample = sample;
      pickerPointerPos = { x: e.clientX, y: e.clientY };
    }

    // Prepend to history (max 16 items, avoiding immediate duplicate)
    if (pickedHistory[0]?.hexAlpha !== color.hexAlpha || pickedHistory[0]?.x !== color.x || pickedHistory[0]?.y !== color.y) {
      pickedHistory = [color, ...pickedHistory].slice(0, 16);
    }

    const copyValue = color.a < 255 ? color.hexAlpha : color.hex;
    const ok = await copyToClipboard(copyValue);
    if (ok) {
      autoCopiedHex = color.hex;
      if (autoCopiedTimer) clearTimeout(autoCopiedTimer);
      autoCopiedTimer = setTimeout(() => {
        autoCopiedHex = "";
        autoCopiedTimer = null;
      }, 1800);
    }
  }

  function handleCollectionScroll() {
    if (scrollTrackTimer) clearTimeout(scrollTrackTimer);
    scrollTrackTimer = setTimeout(() => {
      scrollTrackTimer = null;
      const container = collectionScrollEl;
      if (!container || displayedItems.length === 0) return;
      const containerRect = container.getBoundingClientRect();
      const targetY = containerRect.top + 80;
      const cards = container.querySelectorAll<HTMLElement>("[data-col-idx]");
      let bestIdx = -1;
      let bestDist = Infinity;
      for (const el of cards) {
        const r = el.getBoundingClientRect();
        if (r.bottom < containerRect.top || r.top > containerRect.bottom) continue;
        const dist = Math.abs(r.top - targetY);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = Number(el.dataset.colIdx);
        }
      }
      if (bestIdx >= 0 && bestIdx < displayedItems.length && bestIdx !== currentIndex) {
        currentIndex = bestIdx;
      }
    }, 180);
  }

  $effect(() => {
    const targetIdx = pendingScrollToIndex;
    const container = collectionScrollEl;
    if (targetIdx === null || !container) return;
    if (viewMode !== "grid" && viewMode !== "waterfall") return;
    pendingScrollToIndex = null;
    requestAnimationFrame(() => {
      const card = container.querySelector<HTMLElement>(`[data-col-idx="${targetIdx}"]`);
      if (card) {
        card.scrollIntoView({ behavior: "instant", block: "start" });
      }
    });
  });

  function handleKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (displayedItems.length === 0) return;

    const isStage = viewMode === "slideshow" || viewMode === "manga";
    const isRtl = viewMode === "manga" && settings.mangaDirection === "rtl";

    if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") {
      e.preventDefault();
      if (isStage && stageRef) {
        if (isRtl) stageRef.goPrev();
        else stageRef.goNext();
      } else {
        currentIndex = Math.min(displayedItems.length - 1, currentIndex + 1);
      }
    } else if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") {
      e.preventDefault();
      if (isStage && stageRef) {
        if (isRtl) stageRef.goNext();
        else stageRef.goPrev();
      } else {
        currentIndex = Math.max(0, currentIndex - 1);
      }
    } else if (e.key === " ") {
      if (isStage && stageRef) {
        e.preventDefault();
        if (viewMode === "slideshow") stageRef.togglePlay();
        else stageRef.goNext();
      }
    } else if (e.key === "Home") {
      e.preventDefault();
      currentIndex = 0;
    } else if (e.key === "End") {
      e.preventDefault();
      currentIndex = displayedItems.length - 1;
    } else if (e.key === "+" || e.key === "=") {
      if (isStage && stageRef) {
        e.preventDefault();
        stageRef.zoomIn();
      }
    } else if (e.key === "-") {
      if (isStage && stageRef) {
        e.preventDefault();
        stageRef.zoomOut();
      }
    } else if (e.key === "0") {
      if (isStage && stageRef) {
        e.preventDefault();
        stageRef.resetTransform();
      }
    } else if (e.key === "r" || e.key === "R") {
      if (isStage && stageRef) {
        e.preventDefault();
        if (e.shiftKey) stageRef.rotateCcw();
        else stageRef.rotateCw();
      }
    } else if (e.key === "i" || e.key === "I") {
      e.preventDefault();
      metadataOpen = !metadataOpen;
      if (metadataOpen && isFullscreen) fullscreenControlsVisible = true;
    } else if (e.key === "c" || e.key === "C") {
      e.preventDefault();
      toggleColorPicker();
      if (colorPickerActive && isFullscreen) fullscreenControlsVisible = true;
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      void toggleFullscreen();
    } else if (e.key === "1") {
      viewMode = "grid";
      returnModeAfterStage = null;
    } else if (e.key === "2") {
      viewMode = "waterfall";
      returnModeAfterStage = null;
    } else if (e.key === "3") {
      viewMode = "slideshow";
    } else if (e.key === "4") {
      viewMode = "manga";
    } else if (e.key === "Escape") {
      if (colorPickerActive) {
        e.preventDefault();
        colorPickerActive = false;
        hoverSample = null;
        pickerPointerPos = null;
        return;
      }
      if (returnModeAfterStage && isStage) {
        handleBackToCollection();
      }
    }
  }

  // Restore session from URL query (?sessionId=...)
  let lastQuerySessionId = "";
  $effect(() => {
    void router.navigationTick;
    const qid = new URLSearchParams(router.search).get("sessionId") ?? "";
    if (qid && qid !== lastQuerySessionId && qid !== currentSession?.id) {
      lastQuerySessionId = qid;
      void getViewerSession(qid).then((sess) => {
        if (sess) void resumeSession(sess, false);
      });
    }
  });

  onMount(() => {
    void refreshRecentSessions();
    document.addEventListener("fullscreenchange", handleFullscreenChange);
  });

  onDestroy(() => {
    if (scrollTrackTimer) clearTimeout(scrollTrackTimer);
    if (autoCopiedTimer) clearTimeout(autoCopiedTimer);
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
      void persistCurrentSessionNow();
    }
    document.removeEventListener("fullscreenchange", handleFullscreenChange);
    pixelSampler.clear();
    sourceManager.dispose();
  });

  let gridMinWidth = $derived(
    settings.gridDensity === "sm" ? 130 : settings.gridDensity === "lg" ? 260 : 185,
  );
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- Hidden fallback file inputs -->
<input
  bind:this={fileInputEl}
  type="file"
  multiple
  accept="image/*,.zip,.rar,.7z,.cbz,.cbr,.cb7,.tar,.tgz,.gz,.bz2,.xz"
  class="sr-only"
  onchange={handleFileInputChange}
/>
<input
  bind:this={folderInputEl}
  type="file"
  multiple
  webkitdirectory
  class="sr-only"
  onchange={handleFolderInputChange}
/>
<input
  bind:this={archiveInputEl}
  type="file"
  accept=".zip,.rar,.7z,.cbz,.cbr,.cb7,.tar,.tgz,.gz,.bz2,.xz,.cab,.iso"
  class="sr-only"
  onchange={handleArchiveInputChange}
/>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="iv-root"
  class:fullscreen={isFullscreen}
  class:fs-hide-chrome={isFullscreen && !fullscreenControlsVisible}
  class:drag-over={isDragOver}
  bind:this={rootEl}
  ondragover={(e) => {
    e.preventDefault();
    isDragOver = true;
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) isDragOver = false;
  }}
  ondrop={handleDrop}
>
  <!-- Top Toolbar -->
  <div class="iv-toolbar">
    <div class="tb-group">
      <button type="button" class="btn btn-sm btn-primary" onclick={handlePickFiles}>
        <Icon name="image" size={14} />
        <span>{t("iv.openImages")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={handlePickFolder}>
        <Icon name="folder-open" size={14} />
        <span>{t("iv.openFolder")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={handlePickArchive}>
        <Icon name="archive" size={14} />
        <span>{t("iv.openArchive")}</span>
      </button>
    </div>

    {#if rawItems.length > 0}
      <div class="tb-divider"></div>

      <!-- View mode switcher -->
      <div class="mode-switch" role="tablist" aria-label={t("iv.viewMode")}>
        <button
          type="button"
          role="tab"
          class:active={viewMode === "grid"}
          aria-selected={viewMode === "grid"}
          title="{t('iv.mode.grid')} (1)"
          onclick={() => {
            viewMode = "grid";
            returnModeAfterStage = null;
          }}
        >
          <Icon name="grid" size={14} />
          <span class="hide-md">{t("iv.mode.grid")}</span>
        </button>
        <button
          type="button"
          role="tab"
          class:active={viewMode === "waterfall"}
          aria-selected={viewMode === "waterfall"}
          title="{t('iv.mode.waterfall')} (2)"
          onclick={() => {
            viewMode = "waterfall";
            returnModeAfterStage = null;
          }}
        >
          <Icon name="columns" size={14} />
          <span class="hide-md">{t("iv.mode.waterfall")}</span>
        </button>
        <button
          type="button"
          role="tab"
          class:active={viewMode === "slideshow"}
          aria-selected={viewMode === "slideshow"}
          title="{t('iv.mode.slideshow')} (3)"
          onclick={() => (viewMode = "slideshow")}
        >
          <Icon name="presentation" size={14} />
          <span class="hide-md">{t("iv.mode.slideshow")}</span>
        </button>
        <button
          type="button"
          role="tab"
          class:active={viewMode === "manga"}
          aria-selected={viewMode === "manga"}
          title="{t('iv.mode.manga')} (4)"
          onclick={() => (viewMode = "manga")}
        >
          <Icon name="book-open" size={14} />
          <span class="hide-md">{t("iv.mode.manga")}</span>
        </button>
      </div>

      <div class="tb-spacer"></div>

      <!-- Search & Sort -->
      {#if viewMode === "grid" || viewMode === "waterfall"}
        <div class="tb-group">
          <div class="search-mini">
            <Icon name="search" size={13} />
            <input
              type="text"
              bind:value={searchQuery}
              placeholder={t("iv.filterPlaceholder")}
            />
            {#if searchQuery}
              <button
                type="button"
                class="clear-x"
                onclick={() => (searchQuery = "")}
                aria-label={t("nav.clearSearch")}
              >
                <Icon name="x" size={12} />
              </button>
            {/if}
          </div>

          <select
            class="tb-select"
            bind:value={sortBy}
            aria-label={t("iv.sortBy")}
          >
            <option value="name-asc">{t("iv.sort.nameAsc")}</option>
            <option value="name-desc">{t("iv.sort.nameDesc")}</option>
            <option value="date-desc">{t("iv.sort.dateDesc")}</option>
            <option value="date-asc">{t("iv.sort.dateAsc")}</option>
            <option value="size-desc">{t("iv.sort.sizeDesc")}</option>
            <option value="size-asc">{t("iv.sort.sizeAsc")}</option>
          </select>

          {#if viewMode === "grid"}
            <div class="density-switch">
              {#each ["sm", "md", "lg"] as d}
                <button
                  type="button"
                  class:active={settings.gridDensity === d}
                  onclick={() => (settings.gridDensity = d as GridDensity)}
                >
                  {d.toUpperCase()}
                </button>
              {/each}
            </div>
          {:else}
            <select
              class="tb-select"
              value={settings.waterfallCols}
              aria-label={t("iv.waterfallCols")}
              onchange={(e) => (settings.waterfallCols = Number(e.currentTarget.value))}
            >
              <option value={0}>{t("iv.colsAuto")}</option>
              <option value={1}>1 {t("iv.colsUnit")}</option>
              <option value={2}>2 {t("iv.colsUnit")}</option>
              <option value={3}>3 {t("iv.colsUnit")}</option>
              <option value={4}>4 {t("iv.colsUnit")}</option>
              <option value={5}>5 {t("iv.colsUnit")}</option>
              <option value={6}>6 {t("iv.colsUnit")}</option>
            </select>
          {/if}
        </div>
      {/if}

      <div class="tb-group">
        <button
          type="button"
          class="btn btn-sm"
          class:btn-primary={colorPickerActive}
          title="{t('iv.colorPicker.toggle')} (C)"
          onclick={toggleColorPicker}
        >
          <Icon name="pipette" size={14} />
          <span class="hide-md">{t("iv.colorPicker")}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm"
          class:btn-primary={metadataOpen}
          title="{t('iv.meta.toggle')} (I)"
          onclick={() => (metadataOpen = !metadataOpen)}
        >
          <Icon name="info" size={14} />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          title="{t('iv.fullscreen')} (F)"
          onclick={toggleFullscreen}
        >
          <Icon name={isFullscreen ? "minimize" : "maximize"} size={14} />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          title={t("iv.closeSession")}
          onclick={() => {
            clearActiveViewer();
            currentSession = null;
            router.replaceQuery({});
          }}
        >
          <Icon name="x" size={14} />
        </button>
      </div>
    {/if}
  </div>

  <!-- Status / Error / Permission Banners -->
  {#if busyMessage}
    <div class="iv-banner info">
      <Icon name="refresh" size={14} class="spin" />
      <span>{busyMessage}</span>
    </div>
  {/if}

  {#if errorMessage}
    <div class="iv-banner error">
      <Icon name="alert-triangle" size={14} />
      <span>{errorMessage}</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => (errorMessage = "")}>
        <Icon name="x" size={13} />
      </button>
    </div>
  {/if}

  {#if pendingPermissionSession}
    {@const ps = pendingPermissionSession}
    <div class="iv-banner warn">
      <Icon name="lock" size={15} />
      <span>{t("iv.permissionNeeded", { name: ps.name })}</span>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => resumeSession(ps, true)}
      >
        <Icon name="unlock" size={14} />
        <span>{t("iv.grantAndResume")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        onclick={() => (pendingPermissionSession = null)}
      >
        <Icon name="x" size={13} />
      </button>
    </div>
  {/if}

  <!-- Main Workspace -->
  <div class="iv-workspace">
    {#if rawItems.length === 0}
      <!-- Welcome / Drop Zone & Recent Sessions -->
      <div class="iv-empty-scroll">
        <div class="drop-hero">
          <div class="drop-icon">
            <Icon name="image" size={40} />
          </div>
          <h2>{t("iv.welcomeTitle")}</h2>
          <p class="drop-desc">{t("iv.welcomeDesc")}</p>

          <div class="hero-actions">
            <button type="button" class="btn btn-primary" onclick={handlePickFiles}>
              <Icon name="image" size={16} />
              <span>{t("iv.openImages")}</span>
            </button>
            <button type="button" class="btn" onclick={handlePickFolder}>
              <Icon name="folder-open" size={16} />
              <span>{t("iv.openFolder")}</span>
            </button>
            <button type="button" class="btn" onclick={handlePickArchive}>
              <Icon name="archive" size={16} />
              <span>{t("iv.openArchive")}</span>
            </button>
          </div>

          <div class="feature-pills">
            <span class="pill">ZIP / RAR / 7Z / CBZ / CBR (7z-wasm)</span>
            <span class="pill">{t("iv.pillModes")}</span>
            <span class="pill">{t("iv.pillMeta")}</span>
            {#if supportsOpenFilePicker()}
              <span class="pill">File System Access API</span>
            {/if}
          </div>
        </div>

        {#if recentSessions.length > 0}
          <section class="recent-section">
            <div class="recent-head">
              <h3>
                <Icon name="history" size={16} />
                <span>{t("iv.recentTitle")}</span>
                <span class="badge">{recentSessions.length}</span>
              </h3>
            </div>
            <div class="recent-grid">
              {#each recentSessions as sess (sess.id)}
                {@const pct =
                  sess.totalImages > 0
                    ? Math.round(((sess.currentIndex + 1) / sess.totalImages) * 100)
                    : 0}
                <div class="recent-card">
                  <div class="recent-top">
                    <span class="recent-kind">
                      <Icon
                        name={sess.kind === "folder"
                          ? "folder"
                          : sess.kind === "archive"
                            ? "archive"
                            : "image"}
                        size={14}
                      />
                      {sourceKindLabel(sess.kind)}
                    </span>
                    {#if sess.storageMode === "fsa"}
                      <span class="storage-tag fsa">FSA</span>
                    {:else if sess.storageMode === "opfs"}
                      <span class="storage-tag opfs">OPFS</span>
                    {/if}
                    <span class="recent-time">
                      {formatRelativeTime(sess.lastViewedAt, i18n.locale)}
                    </span>
                  </div>

                  <div class="recent-name" title={sess.name}>{sess.name}</div>

                  <div class="recent-meta">
                    <span>{viewModeLabel(sess.viewMode)}</span>
                    <span>·</span>
                    <span class="mono">
                      {Math.min(sess.currentIndex + 1, Math.max(1, sess.totalImages))} / {sess.totalImages}
                    </span>
                  </div>

                  <div class="progress-track">
                    <div class="progress-fill" style:width="{pct}%"></div>
                  </div>

                  <div class="recent-actions">
                    <button
                      type="button"
                      class="btn btn-sm btn-primary"
                      onclick={() => resumeSession(sess, true)}
                    >
                      {t("iv.resume")}
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost"
                      title={t("common.delete")}
                      onclick={() => handleDeleteSession(sess.id)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </div>
              {/each}
            </div>
          </section>
        {/if}
      </div>
    {:else}
      <!-- Active Content Area -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="iv-main"
        class:picking-color={colorPickerActive}
        bind:this={mainAreaEl}
        onpointermove={handleMainPointerMove}
        onpointerleave={handleMainPointerLeave}
        onpointerdown={handleMainPointerDown}
      >
        {#if viewMode === "grid"}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="collection-scroll"
            bind:this={collectionScrollEl}
            onclick={handleCollectionClick}
            onscroll={handleCollectionScroll}
          >
            {#if displayedItems.length === 0}
              <div class="empty-filter">{t("iv.noFilterMatch")}</div>
            {:else}
              <div
                class="image-grid"
                style:--grid-min="{gridMinWidth}px"
              >
                {#each displayedItems as item, idx (item.id)}
                  <div
                    class="grid-card"
                    class:active={idx === currentIndex}
                    data-col-idx={idx}
                    role="button"
                    tabindex="0"
                    onclick={() => {
                      if (!isFullscreen && !colorPickerActive) openItemFromCollection(idx);
                    }}
                    ondblclick={() => {
                      if (isFullscreen && !colorPickerActive) openItemFromCollection(idx);
                    }}
                    onkeydown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openItemFromCollection(idx);
                      }
                    }}
                  >
                    <div class="grid-thumb">
                      <LazyThumb {item} {sourceManager} mode="cover" maxEdge={400} />
                      <button
                        type="button"
                        class="card-info-btn"
                        title={t("iv.meta.title")}
                        onclick={(e) => {
                          e.stopPropagation();
                          currentIndex = idx;
                          metadataOpen = true;
                        }}
                      >
                        <Icon name="info" size={13} />
                      </button>
                      <span class="card-index mono">{idx + 1}</span>
                    </div>
                    {#if settings.showFileNames}
                      <div class="grid-caption" title={item.relPath}>
                        <span class="cap-name">{item.name}</span>
                        {#if item.size > 0}
                          <span class="cap-size">{formatByteSize(item.size)}</span>
                        {/if}
                      </div>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {:else if viewMode === "waterfall"}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="collection-scroll"
            bind:this={collectionScrollEl}
            onclick={handleCollectionClick}
            onscroll={handleCollectionScroll}
          >
            {#if displayedItems.length === 0}
              <div class="empty-filter">{t("iv.noFilterMatch")}</div>
            {:else}
              <div
                class="waterfall-columns"
                class:auto-cols={settings.waterfallCols === 0}
                class:single-col={settings.waterfallCols === 1}
                style:--wf-cols={settings.waterfallCols > 1 ? settings.waterfallCols : undefined}
              >
                {#each displayedItems as item, idx (item.id)}
                  <div
                    class="wf-card"
                    class:active={idx === currentIndex}
                    data-col-idx={idx}
                    role="button"
                    tabindex="0"
                    onclick={() => {
                      if (!isFullscreen && !colorPickerActive) openItemFromCollection(idx);
                    }}
                    ondblclick={() => {
                      if (isFullscreen && !colorPickerActive) openItemFromCollection(idx);
                    }}
                    onkeydown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openItemFromCollection(idx);
                      }
                    }}
                  >
                    <div class="wf-thumb">
                      <LazyThumb
                        {item}
                        {sourceManager}
                        mode="natural"
                        maxEdge={settings.waterfallCols === 1 ? 1400 : 560}
                      />
                      <button
                        type="button"
                        class="card-info-btn"
                        title={t("iv.meta.title")}
                        onclick={(e) => {
                          e.stopPropagation();
                          currentIndex = idx;
                          metadataOpen = true;
                        }}
                      >
                        <Icon name="info" size={13} />
                      </button>
                    </div>
                    {#if settings.showFileNames}
                      <div class="grid-caption" title={item.relPath}>
                        <span class="cap-name">{item.name}</span>
                        <span class="cap-size mono">#{idx + 1}</span>
                      </div>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {:else}
          <ImageStage
            bind:this={stageRef}
            items={displayedItems}
            {currentIndex}
            mode={viewMode === "manga" ? "manga" : "slideshow"}
            {sourceManager}
            mangaDirection={settings.mangaDirection}
            mangaLayout={settings.mangaLayout}
            mangaCoverOffset={settings.mangaCoverOffset}
            slideshowIntervalSec={settings.slideshowIntervalSec}
            slideshowLoop={settings.slideshowLoop}
            onIndexChange={(idx) => (currentIndex = idx)}
            onMangaDirectionChange={(d: MangaDirection) => (settings.mangaDirection = d)}
            onMangaLayoutChange={(l: MangaLayout) => (settings.mangaLayout = l)}
            onMangaCoverOffsetChange={(o: boolean) => (settings.mangaCoverOffset = o)}
            onSlideshowIntervalChange={(sec: number) => (settings.slideshowIntervalSec = sec)}
            onSlideshowLoopChange={(lp: boolean) => (settings.slideshowLoop = lp)}
            onDownloadCurrent={handleDownloadCurrent}
            onToggleMetadata={() => (metadataOpen = !metadataOpen)}
            {metadataOpen}
            {colorPickerActive}
            onBackToGrid={returnModeAfterStage ? handleBackToCollection : undefined}
            {isFullscreen}
            {fullscreenControlsVisible}
            onToggleFullscreenControls={() =>
              (fullscreenControlsVisible = !fullscreenControlsVisible)}
          />
        {/if}

        <!-- Footer status strip for Grid / Waterfall -->
        {#if viewMode === "grid" || viewMode === "waterfall"}
          <div class="iv-statusbar">
            <span class="status-name" title={currentSession?.name}>
              {currentSession?.name ?? ""}
            </span>
            <span class="mono">
              {displayedItems.length}
              {#if displayedItems.length !== rawItems.length}
                / {rawItems.length}
              {/if}
              {t("iv.imagesUnit")}
            </span>
            <span class="status-hint hide-md">{t("iv.shortcutsHint")}</span>
          </div>
        {/if}

        <ColorPickerOverlay
          active={colorPickerActive}
          {hoverSample}
          pointerPos={pickerPointerPos}
          {pickedColor}
          history={pickedHistory}
          {autoCopiedHex}
          onSelectHistory={(c) => (pickedColor = c)}
          onClearHistory={() => (pickedHistory = [])}
          onToggleActive={toggleColorPicker}
          onClose={closeColorPicker}
        />
      </div>

      {#if metadataOpen && (!isFullscreen || fullscreenControlsVisible)}
        <div class="meta-drawer-wrap" class:fs-overlay={isFullscreen}>
          <MetadataDrawer
            metadata={currentMetadata}
            loading={metadataLoading}
            onclose={() => (metadataOpen = false)}
          />
        </div>
      {/if}
    {/if}
  </div>

  <!-- Drag & Drop Overlay -->
  {#if isDragOver}
    <div class="drop-overlay">
      <div class="drop-overlay-box">
        <Icon name="upload" size={36} />
        <p>{t("iv.dropOverlayText")}</p>
      </div>
    </div>
  {/if}

  <!-- Archive Password Modal -->
  {#if pendingArchiveFile}
    <div class="modal-backdrop">
      <form class="modal-card" onsubmit={submitArchivePassword}>
        <div class="modal-head">
          <Icon name="lock" size={18} />
          <h3>{t("iv.archive.passwordTitle")}</h3>
        </div>
        <p class="modal-desc">
          {t("iv.archive.passwordDesc", { name: pendingArchiveFile.name })}
        </p>
        <input
          type="password"
          class="modal-input"
          bind:value={archivePasswordInput}
          placeholder={t("iv.archive.passwordPlaceholder")}
        />
        {#if archivePasswordError}
          <p class="modal-error">{archivePasswordError}</p>
        {/if}
        <div class="modal-actions">
          <button type="button" class="btn btn-sm btn-ghost" onclick={cancelArchivePassword}>
            {t("common.cancel")}
          </button>
          <button type="submit" class="btn btn-sm btn-primary">
            {t("iv.archive.unlock")}
          </button>
        </div>
      </form>
    </div>
  {/if}
</div>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }

  .iv-root {
    display: flex;
    flex-direction: column;
    height: calc(100vh - 130px);
    min-height: 520px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
    position: relative;
  }

  .iv-root.fullscreen {
    height: 100vh;
    border-radius: 0;
    border: none;
  }

  .iv-root.fullscreen .iv-toolbar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 35;
    background: color-mix(in srgb, var(--bg-elevated) 86%, transparent);
    backdrop-filter: blur(10px);
    transition: opacity 0.2s ease, transform 0.2s ease;
  }

  .iv-root.fullscreen .iv-statusbar {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    z-index: 35;
    background: color-mix(in srgb, var(--bg-elevated) 86%, transparent);
    backdrop-filter: blur(10px);
    transition: opacity 0.2s ease, transform 0.2s ease;
  }

  .iv-root.fullscreen.fs-hide-chrome .iv-toolbar {
    opacity: 0;
    pointer-events: none;
    transform: translateY(-100%);
  }

  .iv-root.fullscreen.fs-hide-chrome .iv-statusbar {
    opacity: 0;
    pointer-events: none;
    transform: translateY(100%);
  }

  .iv-root.fullscreen.fs-hide-chrome .grid-caption,
  .iv-root.fullscreen.fs-hide-chrome .card-info-btn,
  .iv-root.fullscreen.fs-hide-chrome .card-index {
    display: none;
  }

  .iv-root.fullscreen.fs-hide-chrome .grid-card,
  .iv-root.fullscreen.fs-hide-chrome .wf-card {
    border-color: transparent;
  }

  .iv-root.fullscreen .collection-scroll {
    padding: 8px;
  }

  .meta-drawer-wrap {
    display: flex;
    height: 100%;
    flex-shrink: 0;
  }

  .meta-drawer-wrap.fs-overlay {
    position: absolute;
    top: 48px;
    right: 0;
    bottom: 0;
    height: auto;
    z-index: 36;
    box-shadow: var(--shadow-lg);
  }

  .iv-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
    flex-shrink: 0;
  }

  .tb-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .tb-divider {
    width: 1px;
    height: 22px;
    background: var(--border);
  }

  .tb-spacer {
    flex: 1;
    min-width: 8px;
  }

  .mode-switch {
    display: inline-flex;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 2px;
    gap: 2px;
  }

  .mode-switch button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    font-size: 12.5px;
    font-weight: 500;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: var(--text-secondary);
  }

  .mode-switch button:hover {
    color: var(--text);
  }

  .mode-switch button.active {
    background: var(--bg-elevated);
    color: var(--primary);
    box-shadow: var(--shadow-sm);
  }

  .search-mini {
    display: flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .search-mini input {
    border: none;
    background: transparent;
    outline: none;
    font-size: 12px;
    width: 120px;
    color: var(--text);
  }

  .clear-x {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 0;
    display: inline-flex;
  }

  .tb-select {
    height: 28px;
    padding: 0 8px;
    font-size: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    color: var(--text);
  }

  .density-switch {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }

  .density-switch button {
    border: none;
    background: var(--bg-subtle);
    color: var(--text-secondary);
    padding: 4px 7px;
    font-size: 11px;
    font-weight: 600;
  }

  .density-switch button.active {
    background: var(--primary);
    color: var(--primary-text);
  }

  .iv-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    font-size: 13px;
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .iv-banner.info {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .iv-banner.error {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .iv-banner.warn {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .iv-banner span {
    flex: 1;
  }

  .iv-workspace {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .iv-main {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
  }

  .iv-main.picking-color,
  .iv-main.picking-color :global(.grid-card),
  .iv-main.picking-color :global(.wf-card) {
    cursor: crosshair;
  }

  /* Empty / Welcome State */
  .iv-empty-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 28px 20px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 28px;
  }

  .drop-hero {
    width: min(680px, 100%);
    padding: 36px 24px;
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-lg);
    background: var(--bg);
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .drop-icon {
    width: 68px;
    height: 68px;
    border-radius: 18px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .drop-hero h2 {
    margin: 4px 0 0;
    font-size: 18px;
  }

  .drop-desc {
    margin: 0;
    font-size: 13px;
    color: var(--text-secondary);
    max-width: 520px;
  }

  .hero-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-top: 6px;
  }

  .feature-pills {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin-top: 8px;
  }

  .pill {
    font-size: 11.5px;
    padding: 3px 9px;
    border-radius: 999px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-secondary);
  }

  /* Recent Sessions */
  .recent-section {
    width: min(920px, 100%);
  }

  .recent-head h3 {
    margin: 0 0 12px;
    font-size: 14px;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .recent-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 12px;
  }

  .recent-card {
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .recent-top {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .recent-kind {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-weight: 500;
    color: var(--text-secondary);
  }

  .storage-tag {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 4px;
  }

  .storage-tag.fsa {
    background: var(--success-soft);
    color: var(--success);
  }

  .storage-tag.opfs {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .recent-time {
    margin-left: auto;
  }

  .recent-name {
    font-weight: 600;
    font-size: 13.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .recent-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .progress-track {
    height: 4px;
    border-radius: 999px;
    background: var(--bg-hover);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
  }

  .recent-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 2px;
  }

  /* Grid & Waterfall Collections */
  .collection-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 14px;
    background: var(--bg);
  }

  .empty-filter {
    text-align: center;
    padding: 40px 16px;
    color: var(--text-muted);
  }

  .image-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--grid-min, 185px), 1fr));
    gap: 12px;
  }

  .grid-card {
    border-radius: var(--radius-md);
    border: 2px solid var(--border);
    background: var(--bg-elevated);
    overflow: hidden;
    cursor: pointer;
    transition: border-color 0.15s, transform 0.15s, box-shadow 0.15s;
    display: flex;
    flex-direction: column;
  }

  .grid-card:hover {
    border-color: var(--primary);
    transform: translateY(-2px);
    box-shadow: var(--shadow-md);
  }

  .grid-card.active {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  .grid-thumb {
    aspect-ratio: 4 / 3;
    position: relative;
    overflow: hidden;
  }

  .card-info-btn {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 26px;
    height: 26px;
    border-radius: 6px;
    border: none;
    background: rgba(15, 23, 42, 0.62);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    transition: opacity 0.15s;
  }

  .grid-card:hover .card-info-btn,
  .wf-card:hover .card-info-btn,
  .card-info-btn:focus-visible {
    opacity: 1;
  }

  .card-index {
    position: absolute;
    bottom: 6px;
    left: 6px;
    padding: 1px 6px;
    border-radius: 4px;
    background: rgba(15, 23, 42, 0.62);
    color: #fff;
    font-size: 11px;
  }

  .grid-caption {
    padding: 6px 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 12px;
    border-top: 1px solid var(--border);
  }

  .cap-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text);
  }

  .cap-size {
    color: var(--text-muted);
    font-size: 11px;
    flex-shrink: 0;
  }

  /* Waterfall Masonry */
  .waterfall-columns {
    column-count: var(--wf-cols, 4);
    column-gap: 12px;
  }

  .waterfall-columns.auto-cols {
    column-width: 230px;
    column-count: auto;
  }

  .waterfall-columns.single-col {
    column-count: unset;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .waterfall-columns.single-col .wf-card {
    width: min(960px, 100%);
    margin-bottom: 0;
  }

  .iv-root.fullscreen .waterfall-columns.single-col .wf-card {
    width: min(1160px, 100%);
  }

  .wf-card {
    break-inside: avoid;
    margin-bottom: 12px;
    border-radius: var(--radius-md);
    border: 2px solid var(--border);
    background: var(--bg-elevated);
    overflow: hidden;
    cursor: pointer;
    transition: border-color 0.15s, box-shadow 0.15s;
  }

  .wf-card:hover {
    border-color: var(--primary);
    box-shadow: var(--shadow-md);
  }

  .wf-card.active {
    border-color: var(--primary);
  }

  .wf-thumb {
    position: relative;
  }

  .iv-statusbar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 12px;
    font-size: 12px;
    color: var(--text-secondary);
    background: var(--bg-elevated);
    border-top: 1px solid var(--border);
    flex-shrink: 0;
  }

  .status-name {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 260px;
  }

  .status-hint {
    margin-left: auto;
    color: var(--text-muted);
    font-size: 11.5px;
  }

  /* Drop Overlay */
  .drop-overlay {
    position: absolute;
    inset: 0;
    z-index: 40;
    background: color-mix(in srgb, var(--primary) 16%, rgba(15, 23, 42, 0.55));
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .drop-overlay-box {
    padding: 28px 40px;
    border-radius: var(--radius-lg);
    background: var(--bg-elevated);
    border: 2px dashed var(--primary);
    color: var(--primary);
    text-align: center;
    box-shadow: var(--shadow-lg);
  }

  .drop-overlay-box p {
    margin: 10px 0 0;
    font-weight: 600;
  }

  /* Password Modal */
  .modal-backdrop {
    position: absolute;
    inset: 0;
    z-index: 50;
    background: rgba(15, 23, 42, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .modal-card {
    width: min(380px, 100%);
    padding: 18px;
    border-radius: var(--radius-lg);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .modal-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .modal-head h3 {
    margin: 0;
    font-size: 15px;
  }

  .modal-desc {
    margin: 0;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .modal-input {
    width: 100%;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text);
  }

  .modal-error {
    margin: 0;
    font-size: 12px;
    color: var(--danger);
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .mono {
    font-family: var(--font-mono);
  }

  @media (max-width: 820px) {
    .hide-md {
      display: none;
    }
    .iv-root {
      height: calc(100vh - 110px);
    }
  }
</style>
