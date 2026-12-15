<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import DataInspector from "./DataInspector.svelte";
  import FindReplaceBar, { type SearchMode } from "./FindReplaceBar.svelte";
  import GoToOffsetModal from "./GoToOffsetModal.svelte";
  import { HexDocument, parseHexBytes, parseHexPattern, type SearchMatch } from "./hex-document";
  import {
    byteToAscii,
    byteToHex,
    createSampleBinary,
    formatBytesAs,
    formatFileSize,
    formatOffset,
    getOffsetDigits,
    type CopyFormat,
    type OffsetRadix,
  } from "./hex-helpers";
  import NewFileModal from "./NewFileModal.svelte";

  type FocusPane = "hex" | "ascii";
  type EditMode = "overwrite" | "insert";

  const ROW_HEIGHT = 24;
  const OVERSCAN = 10;
  const MAX_SCROLL_HEIGHT = 10_000_000;

  // Document state (purely in-memory)
  let doc = $state<HexDocument | null>(null);
  let docRevision = $state(0);

  // Cursor & Selection state
  let cursorOffset = $state(0);
  let selectionAnchor = $state<number | null>(null);
  let focusPane = $state<FocusPane>("hex");
  let nibbleIndex = $state<0 | 1>(0);
  let editMode = $state<EditMode>("overwrite");
  let hoveredOffset = $state<number | null>(null);
  let inspectorHoverSpan = $state(0);
  let isPointerSelecting = $state(false);

  // View settings (VS Code Hex Editor style)
  let bytesPerRow = $state<8 | 16 | 24 | 32>(16);
  let groupSize = $state<1 | 2 | 4 | 8>(8);
  let uppercaseHex = $state(true);
  let offsetRadix = $state<OffsetRadix>("hex");
  let showAscii = $state(true);
  let showInspector = $state(true);
  let littleEndian = $state(true);

  // Modals & Popovers
  let newFileModalOpen = $state(false);
  let gotoModalOpen = $state(false);
  let copyMenuOpen = $state(false);
  let fillMenuOpen = $state(false);
  let fillHexByte = $state("00");
  let insertCount = $state(16);
  let isDraggingFile = $state(false);
  let statusToast = $state("");
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  // Find & Replace state
  let findOpen = $state(false);
  let showReplace = $state(false);
  let searchMode = $state<SearchMode>("hex");
  let searchQuery = $state("");
  let replaceText = $state("");
  let searchCaseSensitive = $state(false);
  let searchUseRegex = $state(false);
  let isSearching = $state(false);
  let searchProgress = $state(0);
  let searchMatches = $state<SearchMatch[]>([]);
  let searchTruncated = $state(false);
  let activeMatchIndex = $state(-1);
  let searchError = $state("");
  let searchAbort: AbortController | null = null;

  // Virtual scroll state
  let scrollEl = $state<HTMLDivElement | null>(null);
  let colHeaderEl = $state<HTMLDivElement | null>(null);
  let editorGridEl = $state<HTMLDivElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let findBarRef = $state<{ focusFind: () => void } | null>(null);
  let scrollTop = $state(0);
  let viewportHeight = $state(480);

  // Loaded viewport byte window
  let windowStart = $state(0);
  let windowData = $state<Uint8Array>(new Uint8Array(0));
  let windowModified = $state<Uint8Array>(new Uint8Array(0));
  let windowLoading = $state(false);
  let loadSeq = 0;

  // Loaded inspector bytes (up to 8 bytes at cursor)
  let inspectorBytes = $state<Uint8Array>(new Uint8Array(0));
  let inspectorLoadSeq = 0;

  // Derived document metrics
  let fileLength = $derived.by(() => {
    void docRevision;
    return doc ? doc.length : 0;
  });

  let isDirty = $derived.by(() => {
    void docRevision;
    return doc ? doc.isDirty : false;
  });

  let canUndo = $derived.by(() => {
    void docRevision;
    return doc ? doc.canUndo : false;
  });

  let canRedo = $derived.by(() => {
    void docRevision;
    return doc ? doc.canRedo : false;
  });

  let modifiedByteCount = $derived.by(() => {
    void docRevision;
    return doc ? doc.modifiedByteCount : 0;
  });

  let offsetDigits = $derived(getOffsetDigits(fileLength, offsetRadix));

  // Total rows includes an append slot at EOF (index === fileLength)
  let totalRows = $derived.by(() => {
    if (!doc) return 0;
    return Math.floor(fileLength / bytesPerRow) + 1;
  });

  let logicalHeight = $derived(totalRows * ROW_HEIGHT);
  let isScaledScroll = $derived(logicalHeight > MAX_SCROLL_HEIGHT);
  let scrollHeight = $derived(Math.min(logicalHeight, MAX_SCROLL_HEIGHT));

  let visibleRowCount = $derived(Math.max(1, Math.ceil(viewportHeight / ROW_HEIGHT)));

  let virtualInfo = $derived.by(() => {
    if (!doc || totalRows === 0) {
      return { startRow: 0, endRow: 0, innerOffset: 0 };
    }
    if (!isScaledScroll) {
      const firstVisible = Math.floor(scrollTop / ROW_HEIGHT);
      const startRow = Math.max(0, firstVisible - OVERSCAN);
      const endRow = Math.min(totalRows, firstVisible + visibleRowCount + OVERSCAN);
      const innerOffset = -(scrollTop - startRow * ROW_HEIGHT);
      return { startRow, endRow, innerOffset };
    } else {
      const maxScroll = Math.max(1, scrollHeight - viewportHeight);
      const maxFirstRow = Math.max(0, totalRows - visibleRowCount);
      const ratio = Math.max(0, Math.min(1, scrollTop / maxScroll));
      const firstVisible = Math.round(ratio * maxFirstRow);
      const startRow = Math.max(0, firstVisible);
      const endRow = Math.min(totalRows, startRow + visibleRowCount + OVERSCAN);
      return { startRow, endRow, innerOffset: 0 };
    }
  });

  let selectionRange = $derived.by(() => {
    if (fileLength === 0) return null;
    if (selectionAnchor === null) return null;
    const maxByte = fileLength - 1;
    const a = Math.min(selectionAnchor, maxByte);
    const b = Math.min(cursorOffset, maxByte);
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    return { start, end, length: end - start + 1 };
  });

  let activeColumn = $derived(cursorOffset % bytesPerRow);
  let activeRow = $derived(Math.floor(cursorOffset / bytesPerRow));

  // Map search matches visible in the current viewport for O(1) cell lookup
  let visibleMatchMap = $derived.by(() => {
    const map = new Map<number, "active" | "match">();
    if (searchMatches.length === 0) return map;
    const winStart = virtualInfo.startRow * bytesPerRow;
    const winEnd = virtualInfo.endRow * bytesPerRow;
    // Binary search first match with offset + length > winStart
    let lo = 0;
    let hi = searchMatches.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (searchMatches[mid].offset + searchMatches[mid].length <= winStart) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    for (let i = lo; i < searchMatches.length; i++) {
      const m = searchMatches[i];
      if (m.offset >= winEnd) break;
      const kind = i === activeMatchIndex ? "active" : "match";
      const s = Math.max(m.offset, winStart);
      const e = Math.min(m.offset + m.length, winEnd);
      for (let off = s; off < e; off++) {
        if (kind === "active" || !map.has(off)) {
          map.set(off, kind);
        }
      }
    }
    return map;
  });

  // Load viewport bytes whenever document, revision, or visible window changes
  $effect(() => {
    const currentDoc = doc;
    void docRevision;
    const startByte = virtualInfo.startRow * bytesPerRow;
    const byteLen = Math.max(0, (virtualInfo.endRow - virtualInfo.startRow) * bytesPerRow);

    if (!currentDoc || byteLen === 0) {
      windowStart = 0;
      windowData = new Uint8Array(0);
      windowModified = new Uint8Array(0);
      windowLoading = false;
      return;
    }

    const syncRes = currentDoc.readRangeSync(startByte, byteLen);
    if (syncRes) {
      windowStart = startByte;
      windowData = syncRes.data;
      windowModified = syncRes.modified;
      windowLoading = false;
      return;
    }

    const seq = ++loadSeq;
    windowLoading = true;
    currentDoc
      .readRange(startByte, byteLen)
      .then((res) => {
        if (seq !== loadSeq) return;
        windowStart = startByte;
        windowData = res.data;
        windowModified = res.modified;
        windowLoading = false;
      })
      .catch(() => {
        if (seq === loadSeq) windowLoading = false;
      });
  });

  // Load 8 bytes at cursor for Data Inspector
  $effect(() => {
    const currentDoc = doc;
    void docRevision;
    const off = cursorOffset;

    if (!currentDoc || off >= currentDoc.length) {
      inspectorBytes = new Uint8Array(0);
      return;
    }

    const syncRes = currentDoc.readRangeSync(off, 8);
    if (syncRes) {
      inspectorBytes = syncRes.data;
      return;
    }

    const seq = ++inspectorLoadSeq;
    currentDoc
      .readRange(off, 8)
      .then((res) => {
        if (seq === inspectorLoadSeq) {
          inspectorBytes = res.data;
        }
      })
      .catch(() => {
        if (seq === inspectorLoadSeq) inspectorBytes = new Uint8Array(0);
      });
  });

  // Measure viewport height via ResizeObserver
  $effect(() => {
    const el = scrollEl;
    if (!el) return;
    viewportHeight = el.clientHeight || 480;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        viewportHeight = Math.max(120, entry.contentRect.height);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  });

  onDestroy(() => {
    searchAbort?.abort();
    if (toastTimer) clearTimeout(toastTimer);
  });

  function showToast(msg: string) {
    statusToast = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      statusToast = "";
    }, 2200);
  }

  function openSource(source: Blob | Uint8Array, name: string) {
    cancelSearch();
    doc = new HexDocument(source, name);
    docRevision = 0;
    cursorOffset = 0;
    selectionAnchor = null;
    nibbleIndex = 0;
    searchMatches = [];
    activeMatchIndex = -1;
    searchError = "";
    scrollTop = 0;
    if (scrollEl) scrollEl.scrollTop = 0;
    requestAnimationFrame(() => editorGridEl?.focus());
  }

  function handleFileSelected(file: File) {
    openSource(file, file.name);
    showToast(t("hex.toast.opened", { name: file.name, size: formatFileSize(file.size) }));
  }

  function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      handleFileSelected(file);
      input.value = "";
    }
  }

  function handleLoadSample() {
    const sample = createSampleBinary();
    openSource(sample.data, sample.fileName);
    showToast(t("hex.toast.sampleLoaded"));
  }

  function handleDownload() {
    if (!doc) return;
    const blob = doc.toBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = doc.fileName || "untitled.bin";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(t("hex.toast.downloaded", { name: doc.fileName }));
  }

  function handleRevert() {
    if (!doc || !doc.isDirty) return;
    doc.revert();
    docRevision = doc.revision;
    cursorOffset = Math.min(cursorOffset, doc.length);
    selectionAnchor = null;
    nibbleIndex = 0;
    searchMatches = [];
    activeMatchIndex = -1;
    showToast(t("hex.toast.reverted"));
  }

  function handleUndo() {
    if (!doc || !doc.canUndo) return;
    const prevCursor = doc.undo(cursorOffset);
    if (prevCursor !== null) {
      docRevision = doc.revision;
      cursorOffset = Math.max(0, Math.min(prevCursor, doc.length));
      selectionAnchor = null;
      nibbleIndex = 0;
      ensureOffsetVisible(cursorOffset);
    }
  }

  function handleRedo() {
    if (!doc || !doc.canRedo) return;
    const nextCursor = doc.redo(cursorOffset);
    if (nextCursor !== null) {
      docRevision = doc.revision;
      cursorOffset = Math.max(0, Math.min(nextCursor, doc.length));
      selectionAnchor = null;
      nibbleIndex = 0;
      ensureOffsetVisible(cursorOffset);
    }
  }

  function ensureOffsetVisible(offset: number) {
    if (!scrollEl || !doc) return;
    const targetRow = Math.floor(offset / bytesPerRow);
    const curFirst = virtualInfo.startRow;
    const curVisibleEnd = curFirst + visibleRowCount - 1;

    if (!isScaledScroll) {
      const rowTop = targetRow * ROW_HEIGHT;
      const rowBottom = rowTop + ROW_HEIGHT;
      if (rowTop < scrollEl.scrollTop) {
        scrollEl.scrollTop = rowTop;
      } else if (rowBottom > scrollEl.scrollTop + viewportHeight) {
        scrollEl.scrollTop = Math.max(0, rowBottom - viewportHeight);
      }
    } else {
      if (targetRow < curFirst || targetRow >= curVisibleEnd) {
        const maxFirstRow = Math.max(1, totalRows - visibleRowCount);
        const maxScroll = Math.max(1, scrollHeight - viewportHeight);
        const desiredFirst = Math.max(0, Math.min(maxFirstRow, targetRow - Math.floor(visibleRowCount / 3)));
        scrollEl.scrollTop = (desiredFirst / maxFirstRow) * maxScroll;
      }
    }
    scrollTop = scrollEl.scrollTop;
  }

  function jumpToOffset(offset: number) {
    if (!doc) return;
    const clamped = Math.max(0, Math.min(offset, doc.length));
    cursorOffset = clamped;
    selectionAnchor = null;
    nibbleIndex = 0;
    ensureOffsetVisible(clamped);
    editorGridEl?.focus();
  }

  function handleScroll() {
    if (!scrollEl) return;
    scrollTop = scrollEl.scrollTop;
    if (colHeaderEl) {
      colHeaderEl.scrollLeft = scrollEl.scrollLeft;
    }
  }

  function handleWheel(e: WheelEvent) {
    if (!isScaledScroll || !scrollEl) return;
    e.preventDefault();
    const deltaRows = Math.sign(e.deltaY) * 3;
    const maxFirstRow = Math.max(1, totalRows - visibleRowCount);
    const maxScroll = Math.max(1, scrollHeight - viewportHeight);
    const nextFirst = Math.max(0, Math.min(maxFirstRow, virtualInfo.startRow + deltaRows));
    scrollEl.scrollTop = (nextFirst / maxFirstRow) * maxScroll;
    scrollTop = scrollEl.scrollTop;
  }

  // Cell pointer interactions
  function handleBytePointerDown(offset: number, pane: FocusPane, e: MouseEvent) {
    if (!doc) return;
    e.preventDefault();
    editorGridEl?.focus();
    focusPane = pane;
    nibbleIndex = 0;
    if (e.shiftKey && fileLength > 0) {
      if (selectionAnchor === null) {
        selectionAnchor = Math.min(cursorOffset, fileLength - 1);
      }
      cursorOffset = Math.min(offset, fileLength - 1);
    } else {
      cursorOffset = offset;
      selectionAnchor = offset < fileLength ? offset : null;
      isPointerSelecting = offset < fileLength;
    }
  }

  function handleBytePointerEnter(offset: number) {
    hoveredOffset = offset;
    if (isPointerSelecting && doc && fileLength > 0) {
      cursorOffset = Math.min(offset, fileLength - 1);
    }
  }

  function handleWindowPointerUp() {
    if (isPointerSelecting) {
      isPointerSelecting = false;
      if (selectionAnchor === cursorOffset) {
        selectionAnchor = null;
      }
    }
  }

  // Editing helpers
  function getByteAt(offset: number): number {
    if (!doc || offset < 0 || offset >= doc.length) return 0;
    const rel = offset - windowStart;
    if (rel >= 0 && rel < windowData.byteLength) {
      return windowData[rel];
    }
    const sync = doc.readRangeSync(offset, 1);
    return sync && sync.data.byteLength > 0 ? sync.data[0] : 0;
  }

  function handleHexNibbleInput(hexDigit: number) {
    if (!doc) return;
    const isAtEof = cursorOffset >= doc.length;

    if (editMode === "insert" && nibbleIndex === 0 && !isAtEof) {
      // Insert new byte with high nibble set, wait for low nibble
      doc.insertBytes(cursorOffset, new Uint8Array([hexDigit << 4]));
      docRevision = doc.revision;
      nibbleIndex = 1;
      selectionAnchor = null;
      return;
    }

    if (isAtEof) {
      // Append a new byte at EOF
      doc.insertBytes(doc.length, new Uint8Array([hexDigit << 4]));
      docRevision = doc.revision;
      nibbleIndex = 1;
      selectionAnchor = null;
      return;
    }

    const oldByte = getByteAt(cursorOffset);
    if (nibbleIndex === 0) {
      const nextVal = (hexDigit << 4) | (oldByte & 0x0f);
      doc.overwriteByte(cursorOffset, nextVal, `nibble:${cursorOffset}`);
      docRevision = doc.revision;
      nibbleIndex = 1;
      selectionAnchor = null;
    } else {
      const nextVal = (oldByte & 0xf0) | hexDigit;
      doc.overwriteByte(cursorOffset, nextVal, `nibble:${cursorOffset}`);
      docRevision = doc.revision;
      nibbleIndex = 0;
      cursorOffset = Math.min(cursorOffset + 1, doc.length);
      selectionAnchor = null;
      ensureOffsetVisible(cursorOffset);
    }
  }

  function handleAsciiCharInput(charCode: number) {
    if (!doc) return;
    const isAtEof = cursorOffset >= doc.length;
    if (editMode === "insert" || isAtEof) {
      doc.insertBytes(cursorOffset, new Uint8Array([charCode & 0xff]));
    } else {
      doc.overwriteByte(cursorOffset, charCode & 0xff);
    }
    docRevision = doc.revision;
    cursorOffset = Math.min(cursorOffset + 1, doc.length);
    selectionAnchor = null;
    nibbleIndex = 0;
    ensureOffsetVisible(cursorOffset);
  }

  function handleDeleteSelectionOrByte(isBackspace: boolean) {
    if (!doc || doc.length === 0) return;
    if (selectionRange) {
      doc.deleteRange(selectionRange.start, selectionRange.length);
      docRevision = doc.revision;
      cursorOffset = Math.min(selectionRange.start, doc.length);
      selectionAnchor = null;
      nibbleIndex = 0;
      ensureOffsetVisible(cursorOffset);
      return;
    }

    if (isBackspace) {
      if (nibbleIndex === 1) {
        nibbleIndex = 0;
        return;
      }
      if (cursorOffset > 0) {
        doc.deleteRange(cursorOffset - 1, 1);
        docRevision = doc.revision;
        cursorOffset = cursorOffset - 1;
        nibbleIndex = 0;
        ensureOffsetVisible(cursorOffset);
      }
    } else {
      if (cursorOffset < doc.length) {
        doc.deleteRange(cursorOffset, 1);
        docRevision = doc.revision;
        cursorOffset = Math.min(cursorOffset, doc.length);
        nibbleIndex = 0;
      }
    }
  }

  function handleInspectorApplyEdit(encodedBytes: Uint8Array) {
    if (!doc || cursorOffset >= doc.length) return;
    doc.overwriteBytes(cursorOffset, encodedBytes);
    docRevision = doc.revision;
    showToast(t("hex.toast.inspectorUpdated", { count: String(encodedBytes.byteLength) }));
  }

  function handleFillSelection() {
    if (!doc) return;
    const parsed = parseHexBytes(fillHexByte.trim());
    if (!parsed || parsed.length !== 1) {
      showToast(t("hex.newFile.invalidFillByte"));
      return;
    }
    if (selectionRange) {
      doc.fillRange(selectionRange.start, selectionRange.length, parsed[0]);
      docRevision = doc.revision;
      fillMenuOpen = false;
      showToast(t("hex.toast.filled", { count: String(selectionRange.length), hex: byteToHex(parsed[0], uppercaseHex) }));
    } else if (cursorOffset < doc.length) {
      doc.overwriteByte(cursorOffset, parsed[0]);
      docRevision = doc.revision;
      fillMenuOpen = false;
    }
  }

  function handleInsertZeroBytes() {
    if (!doc) return;
    const count = Math.max(1, Math.min(Math.floor(Number(insertCount) || 1), 16 * 1024 * 1024));
    const parsed = parseHexBytes(fillHexByte.trim() || "00");
    const fillVal = parsed && parsed.length === 1 ? parsed[0] : 0;
    const buf = new Uint8Array(count);
    if (fillVal !== 0) buf.fill(fillVal);
    doc.insertBytes(cursorOffset, buf);
    docRevision = doc.revision;
    fillMenuOpen = false;
    showToast(t("hex.toast.inserted", { count: String(count) }));
  }

  async function handleCopyAs(format: CopyFormat) {
    copyMenuOpen = false;
    if (!doc || doc.length === 0) return;
    const start = selectionRange ? selectionRange.start : Math.min(cursorOffset, doc.length - 1);
    const len = selectionRange ? selectionRange.length : 1;
    // Guard against accidentally copying 500 MB to clipboard
    const MAX_COPY = 2 * 1024 * 1024;
    if (len > MAX_COPY) {
      showToast(t("hex.toast.copyTooLarge"));
      return;
    }
    const res = await doc.readRange(start, len);
    const formatted = formatBytesAs(res.data, format, uppercaseHex);
    const ok = await copyToClipboard(formatted);
    if (ok) {
      showToast(t("hex.toast.copied", { count: String(len) }));
    }
  }

  async function handlePasteText(text: string) {
    if (!doc || !text) return;
    let bytes: Uint8Array | null = null;
    if (focusPane === "hex") {
      bytes = parseHexBytes(text);
      if (!bytes) {
        // Fallback to UTF-8 if clipboard is not valid hex
        bytes = new TextEncoder().encode(text);
      }
    } else {
      bytes = new TextEncoder().encode(text);
    }
    if (bytes.byteLength === 0) return;

    if (selectionRange) {
      doc.splice(selectionRange.start, selectionRange.length, bytes, selectionRange.start);
      cursorOffset = Math.min(selectionRange.start + bytes.byteLength, doc.length);
      selectionAnchor = null;
    } else if (editMode === "insert" || cursorOffset >= doc.length) {
      doc.insertBytes(cursorOffset, bytes);
      cursorOffset = Math.min(cursorOffset + bytes.byteLength, doc.length);
    } else {
      doc.overwriteBytes(cursorOffset, bytes);
      cursorOffset = Math.min(cursorOffset + bytes.byteLength, doc.length);
    }
    docRevision = doc.revision;
    nibbleIndex = 0;
    ensureOffsetVisible(cursorOffset);
    showToast(t("hex.toast.pasted", { count: String(bytes.byteLength) }));
  }

  // Keyboard handling on the Hex Grid
  function moveCursor(nextOffset: number, extendSelection: boolean) {
    if (!doc) return;
    const maxOff = extendSelection ? Math.max(0, doc.length - 1) : doc.length;
    const clamped = Math.max(0, Math.min(nextOffset, maxOff));
    if (extendSelection && doc.length > 0) {
      if (selectionAnchor === null) {
        selectionAnchor = Math.min(cursorOffset, doc.length - 1);
      }
    } else {
      selectionAnchor = null;
    }
    cursorOffset = clamped;
    nibbleIndex = 0;
    ensureOffsetVisible(clamped);
  }

  function handleGridKeydown(e: KeyboardEvent) {
    if (!doc) return;
    const mod = e.ctrlKey || e.metaKey;

    if (mod) {
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (k === "y" || (k === "z" && e.shiftKey)) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (k === "a") {
        e.preventDefault();
        if (doc.length > 0) {
          selectionAnchor = 0;
          cursorOffset = doc.length - 1;
        }
        return;
      }
      if (k === "c") {
        e.preventDefault();
        void handleCopyAs(focusPane === "hex" ? "hex" : "utf8");
        return;
      }
      if (k === "v") {
        // Let native paste event fire or read clipboard
        return;
      }
      if (k === "home") {
        e.preventDefault();
        moveCursor(0, e.shiftKey);
        return;
      }
      if (k === "end") {
        e.preventDefault();
        moveCursor(Math.max(0, doc.length - 1), e.shiftKey);
        return;
      }
      return;
    }

    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault();
        moveCursor(cursorOffset - 1, e.shiftKey);
        return;
      case "ArrowRight":
        e.preventDefault();
        moveCursor(cursorOffset + 1, e.shiftKey);
        return;
      case "ArrowUp":
        e.preventDefault();
        moveCursor(cursorOffset - bytesPerRow, e.shiftKey);
        return;
      case "ArrowDown":
        e.preventDefault();
        moveCursor(cursorOffset + bytesPerRow, e.shiftKey);
        return;
      case "PageUp":
        e.preventDefault();
        moveCursor(cursorOffset - visibleRowCount * bytesPerRow, e.shiftKey);
        return;
      case "PageDown":
        e.preventDefault();
        moveCursor(cursorOffset + visibleRowCount * bytesPerRow, e.shiftKey);
        return;
      case "Home":
        e.preventDefault();
        moveCursor(Math.floor(cursorOffset / bytesPerRow) * bytesPerRow, e.shiftKey);
        return;
      case "End":
        e.preventDefault();
        moveCursor(Math.floor(cursorOffset / bytesPerRow) * bytesPerRow + bytesPerRow - 1, e.shiftKey);
        return;
      case "Tab":
        e.preventDefault();
        if (showAscii) {
          focusPane = focusPane === "hex" ? "ascii" : "hex";
          nibbleIndex = 0;
        }
        return;
      case "Insert":
        e.preventDefault();
        editMode = editMode === "overwrite" ? "insert" : "overwrite";
        return;
      case "Backspace":
        e.preventDefault();
        handleDeleteSelectionOrByte(true);
        return;
      case "Delete":
        e.preventDefault();
        handleDeleteSelectionOrByte(false);
        return;
      case "Escape":
        e.preventDefault();
        selectionAnchor = null;
        nibbleIndex = 0;
        return;
    }

    if (e.altKey || e.key.length !== 1) return;

    if (focusPane === "hex") {
      if (/^[0-9a-fA-F]$/.test(e.key)) {
        e.preventDefault();
        handleHexNibbleInput(parseInt(e.key, 16));
      }
    } else {
      const code = e.key.charCodeAt(0);
      if (code >= 0x20 && code <= 0x7e) {
        e.preventDefault();
        handleAsciiCharInput(code);
      }
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) {
      if (e.key === "Escape") {
        copyMenuOpen = false;
        fillMenuOpen = false;
      }
      return;
    }
    const k = e.key.toLowerCase();
    if (k === "f" && doc) {
      e.preventDefault();
      findOpen = true;
      showReplace = false;
      findBarRef?.focusFind();
    } else if (k === "h" && doc) {
      e.preventDefault();
      findOpen = true;
      showReplace = true;
      findBarRef?.focusFind();
    } else if (k === "g" && doc) {
      e.preventDefault();
      gotoModalOpen = true;
    } else if (k === "s" && doc) {
      e.preventDefault();
      handleDownload();
    }
  }

  // Search & Replace logic
  function cancelSearch() {
    searchAbort?.abort();
    searchAbort = null;
    isSearching = false;
  }

  async function runSearch() {
    if (!doc || !searchQuery.trim()) {
      searchMatches = [];
      activeMatchIndex = -1;
      searchError = "";
      return;
    }

    cancelSearch();
    searchError = "";
    searchProgress = 0;
    isSearching = true;
    const ac = new AbortController();
    searchAbort = ac;

    try {
      let result;
      if (searchMode === "hex") {
        const pattern = parseHexPattern(searchQuery);
        if (!pattern || pattern.length === 0) {
          searchError = t("hex.find.invalidHex");
          isSearching = false;
          return;
        }
        result = await doc.searchHex(pattern, (p) => (searchProgress = p), ac.signal);
      } else {
        result = await doc.searchText(
          searchQuery,
          { caseSensitive: searchCaseSensitive, regex: searchUseRegex },
          (p) => (searchProgress = p),
          ac.signal,
        );
      }

      if (ac.signal.aborted || result.cancelled) {
        isSearching = false;
        return;
      }

      searchMatches = result.matches;
      searchTruncated = result.truncated;
      isSearching = false;

      if (result.matches.length > 0) {
        // Jump to first match at or after cursorOffset
        let idx = result.matches.findIndex((m) => m.offset >= cursorOffset);
        if (idx < 0) idx = 0;
        selectMatch(idx);
      } else {
        activeMatchIndex = -1;
      }
    } catch (err) {
      isSearching = false;
      searchError = err instanceof Error ? err.message : String(err);
    }
  }

  function selectMatch(idx: number) {
    if (searchMatches.length === 0) return;
    const wrapped = ((idx % searchMatches.length) + searchMatches.length) % searchMatches.length;
    activeMatchIndex = wrapped;
    const m = searchMatches[wrapped];
    selectionAnchor = m.offset;
    cursorOffset = m.offset + m.length - 1;
    nibbleIndex = 0;
    ensureOffsetVisible(m.offset);
  }

  function getReplaceBytes(): Uint8Array | null {
    if (searchMode === "hex") {
      return parseHexBytes(replaceText);
    }
    return new TextEncoder().encode(replaceText);
  }

  function handleReplaceOne() {
    if (!doc || activeMatchIndex < 0 || activeMatchIndex >= searchMatches.length) return;
    const bytes = getReplaceBytes();
    if (!bytes) return;
    const m = searchMatches[activeMatchIndex];
    doc.splice(m.offset, m.length, bytes, m.offset);
    docRevision = doc.revision;
    cursorOffset = m.offset;
    selectionAnchor = null;
    void runSearch();
  }

  function handleReplaceAll() {
    if (!doc || searchMatches.length === 0) return;
    const bytes = getReplaceBytes();
    if (!bytes) return;
    // Apply from end to start so earlier offsets remain valid
    const count = searchMatches.length;
    for (let i = searchMatches.length - 1; i >= 0; i--) {
      const m = searchMatches[i];
      doc.splice(m.offset, m.length, bytes, m.offset);
    }
    docRevision = doc.revision;
    searchMatches = [];
    activeMatchIndex = -1;
    selectionAnchor = null;
    showToast(t("hex.toast.replacedAll", { count: String(count) }));
  }

  // Drag & Drop
  function handleDragOver(e: DragEvent) {
    e.preventDefault();
    isDraggingFile = true;
  }

  function handleDragLeave(e: DragEvent) {
    if (e.currentTarget === e.target) {
      isDraggingFile = false;
    }
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDraggingFile = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      handleFileSelected(file);
    }
  }

  // Rows array for current virtual window
  let renderedRowIndices = $derived.by(() => {
    const count = Math.max(0, virtualInfo.endRow - virtualInfo.startRow);
    const out = new Array<number>(count);
    for (let i = 0; i < count; i++) out[i] = virtualInfo.startRow + i;
    return out;
  });

  let columnIndices = $derived(Array.from({ length: bytesPerRow }, (_, i) => i));
