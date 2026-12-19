<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import EditorJS, { type I18nConfig, type ToolConstructable } from "@editorjs/editorjs";
  import Header from "@editorjs/header";
  import EditorjsList from "@editorjs/list";
  import Quote from "@editorjs/quote";
  import CodeTool from "@editorjs/code";
  import Delimiter from "@editorjs/delimiter";
  import Table from "@editorjs/table";
  import Warning from "@editorjs/warning";
  import RawTool from "@editorjs/raw";
  import InlineCode from "@editorjs/inline-code";
  import Marker from "@editorjs/marker";
  import Underline from "@editorjs/underline";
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
  import { LocalImageTool } from "./local-image-tool";
  import {
    computeEditorStats,
    createEmptyEditorData,
    createSampleEditorData,
    docxToEditorData,
    editorDataToDocxBlob,
    editorDataToHtml,
    editorDataToJson,
    editorDataToMarkdown,
    extractPlainText,
    htmlToEditorData,
    markdownToEditorData,
    normalizeEditorData,
    parseEditorJson,
  } from "./converters";
  import type { OutputData, RichTextDocumentPayload, RichTextFormat } from "./types";

  type AutoSaveState = "idle" | "saving" | "saved" | "error";
  type OpenMenu = "" | "import" | "copy" | "export";

  let editorHost: HTMLDivElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();
  let toolbarEl: HTMLDivElement | undefined = $state();

  let fileName = $state("Untitled");
  let saveState = $state<AutoSaveState>("idle");
  let isReady = $state(false);
  let isDragging = $state(false);
  let busyAction = $state("");
  let statusMsg = $state("");
  let errorMsg = $state("");
  let openMenu = $state<OpenMenu>("");

  // Paste import modal state
  let pasteModalOpen = $state(false);
  let pasteFormat = $state<"markdown" | "html" | "json">("markdown");
  let pasteTitle = $state("");
  let pasteContent = $state("");
  let pasteError = $state("");

  // Stats
  let blockCount = $state(0);
  let wordCount = $state(0);
  let charCount = $state(0);
  let byteSize = $state(0);

  let editor: EditorJS | null = null;
  let mountSeq = 0;
  let trackModifications = false;
  let currentDocId = "";
  let docCreatedAt = Date.now();
  let lastSavedData: OutputData = createEmptyEditorData();
  let lastTextPreview = "";
  let isDirty = false;
  let isDestroyed = false;
  let saveInFlight = false;
  let saveQueued = false;

  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let metaDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdleSave: (() => void) | null = null;

  function defaultBlankName(): string {
    return i18n.locale === "zh-CN" ? "未命名文档" : "Untitled";
  }

  function stripImportExtension(name: string): string {
    return name.replace(/\.(md|markdown|mdown|mkd|html|htm|docx|json)$/i, "").trim() || defaultBlankName();
  }

  function sanitizeFileName(name: string): string {
    const cleaned = name.replace(/[\\/:*?"<>|]/g, "_").trim();
    return cleaned || defaultBlankName();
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

  function updateStatsFromData(data: OutputData) {
    const s = computeEditorStats(data);
    blockCount = s.blocks;
    wordCount = s.words;
    charCount = s.chars;
    byteSize = s.bytes;
  }

  function buildEditorI18n(): I18nConfig | undefined {
    if (i18n.locale !== "zh-CN") return undefined;
    return {
      messages: {
        ui: {
          blockTunes: {
            toggler: {
              "Click to tune": "点击调整块",
              "or drag to move": "或拖动排序",
            },
          },
          inlineToolbar: {
            converter: {
              "Convert to": "转换为",
            },
          },
          toolbar: {
            toolbox: {
              Add: "添加块",
              Filter: "搜索块类型",
              "Nothing found": "未找到匹配的块",
            },
          },
          popover: {
            Filter: "搜索",
            "Nothing found": "未找到",
            "Convert to": "转换为",
          },
        },
        toolNames: {
          Text: "正文",
          Heading: "标题",
          List: "列表",
          "Ordered List": "有序列表",
          "Unordered List": "无序列表",
          Checklist: "待办清单",
          Quote: "引用",
          Code: "代码块",
          Delimiter: "分割线",
          Table: "表格",
          Warning: "提示框",
          Image: "图片",
          "Raw HTML": "原始 HTML",
          Bold: "加粗",
          Italic: "斜体",
          Link: "链接",
          Marker: "高亮",
          InlineCode: "行内代码",
          Underline: "下划线",
        },
        tools: {
          warning: {
            Title: "标题",
            Message: "提示内容",
          },
          link: {
            "Add a link": "输入链接地址",
          },
          stub: {
            "The block can not be displayed correctly.": "该块无法正常显示",
          },
          header: {
            "Heading 1": "一级标题",
            "Heading 2": "二级标题",
            "Heading 3": "三级标题",
            "Heading 4": "四级标题",
            "Heading 5": "五级标题",
            "Heading 6": "六级标题",
          },
          list: {
            Unordered: "无序列表",
            Ordered: "有序列表",
            Checklist: "待办清单",
          },
          quote: {
            "Align Left": "左对齐",
            "Align Center": "居中对齐",
          },
          table: {
            "Add column to left": "在左侧插入列",
            "Add column to right": "在右侧插入列",
            "Delete column": "删除列",
            "Add row above": "在上方插入行",
            "Add row below": "在下方插入行",
            "Delete row": "删除行",
            "With headings": "包含表头",
            "Without headings": "不含表头",
          },
        },
        blockTunes: {
          delete: {
            Delete: "删除",
            "Click to delete": "再次点击确认删除",
          },
          moveUp: {
            "Move up": "上移",
          },
          moveDown: {
            "Move down": "下移",
          },
        },
      },
    };
  }

  async function persistDocument(
    docId: string,
    name: string,
    createdAt: number,
    data: OutputData,
  ): Promise<void> {
    const now = Date.now();
    const cleanName = name.trim() || defaultBlankName();
    const plain = extractPlainText(data).replace(/\s+/g, " ").trim();
    const preview = plain.slice(0, 240);
    const stats = computeEditorStats(data);

    await saveDocument<RichTextDocumentPayload>({
      id: docId,
      toolId: "rich-text-editor",
      fileName: cleanName,
      createdAt,
      updatedAt: now,
      size: stats.bytes,
      payload: {
        data,
        textPreview: preview,
        blockCount: stats.blocks,
      },
    });

    await historyStore.upsert({
      id: docId,
      toolId: "rich-text-editor",
      timestamp: now,
      summary: cleanName,
      inputPreview: `${t("rte.blocksCount", { count: String(stats.blocks) })} · ${formatByteSize(stats.bytes)}`,
      outputPreview: preview,
      params: { docId },
    });

    setLastOpenedDocId("rich-text-editor", docId);

    if (docId === currentDocId) {
      lastSavedData = data;
      lastTextPreview = preview;
      updateStatsFromData(data);
    }
  }

  async function readCurrentEditorData(): Promise<OutputData> {
    if (editor && isReady) {
      try {
        const saved = await editor.save();
        lastSavedData = saved;
        updateStatsFromData(saved);
        return saved;
      } catch {
        return lastSavedData;
      }
    }
    return lastSavedData;
  }

  async function runContentAutoSave(): Promise<void> {
    if (!currentDocId || !editor || !isReady) return;
    if (saveInFlight) {
      saveQueued = true;
      return;
    }

    const instance = editor;
    const targetDocId = currentDocId;
    const targetName = fileName;
    const targetCreatedAt = docCreatedAt;

    saveInFlight = true;
    isDirty = false;
    if (!isDestroyed) saveState = "saving";

    try {
      const saved = await instance.save();
      await persistDocument(targetDocId, targetName, targetCreatedAt, saved);
      if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
        saveState = "saved";
      }
    } catch (err) {
      console.warn("Rich text auto-save failed:", err);
      if (!isDestroyed && targetDocId === currentDocId) {
        saveState = "error";
      }
    } finally {
      saveInFlight = false;
      if (saveQueued && !isDestroyed && editor && isReady) {
        saveQueued = false;
        void runContentAutoSave();
      }
    }
  }

  function scheduleContentAutoSave(delayMs = 800) {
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
    if (isDirty) {
      scheduleContentAutoSave(delayMs);
      return;
    }
    saveState = "saving";
    if (metaDebounceTimer) clearTimeout(metaDebounceTimer);
    metaDebounceTimer = setTimeout(() => {
      metaDebounceTimer = null;
      const targetDocId = currentDocId;
      const cleanName = fileName.trim() || defaultBlankName();
      const now = Date.now();
      const stats = computeEditorStats(lastSavedData);
      void updateDocumentMeta(targetDocId, { fileName: cleanName, updatedAt: now })
        .then(async (updated) => {
          const size = updated?.size ?? stats.bytes;
          await historyStore.upsert({
            id: targetDocId,
            toolId: "rich-text-editor",
            timestamp: now,
            summary: cleanName,
            inputPreview: `${t("rte.blocksCount", { count: String(stats.blocks) })} · ${formatByteSize(size)}`,
            outputPreview: lastTextPreview,
            params: { docId: targetDocId },
          });
          setLastOpenedDocId("rich-text-editor", targetDocId);
          if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
            saveState = "saved";
          }
        })
        .catch((err) => {
          console.warn("Rich text rename auto-save failed:", err);
          if (!isDestroyed && targetDocId === currentDocId) {
            saveState = "error";
          }
        });
    }, delayMs);
  }

  async function flushAutoSaveNow(): Promise<void> {
    clearScheduledSaves();
    if (!currentDocId || !editor || !isReady || !isDirty) return;
    await runContentAutoSave();
  }

  async function destroyEditor(flushPending = false): Promise<void> {
    clearScheduledSaves();
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }

    const instance = editor;
    const wasReady = isReady;
    trackModifications = false;
    isReady = false;
    editor = null;

    if (instance) {
      if (flushPending && wasReady && isDirty && currentDocId) {
        const targetDocId = currentDocId;
        const targetName = fileName;
        const targetCreatedAt = docCreatedAt;
        isDirty = false;
        try {
          const saved = await instance.save();
          await persistDocument(targetDocId, targetName, targetCreatedAt, saved);
        } catch (err) {
          console.warn("Rich text flush save failed:", err);
        }
      }
      try {
        await instance.isReady;
        instance.destroy();
      } catch {
        // Ignore cleanup errors
      }
    }

    if (editorHost) {
      editorHost.innerHTML = "";
    }
  }

  async function mountEditor(initialData: OutputData) {
    if (!editorHost) return;
    const seq = ++mountSeq;
    await destroyEditor(true);
    if (seq !== mountSeq || isDestroyed || !editorHost) return;

    errorMsg = "";
    lastSavedData = initialData;
    updateStatsFromData(initialData);

    const isZh = i18n.locale === "zh-CN";

    const instance = new EditorJS({
      holder: editorHost,
      data: initialData,
      autofocus: false,
      placeholder: t("rte.placeholder"),
      i18n: buildEditorI18n(),
      tools: {
        header: {
          class: Header as unknown as ToolConstructable,
          inlineToolbar: true,
          config: {
            placeholder: isZh ? "输入标题..." : "Enter a heading...",
            levels: [1, 2, 3, 4, 5, 6],
            defaultLevel: 2,
          },
        },
        list: {
          class: EditorjsList as unknown as ToolConstructable,
          inlineToolbar: true,
          config: {
            defaultStyle: "unordered",
          },
        },
        quote: {
          class: Quote as unknown as ToolConstructable,
          inlineToolbar: true,
          config: {
            quotePlaceholder: isZh ? "输入引用内容..." : "Enter a quote...",
            captionPlaceholder: isZh ? "引用来源（可选）" : "Quote's author",
          },
        },
        code: {
          class: CodeTool as unknown as ToolConstructable,
          config: {
            placeholder: isZh ? "输入代码..." : "Enter code...",
          },
        },
        delimiter: Delimiter as unknown as ToolConstructable,
        table: {
          class: Table as unknown as ToolConstructable,
          inlineToolbar: true,
          config: {
            rows: 2,
            cols: 3,
            withHeadings: true,
          },
        },
        warning: {
          class: Warning as unknown as ToolConstructable,
          inlineToolbar: true,
          config: {
            titlePlaceholder: isZh ? "提示标题" : "Title",
            messagePlaceholder: isZh ? "提示内容..." : "Message...",
          },
        },
        image: {
          class: LocalImageTool as unknown as ToolConstructable,
          config: {
            selectFileLabel: isZh ? "选择本地图片" : "Select an image",
            pasteUrlPlaceholder: isZh ? "或粘贴图片链接 URL..." : "Or paste an image URL...",
            applyUrlLabel: isZh ? "插入" : "Insert",
            captionPlaceholder: isZh ? "图片说明（可选）" : "Caption...",
            withBorderLabel: isZh ? "显示边框" : "Add border",
            stretchedLabel: isZh ? "拉伸宽度" : "Stretch image",
            withBackgroundLabel: isZh ? "显示背景" : "With background",
          },
        },
        raw: {
          class: RawTool as unknown as ToolConstructable,
          config: {
            placeholder: isZh ? "输入原始 HTML 代码..." : "Enter raw HTML...",
          },
        },
        inlineCode: {
          class: InlineCode as unknown as ToolConstructable,
        },
        marker: {
          class: Marker as unknown as ToolConstructable,
        },
        underline: {
          class: Underline as unknown as ToolConstructable,
        },
      },
      onChange: () => {
        if (seq !== mountSeq || !trackModifications) return;
        scheduleContentAutoSave();
      },
    });

    editor = instance;

    try {
      await instance.isReady;
      if (seq !== mountSeq || isDestroyed) {
        try {
          instance.destroy();
        } catch {
          // ignore
        }
        return;
      }
      isReady = true;
      settleTimer = setTimeout(() => {
        if (seq === mountSeq && !isDestroyed) {
          trackModifications = true;
        }
      }, 250);
    } catch (err) {
      if (seq === mountSeq && !isDestroyed) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    }
  }

  async function openNewDocument(
    name: string,
    data: OutputData,
    statusMessage?: string,
  ): Promise<void> {
    await flushAutoSaveNow();
    const docId = generateDocId("rich-text-editor");
    const createdAt = Date.now();
    currentDocId = docId;
    docCreatedAt = createdAt;
    fileName = name.trim() || defaultBlankName();
    saveState = "saving";

    try {
      await persistDocument(docId, fileName, createdAt, data);
      saveState = "saved";
    } catch (err) {
      console.warn("Rich text initial save failed:", err);
      saveState = "error";
    }

    router.replaceQuery({ docId });
    await mountEditor(data);
    if (statusMessage) {
      flashStatus(statusMessage);
    }
  }

  async function handleNewBlank() {
    openMenu = "";
    errorMsg = "";
    await openNewDocument(defaultBlankName(), createEmptyEditorData(), t("rte.createdNew"));
  }

  async function handleLoadSample() {
    openMenu = "";
    errorMsg = "";
    const title = i18n.locale === "zh-CN" ? "富文本编辑器示例" : "Rich Text Sample";
    await openNewDocument(title, createSampleEditorData(i18n.locale), t("rte.sampleLoaded"));
  }

  function triggerFileImport(accept = ".md,.markdown,.mdown,.mkd,.html,.htm,.docx,.json") {
    openMenu = "";
    if (!fileInput) return;
    fileInput.accept = accept;
    fileInput.value = "";
    fileInput.click();
  }

  async function importFile(file: File) {
    errorMsg = "";
    const lower = file.name.toLowerCase();
    busyAction = t("rte.importing");
    try {
      let data: OutputData;
      if (lower.endsWith(".docx")) {
        const buffer = await file.arrayBuffer();
        data = await docxToEditorData(buffer);
      } else if (lower.endsWith(".json")) {
        const text = await file.text();
        data = parseEditorJson(text);
      } else if (lower.endsWith(".html") || lower.endsWith(".htm")) {
        const text = await file.text();
        data = htmlToEditorData(text);
      } else if (
        lower.endsWith(".md") ||
        lower.endsWith(".markdown") ||
        lower.endsWith(".mdown") ||
        lower.endsWith(".mkd")
      ) {
        const text = await file.text();
        data = markdownToEditorData(text);
      } else {
        throw new Error(t("rte.unsupportedFile"));
      }

      const name = stripImportExtension(file.name);
      await openNewDocument(name, data, t("rte.importedFile", { name: file.name }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      busyAction = "";
    }
  }

  function handleFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      void importFile(file);
    }
    input.value = "";
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragging = false;
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    // Ignore image drops if they are intended for the image block uploader
    if (file.type.startsWith("image/")) return;
    void importFile(file);
  }

  function openPasteModal(format: "markdown" | "html" | "json" = "markdown") {
    openMenu = "";
    pasteFormat = format;
    pasteTitle = "";
    pasteContent = "";
    pasteError = "";
    pasteModalOpen = true;
  }

  async function handleConfirmPasteImport() {
    pasteError = "";
    const raw = pasteContent.trim();
    if (!raw) {
      pasteError = t("rte.pasteEmpty");
      return;
    }

    try {
      let data: OutputData;
      if (pasteFormat === "json") {
        data = parseEditorJson(raw);
      } else if (pasteFormat === "html") {
        data = htmlToEditorData(raw);
      } else {
        data = markdownToEditorData(raw);
      }

      const title = pasteTitle.trim() || defaultBlankName();
      pasteModalOpen = false;
      await openNewDocument(title, data, t("rte.importedText"));
    } catch (err) {
      pasteError = err instanceof Error ? err.message : String(err);
    }
  }

  // ==========================================================================
  // Copy & Export
  // ==========================================================================

  async function copyRichHtmlToClipboard(html: string, plain: string): Promise<boolean> {
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write && window.isSecureContext) {
        const item = new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        });
        await navigator.clipboard.write([item]);
        return true;
      }
    } catch {
      // Fall back to plain text copy
    }
    return copyToClipboard(html);
  }

  async function handleCopy(format: RichTextFormat | "richtext") {
    openMenu = "";
    errorMsg = "";
    try {
      const data = await readCurrentEditorData();
      let ok = false;
      if (format === "markdown") {
        ok = await copyToClipboard(editorDataToMarkdown(data));
      } else if (format === "html") {
        ok = await copyToClipboard(editorDataToHtml(data, { fullDocument: false }));
      } else if (format === "json") {
        ok = await copyToClipboard(editorDataToJson(data));
      } else {
        // Rich text / Word clipboard format
        const html = editorDataToHtml(data, { fullDocument: false });
        const plain = extractPlainText(data);
        ok = await copyRichHtmlToClipboard(html, plain);
      }
      if (ok) {
        const labelMap: Record<RichTextFormat | "richtext", string> = {
          markdown: "Markdown",
          html: "HTML",
          docx: "DOCX / Rich Text",
          richtext: t("rte.formatRichText"),
          json: "Editor.js JSON",
        };
        flashStatus(t("rte.copiedFormat", { format: labelMap[format] }));
      } else {
        errorMsg = t("rte.copyFailed");
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function downloadBlob(blob: Blob, downloadName: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleExport(format: RichTextFormat) {
    openMenu = "";
    errorMsg = "";
    busyAction = t("rte.exporting");
    try {
      const data = await readCurrentEditorData();
      const base = sanitizeFileName(fileName);
      if (format === "markdown") {
        const md = editorDataToMarkdown(data);
        downloadBlob(new Blob([md], { type: "text/markdown;charset=utf-8" }), `${base}.md`);
        flashStatus(t("rte.exportedFile", { name: `${base}.md` }));
      } else if (format === "html") {
        const html = editorDataToHtml(data, { fullDocument: true, title: base });
        downloadBlob(new Blob([html], { type: "text/html;charset=utf-8" }), `${base}.html`);
        flashStatus(t("rte.exportedFile", { name: `${base}.html` }));
      } else if (format === "json") {
        const json = editorDataToJson(data);
        downloadBlob(new Blob([json], { type: "application/json;charset=utf-8" }), `${base}.json`);
        flashStatus(t("rte.exportedFile", { name: `${base}.json` }));
      } else if (format === "docx") {
        const blob = await editorDataToDocxBlob(data, base);
        downloadBlob(blob, `${base}.docx`);
        flashStatus(t("rte.exportedFile", { name: `${base}.docx` }));
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      busyAction = "";
    }
  }

  function toggleMenu(menu: OpenMenu) {
    openMenu = openMenu === menu ? "" : menu;
  }

  function handleWindowClick(e: MouseEvent) {
    if (openMenu && toolbarEl && !toolbarEl.contains(e.target as Node)) {
      openMenu = "";
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (openMenu) openMenu = "";
      if (pasteModalOpen) pasteModalOpen = false;
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === "hidden") {
      void flushAutoSaveNow();
    }
  }

  function handlePageHide() {
    void flushAutoSaveNow();
  }

  onMount(async () => {
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);

    const requestedDocId = router.getQueryParams().get("docId");
    let stored = requestedDocId ? await getDocument<RichTextDocumentPayload>(requestedDocId) : null;

    if (!stored) {
      const lastId = getLastOpenedDocId("rich-text-editor");
      if (lastId) {
        stored = await getDocument<RichTextDocumentPayload>(lastId);
      }
    }

    if (!stored) {
      stored = await getLatestDocument<RichTextDocumentPayload>("rich-text-editor");
    }

    if (isDestroyed) return;

    if (stored && stored.payload?.data) {
      currentDocId = stored.id;
      docCreatedAt = stored.createdAt;
      fileName = stored.fileName || defaultBlankName();
      lastTextPreview = stored.payload.textPreview ?? "";
      saveState = "saved";
      setLastOpenedDocId("rich-text-editor", stored.id);
      if (router.getQueryParams().get("docId") !== stored.id) {
        router.replaceQuery({ docId: stored.id });
      }
      const normalized = normalizeEditorData(stored.payload.data);
      await mountEditor(normalized);
    } else {
      const initialTitle = i18n.locale === "zh-CN" ? "欢迎使用富文本编辑器" : "Welcome Document";
      await openNewDocument(initialTitle, createSampleEditorData(i18n.locale));
    }
  });

  onDestroy(() => {
    isDestroyed = true;
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("pagehide", handlePageHide);
    if (statusTimer) clearTimeout(statusTimer);
    void destroyEditor(true);
  });
</script>

<svelte:window onclick={handleWindowClick} onkeydown={handleWindowKeydown} />

<div
  class="rte-workspace"
  class:dragging={isDragging}
  role="region"
  aria-label={t("tool.rich-text-editor.name")}
  ondragover={(e) => {
    e.preventDefault();
    if (e.dataTransfer?.types.includes("Files")) {
      isDragging = true;
    }
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) {
      isDragging = false;
    }
  }}
  ondrop={handleDrop}
>
  <input
    bind:this={fileInput}
    type="file"
    class="hidden-input"
    accept=".md,.markdown,.mdown,.mkd,.html,.htm,.docx,.json"
    onchange={handleFileChange}
  />

  <!-- Top Toolbar -->
  <div class="rte-toolbar" bind:this={toolbarEl}>
    <div class="rte-toolbar-left">
      <div class="doc-title-wrap">
        <Icon name="pencil" size={15} class="doc-title-icon" />
        <input
          type="text"
          class="doc-title-input"
          bind:value={fileName}
          placeholder={defaultBlankName()}
          aria-label={t("rte.docTitle")}
          oninput={() => scheduleMetaAutoSave()}
        />
      </div>

      <span
        class="save-badge"
        class:saving={saveState === "saving"}
        class:saved={saveState === "saved"}
        class:error={saveState === "error"}
      >
        {#if saveState === "saving"}
          {t("rte.saving")}
        {:else if saveState === "saved"}
          <Icon name="check" size={12} />
          {t("rte.saved")}
        {:else if saveState === "error"}
          <Icon name="alert-triangle" size={12} />
          {t("rte.saveError")}
        {/if}
      </span>
    </div>

    <div class="rte-toolbar-actions">
      <button type="button" class="btn btn-sm" onclick={handleNewBlank} disabled={Boolean(busyAction)}>
        <Icon name="file-plus" size={15} />
        <span>{t("rte.newDoc")}</span>
      </button>

      <!-- Import Menu -->
      <div class="menu-wrap">
        <button
          type="button"
          class="btn btn-sm"
          class:menu-open={openMenu === "import"}
          onclick={() => toggleMenu("import")}
          disabled={Boolean(busyAction)}
          aria-expanded={openMenu === "import"}
        >
          <Icon name="upload" size={15} />
          <span>{t("rte.import")}</span>
          <Icon name="chevron-down" size={13} />
        </button>

        {#if openMenu === "import"}
          <div class="dropdown-menu">
            <div class="dropdown-section-label">{t("rte.importFromFile")}</div>
            <button type="button" class="dropdown-item" onclick={() => triggerFileImport()}>
              <Icon name="folder-open" size={14} />
              <span>{t("rte.importAnyFile")}</span>
              <span class="dropdown-ext">.md / .html / .docx / .json</span>
            </button>
            <button type="button" class="dropdown-item" onclick={() => triggerFileImport(".md,.markdown,.mdown,.mkd")}>
              <Icon name="markdown" size={14} />
              <span>Markdown</span>
              <span class="dropdown-ext">.md</span>
            </button>
            <button type="button" class="dropdown-item" onclick={() => triggerFileImport(".html,.htm")}>
              <Icon name="code" size={14} />
              <span>HTML</span>
              <span class="dropdown-ext">.html</span>
            </button>
            <button type="button" class="dropdown-item" onclick={() => triggerFileImport(".docx")}>
              <Icon name="file-text" size={14} />
              <span>Word</span>
              <span class="dropdown-ext">.docx</span>
            </button>
            <button type="button" class="dropdown-item" onclick={() => triggerFileImport(".json")}>
              <Icon name="file-json" size={14} />
              <span>Editor.js JSON</span>
              <span class="dropdown-ext">.json</span>
            </button>

            <div class="dropdown-divider"></div>
            <div class="dropdown-section-label">{t("rte.importFromPaste")}</div>
            <button type="button" class="dropdown-item" onclick={() => openPasteModal("markdown")}>
              <Icon name="file-plus" size={14} />
              <span>{t("rte.pasteImport")}</span>
              <span class="dropdown-ext">MD / HTML / JSON</span>
            </button>
            <button type="button" class="dropdown-item" onclick={handleLoadSample}>
              <Icon name="sparkles" size={14} />
              <span>{t("rte.loadSample")}</span>
            </button>
          </div>
        {/if}
      </div>

      <!-- Copy Menu -->
      <div class="menu-wrap">
        <button
          type="button"
          class="btn btn-sm"
          class:menu-open={openMenu === "copy"}
          onclick={() => toggleMenu("copy")}
          disabled={Boolean(busyAction)}
          aria-expanded={openMenu === "copy"}
        >
          <Icon name="copy" size={15} />
          <span>{t("rte.copy")}</span>
          <Icon name="chevron-down" size={13} />
        </button>

        {#if openMenu === "copy"}
          <div class="dropdown-menu dropdown-menu-right">
            <button type="button" class="dropdown-item" onclick={() => handleCopy("markdown")}>
              <Icon name="markdown" size={14} />
              <span>{t("rte.copyMarkdown")}</span>
              <span class="dropdown-ext">.md</span>
            </button>
            <button type="button" class="dropdown-item" onclick={() => handleCopy("html")}>
              <Icon name="code" size={14} />
              <span>{t("rte.copyHtml")}</span>
              <span class="dropdown-ext">.html</span>
            </button>
            <button type="button" class="dropdown-item" onclick={() => handleCopy("richtext")}>
              <Icon name="file-text" size={14} />
              <span>{t("rte.copyRichText")}</span>
              <span class="dropdown-ext">Word / Notion</span>
            </button>
            <button type="button" class="dropdown-item" onclick={() => handleCopy("json")}>
              <Icon name="file-json" size={14} />
              <span>{t("rte.copyJson")}</span>
              <span class="dropdown-ext">.json</span>
            </button>
          </div>
        {/if}
      </div>

      <!-- Export Menu -->
      <div class="menu-wrap">
        <button
          type="button"
          class="btn btn-sm btn-primary"
          class:menu-open={openMenu === "export"}
          onclick={() => toggleMenu("export")}
          disabled={Boolean(busyAction)}
          aria-expanded={openMenu === "export"}
        >
          <Icon name="download" size={15} />
          <span>{t("rte.export")}</span>
          <Icon name="chevron-down" size={13} />
        </button>

        {#if openMenu === "export"}
          <div class="dropdown-menu dropdown-menu-right">
            <button type="button" class="dropdown-item" onclick={() => handleExport("markdown")}>
              <Icon name="markdown" size={14} />
              <span>{t("rte.exportMarkdown")}</span>
              <span class="dropdown-ext">.md</span>
            </button>
            <button type="button" class="dropdown-item" onclick={() => handleExport("html")}>
              <Icon name="code" size={14} />
              <span>{t("rte.exportHtml")}</span>
              <span class="dropdown-ext">.html</span>
            </button>
            <button type="button" class="dropdown-item" onclick={() => handleExport("docx")}>
              <Icon name="file-text" size={14} />
              <span>{t("rte.exportDocx")}</span>
              <span class="dropdown-ext">.docx</span>
            </button>
            <button type="button" class="dropdown-item" onclick={() => handleExport("json")}>
              <Icon name="file-json" size={14} />
              <span>{t("rte.exportJson")}</span>
              <span class="dropdown-ext">.json</span>
            </button>
          </div>
        {/if}
      </div>
    </div>
  </div>

  <!-- Alerts / Status Banner -->
  {#if errorMsg}
    <div class="rte-banner rte-banner-error">
      <Icon name="alert-triangle" size={15} />
      <span>{errorMsg}</span>
      <button type="button" class="banner-close" onclick={() => (errorMsg = "")} aria-label={t("nav.close")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {:else if busyAction}
    <div class="rte-banner rte-banner-info">
      <span class="mini-spinner"></span>
      <span>{busyAction}</span>
    </div>
  {:else if statusMsg}
    <div class="rte-banner rte-banner-success">
      <Icon name="check" size={15} />
      <span>{statusMsg}</span>
    </div>
  {/if}

  <!-- Editor Canvas -->
  <div class="rte-canvas-scroll">
    <div class="rte-page">
      <div class="rte-editor-host" bind:this={editorHost}></div>
    </div>

    {#if isDragging}
      <div class="drop-overlay">
        <div class="drop-card">
          <Icon name="upload" size={32} />
          <p>{t("rte.dropHint")}</p>
          <span>.md / .html / .docx / .json</span>
        </div>
      </div>
    {/if}
  </div>

  <!-- Bottom Status Bar -->
  <div class="rte-statusbar">
    <div class="status-left">
      <span>{t("rte.blocksCount", { count: String(blockCount) })}</span>
      <span class="dot">·</span>
      <span>{t("rte.wordsCount", { count: String(wordCount) })}</span>
      <span class="dot">·</span>
      <span>{t("rte.charsCount", { count: String(charCount) })}</span>
      <span class="dot">·</span>
      <span>{formatByteSize(byteSize)}</span>
    </div>
    <div class="status-right">
      <span class="shortcut-hint">{t("rte.shortcutHint")}</span>
    </div>
  </div>
</div>

<!-- Paste / Import Text Modal -->
{#if pasteModalOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="modal-backdrop"
    onclick={(e) => {
      if (e.target === e.currentTarget) pasteModalOpen = false;
    }}
  >
    <div class="modal-card" role="dialog" aria-modal="true" aria-label={t("rte.pasteImport")}>
      <div class="modal-header">
        <h3>{t("rte.pasteImport")}</h3>
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => (pasteModalOpen = false)} aria-label={t("nav.close")}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <div class="modal-body">
        <div class="modal-row">
          <div class="field-group" style="flex: 1;">
            <label class="field-label" for="rte-paste-title">{t("rte.docTitle")}</label>
            <input
              id="rte-paste-title"
              type="text"
              class="input"
              bind:value={pasteTitle}
              placeholder={defaultBlankName()}
            />
          </div>
          <div class="field-group" style="width: 170px;">
            <label class="field-label" for="rte-paste-format">{t("rte.pasteFormat")}</label>
            <select id="rte-paste-format" class="select" bind:value={pasteFormat}>
              <option value="markdown">Markdown</option>
              <option value="html">HTML</option>
              <option value="json">Editor.js JSON</option>
            </select>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="rte-paste-content">{t("rte.pasteContent")}</label>
          <textarea
            id="rte-paste-content"
            class="textarea mono paste-textarea"
            rows="12"
            bind:value={pasteContent}
            placeholder={pasteFormat === "json"
              ? '{"blocks":[{"type":"header","data":{"text":"Title","level":1}}]}'
              : pasteFormat === "html"
                ? "<h1>Title</h1>\n<p>Hello <b>world</b></p>"
                : "# Title\n\nWrite or paste **Markdown** here..."}
          ></textarea>
        </div>

        {#if pasteError}
          <div class="alert alert-error">{pasteError}</div>
        {/if}
      </div>

      <div class="modal-footer">
        <button type="button" class="btn btn-sm" onclick={() => (pasteModalOpen = false)}>
          {t("common.cancel")}
        </button>
        <button type="button" class="btn btn-sm btn-primary" onclick={handleConfirmPasteImport}>
          <Icon name="upload" size={14} />
          <span>{t("rte.importConfirm")}</span>
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .rte-workspace {
    display: flex;
    flex-direction: column;
    height: calc(100vh - var(--header-height) - 36px);
    min-height: 520px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
    position: relative;
  }

  .hidden-input {
    display: none;
  }

  /* Toolbar */
  .rte-toolbar {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
    z-index: 20;
  }

  .rte-toolbar-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1 1 220px;
  }

  .doc-title-wrap {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1;
    max-width: 340px;
    padding: 4px 10px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    transition: border-color 0.15s, background 0.15s;
  }

  .doc-title-wrap:focus-within {
    border-color: var(--primary);
    background: var(--bg-elevated);
  }

  .doc-title-wrap :global(.doc-title-icon) {
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .doc-title-input {
    border: none;
    outline: none;
    background: transparent;
    color: var(--text);
    font-size: 13.5px;
    font-weight: 600;
    width: 100%;
    min-width: 80px;
  }

  .save-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .save-badge.saving {
    color: var(--warning);
  }

  .save-badge.saved {
    color: var(--success);
  }

  .save-badge.error {
    color: var(--danger);
  }

  .rte-toolbar-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  /* Dropdown Menus */
  .menu-wrap {
    position: relative;
  }

  .btn.menu-open {
    border-color: var(--primary);
  }

  .dropdown-menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    min-width: 245px;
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

  .dropdown-menu-right {
    left: auto;
    right: 0;
  }

  .dropdown-section-label {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    padding: 4px 8px 2px;
  }

  .dropdown-divider {
    height: 1px;
    background: var(--border);
    margin: 5px 4px;
  }

  .dropdown-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px 10px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    font-size: 13px;
    text-align: left;
    transition: background 0.12s;
  }

  .dropdown-item:hover {
    background: var(--bg-subtle);
  }

  .dropdown-ext {
    margin-left: auto;
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  /* Banners */
  .rte-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 14px;
    font-size: 12.5px;
    border-bottom: 1px solid var(--border);
  }

  .rte-banner-error {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .rte-banner-success {
    background: var(--success-soft);
    color: var(--success);
  }

  .rte-banner-info {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .banner-close {
    margin-left: auto;
    background: transparent;
    border: none;
    color: inherit;
    padding: 2px;
    display: inline-flex;
  }

  .mini-spinner {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    animation: rte-spin 0.7s linear infinite;
  }

  @keyframes rte-spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* Editor Scroll Canvas */
  .rte-canvas-scroll {
    flex: 1;
    overflow-y: auto;
    position: relative;
    background: var(--bg);
    padding: 24px 16px 64px;
  }

  .rte-page {
    max-width: 820px;
    min-height: 100%;
    margin: 0 auto;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: 36px 56px 96px;
    box-shadow: var(--shadow-sm);
  }

  @media (max-width: 720px) {
    .rte-page {
      padding: 24px 20px 80px;
    }
  }

  .rte-editor-host {
    min-height: 360px;
  }

  /* Drop Overlay */
  .drop-overlay {
    position: absolute;
    inset: 12px;
    background: rgba(37, 99, 235, 0.08);
    border: 2px dashed var(--primary);
    border-radius: var(--radius-lg);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 40;
    pointer-events: none;
    backdrop-filter: blur(2px);
  }

  .drop-card {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 24px 32px;
    text-align: center;
    color: var(--primary);
    box-shadow: var(--shadow-md);
  }

  .drop-card p {
    margin: 10px 0 4px;
    font-weight: 600;
    color: var(--text);
  }

  .drop-card span {
    font-size: 12px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  /* Status Bar */
  .rte-statusbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 14px;
    border-top: 1px solid var(--border);
    background: var(--bg-elevated);
    font-size: 12px;
    color: var(--text-muted);
  }

  .status-left {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .dot {
    opacity: 0.5;
  }

  .shortcut-hint {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  @media (max-width: 640px) {
    .menu-wrap {
      position: static;
    }

    .dropdown-menu,
    .dropdown-menu-right {
      top: calc(100% + 4px);
      left: 10px;
      right: 10px;
      min-width: 0;
    }

    .shortcut-hint {
      display: none;
    }
  }

  /* Paste Modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 80;
    background: rgba(15, 23, 42, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .modal-card {
    width: min(640px, 96vw);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
  }

  .modal-header h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .modal-body {
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .modal-row {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
  }

  .paste-textarea {
    min-height: 220px;
    resize: vertical;
    font-size: 13px;
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 18px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  /* =========================================================================
     Editor.js Notion-like Styling & Theme Integration (Light + Dark)
     ========================================================================= */
  .rte-editor-host :global(.ce-block__content),
  .rte-editor-host :global(.ce-toolbar__content) {
    max-width: 680px;
  }

  .rte-editor-host :global(.codex-editor__redactor) {
    padding-bottom: 120px !important;
  }

  .rte-editor-host :global(.ce-header) {
    font-weight: 700;
    line-height: 1.3;
    color: var(--text);
  }

  .rte-editor-host :global(h1.ce-header) {
    font-size: 2em;
  }

  .rte-editor-host :global(h2.ce-header) {
    font-size: 1.5em;
  }

  .rte-editor-host :global(h3.ce-header) {
    font-size: 1.25em;
  }

  .rte-editor-host :global(.ce-paragraph) {
    line-height: 1.75;
    font-size: 15px;
    color: var(--text);
  }

  .rte-editor-host :global(.ce-paragraph[data-placeholder]:empty::before) {
    color: var(--text-muted);
    opacity: 0.7;
  }

  .rte-editor-host :global(.ce-paragraph a),
  .rte-editor-host :global(.cdx-list__item a) {
    color: var(--primary);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .rte-editor-host :global(.inline-code) {
    background: var(--bg-subtle);
    color: var(--danger);
    padding: 2px 6px;
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 0.88em;
  }

  .rte-editor-host :global(.cdx-marker) {
    background: rgba(250, 204, 21, 0.35);
    color: inherit;
    padding: 1px 3px;
    border-radius: 3px;
  }

  /* Toolbar buttons */
  .rte-editor-host :global(.ce-toolbar__plus),
  .rte-editor-host :global(.ce-toolbar__settings-btn) {
    color: var(--text-muted);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
  }

  .rte-editor-host :global(.ce-toolbar__plus:hover),
  .rte-editor-host :global(.ce-toolbar__settings-btn:hover) {
    color: var(--text);
    background: var(--bg-subtle);
  }

  /* Popovers & Inline Toolbar */
  .rte-editor-host :global(.ce-popover__container),
  .rte-editor-host :global(.ce-inline-toolbar),
  .rte-editor-host :global(.ce-conversion-toolbar) {
    background: var(--bg-elevated);
    border-color: var(--border);
    color: var(--text);
    box-shadow: var(--shadow-lg);
  }

  .rte-editor-host :global(.ce-popover-item),
  .rte-editor-host :global(.ce-inline-tool),
  .rte-editor-host :global(.ce-conversion-tool),
  .rte-editor-host :global(.ce-inline-toolbar__dropdown) {
    color: var(--text);
  }

  .rte-editor-host :global(.ce-popover-item:hover),
  .rte-editor-host :global(.ce-popover-item--focused),
  .rte-editor-host :global(.ce-inline-tool:hover),
  .rte-editor-host :global(.ce-conversion-tool:hover),
  .rte-editor-host :global(.ce-inline-toolbar__dropdown:hover) {
    background: var(--bg-subtle) !important;
  }

  .rte-editor-host :global(.ce-popover-item__icon),
  .rte-editor-host :global(.ce-conversion-tool__icon) {
    background: var(--bg-subtle);
    color: var(--text);
    box-shadow: none;
    border: 1px solid var(--border);
  }

  .rte-editor-host :global(.cdx-search-field) {
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .rte-editor-host :global(.cdx-search-field__input),
  .rte-editor-host :global(.ce-inline-tool-input) {
    color: var(--text);
    background: transparent;
  }

  /* Block selection */
  .rte-editor-host :global(.ce-block--selected .ce-block__content) {
    background: var(--primary-soft);
    border-radius: var(--radius-sm);
  }

  /* Code block */
  .rte-editor-host :global(.ce-code__textarea) {
    background: var(--bg-subtle);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    font-family: var(--font-mono);
    font-size: 13px;
    line-height: 1.6;
  }

  /* Quote block */
  .rte-editor-host :global(.cdx-quote__text),
  .rte-editor-host :global(.cdx-quote__caption) {
    background: transparent;
    border-color: var(--border);
    color: var(--text);
  }

  /* Warning / Callout block */
  .rte-editor-host :global(.cdx-warning__title),
  .rte-editor-host :global(.cdx-warning__message) {
    background: var(--warning-soft);
    border-color: var(--warning);
    color: var(--text);
  }

  /* Table block */
  .rte-editor-host :global(.tc-wrap) {
    --color-border: var(--border);
    --color-background: var(--bg-subtle);
    --color-text-secondary: var(--text-muted);
  }

  .rte-editor-host :global(.tc-table),
  .rte-editor-host :global(.tc-row),
  .rte-editor-host :global(.tc-cell) {
    border-color: var(--border);
    color: var(--text);
  }

  .rte-editor-host :global(.tc-popover) {
    background: var(--bg-elevated);
    border-color: var(--border);
    color: var(--text);
  }

  .rte-editor-host :global(.tc-popover__item:hover) {
    background: var(--bg-subtle);
  }

  /* Raw HTML block */
  .rte-editor-host :global(.ce-rawtool__textarea) {
    background: var(--bg-subtle);
    color: var(--text);
    border: 1px solid var(--border);
    font-family: var(--font-mono);
  }

  /* Custom LocalImageTool */
  .rte-editor-host :global(.rte-image-block) {
    margin: 8px 0;
  }

  .rte-editor-host :global(.rte-image-block--bordered .rte-image-figure) {
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .rte-editor-host :global(.rte-image-block--background .rte-image-figure) {
    background: var(--bg-subtle);
    padding: 16px;
    border-radius: var(--radius-md);
  }

  .rte-editor-host :global(.rte-image-figure) {
    position: relative;
    text-align: center;
  }

  .rte-editor-host :global(.rte-image-img) {
    max-width: 100%;
    height: auto;
    border-radius: var(--radius-sm);
    display: block;
    margin: 0 auto;
  }

  .rte-editor-host :global(.rte-image-replace-btn) {
    position: absolute;
    top: 10px;
    right: 10px;
    padding: 4px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text);
    font-size: 12px;
    opacity: 0;
    transition: opacity 0.15s;
    box-shadow: var(--shadow-sm);
  }

  .rte-editor-host :global(.rte-image-figure:hover .rte-image-replace-btn) {
    opacity: 1;
  }

  .rte-editor-host :global(.rte-image-caption) {
    margin-top: 8px;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 13px;
    color: var(--text-secondary);
    outline: none;
  }

  .rte-editor-host :global(.rte-image-caption:empty::before) {
    content: attr(data-placeholder);
    color: var(--text-muted);
  }

  .rte-editor-host :global(.rte-image-uploader) {
    border: 1.5px dashed var(--border-strong);
    border-radius: var(--radius-md);
    padding: 20px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    background: var(--bg-subtle);
    transition: border-color 0.15s, background 0.15s;
  }

  .rte-editor-host :global(.rte-image-uploader.dragging) {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .rte-editor-host :global(.rte-image-upload-btn) {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text);
    font-size: 13px;
    font-weight: 500;
  }

  .rte-editor-host :global(.rte-image-upload-btn:hover) {
    border-color: var(--primary);
    color: var(--primary);
  }

  .rte-editor-host :global(.rte-image-url-row) {
    display: flex;
    gap: 8px;
    width: 100%;
    max-width: 460px;
  }

  .rte-editor-host :global(.rte-image-url-input) {
    flex: 1;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    color: var(--text);
    font-size: 13px;
    outline: none;
  }

  .rte-editor-host :global(.rte-image-url-input:focus) {
    border-color: var(--primary);
  }

  .rte-editor-host :global(.rte-image-apply-btn) {
    padding: 6px 14px;
    border: none;
    border-radius: var(--radius-sm);
    background: var(--primary);
    color: var(--primary-text);
    font-size: 13px;
    font-weight: 500;
  }
</style>
