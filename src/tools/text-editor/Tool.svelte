<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import FindReplaceBar from "./FindReplaceBar.svelte";
  import {
    ENCODING_OPTIONS,
    decodeBytes,
    detectEncoding,
    detectEol,
    encodeText,
    getEncodingOption,
    normalizeToLf,
    type EncodingId,
    type EolType,
  } from "./encoding";
  import {
    LANGUAGE_OPTIONS,
    detectLanguageFromFilename,
    highlightCode,
    type LanguageId,
  } from "./languages";
  import { formatCodeWithPrettier, isPrettierSupported } from "./prettier-format";

  // Minimal File System Access API typings (not in standard TS dom lib in all versions)
  type FSPermissionState = "granted" | "denied" | "prompt";

  interface FSFileHandle {
    readonly name: string;
    getFile(): Promise<File>;
    queryPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<FSPermissionState>;
    requestPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<FSPermissionState>;
    createWritable(): Promise<{
      write(data: BufferSource | Blob | string): Promise<void>;
      close(): Promise<void>;
    }>;
  }

  interface FSWindow extends Window {
    showOpenFilePicker?: (options?: {
      multiple?: boolean;
      excludeAcceptAllOption?: boolean;
      types?: Array<{ description?: string; accept: Record<string, string[]> }>;
    }) => Promise<FSFileHandle[]>;
    showSaveFilePicker?: (options?: {
      suggestedName?: string;
      types?: Array<{ description?: string; accept: Record<string, string[]> }>;
    }) => Promise<FSFileHandle>;
  }

  const MAX_HIGHLIGHT_CHARS = 500_000;

  const hasFileSystemAccess =
    typeof window !== "undefined" && typeof (window as FSWindow).showOpenFilePicker === "function";

  // Purely in-memory document state (never persisted to localStorage / IndexedDB)
  let fileName = $state("untitled.txt");
  let content = $state("");
  let encoding = $state<EncodingId>("utf-8");
  let detectedEncodingInfo = $state<string>("");
  let eol = $state<EolType>("LF");
  let language = $state<LanguageId>("plaintext");
  let fileHandle = $state<FSFileHandle | null>(null);
  let originalBytes = $state<Uint8Array | null>(null);
  let isDirty = $state(false);
  let isSaving = $state(false);
  let isFormatting = $state(false);
  let isDraggingFile = $state(false);

  // Editor display preferences (in-memory)
  let wordWrap = $state(false);
  let fontSize = $state(13);
  let tabSize = $state<2 | 4>(2);

  // Cursor / selection state
  let cursorLine = $state(1);
  let cursorCol = $state(1);
  let selectionLength = $state(0);

  // Find & Replace state
  let findOpen = $state(false);
  let showReplace = $state(false);
  let findQuery = $state("");
  let replaceText = $state("");
  let findCaseSensitive = $state(false);
  let findWholeWord = $state(false);
  let findUseRegex = $state(false);
  let activeMatchIndex = $state(0);

  // Feedback banner / toast
  let statusMsg = $state("");
  let statusKind = $state<"info" | "success" | "error">("info");
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  // DOM refs
  let textareaEl = $state<HTMLTextAreaElement | null>(null);
  let highlightPreEl = $state<HTMLPreElement | null>(null);
  let gutterInnerEl = $state<HTMLDivElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let findBarRef = $state<{ focusFind: () => void } | null>(null);

  // Derived document metrics
  let lineCount = $derived.by(() => {
    if (!content) return 1;
    let count = 1;
    for (let i = 0; i < content.length; i++) {
      if (content.charCodeAt(i) === 10) count++;
    }
    return count;
  });

  let lineNumbers = $derived.by(() => {
    const arr = new Array<number>(lineCount);
    for (let i = 0; i < lineCount; i++) arr[i] = i + 1;
    return arr;
  });

  let gutterWidthCh = $derived(Math.max(3, String(lineCount).length + 1));

  let highlightDisabledBySize = $derived(content.length > MAX_HIGHLIGHT_CHARS);
  let useHighlightOverlay = $derived(language !== "plaintext" && !highlightDisabledBySize);

  let highlightedHtml = $derived.by(() => {
    if (!useHighlightOverlay) return "";
    return highlightCode(content, language);
  });

  let canFormat = $derived(isPrettierSupported(language, fileName));

  // Search matches
  let searchResult = $derived.by(() => {
    if (!findOpen || !findQuery) {
      return { matches: [] as Array<{ start: number; end: number }>, error: "" };
    }
    try {
      let pattern = findUseRegex ? findQuery : findQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (findWholeWord) {
        pattern = `\\b(?:${pattern})\\b`;
      }
      const flags = findCaseSensitive ? "g" : "gi";
      const re = new RegExp(pattern, flags);
      const matches: Array<{ start: number; end: number }> = [];
      let m: RegExpExecArray | null;
      const MAX_MATCHES = 20_000;
      while ((m = re.exec(content)) !== null) {
        matches.push({ start: m.index, end: m.index + m[0].length });
        if (m[0].length === 0) {
          re.lastIndex++;
        }
        if (matches.length >= MAX_MATCHES) break;
      }
      return { matches, error: "" };
    } catch (err) {
      return {
        matches: [] as Array<{ start: number; end: number }>,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  $effect(() => {
    const len = searchResult.matches.length;
    if (len === 0) {
      activeMatchIndex = 0;
    } else if (activeMatchIndex >= len) {
      activeMatchIndex = 0;
    }
  });

  onDestroy(() => {
    if (statusTimer) clearTimeout(statusTimer);
  });

  function showToast(msg: string, kind: "info" | "success" | "error" = "info", durationMs = 3000) {
    statusMsg = msg;
    statusKind = kind;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, durationMs);
  }

  function formatByteSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function updateCursorInfo() {
    if (!textareaEl) return;
    const start = textareaEl.selectionStart ?? 0;
    const end = textareaEl.selectionEnd ?? start;
    selectionLength = Math.abs(end - start);

    let line = 1;
    let lastNewline = -1;
    for (let i = 0; i < start; i++) {
      if (content.charCodeAt(i) === 10) {
        line++;
        lastNewline = i;
      }
    }
    cursorLine = line;
    cursorCol = start - lastNewline;
  }

  function syncScroll() {
    if (!textareaEl) return;
    const top = textareaEl.scrollTop;
    const left = textareaEl.scrollLeft;
    if (highlightPreEl) {
      highlightPreEl.scrollTop = top;
      highlightPreEl.scrollLeft = left;
    }
    if (gutterInnerEl) {
      gutterInnerEl.style.transform = `translateY(${-top}px)`;
    }
  }

  async function loadFileBytes(bytes: Uint8Array, name: string, handle: FSFileHandle | null) {
    const detected = detectEncoding(bytes);
    const decoded = decodeBytes(bytes, detected.encoding);
    const detectedLineEnding = detectEol(decoded);
    const normalized = normalizeToLf(decoded);
    const detectedLang = detectLanguageFromFilename(name);

    fileName = name;
    originalBytes = bytes;
    fileHandle = handle;
    encoding = detected.encoding;
    detectedEncodingInfo =
      detected.confidence < 100
        ? `${detected.detectedRaw} (${detected.confidence}%)`
        : detected.detectedRaw;
    eol = detectedLineEnding;
    language = detectedLang;
    content = normalized;
    isDirty = false;
    cursorLine = 1;
    cursorCol = 1;
    selectionLength = 0;

    await tick();
    if (textareaEl) {
      textareaEl.scrollTop = 0;
      textareaEl.scrollLeft = 0;
      textareaEl.setSelectionRange(0, 0);
      syncScroll();
    }

    showToast(
      t("te.openedToast", {
        name,
        encoding: getEncodingOption(detected.encoding).shortLabel,
        eol: detectedLineEnding,
      }),
      "success",
    );
  }

  function confirmDiscardIfDirty(): boolean {
    if (!isDirty) return true;
    return window.confirm(t("te.confirmDiscard"));
  }

  function handleNewFile() {
    if (!confirmDiscardIfDirty()) return;
    fileName = "untitled.txt";
    content = "";
    encoding = "utf-8";
    detectedEncodingInfo = "";
    eol = "LF";
    language = "plaintext";
    fileHandle = null;
    originalBytes = null;
    isDirty = false;
    cursorLine = 1;
    cursorCol = 1;
    selectionLength = 0;
    if (textareaEl) {
      textareaEl.scrollTop = 0;
      textareaEl.scrollLeft = 0;
      syncScroll();
      textareaEl.focus();
    }
    showToast(t("te.newFileCreated"), "info");
  }

  async function handleOpenFile() {
    if (!confirmDiscardIfDirty()) return;

    if (hasFileSystemAccess) {
      try {
        const fsWin = window as FSWindow;
        const handles = await fsWin.showOpenFilePicker!({
          multiple: false,
          excludeAcceptAllOption: false,
        });
        const handle = handles[0];
        if (!handle) return;
        const file = await handle.getFile();
        const bytes = new Uint8Array(await file.arrayBuffer());
        await loadFileBytes(bytes, file.name, handle);
      } catch (err) {
        if ((err as DOMException)?.name === "AbortError") return;
        showToast(
          t("te.openError", { msg: err instanceof Error ? err.message : String(err) }),
          "error",
          5000,
        );
      }
      return;
    }

    // Standard fallback for browsers without File System Access API
    fileInputEl?.click();
  }

  async function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await loadFileBytes(bytes, file.name, null);
    } catch (err) {
      showToast(
        t("te.openError", { msg: err instanceof Error ? err.message : String(err) }),
        "error",
        5000,
      );
    }
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDraggingFile = false;
    if (!e.dataTransfer) return;

    const item = e.dataTransfer.items?.[0];
    if (!item) return;

    if (!confirmDiscardIfDirty()) return;

    try {
      // Try to get a FileSystemFileHandle on Chrome so in-place Save works for dropped files too
      const maybeGetHandle = (
        item as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }
      ).getAsFileSystemHandle;
      if (hasFileSystemAccess && typeof maybeGetHandle === "function") {
        const handle = await maybeGetHandle.call(item);
        if (handle && handle.kind === "file") {
          const fsHandle = handle as unknown as FSFileHandle;
          const file = await fsHandle.getFile();
          const bytes = new Uint8Array(await file.arrayBuffer());
          await loadFileBytes(bytes, file.name, fsHandle);
          return;
        }
      }

      const file = e.dataTransfer.files?.[0];
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await loadFileBytes(bytes, file.name, null);
    } catch (err) {
      showToast(
        t("te.openError", { msg: err instanceof Error ? err.message : String(err) }),
        "error",
        5000,
      );
    }
  }

  async function handleSaveInPlace() {
    if (isSaving) return;
    const fsWin = window as FSWindow;

    // If no handle yet but File System Access API supports showSaveFilePicker, let user pick target file
    let targetHandle = fileHandle;
    if (!targetHandle && typeof fsWin.showSaveFilePicker === "function") {
      try {
        targetHandle = await fsWin.showSaveFilePicker({
          suggestedName: fileName || "untitled.txt",
        });
      } catch (err) {
        if ((err as DOMException)?.name === "AbortError") return;
        showToast(
          t("te.saveError", { msg: err instanceof Error ? err.message : String(err) }),
          "error",
          5000,
        );
        return;
      }
    }

    if (!targetHandle) {
      handleExportDownload();
      return;
    }

    isSaving = true;
    try {
      // showOpenFilePicker() only grants "read" permission by default;
      // explicitly verify/request "readwrite" permission before createWritable().
      if (typeof targetHandle.queryPermission === "function") {
        let perm = await targetHandle.queryPermission({ mode: "readwrite" });
        if (perm !== "granted" && typeof targetHandle.requestPermission === "function") {
          perm = await targetHandle.requestPermission({ mode: "readwrite" });
        }
        if (perm !== "granted") {
          showToast(t("te.savePermissionDenied"), "error", 5000);
          return;
        }
      }

      const encoded = encodeText(content, encoding, eol);
      const writable = await targetHandle.createWritable();
      await writable.write(encoded as unknown as BufferSource);
      await writable.close();

      fileHandle = targetHandle;
      fileName = targetHandle.name || fileName;
      originalBytes = encoded;
      isDirty = false;
      showToast(
        t("te.savedToast", {
          name: fileName,
          encoding: getEncodingOption(encoding).shortLabel,
          eol,
        }),
        "success",
      );
    } catch (err) {
      console.error("[TextEditor] Failed to save file:", err);
      showToast(
        t("te.saveError", { msg: err instanceof Error ? err.message : String(err) }),
        "error",
        5000,
      );
    } finally {
      isSaving = false;
    }
  }

  function handleExportDownload() {
    try {
      const encoded = encodeText(content, encoding, eol);
      const blob = new Blob([encoded as unknown as BlobPart], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = (fileName || "untitled.txt").trim() || "untitled.txt";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      isDirty = false;
      showToast(
        t("te.exportedToast", {
          name: a.download,
          encoding: getEncodingOption(encoding).shortLabel,
          eol,
        }),
        "success",
      );
    } catch (err) {
      showToast(
        t("te.saveError", { msg: err instanceof Error ? err.message : String(err) }),
        "error",
        5000,
      );
    }
  }

  function handleEncodingChange(next: EncodingId) {
    if (next === encoding) return;
    encoding = next;
    isDirty = true;
  }

  function handleReopenWithEncoding() {
    if (!originalBytes) return;
    if (isDirty && !window.confirm(t("te.confirmReopen"))) return;
    const decoded = decodeBytes(originalBytes, encoding);
    eol = detectEol(decoded);
    content = normalizeToLf(decoded);
    isDirty = false;
    showToast(
      t("te.reopenedToast", { encoding: getEncodingOption(encoding).shortLabel }),
      "info",
    );
  }

  function handleEolChange(next: EolType) {
    if (next === eol) return;
    eol = next;
    isDirty = true;
  }

  async function handleFormat() {
    if (isFormatting) return;
    if (!canFormat) {
      showToast(t("te.formatUnsupported"), "info");
      return;
    }
    isFormatting = true;
    try {
      const cursor = textareaEl?.selectionStart ?? 0;
      const res = await formatCodeWithPrettier(content, language, {
        filename: fileName,
        cursorOffset: cursor,
        tabWidth: tabSize,
        useTabs: false,
      });
      if (res.changed) {
        content = normalizeToLf(res.formatted);
        isDirty = true;
        await tick();
        if (textareaEl) {
          textareaEl.focus();
          textareaEl.setSelectionRange(res.cursorOffset, res.cursorOffset);
          updateCursorInfo();
          syncScroll();
        }
        showToast(t("te.formatSuccess"), "success");
      } else {
        showToast(t("te.formatAlreadyClean"), "info");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "UNSUPPORTED_LANGUAGE") {
        showToast(t("te.formatUnsupported"), "info");
      } else {
        showToast(t("te.formatError", { msg }), "error", 5000);
      }
    } finally {
      isFormatting = false;
    }
  }

  async function handleCopyAll() {
    const output = eol === "CRLF" ? content.replace(/\n/g, "\r\n") : content;
    await copyToClipboard(output);
    showToast(t("common.copied"), "success", 2000);
  }

  // Editor keyboard handling (Tab, Shift+Tab, Auto-indent)
  function handleTextareaKeydown(e: KeyboardEvent) {
    if (!textareaEl) return;

    if (e.key === "Tab") {
      e.preventDefault();
      const start = textareaEl.selectionStart;
      const end = textareaEl.selectionEnd;
      const indent = " ".repeat(tabSize);

      if (start === end && !e.shiftKey) {
        content = content.slice(0, start) + indent + content.slice(end);
        isDirty = true;
        tick().then(() => {
          textareaEl?.setSelectionRange(start + indent.length, start + indent.length);
          updateCursorInfo();
          syncScroll();
        });
      } else {
        // Multi-line indent / unindent
        const lineStart = content.lastIndexOf("\n", start - 1) + 1;
        const block = content.slice(lineStart, end);
        const lines = block.split("\n");
        let newLines: string[];
        let firstLineDelta = 0;

        if (e.shiftKey) {
          newLines = lines.map((line, idx) => {
            if (line.startsWith("\t")) {
              if (idx === 0) firstLineDelta = -1;
              return line.slice(1);
            }
            let removed = 0;
            while (removed < tabSize && line[removed] === " ") removed++;
            if (idx === 0) firstLineDelta = -removed;
            return line.slice(removed);
          });
        } else {
          firstLineDelta = indent.length;
          newLines = lines.map((line) => indent + line);
        }

        const replaced = newLines.join("\n");
        content = content.slice(0, lineStart) + replaced + content.slice(end);
        isDirty = true;
        const newStart = Math.max(lineStart, start + firstLineDelta);
        const newEnd = lineStart + replaced.length;
        tick().then(() => {
          textareaEl?.setSelectionRange(newStart, newEnd);
          updateCursorInfo();
          syncScroll();
        });
      }
      return;
    }

    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const start = textareaEl.selectionStart;
      const end = textareaEl.selectionEnd;
      const lineStart = content.lastIndexOf("\n", start - 1) + 1;
      const currentLine = content.slice(lineStart, start);
      const leadingSpaces = currentLine.match(/^[ \t]*/)?.[0] ?? "";
      if (leadingSpaces) {
        e.preventDefault();
        const insert = "\n" + leadingSpaces;
        content = content.slice(0, start) + insert + content.slice(end);
        isDirty = true;
        const pos = start + insert.length;
        tick().then(() => {
          textareaEl?.setSelectionRange(pos, pos);
          updateCursorInfo();
          syncScroll();
        });
      }
    }
  }

  // Global keyboard shortcuts inside the tool
  function handleWindowKeydown(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (fileHandle || hasFileSystemAccess) {
        handleSaveInPlace();
      } else {
        handleExportDownload();
      }
      return;
    }
    if (mod && e.key.toLowerCase() === "f") {
      e.preventDefault();
      openFind(false);
      return;
    }
    if (mod && e.key.toLowerCase() === "h") {
      e.preventDefault();
      openFind(true);
      return;
    }
    if (e.shiftKey && e.altKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      handleFormat();
    }
  }

  async function openFind(withReplace: boolean) {
    findOpen = true;
    showReplace = withReplace;
    if (textareaEl) {
      const s = textareaEl.selectionStart;
      const e = textareaEl.selectionEnd;
      if (e > s && e - s < 200) {
        const sel = content.slice(s, e);
        if (!sel.includes("\n")) {
          findQuery = sel;
        }
      }
    }
    await tick();
    findBarRef?.focusFind();
  }

  function selectMatch(idx: number) {
    const matches = searchResult.matches;
    if (matches.length === 0 || !textareaEl) return;
    const wrapped = ((idx % matches.length) + matches.length) % matches.length;
    activeMatchIndex = wrapped;
    const m = matches[wrapped];
    textareaEl.focus();
    textareaEl.setSelectionRange(m.start, m.end);
    updateCursorInfo();
    // Scroll approximate line into view
    const lineHeight = fontSize * 1.6;
    const targetTop = Math.max(0, (cursorLine - 5) * lineHeight);
    textareaEl.scrollTop = targetTop;
    syncScroll();
  }

  function handleReplaceOne() {
    const matches = searchResult.matches;
    if (matches.length === 0) return;
    const idx = Math.min(activeMatchIndex, matches.length - 1);
    const m = matches[idx];
    content = content.slice(0, m.start) + replaceText + content.slice(m.end);
    isDirty = true;
    tick().then(() => {
      if (searchResult.matches.length > 0) {
        selectMatch(idx);
      }
    });
  }

  function handleReplaceAll() {
    const matches = searchResult.matches;
    if (matches.length === 0) return;
    const count = matches.length;
    let out = "";
    let last = 0;
    for (const m of matches) {
      out += content.slice(last, m.start) + replaceText;
      last = m.end;
    }
    out += content.slice(last);
    content = out;
    isDirty = true;
    showToast(t("te.replacedAllToast", { count }), "success");
  }

  function handleFilenameChange(nextName: string) {
    fileName = nextName;
    if (!fileHandle) {
      const guessed = detectLanguageFromFilename(nextName);
      if (guessed !== "plaintext") {
        language = guessed;
      }
    }
  }

  let estimatedBytes = $derived(new TextEncoder().encode(content).length);
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<input
  bind:this={fileInputEl}
  type="file"
  class="sr-only"
  onchange={handleFileInputChange}
  aria-hidden="true"
  tabindex="-1"