</script>

<svelte:window
  onkeydown={handleWindowKeydown}
  onmouseup={handleWindowPointerUp}
  onclick={() => {
    copyMenuOpen = false;
    fillMenuOpen = false;
  }}
/>

<input
  bind:this={fileInputEl}
  type="file"
  class="hidden-input"
  onchange={handleFileInputChange}
/>

<div
  class="hex-workbench"
  class:dragging={isDraggingFile}
  ondragover={handleDragOver}
  ondragleave={handleDragLeave}
  ondrop={handleDrop}
  role="region"
  aria-label={t("tool.hex-editor.name")}
>
  <!-- Top Toolbar -->
  <div class="hex-toolbar">
    <div class="tb-group">
      <button type="button" class="btn btn-sm btn-primary" onclick={() => fileInputEl?.click()}>
        <Icon name="folder-open" size={14} />
        <span>{t("hex.action.open")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={() => (newFileModalOpen = true)}>
        <Icon name="file-plus" size={14} />
        <span>{t("hex.action.new")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={handleLoadSample}>
        <Icon name="sparkles" size={14} />
        <span>{t("hex.action.sample")}</span>
      </button>
    </div>

    {#if doc}
      <div class="tb-sep"></div>

      <div class="tb-group">
        <button
          type="button"
          class="btn btn-sm"
          onclick={handleDownload}
          title={t("hex.action.saveHint")}
        >
          <Icon name="download" size={14} />
          <span>{t("hex.action.save")}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost icon-only"
          disabled={!canUndo}
          onclick={handleUndo}
          title="{t('hex.action.undo')} (Ctrl+Z)"
        >
          <Icon name="undo" size={15} />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost icon-only"
          disabled={!canRedo}
          onclick={handleRedo}
          title="{t('hex.action.redo')} (Ctrl+Y)"
        >
          <Icon name="redo" size={15} />
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost icon-only"
          disabled={!isDirty}
          onclick={handleRevert}
          title={t("hex.action.revert")}
        >
          <Icon name="refresh" size={14} />
        </button>
      </div>

      <div class="tb-sep"></div>

      <div class="tb-group">
        <button
          type="button"
          class="btn btn-sm"
          class:active-pill={findOpen}
          onclick={() => {
            findOpen = !findOpen;
            if (findOpen) findBarRef?.focusFind();
          }}
          title="{t('hex.find.title')} (Ctrl+F)"
        >
          <Icon name="search" size={14} />
          <span class="hide-sm">{t("hex.action.find")}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => (gotoModalOpen = true)}
          title="{t('hex.goto.title')} (Ctrl+G)"
        >
          <Icon name="arrow-right" size={14} />
          <span class="hide-sm">{t("hex.action.goto")}</span>
        </button>

        <!-- Edit / Fill / Insert Popover -->
        <div class="dropdown-wrap" onclick={(e) => e.stopPropagation()} role="presentation">
          <button
            type="button"
            class="btn btn-sm"
            class:active-pill={fillMenuOpen}
            onclick={() => {
              fillMenuOpen = !fillMenuOpen;
              copyMenuOpen = false;
            }}
          >
            <Icon name="pencil" size={14} />
            <span class="hide-sm">{t("hex.action.bytes")}</span>
          </button>
          {#if fillMenuOpen}
            <div class="popover-panel">
              <div class="popover-row">
                <label class="popover-label" for="hex-fill-byte">{t("hex.fill.byteHex")}</label>
                <input
                  id="hex-fill-byte"
                  type="text"
                  class="input mono pop-input-sm"
                  maxlength="2"
                  bind:value={fillHexByte}
                />
                <button type="button" class="btn btn-sm btn-primary" onclick={handleFillSelection}>
                  {selectionRange ? t("hex.fill.fillSel", { count: String(selectionRange.length) }) : t("hex.fill.fillByte")}
                </button>
              </div>
              <div class="popover-divider"></div>
              <div class="popover-row">
                <label class="popover-label" for="hex-ins-count">{t("hex.fill.insertCount")}</label>
                <input
                  id="hex-ins-count"
                  type="number"
                  class="input mono pop-input-md"
                  min="1"
                  max="16777216"
                  bind:value={insertCount}
                />
                <button type="button" class="btn btn-sm" onclick={handleInsertZeroBytes}>
                  {t("hex.fill.insert")}
                </button>
              </div>
            </div>
          {/if}
        </div>

        <!-- Copy As Dropdown -->
        <div class="dropdown-wrap" onclick={(e) => e.stopPropagation()} role="presentation">
          <button
            type="button"
            class="btn btn-sm"
            class:active-pill={copyMenuOpen}
            onclick={() => {
              copyMenuOpen = !copyMenuOpen;
              fillMenuOpen = false;
            }}
          >
            <Icon name="copy" size={14} />
            <span class="hide-sm">{t("hex.action.copyAs")}</span>
            <Icon name="chevron-down" size={12} />
          </button>
          {#if copyMenuOpen}
            <div class="dropdown-menu">
              <button type="button" class="dropdown-item" onclick={() => handleCopyAs("hex")}>
                {t("hex.copy.hexSpaced")}
              </button>
              <button type="button" class="dropdown-item" onclick={() => handleCopyAs("hex-compact")}>
                {t("hex.copy.hexCompact")}
              </button>
              <button type="button" class="dropdown-item" onclick={() => handleCopyAs("utf8")}>
                {t("hex.copy.utf8")}
              </button>
              <button type="button" class="dropdown-item" onclick={() => handleCopyAs("base64")}>
                Base64
              </button>
              <button type="button" class="dropdown-item" onclick={() => handleCopyAs("c-array")}>
                {t("hex.copy.cArray")}
              </button>
            </div>
          {/if}
        </div>
      </div>

      <div class="toolbar-spacer"></div>

      <!-- View Options -->
      <div class="tb-group view-opts">
        <label class="inline-select" title={t("hex.opt.bytesPerRow")}>
          <span class="opt-label">{t("hex.opt.cols")}</span>
          <select
            class="mini-select mono"
            value={bytesPerRow}
            onchange={(e) => {
              bytesPerRow = Number(e.currentTarget.value) as 8 | 16 | 24 | 32;
              ensureOffsetVisible(cursorOffset);
            }}
          >
            <option value={8}>8</option>
            <option value={16}>16</option>
            <option value={24}>24</option>
            <option value={32}>32</option>
          </select>
        </label>

        <label class="inline-select" title={t("hex.opt.groupSize")}>
          <span class="opt-label">{t("hex.opt.group")}</span>
          <select
            class="mini-select mono"
            value={groupSize}
            onchange={(e) => (groupSize = Number(e.currentTarget.value) as 1 | 2 | 4 | 8)}
          >
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={4}>4</option>
            <option value={8}>8</option>
          </select>
        </label>

        <button
          type="button"
          class="btn btn-sm btn-ghost mono"
          onclick={() => (uppercaseHex = !uppercaseHex)}
          title={t("hex.opt.hexCase")}
        >
          {uppercaseHex ? "AA" : "aa"}
        </button>

        <button
          type="button"
          class="btn btn-sm btn-ghost mono"
          onclick={() => (offsetRadix = offsetRadix === "hex" ? "dec" : "hex")}
          title={t("hex.opt.offsetRadix")}
        >
          {offsetRadix === "hex" ? "0x" : "10"}
        </button>

        <button
          type="button"
          class="btn btn-sm btn-ghost"
          class:active-pill={showAscii}
          onclick={() => (showAscii = !showAscii)}
          title={t("hex.opt.toggleAscii")}
        >
          ASCII
        </button>

        <button
          type="button"
          class="btn btn-sm btn-ghost"
          class:active-pill={showInspector}
          onclick={() => (showInspector = !showInspector)}
          title={t("hex.opt.toggleInspector")}
        >
          <Icon name="columns" size={14} />
        </button>
      </div>
    {/if}
  </div>

  <!-- Find & Replace Bar -->
  {#if doc}
    <FindReplaceBar
      bind:this={findBarRef}
      open={findOpen}
      {showReplace}
      mode={searchMode}
      query={searchQuery}
      {replaceText}
      caseSensitive={searchCaseSensitive}
      useRegex={searchUseRegex}
      searching={isSearching}
      progress={searchProgress}
      matches={searchMatches}
      truncated={searchTruncated}
      {activeMatchIndex}
      error={searchError}
      onClose={() => {
        findOpen = false;
        cancelSearch();
        editorGridEl?.focus();
      }}
      onToggleReplace={() => (showReplace = !showReplace)}
      onModeChange={(m) => {
        searchMode = m;
        searchMatches = [];
        activeMatchIndex = -1;
        searchError = "";
      }}
      onQueryChange={(v) => {
        searchQuery = v;
        searchError = "";
      }}
      onReplaceTextChange={(v) => (replaceText = v)}
      onCaseSensitiveChange={(v) => (searchCaseSensitive = v)}
      onUseRegexChange={(v) => (searchUseRegex = v)}
      onSearch={runSearch}
      onCancelSearch={cancelSearch}
      onPrevMatch={() => selectMatch(activeMatchIndex - 1)}
      onNextMatch={() => selectMatch(activeMatchIndex + 1)}
      onReplaceOne={handleReplaceOne}
      onReplaceAll={handleReplaceAll}
    />
  {/if}

  <!-- Main Workspace Body -->
  <div class="hex-body">
    {#if !doc}
      <!-- Welcome / Dropzone -->
      <div class="empty-state">
        <div class="empty-icon">
          <Icon name="binary" size={40} />
        </div>
        <h2>{t("hex.empty.title")}</h2>
        <p class="empty-desc">{t("hex.empty.desc")}</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-primary" onclick={() => fileInputEl?.click()}>
            <Icon name="folder-open" size={16} />
            <span>{t("hex.action.open")}</span>
          </button>
          <button type="button" class="btn" onclick={() => (newFileModalOpen = true)}>
            <Icon name="file-plus" size={16} />
            <span>{t("hex.action.new")}</span>
          </button>
          <button type="button" class="btn" onclick={handleLoadSample}>
            <Icon name="sparkles" size={16} />
            <span>{t("hex.action.sample")}</span>
          </button>
        </div>
        <div class="empty-notes">
          <span>{t("hex.empty.memoryNote")}</span>
          <span>·</span>
          <span>{t("hex.empty.largeFileNote")}</span>
        </div>
      </div>
    {:else}
      <!-- Hex + Decoded Text Editor Pane -->
      <div
        bind:this={editorGridEl}
        class="hex-editor-pane"
        tabindex="0"
        role="grid"
        aria-label={t("tool.hex-editor.name")}
        onkeydown={handleGridKeydown}
        onpaste={(e) => {
          const text = e.clipboardData?.getData("text");
          if (text) {
            e.preventDefault();
            void handlePasteText(text);
          }
        }}
      >
        <!-- Sticky Column Header -->
        <div bind:this={colHeaderEl} class="hex-col-header mono">
          <div class="col-offset-hdr" style="min-width: {offsetDigits + 2}ch">
            {offsetRadix === "hex" ? "Offset (h)" : "Offset (d)"}
          </div>
          <div class="col-hex-hdr">
            {#each columnIndices as col}
              <span
                class="hex-hdr-cell"
                class:active-col={col === activeColumn}
                class:group-gap={col > 0 && col % groupSize === 0}
              >
                {byteToHex(col, uppercaseHex)}
              </span>
            {/each}
          </div>
          {#if showAscii}
            <div class="col-ascii-hdr">{t("hex.decodedText")}</div>
          {/if}
        </div>

        <!-- Virtual Scroll Container -->
        <div
          bind:this={scrollEl}
          class="hex-scroll"
          role="presentation"
          onscroll={handleScroll}
          onwheel={handleWheel}
          onmouseleave={() => (hoveredOffset = null)}
        >
          <div class="hex-spacer" style="height: {scrollHeight}px">
            <div
              class="hex-viewport mono"
              style="transform: translateY({virtualInfo.innerOffset}px)"
            >
              {#each renderedRowIndices as rowIdx (rowIdx)}
                {@const rowOffset = rowIdx * bytesPerRow}
                <div class="hex-row" class:active-row={rowIdx === activeRow} style="height: {ROW_HEIGHT}px">
                  <!-- Address / Offset -->
                  <div class="cell-offset" style="min-width: {offsetDigits + 2}ch">
                    {formatOffset(rowOffset, offsetRadix, offsetDigits)}
                  </div>

                  <!-- Hex Bytes -->
                  <div class="cell-hex-group">
                    {#each columnIndices as col}
                      {@const byteOff = rowOffset + col}
                      {@const rel = byteOff - windowStart}
                      {@const hasByte = byteOff < fileLength}
                      {@const isEofSlot = byteOff === fileLength}
                      {@const inWindow = rel >= 0 && rel < windowData.byteLength}
                      {@const val = hasByte && inWindow ? windowData[rel] : 0}
                      {@const isMod = hasByte && inWindow && windowModified[rel] === 1}
                      {@const isCursor = byteOff === cursorOffset}
                      {@const isSelected =
                        selectionRange !== null && byteOff >= selectionRange.start && byteOff <= selectionRange.end}
                      {@const isHovered = hoveredOffset === byteOff}
                      {@const matchKind = visibleMatchMap.get(byteOff)}
                      {@const isInspectorSpan =
                        inspectorHoverSpan > 0 &&
                        byteOff >= cursorOffset &&
                        byteOff < cursorOffset + inspectorHoverSpan &&
                        hasByte}
                      {@const hexStr = hasByte ? (inWindow ? byteToHex(val, uppercaseHex) : "..") : isEofSlot ? "++" : ""}

                      {#if hasByte || isEofSlot}
                        <span
                          class="hex-byte"
                          class:group-gap={col > 0 && col % groupSize === 0}
                          class:is-null={hasByte && inWindow && val === 0}
                          class:is-eof={isEofSlot}
                          class:is-modified={isMod}
                          class:is-selected={isSelected}
                          class:is-hovered={isHovered}
                          class:is-match={matchKind === "match"}
                          class:is-active-match={matchKind === "active"}
                          class:is-inspector-span={isInspectorSpan}
                          class:is-cursor={isCursor && focusPane === "hex"}
                          class:is-cursor-secondary={isCursor && focusPane === "ascii"}
                          onmousedown={(e) => handleBytePointerDown(byteOff, "hex", e)}
                          onmouseenter={() => handleBytePointerEnter(byteOff)}
                          role="gridcell"
                          tabindex="-1"
                        >
                          {#if isCursor && focusPane === "hex" && hexStr.length === 2}
                            <span class:nibble-active={nibbleIndex === 0}>{hexStr[0]}</span><span
                              class:nibble-active={nibbleIndex === 1}>{hexStr[1]}</span
                            >
                          {:else}
                            {hexStr}
                          {/if}
                        </span>
                      {:else}
                        <span
                          class="hex-byte is-empty"
                          class:group-gap={col > 0 && col % groupSize === 0}
                        ></span>
                      {/if}
                    {/each}
                  </div>

                  <!-- Decoded Text (ASCII) -->
                  {#if showAscii}
                    <div class="cell-ascii-group">
                      {#each columnIndices as col}
                        {@const byteOff = rowOffset + col}
                        {@const rel = byteOff - windowStart}
                        {@const hasByte = byteOff < fileLength}
                        {@const isEofSlot = byteOff === fileLength}
                        {@const inWindow = rel >= 0 && rel < windowData.byteLength}
                        {@const val = hasByte && inWindow ? windowData[rel] : 0}
                        {@const isPrintable = hasByte && inWindow && val >= 0x20 && val <= 0x7e}
                        {@const isMod = hasByte && inWindow && windowModified[rel] === 1}
                        {@const isCursor = byteOff === cursorOffset}
                        {@const isSelected =
                          selectionRange !== null && byteOff >= selectionRange.start && byteOff <= selectionRange.end}
                        {@const isHovered = hoveredOffset === byteOff}
                        {@const matchKind = visibleMatchMap.get(byteOff)}

                        {#if hasByte || isEofSlot}
                          <span
                            class="ascii-char"
                            class:non-printable={hasByte && !isPrintable}
                            class:is-eof={isEofSlot}
                            class:is-modified={isMod}
                            class:is-selected={isSelected}
                            class:is-hovered={isHovered}
                            class:is-match={matchKind === "match"}
                            class:is-active-match={matchKind === "active"}
                            class:is-cursor={isCursor && focusPane === "ascii"}
                            class:is-cursor-secondary={isCursor && focusPane === "hex"}
                            onmousedown={(e) => handleBytePointerDown(byteOff, "ascii", e)}
                            onmouseenter={() => handleBytePointerEnter(byteOff)}
                            role="gridcell"
                            tabindex="-1"
                          >
                            {hasByte ? (inWindow ? byteToAscii(val) : " ") : "·"}
                          </span>
                        {:else}
                          <span class="ascii-char is-empty"></span>
                        {/if}
                      {/each}
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          </div>

          {#if windowLoading}
            <div class="loading-pill">{t("hex.loadingChunk")}</div>
          {/if}
        </div>
      </div>

      <!-- Right Data Inspector Sidebar -->
      {#if showInspector}
        <div class="inspector-pane">
          <DataInspector
            bytes={inspectorBytes}
            offset={cursorOffset}
            hasData={cursorOffset < fileLength}
            {littleEndian}
            onEndianChange={(le) => (littleEndian = le)}
            onApplyEdit={handleInspectorApplyEdit}
            onHoverByteSpan={(span) => (inspectorHoverSpan = span)}
          />
        </div>
      {/if}
    {/if}
  </div>

  <!-- VS Code-style Bottom Status Bar -->
  <div class="hex-statusbar mono">
    <div class="status-left">
      {#if doc}
        <span class="status-item file-name" title={doc.fileName}>
          {#if isDirty}
            <span class="dirty-dot" title={t("hex.status.unsaved")}>●</span>
          {/if}
          {doc.fileName}
        </span>
        <span class="status-sep">|</span>
        <span class="status-item" title={`${fileLength.toLocaleString()} bytes`}>
          {formatFileSize(fileLength)} ({fileLength.toLocaleString()} B)
        </span>
        {#if modifiedByteCount > 0}
          <span class="status-sep">|</span>
          <span class="status-item status-modified">
            {t("hex.status.modifiedBytes", { count: String(modifiedByteCount) })}
          </span>
        {/if}
      {:else}
        <span class="status-item">{t("hex.status.noFile")}</span>
      {/if}
    </div>

    <div class="status-right">
      {#if statusToast}
        <span class="status-toast">{statusToast}</span>
      {/if}
      {#if doc}
        <button
          type="button"
          class="status-btn"
          onclick={() => (gotoModalOpen = true)}
          title={t("hex.goto.title")}
        >
          Offset: 0x{cursorOffset.toString(16).toUpperCase()} ({cursorOffset})
        </button>
        {#if selectionRange}
          <span class="status-sep">|</span>
          <span class="status-item status-sel">
            {t("hex.status.selected", {
              count: String(selectionRange.length),
              range: `0x${selectionRange.start.toString(16).toUpperCase()}–0x${selectionRange.end.toString(16).toUpperCase()}`,
            })}
          </span>
        {/if}
        <span class="status-sep">|</span>
        <button
          type="button"
          class="status-btn mode-badge"
          class:is-insert={editMode === "insert"}
          onclick={() => (editMode = editMode === "overwrite" ? "insert" : "overwrite")}
          title={t("hex.status.toggleMode")}
        >
          {editMode === "overwrite" ? "OVR" : "INS"}
        </button>
        <span class="status-sep">|</span>
        <span class="status-item">{focusPane === "hex" ? "HEX" : "ASCII"}</span>
      {/if}
    </div>
  </div>

  {#if isDraggingFile}
    <div class="drop-overlay">
      <div class="drop-card">
        <Icon name="upload" size={32} />
        <span>{t("hex.dropHere")}</span>
      </div>
    </div>
  {/if}
</div>

<NewFileModal
  open={newFileModalOpen}
  onClose={() => (newFileModalOpen = false)}
  onCreate={(data, name) => {
    openSource(data, name);
    showToast(t("hex.toast.created", { name, size: formatFileSize(data.byteLength) }));
  }}
/>

<GoToOffsetModal
  open={gotoModalOpen}
  currentOffset={cursorOffset}
  fileSize={fileLength}
  defaultRadix={offsetRadix}
  onClose={() => (gotoModalOpen = false)}
  onJump={jumpToOffset}
/>

<style>
  .hidden-input {
    display: none;
  }

  .hex-workbench {
    position: relative;
    display: flex;
    flex-direction: column;
    height: calc(100dvh - var(--header-height) - 48px);
    min-height: 520px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
    box-shadow: var(--shadow-sm);
  }

  @media (max-width: 960px) {
    .hex-workbench {
      height: calc(100dvh - var(--header-height) - 86px);
      min-height: 460px;
    }
  }

  /* Toolbar */
  .hex-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .tb-group {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }

  .tb-sep {
    width: 1px;
    height: 20px;
    background: var(--border-strong);
    margin: 0 2px;
  }

  .icon-only {
    padding: 5px 7px;
  }

  .active-pill {
    background: var(--primary-soft) !important;
    color: var(--primary) !important;
    border-color: color-mix(in srgb, var(--primary) 40%, transparent) !important;
  }

  .inline-select {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .opt-label {
    font-size: 11px;
    color: var(--text-muted);
  }

  .mini-select {
    padding: 3px 6px;
    font-size: 12px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: 5px;
    color: var(--text);
  }

  .dropdown-wrap {
    position: relative;
  }

  .dropdown-menu {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    min-width: 170px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-lg);
    padding: 4px;
    z-index: 40;
    display: flex;
    flex-direction: column;
  }

  .dropdown-item {
    border: none;
    background: transparent;
    text-align: left;
    padding: 6px 10px;
    font-size: 12px;
    border-radius: 4px;
    color: var(--text);
  }

  .dropdown-item:hover {
    background: var(--bg-subtle);
  }

  .popover-panel {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 10px 12px;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 280px;
  }

  .popover-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .popover-label {
    font-size: 12px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .pop-input-sm {
    width: 48px;
    padding: 4px 6px;
    text-align: center;
  }

  .pop-input-md {
    width: 78px;
    padding: 4px 6px;
  }

  .popover-divider {
    height: 1px;
    background: var(--border);
  }

  /* Main Body */
  .hex-body {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .empty-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 32px 20px;
    gap: 12px;
  }

  .empty-icon {
    width: 68px;
    height: 68px;
    border-radius: 16px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .empty-state h2 {
    margin: 4px 0 0;
    font-size: 18px;
    font-weight: 600;
  }

  .empty-desc {
    margin: 0;
    max-width: 460px;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .empty-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-top: 6px;
  }

  .empty-notes {
    margin-top: 8px;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-muted);
  }

  /* Editor Grid */
  .hex-editor-pane {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    outline: none;
    background: var(--bg);
    user-select: none;
  }

  .hex-col-header {
    display: flex;
    align-items: center;
    padding: 6px 12px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    flex-shrink: 0;
    overflow: hidden;
  }

  .col-offset-hdr {
    flex-shrink: 0;
    padding-right: 14px;
    margin-right: 12px;
    border-right: 1px solid var(--border);
  }

  .col-hex-hdr {
    display: flex;
    align-items: center;
    flex-shrink: 0;
  }

  .hex-hdr-cell {
    display: inline-block;
    width: 24px;
    text-align: center;
    border-radius: 3px;
  }

  .hex-hdr-cell.active-col {
    color: var(--primary);
    background: var(--primary-soft);
  }

  .col-ascii-hdr {
    margin-left: 16px;
    padding-left: 14px;
    border-left: 1px solid var(--border);
    white-space: nowrap;
  }

  .hex-scroll {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
  }

  .hex-spacer {
    position: relative;
    min-width: fit-content;
  }

  .hex-viewport {
    position: sticky;
    top: 0;
    left: 0;
    padding: 0 12px;
    will-change: transform;
  }

  .hex-row {
    display: flex;
    align-items: center;
    font-size: 13px;
    line-height: 24px;
    white-space: nowrap;
  }

  .hex-row.active-row {
    background: color-mix(in srgb, var(--primary-soft) 35%, transparent);
  }

  .cell-offset {
    flex-shrink: 0;
    color: var(--text-muted);
    padding-right: 14px;
    margin-right: 12px;
    border-right: 1px solid var(--border);
  }

  .hex-row.active-row .cell-offset {
    color: var(--primary);
    font-weight: 600;
  }

  .cell-hex-group {
    display: flex;
    align-items: center;
    flex-shrink: 0;
  }

  .hex-byte {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 21px;
    border-radius: 3px;
    cursor: text;
    color: var(--text);
  }

  .group-gap {
    margin-left: 8px;
  }

  .hex-byte.is-null {
    color: var(--text-muted);
    opacity: 0.72;
  }

  .hex-byte.is-eof,
  .ascii-char.is-eof {
    color: var(--text-muted);
    opacity: 0.45;
  }

  .hex-byte.is-empty,
  .ascii-char.is-empty {
    pointer-events: none;
  }

  .cell-ascii-group {
    display: flex;
    align-items: center;
    margin-left: 16px;
    padding-left: 14px;
    border-left: 1px solid var(--border);
    flex-shrink: 0;
  }

  .ascii-char {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 9.5px;
    height: 21px;
    border-radius: 2px;
    cursor: text;
    color: var(--text);
  }

  .ascii-char.non-printable {
    color: var(--text-muted);
    opacity: 0.55;
  }

  /* Highlights (VS Code Hex Editor semantics) */
  .hex-byte.is-hovered,
  .ascii-char.is-hovered {
    background: var(--bg-hover);
  }

  .hex-byte.is-inspector-span {
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary) 65%, transparent);
  }

  .hex-byte.is-modified,
  .ascii-char.is-modified {
    background: var(--warning-soft);
    color: var(--warning);
    opacity: 1;
    font-weight: 600;
  }

  .hex-byte.is-match,
  .ascii-char.is-match {
    background: var(--success-soft);
    color: var(--success);
    opacity: 1;
  }

  .hex-byte.is-active-match,
  .ascii-char.is-active-match {
    background: var(--success);
    color: #ffffff;
    opacity: 1;
  }

  .hex-byte.is-selected,
  .ascii-char.is-selected {
    background: var(--primary-soft);
    color: var(--text);
    opacity: 1;
  }

  .hex-byte.is-selected.is-modified,
  .ascii-char.is-selected.is-modified {
    background: color-mix(in srgb, var(--primary-soft) 60%, var(--warning-soft));
    color: var(--warning);
  }

  .hex-byte.is-cursor,
  .ascii-char.is-cursor {
    background: var(--primary) !important;
    color: var(--primary-text) !important;
    opacity: 1 !important;
    font-weight: 700;
  }

  .hex-byte.is-cursor-secondary,
  .ascii-char.is-cursor-secondary {
    box-shadow: inset 0 0 0 1.5px var(--primary);
    background: var(--primary-soft);
    color: var(--text);
    opacity: 1;
  }

  .nibble-active {
    text-decoration: underline;
    text-underline-offset: 2px;
    text-decoration-thickness: 2px;
  }

  .loading-pill {
    position: sticky;
    bottom: 10px;
    left: 12px;
    display: inline-block;
    padding: 3px 10px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    font-size: 11px;
    color: var(--text-muted);
    box-shadow: var(--shadow-sm);
  }

  /* Inspector Sidebar */
  .inspector-pane {
    width: 280px;
    flex-shrink: 0;
    min-height: 0;
  }

  @media (max-width: 960px) {
    .hex-body {
      flex-direction: column;
    }
    .inspector-pane {
      width: 100%;
      height: 220px;
      border-left: none;
      border-top: 1px solid var(--border);
    }
    .hide-sm {
      display: none;
    }
  }

  /* Status Bar */
  .hex-statusbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 12px;
    background: var(--bg-subtle);
    border-top: 1px solid var(--border);
    font-size: 11px;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .status-left,
  .status-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .status-item {
    white-space: nowrap;
  }

  .file-name {
    font-weight: 600;
    color: var(--text);
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .dirty-dot {
    color: var(--warning);
    margin-right: 4px;
  }

  .status-sep {
    color: var(--border-strong);
  }

  .status-modified {
    color: var(--warning);
    font-weight: 600;
  }

  .status-sel {
    color: var(--primary);
  }

  .status-toast {
    color: var(--success);
    font-weight: 600;
    margin-right: 6px;
  }

  .status-btn {
    border: none;
    background: transparent;
    padding: 1px 5px;
    border-radius: 3px;
    color: var(--text-secondary);
    font-size: 11px;
  }

  .status-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .mode-badge {
    font-weight: 700;
    color: var(--primary);
  }

  .mode-badge.is-insert {
    background: var(--warning-soft);
    color: var(--warning);
  }

  /* Drag Overlay */
  .drop-overlay {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--primary) 14%, var(--bg) 80%);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 50;
    pointer-events: none;
  }

  .drop-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 28px 40px;
    border-radius: var(--radius-lg);
    border: 2px dashed var(--primary);
    background: var(--bg-elevated);
    color: var(--primary);
    font-weight: 600;
    box-shadow: var(--shadow-lg);
  }
</style>
