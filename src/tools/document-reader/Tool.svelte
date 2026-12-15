<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { formatRelativeTime } from "../../lib/utils/clipboard";
  import EpubViewer from "./EpubViewer.svelte";
  import PdfViewer from "./PdfViewer.svelte";
  import ReflowViewer from "./ReflowViewer.svelte";
  import {
    detectFormat,
    parseDocxDocument,
    parseMarkdownDocument,
    parseTxtDocument,
    stripExtension,
  } from "./doc-parsers";
  import {
    deleteBookRecord,
    findExistingHandleRecord,
    generateBookId,
    getBookRecord,
    listBookRecords,
    loadReaderSettings,
    openFileWithPicker,
    readFileFromHandle,
    readFileFromOpfs,
    saveBookRecord,
    saveFileToOpfs,
    saveReaderSettings,
    supportsFileSystemAccess,
    supportsOpfs,
    updateBookBookmarks,
    updateBookProgress,
  } from "./reader-storage";
  import {
    DEFAULT_READER_SETTINGS,
    READER_THEMES,
    type Bookmark,
    type DocumentFormat,
    type FontFamilyId,
    type PageTurnAnimation,
    type ReaderBookRecord,
    type ReaderSettings,
    type ReaderThemeId,
    type ReadingProgress,
    type SearchResultItem,
    type StorageMode,
    type TocItem,
  } from "./types";

  const TOOL_ID = "document-reader";
  const READER_HISTORY_KEY = "documentReaderMode";
  const THEME_ORDER: ReaderThemeId[] = ["light", "sepia", "green", "dark", "oled"];
  const FONT_ORDER: FontFamilyId[] = ["serif", "sans", "kai", "mono"];
  const ANIM_ORDER: PageTurnAnimation[] = ["slide", "fade", "none"];

  const hasFsa = supportsFileSystemAccess();
  const hasOpfs = supportsOpfs();

  let fileInputEl: HTMLInputElement | undefined = $state();
  let epubViewerRef: EpubViewer | undefined = $state();
  let pdfViewerRef: PdfViewer | undefined = $state();
  let reflowViewerRef: ReflowViewer | undefined = $state();

  // Bookshelf & persistence
  let savedBooks = $state<ReaderBookRecord[]>([]);
  let loadingShelf = $state(true);
  let pendingPermissionRecord = $state<ReaderBookRecord | null>(null);

  // Active reading session
  let activeBookId = $state<string | null>(null);
  let activeFormat = $state<DocumentFormat | null>(null);
  let activeFileName = $state("");
  let activeTitle = $state("");
  let activeAuthor = $state("");
  let activeFileSize = $state(0);
  let activeStorageMode = $state<StorageMode>("memory");
  let activeBuffer = $state<ArrayBuffer | null>(null);
  let activeHtml = $state("");
  let activeToc = $state<TocItem[]>([]);
  let activeBookmarks = $state<Bookmark[]>([]);
  let activeProgress = $state<ReadingProgress>({
    percentage: 0,
    label: "0%",
    updatedAt: Date.now(),
  });
  let initialProgress = $state<ReadingProgress | null>(null);
  let sessionSeq = $state(0);

  // UI state
  let settings = $state<ReaderSettings>(loadReaderSettings());
  let loadingBook = $state(false);
  let savingOpfs = $state(false);
  let isDragging = $state(false);
  let hudVisible = $state(true);
  let isBrowserFullscreen = $state(false);
  let activeDrawer = $state<"none" | "toc" | "bookmarks" | "settings" | "search">("none");
  let settingsTab = $state<"appearance" | "layout">("appearance");
  let shelfSettingsOpen = $state(false);
  let errorMsg = $state("");
  let toastMsg = $state("");
  let clockText = $state("");
  let scrubValue = $state(0);
  let isScrubbing = $state(false);

  // Full-text search state
  let searchInputEl: HTMLInputElement | undefined = $state();
  let searchQuery = $state("");
  let lastSearchedQuery = $state("");
  let searchResults = $state<SearchResultItem[]>([]);
  let searching = $state(false);
  let activeSearchIdx = $state(-1);
  let searchAbort: AbortController | null = null;

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let progressSaveTimer: ReturnType<typeof setTimeout> | null = null;
  let clockTimer: ReturnType<typeof setInterval> | null = null;
  let lastLightTheme: ReaderThemeId = "sepia";

  let palette = $derived(READER_THEMES[settings.theme]);
  let isReading = $derived(activeFormat !== null && (activeBuffer !== null || activeHtml !== ""));
  let dimmerOpacity = $derived(Math.max(0, Math.min(0.72, ((100 - settings.brightness) / 100) * 0.72)));

  function updateClock() {
    const now = new Date();
    clockText = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }

  function showToast(msg: string) {
    toastMsg = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMsg = "";
    }, 2600);
  }

  function updateSettings(patch: Partial<ReaderSettings>) {
    settings = { ...settings, ...patch };
    if (patch.theme && patch.theme !== "dark" && patch.theme !== "oled") {
      lastLightTheme = patch.theme;
    }
    saveReaderSettings(settings);
  }

  function toggleNightMode() {
    if (settings.theme === "dark" || settings.theme === "oled") {
      updateSettings({ theme: lastLightTheme });
    } else {
      lastLightTheme = settings.theme;
      updateSettings({ theme: "dark" });
    }
  }

  function toggleFlow() {
    const next = settings.flow === "paginated" ? "scroll" : "paginated";
    updateSettings({ flow: next });
    showToast(next === "paginated" ? t("reader.flowPaginated") : t("reader.flowScroll"));
  }

  async function refreshShelf() {
    savedBooks = await listBookRecords();
  }

  async function syncBookToHistory(record: ReaderBookRecord) {
    const pctText = `${Math.round(record.progress.percentage)}%`;
    const storageTag = record.storageMode === "fsa" ? t("reader.badgeFsa") : t("reader.badgeOpfs");
    await historyStore.upsert({
      id: record.id,
      toolId: TOOL_ID,
      timestamp: record.lastReadAt,
      summary: record.title || record.fileName,
      inputPreview: `${record.format.toUpperCase()} · ${formatByteSize(record.fileSize)} · ${storageTag}`,
      outputPreview: record.progress.chapterTitle
        ? `${pctText} · ${record.progress.chapterTitle}`
        : `${pctText} · ${record.progress.label}`,
      params: { bookId: record.id },
    });
  }

  function scheduleSaveProgress(progress: ReadingProgress) {
    if (activeStorageMode === "memory" || !activeBookId) return;
    const bookId = activeBookId;
    const title = activeTitle;
    const author = activeAuthor;
    if (progressSaveTimer) clearTimeout(progressSaveTimer);
    progressSaveTimer = setTimeout(async () => {
      progressSaveTimer = null;
      const updated = await updateBookProgress(bookId, progress, {
        title: title || undefined,
        author: author || undefined,
      });
      if (updated) {
        await syncBookToHistory(updated);
      }
    }, 650);
  }

  async function flushPendingProgress() {
    if (progressSaveTimer) {
      clearTimeout(progressSaveTimer);
      progressSaveTimer = null;
    }
    if (activeStorageMode === "memory" || !activeBookId) return;
    const updated = await updateBookProgress(activeBookId, activeProgress, {
      title: activeTitle || undefined,
      author: activeAuthor || undefined,
    });
    if (updated) {
      await syncBookToHistory(updated);
    }
  }

  function isReaderHistoryState(state: unknown): boolean {
    return Boolean(
      state &&
        typeof state === "object" &&
        (state as Record<string, unknown>)[READER_HISTORY_KEY] === true,
    );
  }

  function syncReaderHistoryOnOpen(
    bookId: string | null,
    storageMode: StorageMode,
    fromHistory = false,
  ) {
    if (typeof window === "undefined") return;
    const query = bookId && storageMode !== "memory" ? { bookId } : {};
    const readerState = { [READER_HISTORY_KEY]: true };

    if (fromHistory || isReaderHistoryState(window.history.state)) {
      router.replaceQuery(query, readerState);
      return;
    }

    if (window.location.search) {
      router.replaceQuery({}, null);
    }

    router.pushQuery(query, readerState);
  }

  async function loadFileIntoReader(
    file: File,
    options: {
      bookId: string | null;
      storageMode: StorageMode;
      existingProgress?: ReadingProgress;
      existingBookmarks?: Bookmark[];
      existingTitle?: string;
      existingAuthor?: string;
      fromHistory?: boolean;
    },
  ) {
    const format = detectFormat(file.name);
    if (!format) {
      errorMsg = t("reader.unsupportedFormat");
      return;
    }

    errorMsg = "";
    pendingPermissionRecord = null;
    loadingBook = true;
    activeDrawer = "none";
    resetSearchState();

    try {
      const buffer = await file.arrayBuffer();
      let html = "";
      let toc: TocItem[] = [];
      let title = options.existingTitle || stripExtension(file.name);
      const author = options.existingAuthor || "";

      if (format === "txt") {
        const parsed = parseTxtDocument(buffer, file.name);
        html = parsed.html;
        toc = parsed.toc;
        title = options.existingTitle || parsed.title;
      } else if (format === "docx") {
        const parsed = await parseDocxDocument(buffer, file.name);
        html = parsed.html;
        toc = parsed.toc;
        title = options.existingTitle || parsed.title;
      } else if (format === "md") {
        const parsed = parseMarkdownDocument(buffer, file.name);
        html = parsed.html;
        toc = parsed.toc;
        title = options.existingTitle || parsed.title;
      }

      const initProg: ReadingProgress = options.existingProgress ?? {
        percentage: 0,
        label: "0%",
        updatedAt: Date.now(),
      };

      activeBookId = options.bookId;
      activeFormat = format;
      activeFileName = file.name;
      activeTitle = title;
      activeAuthor = author;
      activeFileSize = file.size || buffer.byteLength;
      activeStorageMode = options.storageMode;
      activeBuffer = buffer;
      activeHtml = html;
      activeToc = toc;
      activeBookmarks = options.existingBookmarks ? [...options.existingBookmarks] : [];
      activeProgress = initProg;
      initialProgress = initProg;
      scrubValue = initProg.percentage;
      hudVisible = true;
      sessionSeq += 1;

      syncReaderHistoryOnOpen(options.bookId, options.storageMode, options.fromHistory);
    } catch (err) {
      errorMsg = t("reader.openFailed", {
        error: err instanceof Error ? err.message : String(err),
      });
      loadingBook = false;
    }
  }

  async function handleOpenWithFsa() {
    errorMsg = "";
    try {
      const picked = await openFileWithPicker();
      if (!picked) return;
      await openFromFsaHandle(picked.file, picked.handle);
    } catch (err) {
      errorMsg = t("reader.openFailed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function openFromFsaHandle(file: File, handle: FileSystemFileHandle) {
    const format = detectFormat(file.name);
    if (!format) {
      errorMsg = t("reader.unsupportedFormat");
      return;
    }

    const existing = await findExistingHandleRecord(handle);
    const now = Date.now();
    let record: ReaderBookRecord;

    if (existing) {
      record = {
        ...existing,
        fileName: file.name,
        fileSize: file.size,
        fileHandle: handle,
        lastReadAt: now,
      };
    } else {
      record = {
        id: generateBookId(),
        fileName: file.name,
        title: stripExtension(file.name),
        format,
        fileSize: file.size,
        storageMode: "fsa",
        fileHandle: handle,
        progress: {
          percentage: 0,
          label: "0%",
          updatedAt: now,
        },
        bookmarks: [],
        addedAt: now,
        lastReadAt: now,
      };
    }

    await saveBookRecord(record);
    await syncBookToHistory(record);
    await refreshShelf();

    await loadFileIntoReader(file, {
      bookId: record.id,
      storageMode: "fsa",
      existingProgress: record.progress,
      existingBookmarks: record.bookmarks,
      existingTitle: record.title,
      existingAuthor: record.author,
    });
  }

  async function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    await loadFileIntoReader(file, {
      bookId: null,
      storageMode: "memory",
    });
  }

  function triggerOpenFile() {
    if (hasFsa) {
      void handleOpenWithFsa();
    } else {
      fileInputEl?.click();
    }
  }

  async function handleSaveToOpfs() {
    if (!activeBuffer || !activeFormat || activeStorageMode !== "memory" || savingOpfs) return;
    if (!hasOpfs) {
      showToast(t("reader.opfsUnsupported"));
      return;
    }

    savingOpfs = true;
    errorMsg = "";
    try {
      const bookId = generateBookId();
      const opfsFileName = await saveFileToOpfs(bookId, activeBuffer);
      const now = Date.now();
      const record: ReaderBookRecord = {
        id: bookId,
        fileName: activeFileName,
        title: activeTitle || stripExtension(activeFileName),
        author: activeAuthor || undefined,
        format: activeFormat,
        fileSize: activeFileSize,
        storageMode: "opfs",
        opfsFileName,
        progress: { ...activeProgress, updatedAt: now },
        bookmarks: [...activeBookmarks],
        addedAt: now,
        lastReadAt: now,
      };

      await saveBookRecord(record);
      await syncBookToHistory(record);
      await refreshShelf();

      activeBookId = bookId;
      activeStorageMode = "opfs";
      router.replaceQuery({ bookId });
      showToast(t("reader.savedToOpfs"));
    } catch (err) {
      errorMsg = t("reader.saveOpfsFailed", {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      savingOpfs = false;
    }
  }

  async function openSavedBook(
    record: ReaderBookRecord,
    requestPermission: boolean,
    fromHistory = false,
  ) {
    errorMsg = "";
    pendingPermissionRecord = null;

    if (record.storageMode === "opfs") {
      if (!record.opfsFileName) {
        errorMsg = t("reader.fileMissing");
        return;
      }
      const file = await readFileFromOpfs(record.opfsFileName, record.fileName);
      if (!file) {
        errorMsg = t("reader.fileMissing");
        return;
      }
      await loadFileIntoReader(file, {
        bookId: record.id,
        storageMode: "opfs",
        existingProgress: record.progress,
        existingBookmarks: record.bookmarks,
        existingTitle: record.title,
        existingAuthor: record.author,
        fromHistory,
      });
      return;
    }

    // File System Access handle
    if (!record.fileHandle) {
      errorMsg = t("reader.fileMissing");
      return;
    }

    try {
      const res = await readFileFromHandle(record.fileHandle, requestPermission);
      if ("needsPermission" in res) {
        pendingPermissionRecord = record;
        return;
      }
      await loadFileIntoReader(res.file, {
        bookId: record.id,
        storageMode: "fsa",
        existingProgress: record.progress,
        existingBookmarks: record.bookmarks,
        existingTitle: record.title,
        existingAuthor: record.author,
        fromHistory,
      });
    } catch (err) {
      errorMsg = t("reader.handleReadFailed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function handleDeleteBook(id: string, e?: MouseEvent) {
    e?.stopPropagation();
    await deleteBookRecord(id);
    await historyStore.remove(id);
    if (pendingPermissionRecord?.id === id) {
      pendingPermissionRecord = null;
    }
    await refreshShelf();
  }

  async function exitReader(fromPopState: boolean) {
    const shouldPopHistory =
      !fromPopState &&
      typeof window !== "undefined" &&
      isReaderHistoryState(window.history.state);
    await flushPendingProgress();
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
    isBrowserFullscreen = false;
    activeBookId = null;
    activeFormat = null;
    activeBuffer = null;
    activeHtml = "";
    activeToc = [];
    activeBookmarks = [];
    activeDrawer = "none";
    resetSearchState();
    loadingBook = false;
    pendingPermissionRecord = null;
    if (shouldPopHistory) {
      window.history.back();
    } else if (!fromPopState) {
      router.replaceQuery({}, null);
    }
    await refreshShelf();
  }

  async function closeReader() {
    await exitReader(false);
  }

  function handlePopState(e: PopStateEvent) {
    if (router.route.view !== "tool" || router.route.toolId !== TOOL_ID) return;

    if (isReading && !isReaderHistoryState(e.state)) {
      void exitReader(true);
      return;
    }

    if (!isReading && isReaderHistoryState(e.state)) {
      const bookId = router.getQueryParams().get("bookId");
      if (bookId) {
        void getBookRecord(bookId).then((rec) => {
          if (rec && !isReading && isReaderHistoryState(window.history.state)) {
            void openSavedBook(rec, false, true);
          }
        });
      }
    }
  }

  function handleProgress(progress: ReadingProgress) {
    activeProgress = progress;
    if (!isScrubbing) {
      scrubValue = progress.percentage;
    }
    scheduleSaveProgress(progress);
  }

  function handleMetaLoaded(meta: { title?: string; author?: string }) {
    if (meta.title) activeTitle = meta.title;
    if (meta.author) activeAuthor = meta.author;
  }

  function handleViewerReady() {
    loadingBook = false;
  }

  function handleViewerError(msg: string) {
    loadingBook = false;
    errorMsg = t("reader.openFailed", { error: msg });
  }

  function handleToggleHud() {
    if (activeDrawer !== "none") {
      activeDrawer = "none";
      return;
    }
    hudVisible = !hudVisible;
  }

  function prevPage() {
    if (activeFormat === "epub") {
      void epubViewerRef?.prevPage();
    } else if (activeFormat === "pdf") {
      void pdfViewerRef?.prevPage();
    } else {
      reflowViewerRef?.prevPage();
    }
  }

  function nextPage() {
    if (activeFormat === "epub") {
      void epubViewerRef?.nextPage();
    } else if (activeFormat === "pdf") {
      void pdfViewerRef?.nextPage();
    } else {
      reflowViewerRef?.nextPage();
    }
  }

  function jumpToPercentage(pct: number) {
    if (activeFormat === "epub") {
      void epubViewerRef?.goToPercentage(pct);
    } else if (activeFormat === "pdf") {
      void pdfViewerRef?.goToPercentage(pct);
    } else {
      reflowViewerRef?.goToPercentage(pct);
    }
  }

  function jumpToTocItem(item: TocItem) {
    if (activeFormat === "epub" && item.href) {
      void epubViewerRef?.goToHref(item.href);
    } else if (activeFormat === "pdf" && item.pdfPage) {
      void pdfViewerRef?.goToPage(item.pdfPage);
    } else if (item.anchorId) {
      reflowViewerRef?.goToAnchor(item.anchorId);
    }
    activeDrawer = "none";
    hudVisible = false;
  }

  async function addBookmark() {
    const bm: Bookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: activeProgress.chapterTitle
        ? `${activeProgress.chapterTitle} (${activeProgress.percentage.toFixed(1)}%)`
        : `${activeProgress.label} (${activeProgress.percentage.toFixed(1)}%)`,
      percentage: activeProgress.percentage,
      epubCfi: activeProgress.epubCfi,
      pdfPage: activeProgress.pdfPage,
      scrollRatio: activeProgress.scrollRatio,
      pageIndex: activeProgress.pageIndex,
      createdAt: Date.now(),
    };
    activeBookmarks = [bm, ...activeBookmarks];
    if (activeBookId && activeStorageMode !== "memory") {
      await updateBookBookmarks(activeBookId, activeBookmarks);
    }
    showToast(t("reader.bookmarkAdded"));
  }

  async function removeBookmark(id: string) {
    activeBookmarks = activeBookmarks.filter((b) => b.id !== id);
    if (activeBookId && activeStorageMode !== "memory") {
      await updateBookBookmarks(activeBookId, activeBookmarks);
    }
  }

  function jumpToBookmark(bm: Bookmark) {
    if (activeFormat === "epub" && bm.epubCfi) {
      void epubViewerRef?.goToCfi(bm.epubCfi);
    } else if (activeFormat === "pdf" && bm.pdfPage) {
      void pdfViewerRef?.goToPage(bm.pdfPage);
    } else if (bm.scrollRatio !== undefined) {
      reflowViewerRef?.goToScrollRatio(bm.scrollRatio);
    } else {
      jumpToPercentage(bm.percentage);
    }
    activeDrawer = "none";
    hudVisible = false;
  }

  async function toggleBrowserFullscreen() {
    if (!document.fullscreenElement) {
      hudVisible = false;
      try {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Ignore fullscreen rejection
      }
    } else {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
  }

  function handleFullscreenChange() {
    isBrowserFullscreen = Boolean(document.fullscreenElement);
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragging = false;
    const dt = e.dataTransfer;
    if (!dt) return;

    // On Chrome, try getting a real FileSystemFileHandle from drag-and-drop
    const firstItem = dt.items?.[0] as
      | (DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> })
      | undefined;

    if (hasFsa && firstItem && typeof firstItem.getAsFileSystemHandle === "function") {
      try {
        const handle = await firstItem.getAsFileSystemHandle();
        if (handle && handle.kind === "file") {
          const fileHandle = handle as FileSystemFileHandle;
          const file = await fileHandle.getFile();
          await openFromFsaHandle(file, fileHandle);
          return;
        }
      } catch {
        // Fall back to regular file drop
      }
    }

    const file = dt.files?.[0];
    if (file) {
      await loadFileIntoReader(file, {
        bookId: null,
        storageMode: "memory",
      });
    }
  }

  function resetSearchState() {
    searchAbort?.abort();
    searchAbort = null;
    epubViewerRef?.clearSearch();
    reflowViewerRef?.clearSearch();
    searchQuery = "";
    lastSearchedQuery = "";
    searchResults = [];
    searching = false;
    activeSearchIdx = -1;
  }

  async function openSearchDrawer() {
    activeDrawer = activeDrawer === "search" ? "none" : "search";
    if (activeDrawer === "search") {
      await tick();
      searchInputEl?.focus();
      searchInputEl?.select();
    }
  }

  async function runSearch() {
    const q = searchQuery.trim();
    searchAbort?.abort();
    searchAbort = null;

    if (!q) {
      resetSearchState();
      return;
    }

    const ctrl = new AbortController();
    searchAbort = ctrl;
    searching = true;
    lastSearchedQuery = q;
    activeSearchIdx = -1;

    try {
      let results: SearchResultItem[] = [];
      if (activeFormat === "epub") {
        results = (await epubViewerRef?.search(q, ctrl.signal)) || [];
      } else if (activeFormat === "pdf") {
        results = (await pdfViewerRef?.search(q, ctrl.signal)) || [];
      } else {
        results = reflowViewerRef?.search(q) || [];
      }
      if (ctrl.signal.aborted) return;
      searchResults = results;
    } finally {
      if (searchAbort === ctrl) {
        searching = false;
        searchAbort = null;
      }
    }
  }

  function jumpToSearchResult(idx: number, closeDrawer = true) {
    const item = searchResults[idx];
    if (!item) return;
    activeSearchIdx = idx;

    if (activeFormat === "epub" && item.epubCfi) {
      void epubViewerRef?.goToCfi(item.epubCfi, true);
    } else if (activeFormat === "pdf" && item.pdfPage) {
      void pdfViewerRef?.goToPage(item.pdfPage);
    } else if (item.reflowMatchIndex !== undefined) {
      reflowViewerRef?.goToSearchMatch(item.reflowMatchIndex);
    }

    if (closeDrawer) {
      activeDrawer = "none";
      hudVisible = false;
    }
  }

  function prevSearchResult() {
    if (searchResults.length === 0) return;
    const nextIdx = activeSearchIdx <= 0 ? searchResults.length - 1 : activeSearchIdx - 1;
    jumpToSearchResult(nextIdx, false);
  }

  function nextSearchResult() {
    if (searchResults.length === 0) return;
    const nextIdx = activeSearchIdx < 0 || activeSearchIdx >= searchResults.length - 1 ? 0 : activeSearchIdx + 1;
    jumpToSearchResult(nextIdx, false);
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (!isReading) {
      if (e.key === "Escape" && shelfSettingsOpen) {
        shelfSettingsOpen = false;
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      activeDrawer = "search";
      void tick().then(() => {
        searchInputEl?.focus();
        searchInputEl?.select();
      });
      return;
    }

    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      if (e.key === "Escape" && activeDrawer === "search") {
        activeDrawer = "none";
      }
      return;
    }

    if (e.key === "Escape") {
      if (activeDrawer !== "none") {
        activeDrawer = "none";
      }
      return;
    }

    if (activeDrawer !== "none") return;

    if (e.key === "ArrowLeft" || e.key === "PageUp" || (settings.flow === "paginated" && e.key === "ArrowUp")) {
      e.preventDefault();
      prevPage();
    } else if (
      e.key === "ArrowRight" ||
      e.key === "PageDown" ||
      e.key === " " ||
      (settings.flow === "paginated" && e.key === "ArrowDown")
    ) {
      e.preventDefault();
      nextPage();
    }
  }

  function flattenTocDisplay(items: TocItem[]): Array<{ item: TocItem; depth: number }> {
    const out: Array<{ item: TocItem; depth: number }> = [];
    const walk = (list: TocItem[], depth: number) => {
      for (const item of list) {
        out.push({ item, depth });
        if (item.subitems?.length) {
          walk(item.subitems, Math.min(3, depth + 1));
        }
      }
    };
    walk(items, 0);
    return out;
  }

  let flatTocRows = $derived(flattenTocDisplay(activeToc));

  onMount(async () => {
    updateClock();
    clockTimer = setInterval(updateClock, 30000);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    isBrowserFullscreen = Boolean(document.fullscreenElement);

    await refreshShelf();
    loadingShelf = false;

    if (settings.theme !== "dark" && settings.theme !== "oled") {
      lastLightTheme = settings.theme;
    }
    const bookId = router.getQueryParams().get("bookId");
    if (bookId) {
      const rec = await getBookRecord(bookId);
      if (rec) {
        await openSavedBook(rec, false);
      } else {
        errorMsg = t("reader.recordNotFound");
      }
    }
  });

  onDestroy(() => {
    if (clockTimer) clearInterval(clockTimer);
    if (toastTimer) clearTimeout(toastTimer);
    if (progressSaveTimer) clearTimeout(progressSaveTimer);
    document.removeEventListener("fullscreenchange", handleFullscreenChange);
    void flushPendingProgress();
  });
</script>

<svelte:window onkeydown={handleWindowKeydown} onpopstate={handlePopState} />

<input
  bind:this={fileInputEl}
  type="file"
  accept=".epub,.pdf,.docx,.txt,.md,.markdown"
  class="sr-only"
  onchange={handleFileInputChange}
/>

{#snippet settingsSheetContent(onClose: () => void)}
  <div class="drawer-head">
    <div class="sheet-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={settingsTab === "appearance"}
        class="sheet-tab"
        class:active={settingsTab === "appearance"}
        onclick={() => (settingsTab = "appearance")}
      >
        {t("reader.tabAppearance")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={settingsTab === "layout"}
        class="sheet-tab"
        class:active={settingsTab === "layout"}
        onclick={() => (settingsTab = "layout")}
      >
        {t("reader.tabLayoutAnim")}
      </button>
    </div>
    <button type="button" class="hud-icon-btn" onclick={onClose} aria-label={t("nav.close")}>
      <Icon name="x" size={18} />
    </button>
  </div>
  <div class="sheet-body">
    {#if settingsTab === "appearance"}
      <!-- Theme swatches -->
      <div class="setting-group">
        <span class="setting-label">{t("reader.theme")}</span>
        <div class="theme-swatches">
          {#each THEME_ORDER as tid}
            {@const p = READER_THEMES[tid]}
            <button
              type="button"
              class="theme-swatch"
              class:active={settings.theme === tid}
              style:background={p.bg}
              style:color={p.text}
              style:border-color={settings.theme === tid ? p.accent : p.border}
              onclick={() => updateSettings({ theme: tid })}
            >
              {t(`reader.theme.${tid}`)}
            </button>
          {/each}
        </div>
      </div>

      <!-- Brightness -->
      <div class="setting-group">
        <div class="setting-row-head">
          <span class="setting-label">{t("reader.brightness")}</span>
          <span class="setting-val">{settings.brightness}%</span>
        </div>
        <input
          type="range"
          min="30"
          max="100"
          step="5"
          value={settings.brightness}
          oninput={(e) =>
            updateSettings({ brightness: Number((e.currentTarget as HTMLInputElement).value) })}
        />
      </div>

      {#if activeFormat === "pdf"}
        <!-- PDF Zoom & Fit -->
        <div class="setting-group">
          <span class="setting-label">{t("reader.pdfFit")}</span>
          <div class="seg-group">
            <button
              type="button"
              class="seg-btn"
              class:active={settings.pdfFit === "fit-width"}
              onclick={() => updateSettings({ pdfFit: "fit-width" })}
            >
              {t("reader.pdfFitWidth")}
            </button>
            <button
              type="button"
              class="seg-btn"
              class:active={settings.pdfFit === "fit-page"}
              onclick={() => updateSettings({ pdfFit: "fit-page" })}
            >
              {t("reader.pdfFitPage")}
            </button>
            <button
              type="button"
              class="seg-btn"
              class:active={settings.pdfFit === "custom"}
              onclick={() => updateSettings({ pdfFit: "custom" })}
            >
              {Math.round(settings.pdfScale * 100)}%
            </button>
          </div>
        </div>

        {#if settings.pdfFit === "custom"}
          <div class="setting-group">
            <div class="setting-row-head">
              <span class="setting-label">{t("reader.pdfZoom")}</span>
              <span class="setting-val">{Math.round(settings.pdfScale * 100)}%</span>
            </div>
            <input
              type="range"
              min="0.5"
              max="3"
              step="0.1"
              value={settings.pdfScale}
              oninput={(e) =>
                updateSettings({ pdfScale: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </div>
        {/if}

        <div class="setting-group inline">
          <span class="setting-label">{t("reader.pdfNightFilter")}</span>
          <label class="switch">
            <input
              type="checkbox"
              checked={settings.pdfNightFilter}
              onchange={(e) =>
                updateSettings({ pdfNightFilter: (e.currentTarget as HTMLInputElement).checked })}
            />
            <span>{settings.pdfNightFilter ? t("reader.on") : t("reader.off")}</span>
          </label>
        </div>
      {:else}
        <!-- Typography for EPUB / DOCX / TXT / MD -->
        <div class="setting-group">
          <div class="setting-row-head">
            <span class="setting-label">{t("reader.fontSize")}</span>
            <span class="setting-val">{settings.fontSize}px</span>
          </div>
          <div class="stepper-row">
            <button
              type="button"
              class="seg-btn"
              onclick={() => updateSettings({ fontSize: Math.max(12, settings.fontSize - 1) })}
            >
              A-
            </button>
            <input
              type="range"
              min="12"
              max="32"
              step="1"
              value={settings.fontSize}
              oninput={(e) =>
                updateSettings({ fontSize: Number((e.currentTarget as HTMLInputElement).value) })}
            />
            <button
              type="button"
              class="seg-btn"
              onclick={() => updateSettings({ fontSize: Math.min(32, settings.fontSize + 1) })}
            >
              A+
            </button>
          </div>
        </div>

        <div class="setting-group">
          <div class="setting-row-head">
            <span class="setting-label">{t("reader.lineHeight")}</span>
            <span class="setting-val">{settings.lineHeight.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min="1.2"
            max="2.4"
            step="0.05"
            value={settings.lineHeight}
            oninput={(e) =>
              updateSettings({ lineHeight: Number((e.currentTarget as HTMLInputElement).value) })}
          />
        </div>

        <div class="setting-group">
          <div class="setting-row-head">
            <span class="setting-label">{t("reader.paragraphSpacing")}</span>
            <span class="setting-val">{settings.paragraphSpacing.toFixed(2)}em</span>
          </div>
          <input
            type="range"
            min="0"
            max="2.5"
            step="0.1"
            value={settings.paragraphSpacing}
            oninput={(e) =>
              updateSettings({ paragraphSpacing: Number((e.currentTarget as HTMLInputElement).value) })}
          />
        </div>

        <div class="setting-group">
          <span class="setting-label">{t("reader.fontFamily")}</span>
          <div class="seg-group">
            {#each FONT_ORDER as fid}
              <button
                type="button"
                class="seg-btn"
                class:active={settings.fontFamily === fid}
                onclick={() => updateSettings({ fontFamily: fid })}
              >
                {t(`reader.font.${fid}`)}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Reading Flow -->
      <div class="setting-group">
        <span class="setting-label">{t("reader.readingMode")}</span>
        <div class="seg-group">
          <button
            type="button"
            class="seg-btn"
            class:active={settings.flow === "paginated"}
            onclick={() => updateSettings({ flow: "paginated" })}
          >
            {t("reader.flowPaginated")}
          </button>
          <button
            type="button"
            class="seg-btn"
            class:active={settings.flow === "scroll"}
            onclick={() => updateSettings({ flow: "scroll" })}
          >
            {t("reader.flowScroll")}
          </button>
        </div>
      </div>
    {:else}
      <!-- Page Turn Animation -->
      <div class="setting-group">
        <span class="setting-label">{t("reader.pageTurnAnim")}</span>
        <div class="seg-group">
          {#each ANIM_ORDER as animId}
            <button
              type="button"
              class="seg-btn"
              class:active={settings.pageTurnAnimation === animId}
              onclick={() => updateSettings({ pageTurnAnimation: animId })}
            >
              {t(`reader.anim.${animId}`)}
            </button>
          {/each}
        </div>
      </div>

      {#if settings.pageTurnAnimation !== "none"}
        <div class="setting-group">
          <div class="setting-row-head">
            <span class="setting-label">{t("reader.animDuration")}</span>
            <span class="setting-val">{settings.pageTurnDuration}ms</span>
          </div>
          <input
            type="range"
            min="60"
            max="600"
            step="20"
            value={settings.pageTurnDuration}
            oninput={(e) =>
              updateSettings({ pageTurnDuration: Number((e.currentTarget as HTMLInputElement).value) })}
          />
        </div>
      {/if}

      <!-- Page Margins (Top / Bottom / Left / Right) -->
      <div class="setting-group">
        <div class="setting-row-head">
          <span class="setting-label">{t("reader.pageMargins")}</span>
          <button
            type="button"
            class="sheet-mini-btn"
            onclick={() =>
              updateSettings({
                marginTop: DEFAULT_READER_SETTINGS.marginTop,
                marginBottom: DEFAULT_READER_SETTINGS.marginBottom,
                marginLeft: DEFAULT_READER_SETTINGS.marginLeft,
                marginRight: DEFAULT_READER_SETTINGS.marginRight,
                paragraphSpacing: DEFAULT_READER_SETTINGS.paragraphSpacing,
              })}
          >
            {t("reader.resetDefault")}
          </button>
        </div>

        <div class="margin-grid">
          <div class="margin-item">
            <div class="setting-row-head">
              <span class="margin-sublabel">{t("reader.marginTop")}</span>
              <span class="setting-val">{settings.marginTop}px</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              step="4"
              value={settings.marginTop}
              oninput={(e) =>
                updateSettings({ marginTop: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </div>

          <div class="margin-item">
            <div class="setting-row-head">
              <span class="margin-sublabel">{t("reader.marginBottom")}</span>
              <span class="setting-val">{settings.marginBottom}px</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              step="4"
              value={settings.marginBottom}
              oninput={(e) =>
                updateSettings({ marginBottom: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </div>

          <div class="margin-item">
            <div class="setting-row-head">
              <span class="margin-sublabel">{t("reader.marginLeft")}</span>
              <span class="setting-val">{settings.marginLeft}px</span>
            </div>
            <input
              type="range"
              min="0"
              max="120"
              step="4"
              value={settings.marginLeft}
              oninput={(e) =>
                updateSettings({ marginLeft: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </div>

          <div class="margin-item">
            <div class="setting-row-head">
              <span class="margin-sublabel">{t("reader.marginRight")}</span>
              <span class="setting-val">{settings.marginRight}px</span>
            </div>
            <input
              type="range"
              min="0"
              max="120"
              step="4"
              value={settings.marginRight}
              oninput={(e) =>
                updateSettings({ marginRight: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </div>
        </div>
      </div>

      {#if activeFormat !== "pdf"}
        <div class="setting-group">
          <div class="setting-row-head">
            <span class="setting-label">{t("reader.paragraphSpacing")}</span>
            <span class="setting-val">{settings.paragraphSpacing.toFixed(2)}em</span>
          </div>
          <input
            type="range"
            min="0"
            max="2.5"
            step="0.1"
            value={settings.paragraphSpacing}
            oninput={(e) =>
              updateSettings({ paragraphSpacing: Number((e.currentTarget as HTMLInputElement).value) })}
          />
        </div>
      {/if}
    {/if}
  </div>
{/snippet}

{#if isReading}
  <div
    class="reader-shell"
    style:--r-bg={palette.bg}
    style:--r-surface={palette.surface}
    style:--r-text={palette.text}
    style:--r-muted={palette.muted}
    style:--r-border={palette.border}
    style:--r-accent={palette.accent}
  >
    <!-- Main reading canvas -->
    <div class="reader-stage">
      {#key `${activeFormat}-${sessionSeq}`}
        {#if activeFormat === "epub" && activeBuffer}
          <EpubViewer
            bind:this={epubViewerRef}
            buffer={activeBuffer}
            {settings}
            initialCfi={initialProgress?.epubCfi}
            onProgress={handleProgress}
            onTocLoaded={(toc) => (activeToc = toc)}
            onMetaLoaded={handleMetaLoaded}
            onToggleHud={handleToggleHud}
            onOpenSearch={() => {
              activeDrawer = "search";
              void tick().then(() => {
                searchInputEl?.focus();
                searchInputEl?.select();
              });
            }}
            onEscape={() => {
              if (activeDrawer !== "none") {
                activeDrawer = "none";
              }
            }}
            onReady={handleViewerReady}
            onError={handleViewerError}
          />
        {:else if activeFormat === "pdf" && activeBuffer}
          <PdfViewer
            bind:this={pdfViewerRef}
            buffer={activeBuffer}
            {settings}
            initialPage={initialProgress?.pdfPage || 1}
            onProgress={handleProgress}
            onTocLoaded={(toc) => (activeToc = toc)}
            onMetaLoaded={handleMetaLoaded}
            onToggleHud={handleToggleHud}
            onReady={handleViewerReady}
            onError={handleViewerError}
          />
        {:else}
          <ReflowViewer
            bind:this={reflowViewerRef}
            html={activeHtml}
            toc={activeToc}
            {settings}
            initialPageIndex={initialProgress?.pageIndex || 0}
            initialScrollRatio={initialProgress?.scrollRatio || 0}
            onProgress={handleProgress}
            onToggleHud={handleToggleHud}
            onReady={handleViewerReady}
          />
        {/if}
      {/key}

      {#if loadingBook}
        <div class="reader-loading-overlay">
          <div class="spinner"></div>
          <span>{t("reader.loadingBook")}</span>
        </div>
      {/if}

      <!-- Brightness dimmer overlay -->
      {#if dimmerOpacity > 0}
        <div class="brightness-dimmer" style:opacity={dimmerOpacity}></div>
      {/if}
    </div>

    <!-- Always-visible subtle Moon+ Reader bottom status bar -->
    <div class="reader-mini-status">
      <span class="mini-chapter" title={activeProgress.chapterTitle || activeTitle}>
        {activeProgress.chapterTitle || activeTitle}
      </span>
      <span class="mini-right">
        <span>{activeProgress.label}</span>
        {#if activeFormat === "pdf" || activeProgress.totalPages}
          <span>· {activeProgress.percentage.toFixed(1)}%</span>
        {/if}
        <span class="mini-clock">{clockText}</span>
      </span>
    </div>

    <!-- Auto-hiding Top HUD Bar -->
    <header class="reader-hud-top" class:visible={hudVisible}>
      <div class="hud-top-left">
        <button
          type="button"
          class="hud-icon-btn"
          onclick={closeReader}
          title={t("reader.backToShelf")}
          aria-label={t("reader.backToShelf")}
        >
          <Icon name="chevron-left" size={20} />
        </button>
        <div class="hud-title-wrap">
          <div class="hud-book-title" title={activeTitle}>{activeTitle}</div>
          <div class="hud-book-sub">
            <span class="fmt-pill">{activeFormat?.toUpperCase()}</span>
            {#if activeStorageMode === "fsa"}
              <span class="storage-pill ok">{t("reader.badgeFsa")}</span>
            {:else if activeStorageMode === "opfs"}
              <span class="storage-pill ok">{t("reader.badgeOpfs")}</span>
            {:else}
              <span class="storage-pill mem">{t("reader.badgeMemory")}</span>
            {/if}
          </div>
        </div>
      </div>

      <div class="hud-top-right">
        {#if activeStorageMode === "memory" && hasOpfs}
          <button
            type="button"
            class="hud-save-btn"
            onclick={handleSaveToOpfs}
            disabled={savingOpfs}
            title={t("reader.saveToOpfsHint")}
          >
            <Icon name="save" size={15} />
            <span>{savingOpfs ? t("reader.saving") : t("reader.saveToOpfs")}</span>
          </button>
        {/if}
        <button
          type="button"
          class="hud-icon-btn"
          onclick={openSearchDrawer}
          title={t("reader.search")}
          aria-label={t("reader.search")}
        >
          <Icon name="search" size={18} />
        </button>
        <button
          type="button"
          class="hud-icon-btn"
          onclick={addBookmark}
          title={t("reader.addBookmark")}
          aria-label={t("reader.addBookmark")}
        >
          <Icon name="bookmark" size={18} />
        </button>
        <button
          type="button"
          class="hud-icon-btn"
          onclick={() => (activeDrawer = activeDrawer === "settings" ? "none" : "settings")}
          title={t("reader.settings")}
          aria-label={t("reader.settings")}
        >
          <Icon name="settings" size={18} />
        </button>
        <button
          type="button"
          class="hud-icon-btn"
          onclick={toggleBrowserFullscreen}
          title={isBrowserFullscreen ? t("reader.exitFullscreen") : t("reader.fullscreen")}
          aria-label={isBrowserFullscreen ? t("reader.exitFullscreen") : t("reader.fullscreen")}
        >
          <Icon name={isBrowserFullscreen ? "minimize" : "maximize"} size={18} />
        </button>
      </div>
    </header>

    <!-- Auto-hiding Bottom HUD Bar -->
    <footer class="reader-hud-bottom" class:visible={hudVisible}>
      <div class="hud-scrubber-row">
        <button
          type="button"
          class="hud-nav-btn"
          onclick={prevPage}
          title={t("reader.prevPage")}
          aria-label={t("reader.prevPage")}
        >
          <Icon name="chevron-left" size={18} />
        </button>

        <div class="scrubber-track">
          <input
            type="range"
            min="0"
            max="100"
            step="0.1"
            value={scrubValue}
            oninput={(e) => {
              isScrubbing = true;
              scrubValue = Number((e.currentTarget as HTMLInputElement).value);
            }}
            onchange={(e) => {
              const val = Number((e.currentTarget as HTMLInputElement).value);
              isScrubbing = false;
              scrubValue = val;
              jumpToPercentage(val);
            }}
            aria-label={t("reader.progress")}
          />
          <div class="scrubber-meta">
            <span>{activeProgress.label}</span>
            <span>{scrubValue.toFixed(1)}%</span>
          </div>
        </div>

        <button
          type="button"
          class="hud-nav-btn"
          onclick={nextPage}
          title={t("reader.nextPage")}
          aria-label={t("reader.nextPage")}
        >
          <Icon name="chevron-right" size={18} />
        </button>
      </div>

      <div class="hud-actions-row">
        <button
          type="button"
          class="hud-action-item"
          class:active={activeDrawer === "toc"}
          onclick={() => (activeDrawer = activeDrawer === "toc" ? "none" : "toc")}
        >
          <Icon name="list" size={18} />
          <span>{t("reader.toc")}</span>
        </button>

        <button
          type="button"
          class="hud-action-item"
          class:active={activeDrawer === "bookmarks"}
          onclick={() => (activeDrawer = activeDrawer === "bookmarks" ? "none" : "bookmarks")}
        >
          <Icon name="bookmark" size={18} />
          <span>{t("reader.bookmarks")}</span>
        </button>

        <button
          type="button"
          class="hud-action-item"
          class:active={activeDrawer === "settings"}
          onclick={() => (activeDrawer = activeDrawer === "settings" ? "none" : "settings")}
        >
          <Icon name="settings" size={18} />
          <span>{t("reader.settings")}</span>
        </button>

        <button type="button" class="hud-action-item" onclick={toggleFlow}>
          <Icon name={settings.flow === "paginated" ? "columns" : "file-text"} size={18} />
          <span>{settings.flow === "paginated" ? t("reader.paginated") : t("reader.scroll")}</span>
        </button>

        <button type="button" class="hud-action-item" onclick={toggleNightMode}>
          <Icon name={palette.isDark ? "sun" : "moon"} size={18} />
          <span>{palette.isDark ? t("reader.dayMode") : t("reader.nightMode")}</span>
        </button>
      </div>
    </footer>

    <!-- Floating search match bar when jumping through results -->
    {#if activeDrawer === "none" && searchResults.length > 0 && activeSearchIdx >= 0}
      <div class="search-floating-bar">
        <button type="button" class="sf-btn" onclick={openSearchDrawer} title={t("reader.search")}>
          <Icon name="search" size={14} />
          <span>{activeSearchIdx + 1}/{searchResults.length}</span>
        </button>
        <button
          type="button"
          class="sf-icon-btn"
          onclick={prevSearchResult}
          title={t("reader.prevMatch")}
          aria-label={t("reader.prevMatch")}
        >
          <Icon name="chevron-left" size={16} />
        </button>
        <button
          type="button"
          class="sf-icon-btn"
          onclick={nextSearchResult}
          title={t("reader.nextMatch")}
          aria-label={t("reader.nextMatch")}
        >
          <Icon name="chevron-right" size={16} />
        </button>
        <button
          type="button"
          class="sf-icon-btn"
          onclick={resetSearchState}
          title={t("reader.clearSearch")}
          aria-label={t("reader.clearSearch")}
        >
          <Icon name="x" size={15} />
        </button>
      </div>
    {/if}

    <!-- Toast notification -->
    {#if toastMsg}
      <div class="reader-toast" role="status">{toastMsg}</div>
    {/if}

    <!-- Error banner inside reader -->
    {#if errorMsg}
      <div class="reader-error-banner">
        <span>{errorMsg}</span>
        <button type="button" class="hud-icon-btn" onclick={() => (errorMsg = "")}>
          <Icon name="x" size={16} />
        </button>
      </div>
    {/if}

    <!-- TOC / Bookmarks / Settings Overlays -->
    {#if activeDrawer !== "none"}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="reader-sheet-backdrop"
        onclick={(e) => {
          if (e.target === e.currentTarget) activeDrawer = "none";
        }}
      >
        {#if activeDrawer === "toc"}
          <aside class="reader-side-drawer">
            <div class="drawer-head">
              <h3>{t("reader.toc")} ({flatTocRows.length})</h3>
              <button type="button" class="hud-icon-btn" onclick={() => (activeDrawer = "none")}>
                <Icon name="x" size={18} />
              </button>
            </div>
            <div class="drawer-scroll">
              {#if flatTocRows.length === 0}
                <div class="drawer-empty">{t("reader.noToc")}</div>
              {:else}
                {#each flatTocRows as row (row.item.id)}
                  <button
                    type="button"
                    class="toc-row"
                    class:active={activeProgress.chapterTitle === row.item.label}
                    style:padding-left="{14 + row.depth * 16}px"
                    onclick={() => jumpToTocItem(row.item)}
                  >
                    <span class="toc-label">{row.item.label}</span>
                    {#if row.item.pdfPage}
                      <span class="toc-page">P.{row.item.pdfPage}</span>
                    {/if}
                  </button>
                {/each}
              {/if}
            </div>
          </aside>
        {:else if activeDrawer === "bookmarks"}
          <aside class="reader-side-drawer">
            <div class="drawer-head">
              <h3>{t("reader.bookmarks")} ({activeBookmarks.length})</h3>
              <div class="drawer-head-actions">
                <button type="button" class="sheet-mini-btn" onclick={addBookmark}>
                  <Icon name="plus" size={14} />
                  <span>{t("reader.add")}</span>
                </button>
                <button type="button" class="hud-icon-btn" onclick={() => (activeDrawer = "none")}>
                  <Icon name="x" size={18} />
                </button>
              </div>
            </div>
            <div class="drawer-scroll">
              {#if activeBookmarks.length === 0}
                <div class="drawer-empty">{t("reader.noBookmarks")}</div>
              {:else}
                {#each activeBookmarks as bm (bm.id)}
                  <div class="bm-row">
                    <button type="button" class="bm-main" onclick={() => jumpToBookmark(bm)}>
                      <span class="bm-label">{bm.label}</span>
                      <span class="bm-time">{formatRelativeTime(bm.createdAt, i18n.locale)}</span>
                    </button>
                    <button
                      type="button"
                      class="hud-icon-btn"
                      onclick={() => removeBookmark(bm.id)}
                      aria-label={t("common.delete")}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                {/each}
              {/if}
            </div>
          </aside>
        {:else if activeDrawer === "search"}
          <aside class="reader-side-drawer">
            <div class="drawer-head">
              <h3>{t("reader.searchInDoc")}</h3>
              <button type="button" class="hud-icon-btn" onclick={() => (activeDrawer = "none")}>
                <Icon name="x" size={18} />
              </button>
            </div>
            <form
              class="search-drawer-form"
              onsubmit={(e) => {
                e.preventDefault();
                void runSearch();
              }}
            >
              <div class="search-input-wrap">
                <Icon name="search" size={15} />
                <input
                  bind:this={searchInputEl}
                  type="search"
                  bind:value={searchQuery}
                  placeholder={t("reader.searchPlaceholder")}
                  aria-label={t("reader.searchInDoc")}
                />
                {#if searchQuery}
                  <button
                    type="button"
                    class="search-clear-btn"
                    onclick={resetSearchState}
                    aria-label={t("reader.clearSearch")}
                  >
                    <Icon name="x" size={14} />
                  </button>
                {/if}
              </div>
              <button type="submit" class="search-submit-btn" disabled={searching || !searchQuery.trim()}>
                {t("reader.searchBtn")}
              </button>
            </form>

            {#if searching}
              <div class="search-status-row">
                <div class="spinner mini-spinner"></div>
                <span>{t("reader.searching")}</span>
              </div>
            {:else if lastSearchedQuery}
              <div class="search-status-row">
                <span>
                  {searchResults.length > 0
                    ? t("reader.searchCount", { count: String(searchResults.length) })
                    : t("reader.searchNoMatch")}
                </span>
                {#if searchResults.length > 0}
                  <div class="search-nav-btns">
                    <button
                      type="button"
                      class="sheet-mini-btn"
                      onclick={prevSearchResult}
                      title={t("reader.prevMatch")}
                      aria-label={t("reader.prevMatch")}
                    >
                      <Icon name="chevron-left" size={14} />
                    </button>
                    <button
                      type="button"
                      class="sheet-mini-btn"
                      onclick={nextSearchResult}
                      title={t("reader.nextMatch")}
                      aria-label={t("reader.nextMatch")}
                    >
                      <Icon name="chevron-right" size={14} />
                    </button>
                  </div>
                {/if}
              </div>
            {/if}

            <div class="drawer-scroll">
              {#if !searching && lastSearchedQuery && searchResults.length === 0}
                <div class="drawer-empty">{t("reader.searchNoMatchHint")}</div>
              {:else if !lastSearchedQuery}
                <div class="drawer-empty">{t("reader.searchHint")}</div>
              {:else}
                {#each searchResults as item, idx (item.id)}
                  <button
                    type="button"
                    class="search-result-row"
                    class:active={activeSearchIdx === idx}
                    onclick={() => jumpToSearchResult(idx, true)}
                  >
                    <div class="search-result-excerpt">
                      {#if item.matchLength > 0}
                        {item.excerpt.slice(0, item.matchStart)}<mark>{item.excerpt.slice(item.matchStart, item.matchStart + item.matchLength)}</mark>{item.excerpt.slice(item.matchStart + item.matchLength)}
                      {:else}
                        {item.excerpt}
                      {/if}
                    </div>
                    <span class="search-result-loc">{item.locationLabel}</span>
                  </button>
                {/each}
              {/if}
            </div>
          </aside>
        {:else if activeDrawer === "settings"}
          <div class="reader-bottom-sheet">
            {@render settingsSheetContent(() => (activeDrawer = "none"))}
          </div>
        {/if}
      </div>
    {/if}
  </div>
{:else}
  <!-- Bookshelf / Welcome Screen -->
  <div
    class="shelf-container"
    class:dragging={isDragging}
    ondragover={(e) => {
      e.preventDefault();
      isDragging = true;
    }}
    ondragleave={() => (isDragging = false)}
    ondrop={handleDrop}
    role="region"
    aria-label={t("tool.document-reader.name")}
  >
    {#if errorMsg}
      <div class="alert alert-error shelf-alert">
        <span>{errorMsg}</span>
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => (errorMsg = "")}>
          <Icon name="x" size={14} />
        </button>
      </div>
    {/if}

    {#if pendingPermissionRecord}
      <div class="panel permission-card">
        <div class="permission-icon">
          <Icon name="lock" size={28} />
        </div>
        <div class="permission-body">
          <h3>{pendingPermissionRecord.title || pendingPermissionRecord.fileName}</h3>
          <p class="permission-desc">{t("reader.permissionPromptDesc")}</p>
          <div class="permission-meta">
            <span class="badge">{pendingPermissionRecord.format.toUpperCase()}</span>
            <span>{Math.round(pendingPermissionRecord.progress.percentage)}% · {pendingPermissionRecord.progress.label}</span>
          </div>
          <div class="permission-actions">
            <button
              type="button"
              class="btn btn-primary"
              onclick={() => pendingPermissionRecord && openSavedBook(pendingPermissionRecord, true)}
            >
              <Icon name="unlock" size={16} />
              <span>{t("reader.grantAndResume")}</span>
            </button>
            <button
              type="button"
              class="btn btn-ghost"
              onclick={() => (pendingPermissionRecord = null)}
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      </div>
    {/if}

    <!-- Compact top action bar -->
    <div class="panel shelf-toolbar">
      <div class="shelf-toolbar-left">
        <div class="toolbar-icon">
          <Icon name="book-open" size={20} />
        </div>
        <div class="toolbar-meta">
          <h2>{t("tool.document-reader.name")}</h2>
          <div class="format-chips">
            <span class="format-chip">EPUB</span>
            <span class="format-chip">PDF</span>
            <span class="format-chip">DOCX</span>
            <span class="format-chip">TXT</span>
            <span class="format-chip">MD</span>
          </div>
        </div>
      </div>

      <div class="shelf-toolbar-actions">
        <button type="button" class="btn btn-primary" onclick={triggerOpenFile}>
          <Icon name="folder-open" size={16} />
          <span>{t("reader.openDocument")}</span>
        </button>
        {#if hasFsa}
          <button type="button" class="btn btn-ghost" onclick={() => fileInputEl?.click()}>
            <Icon name="upload" size={15} />
            <span>{t("reader.openMemoryOnly")}</span>
          </button>
        {/if}
        <button
          type="button"
          class="btn btn-ghost"
          onclick={() => (shelfSettingsOpen = true)}
          title={t("reader.settings")}
        >
          <Icon name="settings" size={16} />
          <span>{t("reader.settings")}</span>
        </button>
      </div>
    </div>

    <!-- Bookshelf / Recent Reading History -->
    <section class="shelf-section">
      <div class="shelf-header">
        <h3>
          <Icon name="history" size={17} />
          <span>{t("reader.recentBooks")}</span>
          {#if savedBooks.length > 0}
            <span class="badge">{savedBooks.length}</span>
          {/if}
        </h3>
      </div>

      {#if loadingShelf}
        <div class="panel shelf-empty">
          <div class="spinner"></div>
        </div>
      {:else if savedBooks.length === 0}
        <div class="panel shelf-empty">
          <p class="empty-title">{t("reader.noRecentBooks")}</p>
          <p class="empty-hint">{t("reader.noRecentBooksHint")}</p>
        </div>
      {:else}
        <div class="book-grid">
          {#each savedBooks as book (book.id)}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="panel book-card" onclick={() => openSavedBook(book, true)}>
              <div class="book-card-top">
                <span class="book-fmt fmt-{book.format}">{book.format.toUpperCase()}</span>
                <span class="book-storage-tag">
                  {book.storageMode === "fsa" ? t("reader.badgeFsa") : t("reader.badgeOpfs")}
                </span>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost book-del-btn"
                  onclick={(e) => handleDeleteBook(book.id, e)}
                  title={t("common.delete")}
                  aria-label={t("common.delete")}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>

              <div class="book-card-title" title={book.title || book.fileName}>
                {book.title || book.fileName}
              </div>

              {#if book.author}
                <div class="book-card-author">{book.author}</div>
              {/if}

              <div class="book-card-progress">
                <div class="progress-bar">
                  <div
                    class="progress-fill"
                    style:width="{Math.max(2, Math.min(100, book.progress.percentage))}%"
                  ></div>
                </div>
                <div class="progress-meta">
                  <span>{book.progress.percentage.toFixed(1)}%</span>
                  <span>{formatByteSize(book.fileSize)}</span>
                  <span>{formatRelativeTime(book.lastReadAt, i18n.locale)}</span>
                </div>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </section>

    <!-- Bottom tips & storage mode info -->
    <div class="panel shelf-footer-notes">
      <div class="gesture-tips">
        <div class="tip-item">
          <strong>{t("reader.tipTapTitle")}</strong>
          <span>{t("reader.tipTapDesc")}</span>
        </div>
        <div class="tip-item">
          <strong>{t("reader.tipSwipeTitle")}</strong>
          <span>{t("reader.tipSwipeDesc")}</span>
        </div>
      </div>
      <p class="storage-mode-note">
        <Icon name="hard-drive" size={14} />
        <span>
          {#if hasFsa}
            {t("reader.fsaModeNote")}
          {:else}
            {t("reader.nonFsaModeNote")}
          {/if}
        </span>
      </p>
    </div>

    {#if shelfSettingsOpen}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="shelf-settings-backdrop"
        style:--r-bg="var(--bg)"
        style:--r-surface="var(--bg-elevated)"
        style:--r-text="var(--text)"
        style:--r-muted="var(--text-muted)"
        style:--r-border="var(--border)"
        style:--r-accent="var(--primary)"
        onclick={(e) => {
          if (e.target === e.currentTarget) shelfSettingsOpen = false;
        }}
      >
        <div class="shelf-settings-modal">
          {@render settingsSheetContent(() => (shelfSettingsOpen = false))}
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    border: 0;
  }

  /* ===== Bookshelf View ===== */
  .shelf-container {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 16px;
    position: relative;
  }

  .shelf-container.dragging::after {
    content: "";
    position: fixed;
    inset: 12px;
    border: 2px dashed var(--primary);
    border-radius: var(--radius-lg);
    background: var(--primary-soft);
    pointer-events: none;
    z-index: 40;
  }

  .shelf-alert {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .permission-card {
    display: flex;
    align-items: flex-start;
    gap: 16px;
    padding: 20px;
    border-color: var(--primary);
  }

  .permission-icon {
    width: 48px;
    height: 48px;
    border-radius: var(--radius-md);
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .permission-body {
    flex: 1;
    min-width: 0;
  }

  .permission-body h3 {
    margin: 0 0 6px;
    font-size: 16px;
  }

  .permission-desc {
    margin: 0 0 10px;
    color: var(--text-secondary);
    font-size: 13px;
  }

  .permission-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-muted);
    margin-bottom: 14px;
  }

  .permission-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .shelf-toolbar {
    padding: 12px 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
  }

  .shelf-toolbar-left {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .toolbar-icon {
    width: 38px;
    height: 38px;
    border-radius: 10px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .toolbar-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 10px;
    min-width: 0;
  }

  .toolbar-meta h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    line-height: 1.3;
  }

  .format-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .format-chip {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
    border: 1px solid var(--border);
  }

  .shelf-toolbar-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .shelf-footer-notes {
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .storage-mode-note {
    margin: 0;
    padding-top: 10px;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: flex-start;
    gap: 7px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--text-muted);
  }

  .storage-mode-note :global(svg) {
    flex-shrink: 0;
    margin-top: 2px;
  }

  .shelf-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .shelf-header h3 {
    margin: 0;
    font-size: 15px;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .shelf-empty {
    padding: 28px 16px;
    text-align: center;
    color: var(--text-muted);
  }

  .empty-title {
    margin: 0 0 4px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .empty-hint {
    margin: 0;
    font-size: 12.5px;
  }

  .book-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
    gap: 12px;
  }

  .book-card {
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    cursor: pointer;
    transition: border-color 0.15s, transform 0.15s, box-shadow 0.15s;
  }

  .book-card:hover {
    border-color: var(--primary);
    box-shadow: var(--shadow-md);
    transform: translateY(-1px);
  }

  .book-card-top {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .book-fmt {
    font-size: 10.5px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 5px;
    background: var(--primary-soft);
    color: var(--primary);
  }

  .book-fmt.fmt-pdf {
    background: rgba(220, 38, 38, 0.12);
    color: #dc2626;
  }

  .book-fmt.fmt-epub {
    background: rgba(22, 163, 74, 0.12);
    color: #16a34a;
  }

  .book-fmt.fmt-docx {
    background: rgba(37, 99, 235, 0.12);
    color: #2563eb;
  }

  .book-storage-tag {
    font-size: 11px;
    color: var(--text-muted);
    background: var(--bg-subtle);
    padding: 2px 6px;
    border-radius: 5px;
  }

  .book-del-btn {
    margin-left: auto;
    padding: 4px;
    color: var(--text-muted);
  }

  .book-del-btn:hover {
    color: var(--danger);
  }

  .book-card-title {
    font-weight: 600;
    font-size: 14.5px;
    line-height: 1.35;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .book-card-author {
    font-size: 12px;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .book-card-progress {
    margin-top: auto;
    padding-top: 6px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .progress-bar {
    height: 4px;
    background: var(--bg-subtle);
    border-radius: 999px;
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
  }

  .progress-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .gesture-tips {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px 20px;
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .tip-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .tip-item strong {
    color: var(--text);
    font-size: 13px;
  }

  /* ===== Moon+ Reader Mode (Default Reader Fullscreen) ===== */
  .reader-shell {
    position: fixed;
    inset: 0;
    z-index: 90;
    width: 100%;
    height: 100dvh;
    min-height: 100dvh;
    background: var(--r-bg);
    color: var(--r-text);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }

  .reader-stage {
    flex: 1;
    min-height: 0;
    position: relative;
    overflow: hidden;
  }

  .reader-loading-overlay {
    position: absolute;
    inset: 0;
    z-index: 15;
    background: var(--r-bg);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--r-muted);
  }

  .brightness-dimmer {
    position: absolute;
    inset: 0;
    background: #000;
    pointer-events: none;
    z-index: 18;
  }

  .reader-mini-status {
    height: 26px;
    padding: 0 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 11px;
    color: var(--r-muted);
    background: var(--r-bg);
    border-top: 1px solid transparent;
    flex-shrink: 0;
    user-select: none;
  }

  .mini-chapter {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .mini-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }

  .mini-clock {
    opacity: 0.85;
  }

  /* Auto-hiding HUD bars */
  .reader-hud-top {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 25;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    background: var(--r-surface);
    border-bottom: 1px solid var(--r-border);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
    transform: translateY(-105%);
    opacity: 0;
    pointer-events: none;
    transition: transform 0.2s ease, opacity 0.2s ease;
  }

  .reader-hud-top.visible {
    transform: translateY(0);
    opacity: 1;
    pointer-events: auto;
  }

  .hud-top-left {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
  }

  .hud-title-wrap {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .hud-book-title {
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--r-text);
  }

  .hud-book-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 10.5px;
  }

  .fmt-pill,
  .storage-pill {
    padding: 1px 6px;
    border-radius: 4px;
    font-weight: 600;
    background: var(--r-bg);
    color: var(--r-muted);
    border: 1px solid var(--r-border);
  }

  .storage-pill.ok {
    color: var(--r-accent);
  }

  .hud-top-right {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .hud-icon-btn {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    border: none;
    background: transparent;
    color: var(--r-text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s;
  }

  .hud-icon-btn:hover {
    background: var(--r-border);
  }

  .hud-save-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid var(--r-accent);
    background: var(--r-accent);
    color: #fff;
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
  }

  .hud-save-btn:disabled {
    opacity: 0.6;
  }

  .reader-hud-bottom {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 25;
    background: var(--r-surface);
    border-top: 1px solid var(--r-border);
    box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.12);
    padding: 10px 12px calc(10px + env(safe-area-inset-bottom, 0px));
    display: flex;
    flex-direction: column;
    gap: 10px;
    transform: translateY(105%);
    opacity: 0;
    pointer-events: none;
    transition: transform 0.2s ease, opacity 0.2s ease;
  }

  .reader-hud-bottom.visible {
    transform: translateY(0);
    opacity: 1;
    pointer-events: auto;
  }

  .hud-scrubber-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .hud-nav-btn {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    border: 1px solid var(--r-border);
    background: var(--r-bg);
    color: var(--r-text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .scrubber-track {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .scrubber-track input[type="range"] {
    width: 100%;
    accent-color: var(--r-accent);
    margin: 0;
  }

  .scrubber-meta {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: var(--r-muted);
    font-variant-numeric: tabular-nums;
  }

  .hud-actions-row {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 4px;
  }

  .hud-action-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    padding: 6px 4px;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: var(--r-text);
    font-size: 11px;
    transition: background 0.15s, color 0.15s;
  }

  .hud-action-item:hover,
  .hud-action-item.active {
    background: var(--r-border);
    color: var(--r-accent);
  }

  .reader-toast {
    position: absolute;
    bottom: 92px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 35;
    padding: 7px 14px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.86);
    color: #fff;
    font-size: 12.5px;
    white-space: nowrap;
    pointer-events: none;
  }

  .reader-error-banner {
    position: absolute;
    top: 56px;
    left: 12px;
    right: 12px;
    z-index: 35;
    padding: 10px 14px;
    border-radius: 8px;
    background: var(--danger);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 13px;
  }

  /* ===== Sheets & Drawers ===== */
  .reader-sheet-backdrop {
    position: absolute;
    inset: 0;
    z-index: 30;
    background: rgba(0, 0, 0, 0.42);
    display: flex;
  }

  .reader-side-drawer {
    width: min(340px, 86%);
    height: 100%;
    background: var(--r-surface);
    color: var(--r-text);
    border-right: 1px solid var(--r-border);
    display: flex;
    flex-direction: column;
    box-shadow: 4px 0 24px rgba(0, 0, 0, 0.22);
  }

  .reader-bottom-sheet {
    margin-top: auto;
    width: 100%;
    max-height: 78%;
    background: var(--r-surface);
    color: var(--r-text);
    border-top: 1px solid var(--r-border);
    border-radius: 16px 16px 0 0;
    display: flex;
    flex-direction: column;
    box-shadow: 0 -8px 28px rgba(0, 0, 0, 0.24);
  }

  .drawer-head {
    padding: 12px 14px;
    border-bottom: 1px solid var(--r-border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .drawer-head h3 {
    margin: 0;
    font-size: 14.5px;
    font-weight: 600;
  }

  .drawer-head-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .sheet-mini-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 5px 10px;
    border-radius: 6px;
    border: 1px solid var(--r-border);
    background: var(--r-bg);
    color: var(--r-text);
    font-size: 12px;
  }

  .drawer-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 6px 0;
  }

  .drawer-empty {
    padding: 36px 18px;
    text-align: center;
    color: var(--r-muted);
    font-size: 13px;
  }

  .toc-row {
    width: 100%;
    text-align: left;
    border: none;
    background: transparent;
    color: var(--r-text);
    padding: 10px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13.5px;
    border-bottom: 1px solid var(--r-border);
  }

  .toc-row:hover {
    background: var(--r-bg);
  }

  .toc-row.active {
    color: var(--r-accent);
    font-weight: 600;
  }

  .toc-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .toc-page {
    font-size: 11.5px;
    color: var(--r-muted);
    flex-shrink: 0;
  }

  .bm-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px 8px 14px;
    border-bottom: 1px solid var(--r-border);
  }

  .bm-main {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: var(--r-text);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 2px 0;
  }

  .bm-label {
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .bm-time {
    font-size: 11px;
    color: var(--r-muted);
  }

  .sheet-body {
    padding: 14px 16px calc(18px + env(safe-area-inset-bottom, 0px));
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .sheet-tabs {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .sheet-tab {
    border: 1px solid transparent;
    background: transparent;
    color: var(--r-muted);
    padding: 5px 12px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 600;
  }

  .sheet-tab.active {
    background: var(--r-bg);
    border-color: var(--r-border);
    color: var(--r-accent);
  }

  .margin-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 16px;
  }

  .margin-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .margin-sublabel {
    font-size: 12px;
    color: var(--r-muted);
  }

  .shelf-settings-backdrop {
    position: fixed;
    inset: 0;
    z-index: 80;
    background: rgba(15, 23, 42, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .shelf-settings-modal {
    width: min(520px, 100%);
    max-height: min(82dvh, 680px);
    background: var(--r-surface);
    color: var(--r-text);
    border: 1px solid var(--r-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .setting-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .setting-group.inline {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }

  .setting-row-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .setting-label {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--r-muted);
  }

  .setting-val {
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    color: var(--r-text);
  }

  .setting-group input[type="range"] {
    width: 100%;
    accent-color: var(--r-accent);
  }

  .theme-swatches {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 8px;
  }

  .theme-swatch {
    padding: 8px 4px;
    border-radius: 8px;
    border: 2px solid transparent;
    font-size: 12px;
    font-weight: 600;
    text-align: center;
  }

  .seg-group {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(72px, 1fr));
    gap: 6px;
  }

  .seg-btn {
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid var(--r-border);
    background: var(--r-bg);
    color: var(--r-text);
    font-size: 12.5px;
    font-weight: 500;
  }

  .seg-btn.active {
    border-color: var(--r-accent);
    color: var(--r-accent);
    font-weight: 600;
  }

  .stepper-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .stepper-row .seg-btn {
    min-width: 44px;
    font-weight: 700;
  }

  .switch {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    cursor: pointer;
  }

  .spinner {
    width: 20px;
    height: 20px;
    border: 2px solid var(--border-strong);
    border-top-color: var(--primary);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }

  .mini-spinner {
    width: 14px;
    height: 14px;
  }

  /* ===== Search Drawer & Floating Match Bar ===== */
  .search-drawer-form {
    padding: 10px 12px;
    display: flex;
    align-items: center;
    gap: 6px;
    border-bottom: 1px solid var(--r-border);
  }

  .search-input-wrap {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 8px;
    height: 34px;
    border-radius: 8px;
    border: 1px solid var(--r-border);
    background: var(--r-bg);
    color: var(--r-muted);
  }

  .search-input-wrap:focus-within {
    border-color: var(--r-accent);
  }

  .search-input-wrap input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--r-text);
    font-size: 13px;
  }

  .search-clear-btn {
    border: none;
    background: transparent;
    color: var(--r-muted);
    padding: 2px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .search-submit-btn {
    height: 34px;
    padding: 0 12px;
    border-radius: 8px;
    border: none;
    background: var(--r-accent);
    color: #fff;
    font-size: 12.5px;
    font-weight: 600;
    flex-shrink: 0;
  }

  .search-submit-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .search-status-row {
    padding: 7px 14px;
    font-size: 12px;
    color: var(--r-muted);
    border-bottom: 1px solid var(--r-border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .search-nav-btns {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .search-result-row {
    width: 100%;
    text-align: left;
    border: none;
    border-bottom: 1px solid var(--r-border);
    background: transparent;
    color: var(--r-text);
    padding: 10px 14px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .search-result-row:hover,
  .search-result-row.active {
    background: var(--r-bg);
  }

  .search-result-row.active {
    box-shadow: inset 3px 0 0 var(--r-accent);
  }

  .search-result-excerpt {
    font-size: 12.5px;
    line-height: 1.5;
    word-break: break-word;
  }

  .search-result-excerpt mark {
    background: rgba(250, 204, 21, 0.5);
    color: inherit;
    border-radius: 2px;
    padding: 0 2px;
    font-weight: 600;
  }

  .search-result-loc {
    font-size: 11px;
    color: var(--r-muted);
  }

  .search-floating-bar {
    position: absolute;
    right: 12px;
    bottom: 34px;
    z-index: 22;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px 6px;
    border-radius: 999px;
    background: var(--r-surface);
    color: var(--r-text);
    border: 1px solid var(--r-border);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
  }

  .sf-btn {
    border: none;
    background: transparent;
    color: var(--r-text);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    border-radius: 999px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .sf-btn:hover,
  .sf-icon-btn:hover {
    background: var(--r-border);
  }

  .sf-icon-btn {
    width: 28px;
    height: 28px;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--r-text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
