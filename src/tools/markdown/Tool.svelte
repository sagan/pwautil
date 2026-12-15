<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import "katex/dist/katex.min.css";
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
  import { themeStore } from "../../lib/theme/theme.svelte";
  import { renderMarkdown } from "./markdown-engine";
  import { renderMermaidBlocksInContainer } from "./mermaid-renderer";
  import { buildTocBlock, findExistingToc, updateExistingToc } from "./toc";
  import {
    findTableAtCursor,
    type MarkdownTableModel,
    type TableRangeMatch,
  } from "./table-utils";
  import { formatMarkdownWithPrettier } from "./prettier-format";
  import TableEditorModal from "./TableEditorModal.svelte";

  interface MarkdownDocumentPayload {
    content: string;
  }

  type ViewMode = "split" | "edit" | "preview";
  type AutoSaveState = "idle" | "saving" | "saved" | "error";

  const FORMAT_ON_SAVE_KEY = "pwautil:markdown:format_on_save";
  const VIEW_MODE_KEY = "pwautil:markdown:view_mode";

  function loadBoolPref(key: string, fallback: boolean): boolean {
    if (typeof localStorage === "undefined") return fallback;
    try {
      const v = localStorage.getItem(key);
      if (v === "true") return true;
      if (v === "false") return false;
    } catch {
      // ignore
    }
    return fallback;
  }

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
  let editorEl: HTMLTextAreaElement | undefined = $state();
  let previewEl: HTMLDivElement | undefined = $state();
  let workspaceEl: HTMLDivElement | undefined = $state();

  let fileName = $state("Untitled");
  let content = $state("");
  let viewMode = $state<ViewMode>(loadViewModePref());
  let formatOnSave = $state<boolean>(loadBoolPref(FORMAT_ON_SAVE_KEY, true));
  let syncScroll = $state<boolean>(true);
  let splitRatio = $state<number>(50);
  let isResizing = $state<boolean>(false);

  let saveState = $state<AutoSaveState>("idle");
  let isDragging = $state<boolean>(false);
  let formatting = $state<boolean>(false);
  let statusMsg = $state<string>("");
  let errorMsg = $state<string>("");
  let copiedKind = $state<"" | "md" | "html">("");

  let cursorLine = $state(1);
  let cursorCol = $state(1);

  // Visual table editor modal state
  let tableModalOpen = $state(false);
  let tableInitialModel = $state<MarkdownTableModel | null>(null);
  let activeTableMatch = $state<TableRangeMatch | null>(null);
  let tableInsertOffset = $state(0);

  let currentDocId = "";
  let docCreatedAt = Date.now();
  let lastSavedSize = 0;
  let lastSavedLines = 0;
  let lastTextPreview = "";
  let isDirty = false;
  let isDestroyed = false;
  let isComposing = false;
  let saveInFlight = false;
  let saveQueued = false;

  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  let saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let metaDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdleSave: (() => void) | null = null;
  let scrollSyncSource: "editor" | "preview" | null = null;
  let scrollSyncResetTimer: ReturnType<typeof setTimeout> | null = null;

  let renderedHtml = $derived(renderMarkdown(content));
  let hasToc = $derived(findExistingToc(content) !== null);
  let systemPrefersDark = $state(
    typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)").matches : false,
  );
  let isDarkTheme = $derived(
    themeStore.mode === "dark" || (themeStore.mode === "system" && systemPrefersDark),
  );

  $effect(() => {
    const html = renderedHtml;
    const dark = isDarkTheme;
    const mode = viewMode;
    const container = previewEl;
    if (!container || mode === "edit" || !html.includes("mermaid-block")) return;

    let cancelled = false;
    void tick().then(() => {
      if (cancelled || !container.isConnected) return;
      void renderMermaidBlocksInContainer(container, dark, () => cancelled);
    });

    return () => {
      cancelled = true;
    };
  });

  let stats = $derived.by(() => {
    const text = content;
    const lines = text ? text.split(/\r?\n/).length : 1;
    const chars = text.length;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const bytes = new TextEncoder().encode(text).byteLength;
    return { lines, chars, words, bytes };
  });

  function defaultBlankName(): string {
    return i18n.locale === "zh-CN" ? "未命名文档" : "Untitled";
  }

  function stripMdExtension(name: string): string {
    return name.replace(/\.(md|markdown|mdown|mkd)$/i, "").trim() || defaultBlankName();
  }

  function extractTextPreview(md: string): string {
    const cleaned = md
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/[#>*`~\[\]()!|-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned.slice(0, 240);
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

  function setViewMode(mode: ViewMode) {
    viewMode = mode;
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // ignore
    }
  }

  function toggleFormatOnSave() {
    formatOnSave = !formatOnSave;
    try {
      localStorage.setItem(FORMAT_ON_SAVE_KEY, String(formatOnSave));
    } catch {
      // ignore
    }
  }

  function updateCursorInfo() {
    if (!editorEl) return;
    const pos = editorEl.selectionStart ?? 0;
    const before = content.slice(0, pos);
    const lines = before.split("\n");
    cursorLine = lines.length;
    cursorCol = (lines[lines.length - 1]?.length ?? 0) + 1;
  }

  async function applyPrettierFormatting(showToast = false): Promise<boolean> {
    if (!content.trim() || isComposing || formatting) return false;
    const prevContent = content;
    const hasFocus = typeof document !== "undefined" && document.activeElement === editorEl;
    const prevCursor = editorEl?.selectionStart ?? 0;
    const prevScrollTop = editorEl?.scrollTop ?? 0;

    formatting = true;
    try {
      const result = await formatMarkdownWithPrettier(prevContent, prevCursor);
      // Bail if user edited content while Prettier was running asynchronously
      if (isDestroyed || content !== prevContent) return false;

      if (result.changed) {
        content = result.formatted;
        await tick();
        if (editorEl) {
          editorEl.scrollTop = prevScrollTop;
          if (hasFocus) {
            editorEl.setSelectionRange(result.cursorOffset, result.cursorOffset);
          }
          updateCursorInfo();
        }
        if (showToast) flashStatus(t("markdown.formatted"));
        return true;
      } else if (showToast) {
        flashStatus(t("markdown.alreadyFormatted"));
      }
      return false;
    } catch (err) {
      console.warn("Prettier markdown format failed:", err);
      if (showToast) {
        errorMsg = t("markdown.formatError", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return false;
    } finally {
      formatting = false;
    }
  }

  async function persistDocument(
    docId: string,
    name: string,
    createdAt: number,
    mdContent: string,
  ): Promise<void> {
    const now = Date.now();
    const cleanName = stripMdExtension(name);
    const byteSize = new TextEncoder().encode(mdContent).byteLength;
    const lineCount = mdContent ? mdContent.split(/\r?\n/).length : 1;
    const preview = extractTextPreview(mdContent);

    if (docId === currentDocId) {
      lastSavedSize = byteSize;
      lastSavedLines = lineCount;
      lastTextPreview = preview;
    }

    await saveDocument<MarkdownDocumentPayload>({
      id: docId,
      toolId: "markdown",
      fileName: cleanName,
      createdAt,
      updatedAt: now,
      size: byteSize,
      payload: {
        content: mdContent,
      },
    });

    await historyStore.upsert({
      id: docId,
      toolId: "markdown",
      timestamp: now,
      summary: `${cleanName}.md`,
      inputPreview: `${t("markdown.linesCount", { count: String(lineCount) })} · ${formatByteSize(byteSize)}`,
      outputPreview: preview,
      params: { docId },
    });

    setLastOpenedDocId("markdown", docId);
  }

  async function applyAutoTocUpdate(): Promise<boolean> {
    if (isComposing) return false;
    const prevContent = content;
    const hasFocus = typeof document !== "undefined" && document.activeElement === editorEl;
    const prevCursor = editorEl?.selectionStart ?? 0;
    const prevScrollTop = editorEl?.scrollTop ?? 0;

    const res = updateExistingToc(prevContent, prevCursor);
    if (!res.found || !res.changed) return false;

    content = res.updated;
    await tick();
    if (editorEl) {
      editorEl.scrollTop = prevScrollTop;
      if (hasFocus) {
        editorEl.setSelectionRange(res.cursorOffset, res.cursorOffset);
      }
      updateCursorInfo();
    }
    return true;
  }

  async function runContentSave(options?: { runFormat?: boolean; isManual?: boolean }): Promise<void> {
    if (!currentDocId) return;
    if (saveInFlight) {
      saveQueued = true;
      return;
    }

    const shouldFormat = options?.runFormat ?? formatOnSave;
    const targetDocId = currentDocId;

    saveInFlight = true;
    isDirty = false;
    if (!isDestroyed) saveState = "saving";

    try {
      // Auto-update existing TOC block when headings change (like VS Code Markdown All in One)
      if (!isComposing && content.trim()) {
        await applyAutoTocUpdate();
      }

      let didFormat = false;
      if (shouldFormat && !isComposing && content.trim()) {
        didFormat = await applyPrettierFormatting(false);
      }

      if (isDestroyed || targetDocId !== currentDocId) return;

      await persistDocument(targetDocId, fileName, docCreatedAt, content);
      if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
        saveState = "saved";
      }
      if (options?.isManual) {
        flashStatus(didFormat ? t("markdown.formattedAndSaved") : t("markdown.autoSaved"));
      }
    } catch (err) {
      console.warn("Markdown auto-save failed:", err);
      if (!isDestroyed && targetDocId === currentDocId) {
        saveState = "error";
      }
    } finally {
      saveInFlight = false;
      if (saveQueued && !isDestroyed) {
        saveQueued = false;
        void runContentSave({ runFormat: formatOnSave });
      }
    }
  }

  function scheduleContentAutoSave(delayMs = 1200) {
    if (!currentDocId || isDestroyed) return;
    isDirty = true;
    saveState = "saving";
    clearScheduledSaves();
    saveDebounceTimer = setTimeout(() => {
      saveDebounceTimer = null;
      cancelIdleSave = scheduleIdle(() => {
        cancelIdleSave = null;
        void runContentSave({ runFormat: formatOnSave });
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
      const cleanName = stripMdExtension(fileName);
      const now = Date.now();
      void updateDocumentMeta(targetDocId, { fileName: cleanName, updatedAt: now })
        .then(async (updated) => {
          const size = updated?.size ?? lastSavedSize;
          await historyStore.upsert({
            id: targetDocId,
            toolId: "markdown",
            timestamp: now,
            summary: `${cleanName}.md`,
            inputPreview: `${t("markdown.linesCount", { count: String(lastSavedLines || stats.lines) })} · ${formatByteSize(size)}`,
            outputPreview: lastTextPreview,
            params: { docId: targetDocId },
          });
          setLastOpenedDocId("markdown", targetDocId);
          if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
            saveState = "saved";
          }
        })
        .catch((err) => {
          console.warn("Markdown rename auto-save failed:", err);
          if (!isDestroyed && targetDocId === currentDocId) {
            saveState = "error";
          }
        });
    }, delayMs);
  }

  function flushAutoSaveNow(options?: { runFormat?: boolean; isManual?: boolean }) {
    clearScheduledSaves();
    if (!currentDocId) return;
    if (!isDirty && !options?.isManual) return;
    void runContentSave(options);
  }

  async function createBlankDocument(statusText?: string) {
    if (isDirty && currentDocId) {
      await persistDocument(currentDocId, fileName, docCreatedAt, content).catch(() => {});
    }
    clearScheduledSaves();
    const docId = generateDocId("markdown");
    const now = Date.now();
    const blankName = defaultBlankName();
    currentDocId = docId;
    docCreatedAt = now;
    fileName = blankName;
    content = "";
    lastSavedSize = 0;
    lastSavedLines = 1;
    lastTextPreview = "";
    isDirty = false;
    errorMsg = "";
    saveState = "saving";
    setLastOpenedDocId("markdown", docId);
    router.replaceQuery({ docId });

    try {
      await persistDocument(docId, blankName, now, "");
      if (!isDestroyed && currentDocId === docId) {
        saveState = "saved";
      }
    } catch {
      if (!isDestroyed && currentDocId === docId) {
        saveState = "error";
      }
    }

    if (statusText) flashStatus(statusText);
    await tick();
    editorEl?.focus();
    updateCursorInfo();
  }

  async function openMarkdownFile(file: File) {
    const lower = file.name.toLowerCase();
    const isAllowed =
      lower.endsWith(".md") ||
      lower.endsWith(".markdown") ||
      lower.endsWith(".mdown") ||
      lower.endsWith(".mkd") ||
      lower.endsWith(".txt") ||
      file.type.startsWith("text/");
    if (!isAllowed) {
      errorMsg = t("markdown.unsupportedFormat");
      return;
    }

    errorMsg = "";
    try {
      if (isDirty && currentDocId) {
        await persistDocument(currentDocId, fileName, docCreatedAt, content).catch(() => {});
      }
      clearScheduledSaves();

      const text = await file.text();
      const docId = generateDocId("markdown");
      const now = Date.now();
      const cleanName = stripMdExtension(file.name);

      currentDocId = docId;
      docCreatedAt = now;
      fileName = cleanName;
      content = text;
      isDirty = false;
      saveState = "saving";
      setLastOpenedDocId("markdown", docId);
      router.replaceQuery({ docId });

      await persistDocument(docId, cleanName, now, text);
      if (!isDestroyed && currentDocId === docId) {
        saveState = "saved";
      }
      flashStatus(t("markdown.openedFile", { name: file.name }));
      await tick();
      updateCursorInfo();
    } catch (err) {
      errorMsg = t("markdown.openError", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) {
      void openMarkdownFile(file);
    }
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    isDragging = false;
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void openMarkdownFile(file);
    }
  }

  function handleExportMd() {
    const cleanName = stripMdExtension(fileName);
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${cleanName}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    flashStatus(t("markdown.exportedFile", { name: `${cleanName}.md` }));
  }

  async function handleCopy(kind: "md" | "html") {
    const text = kind === "md" ? content : renderedHtml;
    const ok = await copyToClipboard(text);
    if (ok) {
      copiedKind = kind;
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        copiedKind = "";
      }, 1800);
    }
  }

  // --- Editor manipulation helpers ---

  async function replaceRange(start: number, end: number, replacement: string, selectStart?: number, selectEnd?: number) {
    const prevScroll = editorEl?.scrollTop ?? 0;
    content = content.slice(0, start) + replacement + content.slice(end);
    scheduleContentAutoSave();
    await tick();
    if (editorEl) {
      editorEl.focus();
      editorEl.scrollTop = prevScroll;
      const s = selectStart ?? start + replacement.length;
      const e = selectEnd ?? s;
      editorEl.setSelectionRange(s, e);
      updateCursorInfo();
    }
  }

  function wrapSelection(prefix: string, suffix = prefix, placeholder = "") {
    if (viewMode === "preview") setViewMode("split");
    const start = editorEl?.selectionStart ?? content.length;
    const end = editorEl?.selectionEnd ?? start;
    const selected = content.slice(start, end) || placeholder;
    const inserted = `${prefix}${selected}${suffix}`;
    void replaceRange(start, end, inserted, start + prefix.length, start + prefix.length + selected.length);
  }

  function prefixCurrentLines(prefix: string) {
    if (viewMode === "preview") setViewMode("split");
    const start = editorEl?.selectionStart ?? content.length;
    const end = editorEl?.selectionEnd ?? start;
    const lineStart = content.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    const nextNewline = content.indexOf("\n", end);
    const lineEnd = nextNewline === -1 ? content.length : nextNewline;
    const block = content.slice(lineStart, lineEnd);
    const transformed = block
      .split("\n")
      .map((line) => `${prefix}${line}`)
      .join("\n");
    void replaceRange(lineStart, lineEnd, transformed, lineStart, lineStart + transformed.length);
  }

  function insertCodeBlock() {
    if (viewMode === "preview") setViewMode("split");
    const start = editorEl?.selectionStart ?? content.length;
    const end = editorEl?.selectionEnd ?? start;
    const selected = content.slice(start, end);
    const before = start > 0 && content[start - 1] !== "\n" ? "\n" : "";
    const after = end < content.length && content[end] !== "\n" ? "\n" : "";
    const snippet = `${before}\`\`\`\n${selected}\n\`\`\`${after}`;
    const cursorPos = start + before.length + 3;
    void replaceRange(start, end, snippet, cursorPos, cursorPos);
  }

  function insertHorizontalRule() {
    if (viewMode === "preview") setViewMode("split");
    const start = editorEl?.selectionStart ?? content.length;
    const end = editorEl?.selectionEnd ?? start;
    const before = start > 0 && content[start - 1] !== "\n" ? "\n\n" : start > 0 ? "\n" : "";
    const snippet = `${before}---\n\n`;
    void replaceRange(start, end, snippet);
  }

  function handleInsertToc() {
    const existing = findExistingToc(content);
    if (existing) {
      const prevCursor = editorEl?.selectionStart ?? 0;
      const res = updateExistingToc(content, prevCursor);
      if (res.count === 0) {
        flashStatus(t("markdown.tocEmpty"));
        return;
      }
      if (res.changed) {
        const nextBlock = buildTocBlock(content, { withMarkers: existing.hasMarkers }).block;
        void replaceRange(
          existing.startOffset,
          existing.endOffset,
          nextBlock,
          res.cursorOffset,
          res.cursorOffset,
        );
        flashStatus(t("markdown.tocUpdated", { count: String(res.count) }));
      } else {
        flashStatus(t("markdown.tocUpToDate"));
      }
      return;
    }

    const { block, count } = buildTocBlock(content, { withMarkers: true });
    if (count === 0) {
      flashStatus(t("markdown.tocEmpty"));
      return;
    }
    if (viewMode === "preview") setViewMode("split");
    const start = editorEl?.selectionStart ?? 0;
    const end = editorEl?.selectionEnd ?? start;
    const needLeadingNewline = start > 0 && content[start - 1] !== "\n";
    const needTrailingNewline = end < content.length && content[end] !== "\n";
    const snippet = `${needLeadingNewline ? "\n" : ""}${block}${needTrailingNewline ? "\n" : ""}`;
    void replaceRange(start, end, snippet);
    flashStatus(t("markdown.tocInserted", { count: String(count) }));
  }

  function handleOpenTableEditor() {
    if (viewMode === "preview") setViewMode("split");
    const cursor = editorEl?.selectionStart ?? content.length;
    const match = findTableAtCursor(content, cursor);
    if (match) {
      activeTableMatch = match;
      tableInitialModel = match.model;
      tableInsertOffset = match.startOffset;
    } else {
      activeTableMatch = null;
      tableInitialModel = null;
      tableInsertOffset = cursor;
    }
    tableModalOpen = true;
  }

  function handleApplyTable(tableMarkdown: string) {
    tableModalOpen = false;
    if (activeTableMatch) {
      void replaceRange(activeTableMatch.startOffset, activeTableMatch.endOffset, tableMarkdown);
      flashStatus(t("markdown.table.updated"));
    } else {
      const pos = tableInsertOffset;
      const before = pos > 0 && content[pos - 1] !== "\n" ? "\n\n" : pos > 0 ? "\n" : "";
      const after = pos < content.length && content[pos] !== "\n" ? "\n\n" : "\n";
      void replaceRange(pos, pos, `${before}${tableMarkdown}${after}`);
      flashStatus(t("markdown.table.inserted"));
    }
    activeTableMatch = null;
  }

  async function handleManualFormat() {
    errorMsg = "";
    const changed = await applyPrettierFormatting(true);
    if (changed) {
      scheduleContentAutoSave(400);
    }
  }

  function handleEditorKeydown(e: KeyboardEvent) {
    if (!editorEl) return;

    // Tab / Shift+Tab indentation
    if (e.key === "Tab") {
      e.preventDefault();
      const start = editorEl.selectionStart;
      const end = editorEl.selectionEnd;
      if (start === end && !e.shiftKey) {
        void replaceRange(start, end, "  ");
      } else {
        const lineStart = content.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
        const nextNl = content.indexOf("\n", end);
        const lineEnd = nextNl === -1 ? content.length : nextNl;
        const block = content.slice(lineStart, lineEnd);
        const lines = block.split("\n");
        const transformed = e.shiftKey
          ? lines.map((l) => (l.startsWith("  ") ? l.slice(2) : l.startsWith("\t") ? l.slice(1) : l)).join("\n")
          : lines.map((l) => `  ${l}`).join("\n");
        void replaceRange(lineStart, lineEnd, transformed, lineStart, lineStart + transformed.length);
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === "b") {
        e.preventDefault();
        wrapSelection("**", "**", "bold");
        return;
      }
      if (key === "i") {
        e.preventDefault();
        wrapSelection("*", "*", "italic");
        return;
      }
      if (key === "k") {
        // Note: Ctrl+K is global search in PWAUtil; only handle if shift or leave to global
        return;
      }
    }

    if (e.shiftKey && e.altKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      void handleManualFormat();
    }
  }

  // --- Preview interactions (anchor scrolling & interactive task list checkboxes) ---

  function handlePreviewClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (!target || !previewEl) return;

    // 1. Toggle task list checkbox in source markdown
    if (target instanceof HTMLInputElement && target.type === "checkbox" && target.dataset.taskLine) {
      const lineIdx = Number.parseInt(target.dataset.taskLine, 10);
      if (Number.isFinite(lineIdx)) {
        const lines = content.split("\n");
        if (lineIdx >= 0 && lineIdx < lines.length) {
          lines[lineIdx] = target.checked
            ? lines[lineIdx].replace(/\[ \]/, "[x]")
            : lines[lineIdx].replace(/\[[xX]\]/, "[ ]");
          content = lines.join("\n");
          scheduleContentAutoSave();
        }
      }
      return;
    }

    // 2. Smooth scroll to internal #heading anchors inside preview pane
    const anchor = target.closest("a");
    if (anchor) {
      const href = anchor.getAttribute("href");
      if (href && href.startsWith("#")) {
        e.preventDefault();
        const id = decodeURIComponent(href.slice(1));
        const heading = previewEl.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
        if (heading) {
          heading.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
    }
  }

  // --- Scroll synchronization ---

  function lockScrollSync(source: "editor" | "preview") {
    scrollSyncSource = source;
    if (scrollSyncResetTimer) clearTimeout(scrollSyncResetTimer);
    scrollSyncResetTimer = setTimeout(() => {
      scrollSyncSource = null;
    }, 120);
  }

  function handleEditorScroll() {
    if (!syncScroll || viewMode !== "split" || !editorEl || !previewEl) return;
    if (scrollSyncSource === "preview") return;
    lockScrollSync("editor");

    const maxEditorScroll = editorEl.scrollHeight - editorEl.clientHeight;
    const maxPreviewScroll = previewEl.scrollHeight - previewEl.clientHeight;
    if (maxEditorScroll <= 0 || maxPreviewScroll <= 0) return;

    const ratio = editorEl.scrollTop / maxEditorScroll;
    previewEl.scrollTop = ratio * maxPreviewScroll;
  }

  function handlePreviewScroll() {
    if (!syncScroll || viewMode !== "split" || !editorEl || !previewEl) return;
    if (scrollSyncSource === "editor") return;
    lockScrollSync("preview");

    const maxEditorScroll = editorEl.scrollHeight - editorEl.clientHeight;
    const maxPreviewScroll = previewEl.scrollHeight - previewEl.clientHeight;
    if (maxEditorScroll <= 0 || maxPreviewScroll <= 0) return;

    const ratio = previewEl.scrollTop / maxPreviewScroll;
    editorEl.scrollTop = ratio * maxEditorScroll;
  }

  // --- Resizable split divider ---

  function startResize(e: PointerEvent) {
    if (viewMode !== "split") return;
    e.preventDefault();
    isResizing = true;
    const onMove = (ev: PointerEvent) => {
      if (!workspaceEl) return;
      const rect = workspaceEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      splitRatio = Math.min(78, Math.max(22, pct));
    };
    const onUp = () => {
      isResizing = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  // --- Global shortcuts & lifecycle ---

  function handleGlobalKeydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      flushAutoSaveNow({ runFormat: formatOnSave, isManual: true });
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === "hidden") {
      flushAutoSaveNow({ runFormat: false });
    }
  }

  async function initDocument() {
    try {
      const queryDocId = router.getQueryParams().get("docId");
      let stored = queryDocId ? await getDocument<MarkdownDocumentPayload>(queryDocId) : null;
      if (!stored) {
        const lastId = getLastOpenedDocId("markdown");
        if (lastId) {
          stored = await getDocument<MarkdownDocumentPayload>(lastId);
        }
      }
      if (!stored) {
        stored = await getLatestDocument<MarkdownDocumentPayload>("markdown");
      }

      if (isDestroyed) return;

      if (stored && stored.toolId === "markdown" && typeof stored.payload?.content === "string") {
        currentDocId = stored.id;
        docCreatedAt = stored.createdAt;
        fileName = stored.fileName || defaultBlankName();
        content = stored.payload.content;
        lastSavedSize = stored.size;
        lastSavedLines = content ? content.split(/\r?\n/).length : 1;
        lastTextPreview = extractTextPreview(content);
        isDirty = false;
        saveState = "saved";
        setLastOpenedDocId("markdown", stored.id);
        router.replaceQuery({ docId: stored.id });

        if (!historyStore.forTool("markdown").some((e) => e.id === stored.id)) {
          void historyStore.upsert({
            id: stored.id,
            toolId: "markdown",
            timestamp: stored.updatedAt,
            summary: `${stripMdExtension(fileName)}.md`,
            inputPreview: `${t("markdown.linesCount", { count: String(lastSavedLines) })} · ${formatByteSize(stored.size)}`,
            outputPreview: lastTextPreview,
            params: { docId: stored.id },
          });
        }
        await tick();
        updateCursorInfo();
        return;
      }

      await createBlankDocument();
    } catch (err) {
      console.warn("Markdown restore failed, falling back to blank document:", err);
      if (!isDestroyed) {
        await createBlankDocument();
      }
    }
  }

  let mediaQueryList: MediaQueryList | null = null;
  function handleSystemThemeChange(e: MediaQueryListEvent) {
    systemPrefersDark = e.matches;
  }

  onMount(() => {
    window.addEventListener("keydown", handleGlobalKeydown);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    mediaQueryList = window.matchMedia("(prefers-color-scheme: dark)");
    systemPrefersDark = mediaQueryList.matches;
    mediaQueryList.addEventListener("change", handleSystemThemeChange);
    void initDocument();
  });

  onDestroy(() => {
    isDestroyed = true;
    window.removeEventListener("keydown", handleGlobalKeydown);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    mediaQueryList?.removeEventListener("change", handleSystemThemeChange);
    if (statusTimer) clearTimeout(statusTimer);
    if (copiedTimer) clearTimeout(copiedTimer);
    if (scrollSyncResetTimer) clearTimeout(scrollSyncResetTimer);
    if (isDirty && currentDocId) {
      clearScheduledSaves();
      void persistDocument(currentDocId, fileName, docCreatedAt, content).catch(() => {});
    } else {
      clearScheduledSaves();
    }
  });
</script>

<input
  bind:this={fileInput}
  type="file"
  accept=".md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain"
  class="hidden-file-input"
  onchange={handleFileChange}
/>

<div
  class="md-shell panel"
  class:resizing={isResizing}
  role="region"
  aria-label={t("tool.markdown.name")}
  ondragover={(e) => {
    e.preventDefault();
    isDragging = true;
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) isDragging = false;
  }}
  ondrop={handleDrop}
>
  <!-- Primary File & Mode Toolbar -->
  <div class="md-toolbar">
    <div class="toolbar-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => void createBlankDocument(t("markdown.createdBlank"))}
        title={t("markdown.newBlank")}
      >
        <Icon name="file-plus" size={14} />
        <span>{t("markdown.newBlank")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => fileInput?.click()}
        title={t("markdown.openFile")}
      >
        <Icon name="folder-open" size={14} />
        <span>{t("markdown.openFile")}</span>
      </button>
    </div>

    <div class="filename-box">
      <input
        type="text"
        class="filename-input"
        bind:value={fileName}
        oninput={() => scheduleMetaAutoSave()}
        aria-label={t("markdown.fileName")}
        placeholder={defaultBlankName()}
      />
      <span class="filename-ext">.md</span>
    </div>

    <button
      type="button"
      class="btn btn-sm"
      onclick={handleExportMd}
      title={t("markdown.exportMd")}
    >
      <Icon name="download" size={14} />
      <span>{t("markdown.exportMd")}</span>
    </button>

    <div class="toolbar-spacer"></div>

    <!-- View Mode Switcher -->
    <div class="segmented" role="group" aria-label={t("markdown.viewMode")}>
      <button
        type="button"
        class:active={viewMode === "edit"}
        onclick={() => setViewMode("edit")}
        title={t("markdown.modeEdit")}
      >
        <Icon name="pencil" size={13} />
        <span>{t("markdown.modeEdit")}</span>
      </button>
      <button
        type="button"
        class:active={viewMode === "split"}
        onclick={() => setViewMode("split")}
        title={t("markdown.modeSplit")}
      >
        <Icon name="columns" size={13} />
        <span>{t("markdown.modeSplit")}</span>
      </button>
      <button
        type="button"
        class:active={viewMode === "preview"}
        onclick={() => setViewMode("preview")}
        title={t("markdown.modePreview")}
      >
        <Icon name="eye" size={13} />
        <span>{t("markdown.modePreview")}</span>
      </button>
    </div>

    <!-- Format on Save Toggle -->
    <label class="toggle-chip" title={t("markdown.formatOnSaveTitle")}>
      <input type="checkbox" checked={formatOnSave} onchange={toggleFormatOnSave} />
      <span>{t("markdown.formatOnSave")}</span>
    </label>

    <!-- Save Status Pill -->
    <div class="save-badge" class:saving={saveState === "saving"} class:error={saveState === "error"}>
      {#if saveState === "saving"}
        <span class="dot"></span>
        <span>{t("markdown.saving")}</span>
      {:else if saveState === "error"}
        <span>{t("markdown.saveError")}</span>
      {:else if saveState === "saved"}
        <Icon name="check" size={12} />
        <span>{t("markdown.saved")}</span>
      {/if}
    </div>
  </div>

  <!-- Secondary Formatting & Helper Toolbar -->
  <div class="md-editbar">
    {#if viewMode !== "preview"}
      <div class="edit-group">
        <button type="button" class="icon-tool-btn" onclick={() => prefixCurrentLines("# ")} title={t("markdown.h1")}>
          H1
        </button>
        <button type="button" class="icon-tool-btn" onclick={() => prefixCurrentLines("## ")} title={t("markdown.h2")}>
          H2
        </button>
        <button type="button" class="icon-tool-btn" onclick={() => prefixCurrentLines("### ")} title={t("markdown.h3")}>
          H3
        </button>
      </div>

      <span class="bar-divider"></span>

      <div class="edit-group">
        <button
          type="button"
          class="icon-tool-btn"
          onclick={() => wrapSelection("**", "**", "bold")}
          title={`${t("markdown.bold")} (Ctrl+B)`}
        >
          <Icon name="bold" size={14} />
        </button>
        <button
          type="button"
          class="icon-tool-btn"
          onclick={() => wrapSelection("*", "*", "italic")}
          title={`${t("markdown.italic")} (Ctrl+I)`}
        >
          <Icon name="italic" size={14} />
        </button>
        <button
          type="button"
          class="icon-tool-btn"
          onclick={() => wrapSelection("~~", "~~", "strikethrough")}
          title={t("markdown.strike")}
        >
          <Icon name="strikethrough" size={14} />
        </button>
        <button
          type="button"
          class="icon-tool-btn"
          onclick={() => wrapSelection("`", "`", "code")}
          title={t("markdown.inlineCode")}
        >
          <Icon name="code" size={14} />
        </button>
      </div>

      <span class="bar-divider"></span>

      <div class="edit-group">
        <button type="button" class="icon-tool-btn" onclick={() => prefixCurrentLines("> ")} title={t("markdown.quote")}>
          <Icon name="quote" size={14} />
        </button>
        <button type="button" class="icon-tool-btn" onclick={() => prefixCurrentLines("- ")} title={t("markdown.bulletList")}>
          <Icon name="list" size={14} />
        </button>
        <button type="button" class="icon-tool-btn" onclick={() => prefixCurrentLines("1. ")} title={t("markdown.orderedList")}>
          <Icon name="list-ordered" size={14} />
        </button>
        <button type="button" class="icon-tool-btn" onclick={() => prefixCurrentLines("- [ ] ")} title={t("markdown.taskList")}>
          <Icon name="list-checks" size={14} />
        </button>
        <button type="button" class="icon-tool-btn" onclick={insertCodeBlock} title={t("markdown.codeBlock")}>
          <Icon name="braces" size={14} />
        </button>
        <button
          type="button"
          class="icon-tool-btn"
          onclick={() => wrapSelection("[", "](https://)", "link")}
          title={t("markdown.link")}
        >
          <Icon name="link" size={14} />
        </button>
        <button
          type="button"
          class="icon-tool-btn"
          onclick={() => wrapSelection("![", "](https://)", "alt")}
          title={t("markdown.image")}
        >
          <Icon name="image" size={14} />
        </button>
        <button type="button" class="icon-tool-btn" onclick={insertHorizontalRule} title={t("markdown.hr")}>
          —
        </button>
      </div>

      <span class="bar-divider"></span>

      <!-- Advanced Helper Actions: TOC, Table Editor, Prettier Format -->
      <div class="edit-group">
        <button
          type="button"
          class="helper-btn"
          class:has-toc={hasToc}
          onclick={handleInsertToc}
          title={hasToc ? t("markdown.updateTocTitle") : t("markdown.insertTocTitle")}
        >
          <Icon name="list-tree" size={14} />
          <span>{hasToc ? t("markdown.updateToc") : t("markdown.insertToc")}</span>
        </button>
        <button
          type="button"
          class="helper-btn"
          onclick={handleOpenTableEditor}
          title={t("markdown.tableEditorTitle")}
        >
          <Icon name="table" size={14} />
          <span>{t("markdown.tableEditor")}</span>
        </button>
        <button
          type="button"
          class="helper-btn"
          onclick={() => void handleManualFormat()}
          disabled={formatting}
          title={`${t("markdown.formatNowTitle")} (Shift+Alt+F)`}
        >
          <Icon name="sparkles" size={14} />
          <span>{formatting ? t("markdown.formatting") : t("markdown.formatNow")}</span>
        </button>
      </div>
    {/if}

    <div class="toolbar-spacer"></div>

    <div class="edit-group">
      {#if viewMode === "split"}
        <button
          type="button"
          class="icon-tool-btn text-btn"
          class:active={syncScroll}
          onclick={() => (syncScroll = !syncScroll)}
          title={t("markdown.syncScroll")}
        >
          <Icon name="arrow-left-right" size={13} />
          <span>{t("markdown.syncScrollShort")}</span>
        </button>
      {/if}
      <button
        type="button"
        class="icon-tool-btn text-btn"
        onclick={() => void handleCopy("md")}
        title={t("markdown.copyMarkdown")}
      >
        <Icon name={copiedKind === "md" ? "check" : "copy"} size={13} />
        <span>{copiedKind === "md" ? t("common.copied") : "MD"}</span>
      </button>
      <button
        type="button"
        class="icon-tool-btn text-btn"
        onclick={() => void handleCopy("html")}
        title={t("markdown.copyHtml")}
      >
        <Icon name={copiedKind === "html" ? "check" : "copy"} size={13} />
        <span>{copiedKind === "html" ? t("common.copied") : "HTML"}</span>
      </button>
    </div>
  </div>

  {#if errorMsg}
    <div class="inline-banner error">
      <span>{errorMsg}</span>
      <button type="button" class="banner-close" onclick={() => (errorMsg = "")} aria-label={t("common.close")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {:else if statusMsg}
    <div class="inline-banner info">
      <span>{statusMsg}</span>
    </div>
  {/if}

  <!-- Main Editor + Preview Workspace -->
  <div
    class="md-workspace"
    class:mode-edit={viewMode === "edit"}
    class:mode-preview={viewMode === "preview"}
    class:mode-split={viewMode === "split"}
    bind:this={workspaceEl}
  >
    {#if viewMode !== "preview"}
      <div
        class="pane editor-pane"
        style:flex-basis={viewMode === "split" ? `${splitRatio}%` : "100%"}
      >
        <textarea
          bind:this={editorEl}
          class="md-textarea mono"
          bind:value={content}
          placeholder={t("markdown.placeholder")}
          spellcheck="false"
          oninput={() => {
            updateCursorInfo();
            scheduleContentAutoSave();
          }}
          onclick={updateCursorInfo}
          onkeyup={updateCursorInfo}
          onkeydown={handleEditorKeydown}
          onscroll={handleEditorScroll}
          oncompositionstart={() => (isComposing = true)}
          oncompositionend={() => {
            isComposing = false;
            scheduleContentAutoSave();
          }}
        ></textarea>
      </div>
    {/if}

    {#if viewMode === "split"}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="split-resizer"
        role="separator"
        aria-orientation="vertical"
        onpointerdown={startResize}
        ondblclick={() => (splitRatio = 50)}
        title={t("markdown.resizeHint")}
      ></div>
    {/if}

    {#if viewMode !== "edit"}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div
        class="pane preview-pane"
        role="presentation"
        style:flex-basis={viewMode === "split" ? `${100 - splitRatio}%` : "100%"}
        bind:this={previewEl}
        onscroll={handlePreviewScroll}
        onclick={handlePreviewClick}
      >
        {#if content.trim()}
          <article class="vscode-markdown-body">
            {@html renderedHtml}
          </article>
        {:else}
          <div class="preview-empty">{t("markdown.emptyPreview")}</div>
        {/if}
      </div>
    {/if}

    {#if isDragging}
      <div class="drop-overlay">
        <Icon name="upload" size={32} />
        <span>{t("markdown.dropHint")}</span>
      </div>
    {/if}
  </div>

  <!-- Status Footer -->
  <div class="md-statusbar">
    <div class="status-left">
      <span>{t("markdown.cursorPos", { line: String(cursorLine), col: String(cursorCol) })}</span>
      <span class="sep">·</span>
      <span>{t("markdown.linesCount", { count: String(stats.lines) })}</span>
      <span class="sep">·</span>
      <span>{t("markdown.wordsCount", { count: String(stats.words) })}</span>
      <span class="sep">·</span>
      <span>{t("markdown.charsCount", { count: String(stats.chars) })}</span>
      <span class="sep">·</span>
      <span>{formatByteSize(stats.bytes)}</span>
    </div>
    <div class="status-right">
      <span>markdown-it · KaTeX · Mermaid · Prettier</span>
    </div>
  </div>
</div>

<TableEditorModal
  open={tableModalOpen}
  initialModel={tableInitialModel}
  isEditingExisting={activeTableMatch !== null}
  onclose={() => {
    tableModalOpen = false;
    activeTableMatch = null;
  }}
  onapply={handleApplyTable}
/>

<style>
  .hidden-file-input {
    display: none;
  }

  .md-shell {
    position: relative;
    display: flex;
    flex-direction: column;
    padding: 0;
    overflow: hidden;
    height: calc(100vh - var(--header-height) - 44px);
    min-height: 500px;
  }

  .md-shell.resizing {
    user-select: none;
    cursor: col-resize;
  }

  .md-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .toolbar-group {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .filename-box {
    display: inline-flex;
    align-items: center;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    padding: 0 8px;
    height: 30px;
    max-width: 240px;
  }

  .filename-box:focus-within {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  .filename-input {
    width: 140px;
    border: none;
    background: transparent;
    font-size: 13px;
    font-weight: 500;
    color: var(--text);
    outline: none;
  }

  .filename-ext {
    font-size: 12px;
    color: var(--text-muted);
    font-family: var(--font-mono);
    user-select: none;
  }

  .segmented {
    display: inline-flex;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 2px;
    gap: 2px;
  }

  .segmented button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    padding: 4px 9px;
    border-radius: 4px;
    font-size: 12px;
    font-weight: 500;
    transition:
      background 0.15s,
      color 0.15s;
  }

  .segmented button:hover {
    color: var(--text);
  }

  .segmented button.active {
    background: var(--bg-elevated);
    color: var(--primary);
    box-shadow: var(--shadow-sm);
  }

  .toggle-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    cursor: pointer;
    user-select: none;
  }

  .toggle-chip input {
    margin: 0;
    accent-color: var(--primary);
  }

  .save-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--success);
    min-width: 64px;
    justify-content: flex-end;
  }

  .save-badge.saving {
    color: var(--text-muted);
  }

  .save-badge.error {
    color: var(--danger);
  }

  .save-badge .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--primary);
    animation: pulse 1s infinite ease-in-out;
  }

  @keyframes pulse {
    0%,
    100% {
      opacity: 0.35;
    }
    50% {
      opacity: 1;
    }
  }

  /* Secondary formatting bar */
  .md-editbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .edit-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .bar-divider {
    width: 1px;
    height: 18px;
    background: var(--border-strong);
    margin: 0 4px;
  }

  .icon-tool-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-width: 28px;
    height: 26px;
    padding: 0 6px;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 600;
    transition:
      background 0.12s,
      color 0.12s;
  }

  .icon-tool-btn:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text);
  }

  .icon-tool-btn.active {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .icon-tool-btn.text-btn {
    font-weight: 500;
    padding: 0 8px;
  }

  .helper-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 9px;
    border-radius: 5px;
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    color: var(--text);
    font-size: 12px;
    font-weight: 500;
    transition:
      background 0.12s,
      border-color 0.12s,
      color 0.12s;
  }

  .helper-btn:hover:not(:disabled),
  .helper-btn.has-toc {
    border-color: var(--primary);
    color: var(--primary);
    background: var(--primary-soft);
  }

  .helper-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .inline-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    font-size: 12px;
    border-bottom: 1px solid var(--border);
  }

  .inline-banner.info {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .inline-banner.error {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .banner-close {
    border: none;
    background: transparent;
    color: inherit;
    padding: 2px;
    display: inline-flex;
  }

  /* Split workspace */
  .md-workspace {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
    background: var(--bg);
  }

  .pane {
    min-width: 0;
    min-height: 0;
    height: 100%;
    overflow: auto;
    display: flex;
    flex-direction: column;
  }

  .editor-pane {
    background: var(--bg);
  }

  .md-textarea {
    width: 100%;
    height: 100%;
    flex: 1;
    border: none;
    outline: none;
    resize: none;
    padding: 18px 20px;
    background: transparent;
    color: var(--text);
    font-size: 14px;
    line-height: 1.65;
    tab-size: 2;
  }

  .split-resizer {
    width: 5px;
    flex-shrink: 0;
    cursor: col-resize;
    background: var(--border);
    transition: background 0.15s;
  }

  .split-resizer:hover {
    background: var(--primary);
  }

  .preview-pane {
    background: var(--bg-elevated);
    padding: 20px 28px;
  }

  .preview-empty {
    color: var(--text-muted);
    font-size: 13px;
    margin: auto;
    user-select: none;
  }

  .drop-overlay {
    position: absolute;
    inset: 0;
    background: rgba(37, 99, 235, 0.12);
    border: 2px dashed var(--primary);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--primary);
    font-weight: 600;
    z-index: 20;
    pointer-events: none;
  }

  /* Status bar */
  .md-statusbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 5px 12px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 11px;
    color: var(--text-muted);
  }

  .status-left {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .status-left .sep {
    opacity: 0.5;
  }

  @media (max-width: 820px) {
    .md-workspace.mode-split {
      flex-direction: column;
    }
    .md-workspace.mode-split .pane {
      flex-basis: 50% !important;
    }
    .split-resizer {
      width: 100%;
      height: 5px;
      cursor: row-resize;
    }
    .preview-pane {
      padding: 16px;
    }
  }

  /* ==========================================================================
   * VS Code-like Markdown Preview Typography & Highlight.js Theme
   * ========================================================================== */
  .vscode-markdown-body {
    max-width: 880px;
    margin: 0 auto;
    width: 100%;
    color: var(--text);
    font-size: 14px;
    line-height: 1.65;
    word-wrap: break-word;
  }

  .vscode-markdown-body :global(> *:first-child) {
    margin-top: 0 !important;
  }

  .vscode-markdown-body :global(h1),
  .vscode-markdown-body :global(h2),
  .vscode-markdown-body :global(h3),
  .vscode-markdown-body :global(h4),
  .vscode-markdown-body :global(h5),
  .vscode-markdown-body :global(h6) {
    position: relative;
    margin-top: 1.5em;
    margin-bottom: 0.65em;
    font-weight: 600;
    line-height: 1.25;
    scroll-margin-top: 16px;
  }

  .vscode-markdown-body :global(.header-anchor) {
    position: absolute;
    left: -1.1em;
    padding-right: 0.35em;
    color: var(--text-muted);
    font-weight: 500;
    opacity: 0;
    text-decoration: none;
    transition: opacity 0.15s;
  }

  .vscode-markdown-body :global(h1:hover .header-anchor),
  .vscode-markdown-body :global(h2:hover .header-anchor),
  .vscode-markdown-body :global(h3:hover .header-anchor),
  .vscode-markdown-body :global(h4:hover .header-anchor),
  .vscode-markdown-body :global(h5:hover .header-anchor),
  .vscode-markdown-body :global(h6:hover .header-anchor),
  .vscode-markdown-body :global(.header-anchor:focus) {
    opacity: 1;
    text-decoration: none;
  }

  .vscode-markdown-body :global(h1) {
    font-size: 1.9em;
    padding-bottom: 0.3em;
    border-bottom: 1px solid var(--border);
  }

  .vscode-markdown-body :global(h2) {
    font-size: 1.45em;
    padding-bottom: 0.25em;
    border-bottom: 1px solid var(--border);
  }

  .vscode-markdown-body :global(h3) {
    font-size: 1.2em;
  }

  .vscode-markdown-body :global(h4) {
    font-size: 1.05em;
  }

  .vscode-markdown-body :global(p) {
    margin: 0 0 0.9em;
  }

  .vscode-markdown-body :global(a) {
    color: var(--primary);
    text-decoration: none;
  }

  .vscode-markdown-body :global(a:hover) {
    text-decoration: underline;
  }

  .vscode-markdown-body :global(hr) {
    border: 0;
    height: 1px;
    background: var(--border-strong);
    margin: 1.5em 0;
  }

  .vscode-markdown-body :global(ul),
  .vscode-markdown-body :global(ol) {
    margin: 0 0 0.9em;
    padding-left: 1.8em;
  }

  .vscode-markdown-body :global(li) {
    margin: 0.25em 0;
  }

  .vscode-markdown-body :global(ul.contains-task-list) {
    list-style: none;
    padding-left: 0.4em;
  }

  .vscode-markdown-body :global(.task-list-item-checkbox) {
    margin: 0 0.45em 0 0;
    vertical-align: middle;
    accent-color: var(--primary);
    cursor: pointer;
  }

  .vscode-markdown-body :global(blockquote) {
    margin: 0 0 1em;
    padding: 0.35em 1em;
    border-left: 4px solid var(--primary);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  }

  .vscode-markdown-body :global(blockquote > p:last-child) {
    margin-bottom: 0;
  }

  /* GitHub / VS Code Alerts */
  .vscode-markdown-body :global(.markdown-alert) {
    padding: 0.6em 1em;
  }

  .vscode-markdown-body :global(.markdown-alert-title) {
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
    font-size: 0.95em;
  }

  .vscode-markdown-body :global(.markdown-alert-title .alert-icon) {
    flex-shrink: 0;
  }

  .vscode-markdown-body :global(.markdown-alert-note) {
    border-left-color: #2563eb;
    background: rgba(37, 99, 235, 0.06);
  }
  .vscode-markdown-body :global(.markdown-alert-note .markdown-alert-title) {
    color: #2563eb;
  }

  .vscode-markdown-body :global(.markdown-alert-tip) {
    border-left-color: #16a34a;
    background: rgba(22, 163, 74, 0.06);
  }
  .vscode-markdown-body :global(.markdown-alert-tip .markdown-alert-title) {
    color: #16a34a;
  }

  .vscode-markdown-body :global(.markdown-alert-important) {
    border-left-color: #9333ea;
    background: rgba(147, 51, 234, 0.06);
  }
  .vscode-markdown-body :global(.markdown-alert-important .markdown-alert-title) {
    color: #9333ea;
  }

  .vscode-markdown-body :global(.markdown-alert-warning) {
    border-left-color: #d97706;
    background: rgba(217, 119, 6, 0.07);
  }
  .vscode-markdown-body :global(.markdown-alert-warning .markdown-alert-title) {
    color: #d97706;
  }

  .vscode-markdown-body :global(.markdown-alert-caution) {
    border-left-color: #dc2626;
    background: rgba(220, 38, 38, 0.06);
  }
  .vscode-markdown-body :global(.markdown-alert-caution .markdown-alert-title) {
    color: #dc2626;
  }

  /* KaTeX LaTeX Math */
  .vscode-markdown-body :global(.math-block) {
    margin: 0.9em 0 1.1em;
    padding: 6px 4px;
    overflow-x: auto;
    overflow-y: hidden;
    text-align: center;
  }

  .vscode-markdown-body :global(.math-inline) {
    font-size: 1em;
  }

  .vscode-markdown-body :global(.math-error) {
    color: var(--danger);
  }

  /* GitHub & GLFM Extensions: color chips, mark, diff, deflist, footnotes, details, [[_TOC_]] */
  .vscode-markdown-body :global(.md-color-chip) {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    border: 1px solid rgba(128, 128, 128, 0.4);
    margin-left: 5px;
    vertical-align: -1px;
  }

  .vscode-markdown-body :global(mark) {
    background: rgba(250, 204, 21, 0.35);
    color: inherit;
    padding: 0.05em 0.25em;
    border-radius: 3px;
  }

  .vscode-markdown-body :global(.glfm-ins) {
    background: var(--success-soft);
    color: var(--success);
    text-decoration: none;
    padding: 0.05em 0.25em;
    border-radius: 3px;
  }

  .vscode-markdown-body :global(.glfm-del) {
    background: var(--danger-soft);
    color: var(--danger);
    padding: 0.05em 0.25em;
    border-radius: 3px;
  }

  .vscode-markdown-body :global(dl) {
    margin: 0 0 1em;
  }

  .vscode-markdown-body :global(dt) {
    font-weight: 600;
    margin-top: 0.7em;
  }

  .vscode-markdown-body :global(dd) {
    margin: 0.25em 0 0.5em 1.5em;
    color: var(--text-secondary);
  }

  .vscode-markdown-body :global(details) {
    margin: 0 0 1em;
    padding: 8px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
  }

  .vscode-markdown-body :global(summary) {
    cursor: pointer;
    font-weight: 600;
    user-select: none;
  }

  .vscode-markdown-body :global(details[open] > summary) {
    margin-bottom: 8px;
  }

  .vscode-markdown-body :global(.footnotes) {
    margin-top: 2em;
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .vscode-markdown-body :global(.footnotes-sep) {
    margin: 0 0 12px;
  }

  .vscode-markdown-body :global(.footnotes-list) {
    padding-left: 1.5em;
  }

  .vscode-markdown-body :global(.footnote-ref a) {
    font-size: 0.85em;
    padding: 0 2px;
  }

  .vscode-markdown-body :global(.footnote-backref) {
    margin-left: 4px;
    text-decoration: none;
  }

  .vscode-markdown-body :global(.glfm-toc) {
    margin: 0 0 1em;
    padding: 10px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
  }

  .vscode-markdown-body :global(.glfm-toc ul) {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .vscode-markdown-body :global(.glfm-toc-item) {
    margin: 3px 0;
  }

  .vscode-markdown-body :global(code) {
    font-family: var(--font-mono);
    font-size: 0.9em;
    padding: 0.15em 0.4em;
    border-radius: 4px;
    background: var(--bg-subtle);
  }

  .vscode-markdown-body :global(pre.hljs) {
    position: relative;
    margin: 0 0 1em;
    padding: 14px 16px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    overflow-x: auto;
    line-height: 1.5;
  }

  .vscode-markdown-body :global(pre.hljs[data-lang]::after) {
    content: attr(data-lang);
    position: absolute;
    top: 6px;
    right: 10px;
    font-family: var(--font-mono);
    font-size: 10px;
    text-transform: uppercase;
    color: var(--text-muted);
    opacity: 0.75;
    pointer-events: none;
  }

  .vscode-markdown-body :global(pre.hljs code) {
    padding: 0;
    background: transparent;
    font-size: 13px;
  }

  /* Mermaid diagrams */
  .vscode-markdown-body :global(.mermaid-block) {
    margin: 0 0 1em;
    padding: 16px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    overflow-x: auto;
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .vscode-markdown-body :global(.mermaid-block svg) {
    max-width: 100%;
    height: auto;
  }

  .vscode-markdown-body :global(.mermaid-loading) {
    font-size: 12px;
    color: var(--text-muted);
    padding: 8px 0;
  }

  .vscode-markdown-body :global(.mermaid-block.mermaid-error-state) {
    display: block;
    border-color: var(--danger);
    background: var(--danger-soft);
    padding: 12px 14px;
  }

  .vscode-markdown-body :global(.mermaid-error-header) {
    font-size: 12px;
    font-weight: 600;
    color: var(--danger);
    margin-bottom: 6px;
  }

  .vscode-markdown-body :global(.mermaid-error-msg) {
    margin: 0 0 8px;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--danger);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .vscode-markdown-body :global(.mermaid-error-src) {
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    font-size: 12px;
    overflow-x: auto;
  }

  .vscode-markdown-body :global(table) {
    width: max-content;
    max-width: 100%;
    border-collapse: collapse;
    margin: 0 0 1em;
    display: block;
    overflow-x: auto;
  }

  .vscode-markdown-body :global(th),
  .vscode-markdown-body :global(td) {
    border: 1px solid var(--border-strong);
    padding: 6px 12px;
  }

  .vscode-markdown-body :global(th) {
    background: var(--bg-subtle);
    font-weight: 600;
  }

  .vscode-markdown-body :global(tbody tr:nth-child(even)) {
    background: rgba(148, 163, 184, 0.06);
  }

  .vscode-markdown-body :global(img) {
    max-width: 100%;
    height: auto;
    border-radius: var(--radius-sm);
  }

  .vscode-markdown-body :global(kbd) {
    font-family: var(--font-mono);
    font-size: 0.85em;
    padding: 2px 5px;
    border-radius: 4px;
    border: 1px solid var(--border-strong);
    background: var(--bg-subtle);
    box-shadow: inset 0 -1px 0 var(--border-strong);
  }

  /* Highlight.js token colors — Light Mode (VS Code Light+) */
  .vscode-markdown-body :global(.hljs-comment),
  .vscode-markdown-body :global(.hljs-quote) {
    color: #008000;
    font-style: italic;
  }
  .vscode-markdown-body :global(.hljs-keyword),
  .vscode-markdown-body :global(.hljs-selector-tag),
  .vscode-markdown-body :global(.hljs-built_in) {
    color: #0000ff;
  }
  .vscode-markdown-body :global(.hljs-string),
  .vscode-markdown-body :global(.hljs-attr),
  .vscode-markdown-body :global(.hljs-attribute) {
    color: #a31515;
  }
  .vscode-markdown-body :global(.hljs-number),
  .vscode-markdown-body :global(.hljs-literal) {
    color: #098658;
  }
  .vscode-markdown-body :global(.hljs-title),
  .vscode-markdown-body :global(.hljs-section),
  .vscode-markdown-body :global(.hljs-function) {
    color: #795e26;
  }
  .vscode-markdown-body :global(.hljs-type),
  .vscode-markdown-body :global(.hljs-class .hljs-title) {
    color: #267f99;
  }
  .vscode-markdown-body :global(.hljs-variable),
  .vscode-markdown-body :global(.hljs-params) {
    color: #001080;
  }

  /* Highlight.js token colors — Dark Mode (VS Code Dark+) */
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-comment),
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-quote) {
    color: #6a9955;
  }
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-keyword),
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-selector-tag),
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-built_in) {
    color: #569cd6;
  }
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-string),
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-attr),
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-attribute) {
    color: #ce9178;
  }
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-number),
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-literal) {
    color: #b5cea8;
  }
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-title),
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-section),
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-function) {
    color: #dcdcaa;
  }
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-type),
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-class .hljs-title) {
    color: #4ec9b0;
  }
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-variable),
  :global([data-theme="dark"]) .vscode-markdown-body :global(.hljs-params) {
    color: #9cdcfe;
  }
</style>