/>

<div
  class="te-shell panel"
  class:dragging={isDraggingFile}
  ondragover={(e) => {
    e.preventDefault();
    isDraggingFile = true;
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) isDraggingFile = false;
  }}
  ondrop={handleDrop}
  role="application"
  aria-label={t("tool.text-editor.name")}
>
  <!-- Top Toolbar -->
  <div class="te-toolbar">
    <div class="te-toolbar-group">
      <button type="button" class="btn btn-sm" onclick={handleNewFile} title={t("te.newFile")}>
        <Icon name="file-plus" size={14} />
        <span>{t("te.newFile")}</span>
      </button>

      <button type="button" class="btn btn-sm" onclick={handleOpenFile} title={t("te.openFile")}>
        <Icon name="folder-open" size={14} />
        <span>{t("te.openFile")}</span>
      </button>

      {#if fileHandle}
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={handleSaveInPlace}
          disabled={isSaving}
          title={t("te.saveInPlaceTitle")}
        >
          <Icon name="save" size={14} />
          <span>{isSaving ? t("te.saving") : t("te.save")}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={handleExportDownload}
          title={t("te.exportTitle")}
        >
          <Icon name="download" size={14} />
          <span>{t("te.export")}</span>
        </button>
      {:else if hasFileSystemAccess}
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={handleSaveInPlace}
          disabled={isSaving}
          title={t("te.saveTitle")}
        >
          <Icon name="save" size={14} />
          <span>{isSaving ? t("te.saving") : t("te.save")}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={handleExportDownload}
          title={t("te.exportTitle")}
        >
          <Icon name="download" size={14} />
          <span>{t("te.export")}</span>
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={handleExportDownload}
          title={t("te.exportTitle")}
        >
          <Icon name="download" size={14} />
          <span>{t("te.export")}</span>
        </button>
      {/if}
    </div>

    <div class="te-divider"></div>

    <div class="te-toolbar-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={handleFormat}
        disabled={isFormatting || !canFormat}
        title={canFormat ? t("te.formatTitle") : t("te.formatUnsupported")}
      >
        <Icon name="sparkles" size={14} />
        <span>{isFormatting ? t("te.formatting") : t("te.format")}</span>
      </button>

      <button
        type="button"
        class="btn btn-sm"
        class:btn-active={findOpen}
        onclick={() => (findOpen ? (findOpen = false) : openFind(false))}
        title={t("te.findReplaceTitle")}
      >
        <Icon name="search" size={14} />
        <span>{t("te.find")}</span>
      </button>

      <button
        type="button"
        class="btn btn-sm"
        class:btn-active={wordWrap}
        onclick={() => {
          wordWrap = !wordWrap;
          tick().then(syncScroll);
        }}
        title={t("te.wordWrap")}
      >
        <Icon name="align-left" size={14} />
        <span class="hide-sm">{t("te.wordWrap")}</span>
      </button>

      <button type="button" class="btn btn-sm" onclick={handleCopyAll} title={t("common.copy")}>
        <Icon name="copy" size={14} />
      </button>
    </div>

    <div class="toolbar-spacer"></div>

    <div class="te-toolbar-group te-file-meta">
      <div class="file-name-wrap">
        {#if isDirty}
          <span class="dirty-dot" title={t("te.unsavedChanges")}>●</span>
        {/if}
        {#if fileHandle}
          <span class="file-name-text mono" title={fileName}>{fileName}</span>
          <span class="badge badge-success mode-badge" title={t("te.inPlaceModeDesc")}>
            {t("te.inPlaceMode")}
          </span>
        {:else}
          <input
            type="text"
            class="file-name-input mono"
            value={fileName}
            oninput={(e) => handleFilenameChange((e.currentTarget as HTMLInputElement).value)}
            aria-label={t("te.fileName")}
            title={t("te.fileNameHint")}
          />
          <span class="badge mode-badge" title={t("te.memoryModeDesc")}>
            {t("te.memoryMode")}
          </span>
        {/if}
      </div>

      <div class="font-size-ctrl" title={t("te.fontSize")}>
        <button
          type="button"
          class="btn btn-sm btn-ghost icon-mini"
          onclick={() => (fontSize = Math.max(11, fontSize - 1))}
          aria-label="Decrease font size"
        >
          A-
        </button>
        <span class="font-size-val mono">{fontSize}</span>
        <button
          type="button"
          class="btn btn-sm btn-ghost icon-mini"
          onclick={() => (fontSize = Math.min(22, fontSize + 1))}
          aria-label="Increase font size"
        >
          A+
        </button>
      </div>
    </div>
  </div>

  <!-- Optional Status / Toast Strip -->
  {#if statusMsg}
    <div
      class="te-toast"
      class:toast-success={statusKind === "success"}
      class:toast-error={statusKind === "error"}
      role="status"
    >
      <span>{statusMsg}</span>
      <button type="button" class="toast-close" onclick={() => (statusMsg = "")} aria-label="Close">
        <Icon name="x" size={13} />
      </button>
    </div>
  {/if}

  <!-- Collapsible Find & Replace Bar -->
  {#if findOpen}
    <FindReplaceBar
      bind:this={findBarRef}
      {findQuery}
      {replaceText}
      {showReplace}
      caseSensitive={findCaseSensitive}
      wholeWord={findWholeWord}
      useRegex={findUseRegex}
      matchCount={searchResult.matches.length}
      {activeMatchIndex}
      regexError={searchResult.error}
      onFindQueryChange={(v) => {
        findQuery = v;
        activeMatchIndex = 0;
      }}
      onReplaceTextChange={(v) => (replaceText = v)}
      onToggleReplace={() => (showReplace = !showReplace)}
      onToggleCase={() => (findCaseSensitive = !findCaseSensitive)}
      onToggleWholeWord={() => (findWholeWord = !findWholeWord)}
      onToggleRegex={() => (findUseRegex = !findUseRegex)}
      onPrev={() => selectMatch(activeMatchIndex - 1)}
      onNext={() => selectMatch(activeMatchIndex + 1)}
      onReplaceOne={handleReplaceOne}
      onReplaceAll={handleReplaceAll}
      onClose={() => {
        findOpen = false;
        textareaEl?.focus();
      }}
    />
  {/if}

  <!-- Main Editor Surface -->
  <div
    class="te-editor-area"
    style="--editor-font-size: {fontSize}px; --editor-tab-size: {tabSize};"
  >
    <!-- Line Numbers Gutter -->
    <div class="te-gutter" style="width: {gutterWidthCh + 1.5}ch;" aria-hidden="true">
      <div class="te-gutter-inner" bind:this={gutterInnerEl}>
        {#each lineNumbers as ln (ln)}
          <div class="te-line-num" class:active-line={ln === cursorLine}>{ln}</div>
        {/each}
      </div>
    </div>

    <!-- Synchronized Highlight Overlay + Transparent Textarea -->
    <div class="te-code-stack" class:wrap={wordWrap}>
      {#if useHighlightOverlay}
        <pre
          bind:this={highlightPreEl}
          class="te-highlight-layer hljs"
          aria-hidden="true"
        ><code>{@html highlightedHtml}</code></pre>
      {/if}

      <textarea
        bind:this={textareaEl}
        class="te-textarea"
        class:overlay-active={useHighlightOverlay}
        bind:value={content}
        oninput={() => {
          isDirty = true;
          updateCursorInfo();
          syncScroll();
        }}
        onscroll={syncScroll}
        onclick={updateCursorInfo}
        onkeyup={updateCursorInfo}
        onselect={updateCursorInfo}
        onkeydown={handleTextareaKeydown}
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        placeholder={t("te.placeholder")}
      ></textarea>
    </div>

    {#if isDraggingFile}
      <div class="drop-overlay">
        <Icon name="folder-open" size={28} />
        <span>{t("te.dropFileHint")}</span>
      </div>
    {/if}
  </div>

  <!-- Notepad++-style Status Bar -->
  <div class="te-statusbar">
    <div class="sb-left">
      <span class="sb-item mono" title={t("te.cursorPos")}>
        Ln {cursorLine}, Col {cursorCol}
        {#if selectionLength > 0}
          <span class="sb-sel">({t("te.selectedChars", { count: selectionLength })})</span>
        {/if}
      </span>
      <span class="sb-sep"></span>
      <span class="sb-item mono">
        {t("te.stats", { lines: lineCount, chars: content.length, size: formatByteSize(estimatedBytes) })}
      </span>
      {#if highlightDisabledBySize}
        <span class="sb-sep"></span>
        <span class="sb-item sb-warn">{t("te.largeFileNoHighlight")}</span>
      {/if}
    </div>

    <div class="sb-right">
      <!-- Tab Size -->
      <button
        type="button"
        class="sb-btn mono"
        onclick={() => (tabSize = tabSize === 2 ? 4 : 2)}
        title={t("te.tabWidthTitle")}
      >
        Spaces: {tabSize}
      </button>

      <span class="sb-sep"></span>

      <!-- Language Selector -->
      <label class="sb-select-wrap" title={t("te.language")}>
        <select
          class="sb-select"
          value={language}
          onchange={(e) => (language = (e.currentTarget as HTMLSelectElement).value as LanguageId)}
          aria-label={t("te.language")}
        >
          {#each LANGUAGE_OPTIONS as lang (lang.id)}
            <option value={lang.id}>{lang.label}</option>
          {/each}
        </select>
      </label>

      <span class="sb-sep"></span>

      <!-- EOL Selector -->
      <label class="sb-select-wrap" title={t("te.eolTitle")}>
        <select
          class="sb-select mono"
          value={eol}
          onchange={(e) => handleEolChange((e.currentTarget as HTMLSelectElement).value as EolType)}
          aria-label={t("te.eolTitle")}
        >
          <option value="LF">LF (\n)</option>
          <option value="CRLF">CRLF (\r\n)</option>
        </select>
      </label>

      <span class="sb-sep"></span>

      <!-- Encoding Selector + Reopen Button -->
      <div class="sb-encoding-group">
        <label
          class="sb-select-wrap"
          title={detectedEncodingInfo
            ? t("te.encodingDetectedTitle", { detected: detectedEncodingInfo })
            : t("te.encodingTitle")}
        >
          <select
            class="sb-select mono"
            value={encoding}
            onchange={(e) =>
              handleEncodingChange((e.currentTarget as HTMLSelectElement).value as EncodingId)}
            aria-label={t("te.encodingTitle")}
          >
            <optgroup label={t("te.encGroupUnicode")}>
              {#each ENCODING_OPTIONS.filter((o) => o.group === "unicode") as opt (opt.id)}
                <option value={opt.id}>{opt.label}</option>
              {/each}
            </optgroup>
            <optgroup label={t("te.encGroupCjk")}>
              {#each ENCODING_OPTIONS.filter((o) => o.group === "cjk") as opt (opt.id)}
                <option value={opt.id}>{opt.label}</option>
              {/each}
            </optgroup>
            <optgroup label={t("te.encGroupOther")}>
              {#each ENCODING_OPTIONS.filter((o) => o.group === "other") as opt (opt.id)}
                <option value={opt.id}>{opt.label}</option>
              {/each}
            </optgroup>
          </select>
        </label>

        {#if originalBytes}
          <button
            type="button"
            class="sb-btn sb-reopen"
            onclick={handleReopenWithEncoding}
            title={t("te.reopenWithEncoding")}
          >
            <Icon name="refresh" size={12} />
          </button>
        {/if}
      </div>
    </div>
  </div>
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
    border: 0;
  }

  .te-shell {
    padding: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    height: calc(100dvh - var(--header-height) - 68px);
    min-height: 460px;
    position: relative;
  }

  .te-shell.dragging {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  /* Toolbar */
  .te-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px 10px;
    background: var(--bg-elevated);
    border-bottom: 1px solid var(--border);
  }

  .te-toolbar-group {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }

  .te-divider {
    width: 1px;
    height: 20px;
    background: var(--border);
    margin: 0 2px;
  }

  .btn-active {
    background: var(--primary-soft);
    border-color: color-mix(in srgb, var(--primary) 40%, transparent);
    color: var(--primary);
  }

  .te-file-meta {
    gap: 8px;
  }

  .file-name-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .dirty-dot {
    color: var(--warning);
    font-size: 11px;
    line-height: 1;
  }

  .file-name-text {
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-name-input {
    width: 150px;
    font-size: 12px;
    padding: 3px 7px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: var(--bg-subtle);
    color: var(--text);
  }

  .file-name-input:hover {
    border-color: var(--border-strong);
  }

  .file-name-input:focus {
    outline: none;
    background: var(--bg);
    border-color: var(--primary);
  }

  .mode-badge {
    font-size: 11px;
    padding: 2px 7px;
  }

  .font-size-ctrl {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 1px 3px;
  }

  .icon-mini {
    padding: 2px 5px;
    font-size: 11px;
    font-weight: 600;
  }

  .font-size-val {
    font-size: 11px;
    min-width: 20px;
    text-align: center;
    color: var(--text-muted);
  }

  /* Toast */
  .te-toast {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 12px;
    font-size: 12px;
    background: var(--primary-soft);
    color: var(--primary);
    border-bottom: 1px solid var(--border);
  }

  .te-toast.toast-success {
    background: var(--success-soft);
    color: var(--success);
  }

  .te-toast.toast-error {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .toast-close {
    border: none;
    background: transparent;
    color: inherit;
    padding: 2px;
    display: inline-flex;
    align-items: center;
    opacity: 0.8;
  }

  .toast-close:hover {
    opacity: 1;
  }

  /* Main Editor Area */
  .te-editor-area {
    flex: 1;
    min-height: 0;
    display: flex;
    position: relative;
    background: var(--bg);
    overflow: hidden;
  }

  .te-gutter {
    flex-shrink: 0;
    background: var(--bg-subtle);
    border-right: 1px solid var(--border);
    overflow: hidden;
    user-select: none;
    padding: 12px 0;
    font-family: var(--font-mono);
    font-size: var(--editor-font-size, 13px);
    line-height: 1.6;
    color: var(--text-muted);
  }

  .te-gutter-inner {
    will-change: transform;
  }

  .te-line-num {
    padding: 0 10px 0 6px;
    text-align: right;
    height: calc(var(--editor-font-size, 13px) * 1.6);
  }

  .te-line-num.active-line {
    color: var(--text);
    font-weight: 600;
    background: var(--bg-hover);
  }

  .te-code-stack {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 100%;
    overflow: hidden;
  }

  .te-highlight-layer,
  .te-textarea {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 12px 14px;
    border: none;
    font-family: var(--font-mono);
    font-size: var(--editor-font-size, 13px);
    line-height: 1.6;
    letter-spacing: 0;
    tab-size: var(--editor-tab-size, 2);
    -moz-tab-size: var(--editor-tab-size, 2);
    white-space: pre;
    overflow-wrap: normal;
    word-break: normal;
    box-sizing: border-box;
  }

  .te-code-stack.wrap .te-highlight-layer,
  .te-code-stack.wrap .te-textarea {
    white-space: pre-wrap;
    overflow-wrap: break-word;
    word-break: break-word;
  }

  .te-highlight-layer {
    pointer-events: none;
    overflow: hidden;
    background: transparent;
    color: var(--text);
    z-index: 1;
  }

  .te-highlight-layer code {
    font-family: inherit;
    font-size: inherit;
    line-height: inherit;
    background: transparent;
    padding: 0;
    margin: 0;
    display: block;
  }

  .te-textarea {
    z-index: 2;
    resize: none;
    outline: none;
    overflow: auto;
    background: transparent;
    color: var(--text);
    caret-color: var(--text);
  }

  .te-textarea.overlay-active {
    color: transparent;
    -webkit-text-fill-color: transparent;
    caret-color: var(--text);
  }

  .te-textarea.overlay-active::selection {
    background: color-mix(in srgb, var(--primary) 28%, transparent);
    color: transparent;
    -webkit-text-fill-color: transparent;
  }

  .te-textarea::placeholder {
    color: var(--text-muted);
    -webkit-text-fill-color: var(--text-muted);
    opacity: 0.7;
  }

  /* Drop overlay */
  .drop-overlay {
    position: absolute;
    inset: 0;
    z-index: 10;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    background: color-mix(in srgb, var(--bg-elevated) 88%, transparent);
    backdrop-filter: blur(2px);
    color: var(--primary);
    font-weight: 600;
    font-size: 15px;
    pointer-events: none;
  }

  /* Status Bar */
  .te-statusbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 4px 10px;
    background: var(--bg-subtle);
    border-top: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-secondary);
    min-height: 30px;
  }

  .sb-left,
  .sb-right {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .sb-item {
    font-size: 11.5px;
    white-space: nowrap;
  }

  .sb-sel {
    color: var(--primary);
    margin-left: 4px;
  }

  .sb-warn {
    color: var(--warning);
  }

  .sb-sep {
    width: 1px;
    height: 13px;
    background: var(--border-strong);
  }

  .sb-btn {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 11.5px;
    padding: 2px 6px;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .sb-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .sb-select-wrap {
    display: inline-flex;
    align-items: center;
  }

  .sb-select {
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    font-size: 11.5px;
    padding: 2px 4px;
    border-radius: 4px;
    cursor: pointer;
    max-width: 170px;
  }

  .sb-select:hover,
  .sb-select:focus {
    outline: none;
    background: var(--bg-hover);
    color: var(--text);
  }

  .sb-encoding-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .sb-reopen {
    padding: 3px 5px;
  }

  /* Highlight.js token colors (Light Theme) */
  .te-highlight-layer :global(.hljs-comment),
  .te-highlight-layer :global(.hljs-quote) {
    color: #6a737d;
    font-style: italic;
  }

  .te-highlight-layer :global(.hljs-keyword),
  .te-highlight-layer :global(.hljs-selector-tag),
  .te-highlight-layer :global(.hljs-subst),
  .te-highlight-layer :global(.hljs-meta .hljs-keyword) {
    color: #d73a49;
  }

  .te-highlight-layer :global(.hljs-string),
  .te-highlight-layer :global(.hljs-doctag),
  .te-highlight-layer :global(.hljs-regexp),
  .te-highlight-layer :global(.hljs-addition) {
    color: #032f62;
  }

  .te-highlight-layer :global(.hljs-number),
  .te-highlight-layer :global(.hljs-literal),
  .te-highlight-layer :global(.hljs-variable),
  .te-highlight-layer :global(.hljs-template-variable),
  .te-highlight-layer :global(.hljs-tag .hljs-attr) {
    color: #005cc5;
  }

  .te-highlight-layer :global(.hljs-title),
  .te-highlight-layer :global(.hljs-section),
  .te-highlight-layer :global(.hljs-selector-id),
  .te-highlight-layer :global(.hljs-function .hljs-title) {
    color: #6f42c1;
  }

  .te-highlight-layer :global(.hljs-type),
  .te-highlight-layer :global(.hljs-class .hljs-title),
  .te-highlight-layer :global(.hljs-built_in),
  .te-highlight-layer :global(.hljs-builtin-name) {
    color: #e36209;
  }

  .te-highlight-layer :global(.hljs-attr),
  .te-highlight-layer :global(.hljs-attribute),
  .te-highlight-layer :global(.hljs-name),
  .te-highlight-layer :global(.hljs-tag) {
    color: #22863a;
  }

  .te-highlight-layer :global(.hljs-deletion) {
    color: #b31d28;
    background: rgba(220, 38, 38, 0.12);
  }

  .te-highlight-layer :global(.hljs-meta),
  .te-highlight-layer :global(.hljs-symbol),
  .te-highlight-layer :global(.hljs-bullet) {
    color: #005cc5;
  }

  /* Highlight.js token colors (Dark Theme) */
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-comment),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-quote) {
    color: #8b949e;
  }

  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-keyword),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-selector-tag),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-subst),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-meta .hljs-keyword) {
    color: #ff7b72;
  }

  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-string),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-doctag),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-regexp),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-addition) {
    color: #a5d6ff;
  }

  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-number),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-literal),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-variable),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-template-variable),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-tag .hljs-attr) {
    color: #79c0ff;
  }

  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-title),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-section),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-selector-id),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-function .hljs-title) {
    color: #d2a8ff;
  }

  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-type),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-class .hljs-title),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-built_in),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-builtin-name) {
    color: #ffa657;
  }

  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-attr),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-attribute),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-name),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-tag) {
    color: #7ee787;
  }

  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-deletion) {
    color: #ffa198;
    background: rgba(248, 81, 73, 0.18);
  }

  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-meta),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-symbol),
  :global([data-theme="dark"]) .te-highlight-layer :global(.hljs-bullet) {
    color: #79c0ff;
  }

  @media (max-width: 720px) {
    .hide-sm {
      display: none;
    }

    .te-shell {
      height: calc(100dvh - var(--header-height) - 96px);
    }

    .file-name-input {
      width: 115px;
    }
  }
</style>
