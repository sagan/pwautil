<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { ConvertOptions, PandocWarning } from "pandoc-wasm";
  import Icon from "../../lib/components/Icon.svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import {
    PANDOC_WASM_ESTIMATED_BYTES,
    checkPandocCache,
    clearPandocCache,
    convertWithPandoc,
    getPandocInfo,
    isPandocLoaded,
    loadPandoc,
    type PandocCacheInfo,
    type PandocDownloadProgress,
    type PandocEngineInfo,
    type PandocExtractedMedia,
  } from "./pandoc-engine";
  import {
    DOCUMENT_FORMATS,
    FORMAT_GROUP_ORDER,
    INPUT_FORMATS,
    OUTPUT_FORMATS,
    SAMPLE_DOCUMENTS,
    buildAcceptString,
    buildOutputFilename,
    detectInputFormatFromFilename,
    getBaseName,
    getFormatSpec,
    injectPrintStyles,
    isLegacyDocFile,
    type DocumentFormatSpec,
    type FormatGroup,
  } from "./pandoc-formats";
  import { extractPdfToMarkdown } from "./pdf-extract";

  type InputMode = "file" | "text";
  type WrapMode = "auto" | "none" | "preserve";

  interface QueuedFile {
    id: string;
    file: File;
    detectedFormat: string;
    isLegacyDoc: boolean;
  }

  interface ConvertedMediaItem extends PandocExtractedMedia {
    url: string;
    isImage: boolean;
  }

  interface ConversionItemResult {
    id: string;
    sourceName: string;
    fromFormat: string;
    toFormat: string;
    outputName: string;
    ok: boolean;
    error?: string;
    textOutput?: string;
    htmlPreview?: string;
    blob?: Blob;
    blobUrl?: string;
    sizeBytes: number;
    durationMs: number;
    warnings: PandocWarning[];
    stderr: string;
    media: ConvertedMediaItem[];
    isPdfPrint?: boolean;
    pdfPageCount?: number;
  }

  const TOOL_ID = "document-converter";
  const ACCEPT_STRING = buildAcceptString();

  const params = createToolParams<{
    mode: InputMode;
    from: string;
    to: string;
  }>({
    mode: "file",
    from: "docx",
    to: "markdown",
  });

  // Engine state
  let cacheInfo = $state<PandocCacheInfo>({ supported: true, cached: false, sizeBytes: 0 });
  let engineLoaded = $state(isPandocLoaded());
  let engineInfo = $state<PandocEngineInfo | null>(getPandocInfo());
  let engineLoading = $state(false);
  let engineProgress = $state<PandocDownloadProgress | null>(null);
  let engineError = $state("");
  let loadAbortController: AbortController | null = null;

  // Input state
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let resourceInputEl = $state<HTMLInputElement | null>(null);
  let isDragOver = $state(false);
  let queuedFiles = $state<QueuedFile[]>([]);
  let resourceFiles = $state<File[]>([]);
  let textInput = $state(SAMPLE_DOCUMENTS.markdown);
  let textFilename = $state("document");

  // Options state
  let showOptions = $state(false);
  let standalone = $state(true);
  let tableOfContents = $state(false);
  let tocDepth = $state(3);
  let numberSections = $state(false);
  let extractMedia = $state(true);
  let wrapMode = $state<WrapMode>("auto");
  let pdfPageBreaks = $state(false);
  let customTitle = $state("");
  let customAuthor = $state("");
  let extraOptionsJson = $state("");

  // Execution state
  let converting = $state(false);
  let convertStatus = $state("");
  let errorMsg = $state("");
  let results = $state<ConversionItemResult[]>([]);
  let activeResultId = $state<string | null>(null);
  let previewTab = $state<"code" | "preview">("code");
  let showWarnings = $state(false);

  const groupedInputFormats = $derived.by(() => {
    const map = new Map<FormatGroup, DocumentFormatSpec[]>();
    for (const group of FORMAT_GROUP_ORDER) {
      const items = INPUT_FORMATS.filter((f) => {
        if (f.group !== group) return false;
        if (params.state.mode === "text" && f.binary) return false;
        return true;
      });
      if (items.length > 0) map.set(group, items);
    }
    return map;
  });

  const groupedOutputFormats = $derived.by(() => {
    const map = new Map<FormatGroup, DocumentFormatSpec[]>();
    for (const group of FORMAT_GROUP_ORDER) {
      const items = OUTPUT_FORMATS.filter((f) => f.group === group);
      if (items.length > 0) map.set(group, items);
    }
    return map;
  });

  const fromSpec = $derived(getFormatSpec(params.state.from));
  const toSpec = $derived(getFormatSpec(params.state.to));

  const canSwap = $derived.by(() => {
    const from = getFormatSpec(params.state.from);
    const to = getFormatSpec(params.state.to);
    if (!from || !to) return false;
    if (!from.canOutput || !to.canInput) return false;
    if (params.state.mode === "text" && to.binary) return false;
    return true;
  });

  const activeResult = $derived(results.find((r) => r.id === activeResultId) ?? results[0] ?? null);

  const canConvert = $derived.by(() => {
    if (converting || engineLoading) return false;
    if (params.state.mode === "file") {
      return queuedFiles.some((q) => !q.isLegacyDoc);
    }
    return textInput.trim().length > 0;
  });

  const hasPdfInput = $derived(
    params.state.mode === "file" && queuedFiles.some((q) => !q.isLegacyDoc && q.detectedFormat === "pdf"),
  );

  const fileTargetPresets: Array<{ label: string; to: string }> = [
    { label: "→ Markdown", to: "markdown" },
    { label: "→ DOCX", to: "docx" },
    { label: "→ EPUB", to: "epub" },
    { label: "→ PDF", to: "pdf" },
    { label: "→ HTML", to: "html" },
    { label: "→ ODT", to: "odt" },
    { label: "→ LaTeX", to: "latex" },
    { label: "→ TXT", to: "plain" },
  ];

  const textPresets: Array<{ label: string; from: string; to: string }> = [
    { label: "MD → DOCX", from: "markdown", to: "docx" },
    { label: "MD → EPUB", from: "markdown", to: "epub" },
    { label: "MD → PDF", from: "markdown", to: "pdf" },
    { label: "MD → HTML", from: "markdown", to: "html" },
    { label: "HTML → MD", from: "html", to: "markdown" },
    { label: "LaTeX → MD", from: "latex", to: "markdown" },
  ];

  function groupLabelKey(group: FormatGroup): string {
    return `docConv.group.${group}`;
  }

  onMount(async () => {
    cacheInfo = await checkPandocCache();
    engineLoaded = isPandocLoaded();
    engineInfo = getPandocInfo();
    // Ensure standalone default matches initial target format
    if (toSpec && typeof toSpec.defaultStandalone === "boolean") {
      standalone = toSpec.defaultStandalone;
    }
  });

  onDestroy(() => {
    revokeAllResultUrls(results);
    if (loadAbortController) {
      loadAbortController.abort();
      loadAbortController = null;
    }
  });

  function revokeAllResultUrls(items: ConversionItemResult[]) {
    for (const item of items) {
      if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
      for (const m of item.media) {
        if (m.url) URL.revokeObjectURL(m.url);
      }
    }
  }

  async function ensureEngineLoaded(): Promise<boolean> {
    if (isPandocLoaded()) {
      engineLoaded = true;
      engineInfo = getPandocInfo();
      return true;
    }
    if (engineLoading) return false;

    engineLoading = true;
    engineError = "";
    loadAbortController = new AbortController();

    try {
      const info = await loadPandoc((p) => {
        engineProgress = p;
      }, loadAbortController.signal);
      engineInfo = info;
      engineLoaded = true;
      cacheInfo = await checkPandocCache();
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        engineError = t("docConv.engineCancelled");
      } else {
        engineError = err instanceof Error ? err.message : String(err);
      }
      return false;
    } finally {
      engineLoading = false;
      loadAbortController = null;
    }
  }

  function handleCancelDownload() {
    loadAbortController?.abort();
  }

  async function handleClearCache() {
    await clearPandocCache();
    engineLoaded = false;
    engineInfo = null;
    engineProgress = null;
    cacheInfo = await checkPandocCache();
  }

  function switchMode(newMode: InputMode) {
    params.state.mode = newMode;
    errorMsg = "";
    if (newMode === "text") {
      const currentFrom = getFormatSpec(params.state.from);
      if (!currentFrom || currentFrom.binary || !currentFrom.canInput) {
        params.state.from = "markdown";
      }
      if (!textInput.trim()) {
        textInput = SAMPLE_DOCUMENTS[params.state.from] || SAMPLE_DOCUMENTS.markdown;
      }
    }
  }

  function handleTargetFormatChange(newTo: string) {
    params.state.to = newTo;
    const spec = getFormatSpec(newTo);
    if (spec && typeof spec.defaultStandalone === "boolean") {
      standalone = spec.defaultStandalone;
    }
  }

  function applyTextPreset(preset: { from: string; to: string }) {
    params.state.from = preset.from;
    handleTargetFormatChange(preset.to);
    if (SAMPLE_DOCUMENTS[preset.from]) {
      textInput = SAMPLE_DOCUMENTS[preset.from];
    }
    errorMsg = "";
  }

  function swapFormats() {
    if (!canSwap) return;
    const oldFrom = params.state.from;
    const oldTo = params.state.to;
    params.state.from = oldTo;
    handleTargetFormatChange(oldFrom);
  }

  function loadSample(formatId: string) {
    params.state.mode = "text";
    params.state.from = formatId;
    textInput = SAMPLE_DOCUMENTS[formatId] || SAMPLE_DOCUMENTS.markdown;
    if (params.state.to === formatId) {
      handleTargetFormatChange(formatId === "markdown" ? "html" : "markdown");
    }
  }

  function addFiles(fileList: FileList | File[]) {
    errorMsg = "";
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const newItems: QueuedFile[] = [];
    for (const file of incoming) {
      const legacy = isLegacyDocFile(file.name);
      const detected = detectInputFormatFromFilename(file.name) || params.state.from || "markdown";
      newItems.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        detectedFormat: detected,
        isLegacyDoc: legacy,
      });
    }

    queuedFiles = [...queuedFiles, ...newItems];

    // Update top-level source format to match the first valid file
    const firstValid = newItems.find((i) => !i.isLegacyDoc);
    if (firstValid) {
      params.state.from = firstValid.detectedFormat;
      // Avoid converting format to itself by default
      if (params.state.to === firstValid.detectedFormat) {
        handleTargetFormatChange(firstValid.detectedFormat === "markdown" ? "docx" : "markdown");
      }
    }
  }

  function removeQueuedFile(id: string) {
    queuedFiles = queuedFiles.filter((f) => f.id !== id);
  }

  function updateQueuedFileFormat(id: string, fmt: string) {
    queuedFiles = queuedFiles.map((f) => (f.id === id ? { ...f, detectedFormat: fmt } : f));
  }

  function clearQueuedFiles() {
    queuedFiles = [];
    errorMsg = "";
  }

  function addResourceFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    const existingNames = new Set(resourceFiles.map((f) => f.name));
    const merged = [...resourceFiles];
    for (const f of incoming) {
      if (!existingNames.has(f.name)) {
        merged.push(f);
        existingNames.add(f.name);
      }
    }
    resourceFiles = merged;
  }

  function removeResourceFile(name: string) {
    resourceFiles = resourceFiles.filter((f) => f.name !== name);
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragOver = false;
    if (e.dataTransfer?.files?.length) {
      params.state.mode = "file";
      addFiles(e.dataTransfer.files);
    }
  }

  function parseExtraOptions(): Record<string, unknown> {
    const trimmed = extraOptionsJson.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      throw new Error(t("docConv.invalidExtraJson"));
    } catch (err) {
      throw new Error(`${t("docConv.invalidExtraJson")}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function convertSingleItem(
    sourceName: string,
    fromFormatId: string,
    toFormatId: string,
    inputData: { type: "text"; text: string } | { type: "file"; file: File },
    extraOpts: Record<string, unknown>,
  ): Promise<ConversionItemResult> {
    const itemId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const startTime = performance.now();
    const targetSpec = getFormatSpec(toFormatId);
    const isPdfOutput = toFormatId === "pdf";
    const actualTo = isPdfOutput ? "html" : toFormatId;
    const isBinaryOutput = Boolean(targetSpec?.binary && !isPdfOutput);
    const outputName = buildOutputFilename(sourceName, toFormatId);
    const baseName = getBaseName(sourceName);

    let effectiveFrom = fromFormatId;
    let stdin: string | null = null;
    const files: Array<{ name: string; data: string | Blob | ArrayBuffer; mime?: string }> = [];
    let pdfPageCount: number | undefined;
    let extractedTitle: string | undefined;
    let extractedAuthor: string | undefined;

    // Attach user-provided resource files (images, bib, csl, css, reference-doc)
    for (const rf of resourceFiles) {
      files.push({ name: rf.name, data: rf, mime: rf.type || undefined });
    }

    if (fromFormatId === "pdf") {
      if (inputData.type !== "file") {
        throw new Error(t("docConv.pdfRequiresFile"));
      }
      convertStatus = t("docConv.extractingPdf", { name: sourceName });
      const buf = await inputData.file.arrayBuffer();
      const extracted = await extractPdfToMarkdown(buf, {
        includePageBreaks: pdfPageBreaks,
        onPageProgress: (page, total) => {
          convertStatus = t("docConv.extractingPdfPage", { name: sourceName, page, total });
        },
      });
      pdfPageCount = extracted.pageCount;
      extractedTitle = extracted.title;
      extractedAuthor = extracted.author;
      effectiveFrom = "markdown";
      stdin = extracted.markdown || "";
    } else if (inputData.type === "file") {
      const safeName = inputData.file.name.replace(/[/\\]/g, "_");
      files.push({
        name: safeName,
        data: inputData.file,
        mime: inputData.file.type || undefined,
      });
    } else {
      stdin = inputData.text;
    }

    const options: ConvertOptions = {
      from: effectiveFrom,
      to: actualTo,
      standalone: isPdfOutput ? true : standalone,
      wrap: wrapMode,
    };

    if (inputData.type === "file" && fromFormatId !== "pdf") {
      const safeName = inputData.file.name.replace(/[/\\]/g, "_");
      options["input-files"] = [safeName];
    }

    if (tableOfContents) {
      options["table-of-contents"] = true;
      options["toc-depth"] = tocDepth;
    }

    if (numberSections) {
      options["number-sections"] = true;
    }

    if (extractMedia && inputData.type === "file" && ["docx", "epub", "odt", "pptx"].includes(fromFormatId)) {
      options["extract-media"] = "media";
    }

    // Metadata (title is especially useful for EPUB, HTML, PDF)
    const meta: Record<string, string> = {};
    const finalTitle =
      customTitle.trim() || extractedTitle || (["epub", "epub2", "pdf"].includes(toFormatId) ? baseName : "");
    const finalAuthor = customAuthor.trim() || extractedAuthor || "";
    if (finalTitle) meta.title = finalTitle;
    if (finalAuthor) meta.author = finalAuthor;
    if (Object.keys(meta).length > 0) {
      options.metadata = meta;
    }

    // Binary outputs require output-file
    const pandocOutputFilename = isBinaryOutput ? outputName.replace(/[/\\]/g, "_") : null;
    if (pandocOutputFilename) {
      options["output-file"] = pandocOutputFilename;
    }

    // Merge user extra JSON options last
    Object.assign(options, extraOpts);

    convertStatus = t("docConv.convertingFile", { name: sourceName });
    const res = await convertWithPandoc({
      options,
      stdin,
      files,
      outputMime: targetSpec?.mime,
    });

    const durationMs = Math.round(performance.now() - startTime);

    const media: ConvertedMediaItem[] = res.mediaFiles.map((m) => ({
      ...m,
      url: URL.createObjectURL(m.blob),
      isImage: m.mime.startsWith("image/"),
    }));

    // Check for fatal pandoc error with no output
    const hasOutput = Boolean(res.outputBlob) || res.stdout.length > 0;
    if (!hasOutput && res.stderr.trim()) {
      return {
        id: itemId,
        sourceName,
        fromFormat: fromFormatId,
        toFormat: toFormatId,
        outputName,
        ok: false,
        error: res.stderr.trim(),
        sizeBytes: 0,
        durationMs,
        warnings: res.warnings,
        stderr: res.stderr,
        media,
        pdfPageCount,
      };
    }

    if (isBinaryOutput && res.outputBlob) {
      const blobUrl = URL.createObjectURL(res.outputBlob);
      return {
        id: itemId,
        sourceName,
        fromFormat: fromFormatId,
        toFormat: toFormatId,
        outputName,
        ok: true,
        blob: res.outputBlob,
        blobUrl,
        sizeBytes: res.outputBlob.size,
        durationMs,
        warnings: res.warnings,
        stderr: res.stderr,
        media,
        pdfPageCount,
      };
    }

    let textOut = res.stdout;
    let htmlPreview: string | undefined;

    if (isPdfOutput) {
      textOut = injectPrintStyles(res.stdout);
      htmlPreview = textOut;
    } else if (targetSpec?.htmlPreviewable) {
      htmlPreview = res.stdout;
    }

    const mime = isPdfOutput ? "text/html;charset=utf-8" : targetSpec?.mime || "text/plain;charset=utf-8";
    const blob = new Blob([textOut], { type: mime });
    const blobUrl = URL.createObjectURL(blob);

    return {
      id: itemId,
      sourceName,
      fromFormat: fromFormatId,
      toFormat: toFormatId,
      outputName: isPdfOutput ? `${baseName}.html` : outputName,
      ok: true,
      textOutput: textOut,
      htmlPreview,
      blob,
      blobUrl,
      sizeBytes: blob.size,
      durationMs,
      warnings: res.warnings,
      stderr: res.stderr,
      media,
      isPdfPrint: isPdfOutput,
      pdfPageCount,
    };
  }

  async function runConversion() {
    if (!canConvert) return;
    errorMsg = "";

    let extraOpts: Record<string, unknown> = {};
    try {
      extraOpts = parseExtraOptions();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
      return;
    }

    const ready = await ensureEngineLoaded();
    if (!ready) return;

    converting = true;
    revokeAllResultUrls(results);
    results = [];
    activeResultId = null;

    try {
      const newResults: ConversionItemResult[] = [];

      if (params.state.mode === "file") {
        const validFiles = queuedFiles.filter((q) => !q.isLegacyDoc);
        for (let i = 0; i < validFiles.length; i++) {
          const item = validFiles[i];
          try {
            const res = await convertSingleItem(
              item.file.name,
              item.detectedFormat,
              params.state.to,
              { type: "file", file: item.file },
              extraOpts,
            );
            newResults.push(res);
          } catch (err) {
            newResults.push({
              id: item.id,
              sourceName: item.file.name,
              fromFormat: item.detectedFormat,
              toFormat: params.state.to,
              outputName: buildOutputFilename(item.file.name, params.state.to),
              ok: false,
              error: err instanceof Error ? err.message : String(err),
              sizeBytes: 0,
              durationMs: 0,
              warnings: [],
              stderr: "",
              media: [],
            });
          }
        }
      } else {
        const srcName = `${textFilename.trim() || "document"}.${fromSpec?.defaultExt || "txt"}`;
        const res = await convertSingleItem(
          srcName,
          params.state.from,
          params.state.to,
          { type: "text", text: textInput },
          extraOpts,
        );
        newResults.push(res);
      }

      results = newResults;
      activeResultId = newResults[0]?.id ?? null;

      const first = newResults[0];
      if (first?.ok) {
        previewTab = first.isPdfPrint || first.htmlPreview ? "preview" : "code";
        historyStore.add(TOOL_ID, {
          summary: `${first.fromFormat.toUpperCase()} → ${first.toFormat.toUpperCase()} · ${first.sourceName}`,
          inputPreview: `${first.sourceName} (${first.fromFormat})`,
          outputPreview: first.ok ? `${first.outputName} (${formatBytes(first.sizeBytes)})` : first.error || "",
          params: { mode: params.state.mode, from: first.fromFormat, to: first.toFormat },
        });
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      converting = false;
      convertStatus = "";
    }
  }

  function downloadResult(item: ConversionItemResult) {
    if (!item.blobUrl) return;
    const a = document.createElement("a");
    a.href = item.blobUrl;
    a.download = item.outputName;
    a.click();
  }

  function downloadAllResults() {
    for (const item of results) {
      if (item.ok && item.blobUrl) {
        downloadResult(item);
      }
    }
  }

  function downloadMediaItem(m: ConvertedMediaItem) {
    const a = document.createElement("a");
    a.href = m.url;
    a.download = m.name.split("/").pop() || m.name;
    a.click();
  }

  function printAsPdf(item: ConversionItemResult) {
    if (!item.htmlPreview) return;
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      return;
    }
    doc.open();
    doc.write(item.htmlPreview);
    doc.close();

    const triggerPrint = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1500);
      }
    };

    if (iframe.contentWindow) {
      setTimeout(triggerPrint, 250);
    } else {
      triggerPrint();
    }
  }
</script>

<div class="doc-conv">
  <!-- Engine Status Bar -->
  <section class="engine-bar" class:loaded={engineLoaded}>
    <div class="engine-info">
      <div class="engine-badge" class:ready={engineLoaded} class:cached={!engineLoaded && cacheInfo.cached}>
        <Icon name={engineLoaded ? "check" : "hard-drive"} size={14} />
        {#if engineLoaded}
          <span>{t("docConv.engineReady")} {engineInfo ? `· Pandoc ${engineInfo.version}` : ""}</span>
        {:else if cacheInfo.cached}
          <span>{t("docConv.engineCached", { size: formatBytes(cacheInfo.sizeBytes) })}</span>
        {:else}
          <span>{t("docConv.engineNotCached", { size: formatBytes(PANDOC_WASM_ESTIMATED_BYTES) })}</span>
        {/if}
      </div>
      <span class="engine-hint">{t("docConv.engineHint")}</span>
    </div>

    <div class="engine-actions">
      {#if engineLoading}
        <button class="btn btn-sm btn-ghost" onclick={handleCancelDownload}>
          <Icon name="x" size={14} />
          {t("common.cancel")}
        </button>
      {:else if !engineLoaded}
        <button class="btn btn-sm btn-primary" onclick={ensureEngineLoaded}>
          <Icon name="download" size={14} />
          {cacheInfo.cached ? t("docConv.loadFromCache") : t("docConv.downloadEngine")}
        </button>
      {/if}
      {#if cacheInfo.cached && !engineLoading}
        <button class="btn btn-sm btn-ghost" onclick={handleClearCache} title={t("docConv.clearCache")}>
          <Icon name="trash" size={14} />
        </button>
      {/if}
    </div>

    {#if engineLoading && engineProgress}
      <div class="engine-progress">
        <div class="progress-track">
          <div class="progress-fill" style="width: {engineProgress.percent}%"></div>
        </div>
        <div class="progress-meta">
          <span>
            {#if engineProgress.phase === "checking"}
              {t("docConv.phaseChecking")}
            {:else if engineProgress.phase === "downloading"}
              {engineProgress.fromCache
                ? t("docConv.phaseReadingCache")
                : t("docConv.phaseDownloading", {
                    loaded: formatBytes(engineProgress.loadedBytes),
                    total: formatBytes(engineProgress.totalBytes),
                  })}
            {:else if engineProgress.phase === "initializing"}
              {t("docConv.phaseInitializing")}
            {:else}
              {t("docConv.engineReady")}
            {/if}
          </span>
          <span>{engineProgress.percent}%</span>
        </div>
      </div>
    {/if}

    {#if engineError}
      <div class="alert-error">
        <Icon name="info" size={15} />
        <span>{engineError}</span>
      </div>
    {/if}
  </section>

  <!-- Quick Presets & Mode Bar -->
  <section class="toolbar-card">
    <div class="top-row">
      <div class="mode-tabs" role="tablist">
        <button
          role="tab"
          aria-selected={params.state.mode === "file"}
          class="mode-tab"
          class:active={params.state.mode === "file"}
          onclick={() => switchMode("file")}
        >
          <Icon name="upload" size={15} />
          {t("docConv.modeFile")}
        </button>
        <button
          role="tab"
          aria-selected={params.state.mode === "text"}
          class="mode-tab"
          class:active={params.state.mode === "text"}
          onclick={() => switchMode("text")}
        >
          <Icon name="file-text" size={15} />
          {t("docConv.modeText")}
        </button>
      </div>

      <div class="preset-pills">
        {#if params.state.mode === "file"}
          {#each fileTargetPresets as preset}
            <button
              class="preset-pill"
              class:active={params.state.to === preset.to}
              onclick={() => handleTargetFormatChange(preset.to)}
            >
              {preset.label}
            </button>
          {/each}
        {:else}
          {#each textPresets as preset}
            <button
              class="preset-pill"
              class:active={params.state.from === preset.from && params.state.to === preset.to}
              onclick={() => applyTextPreset(preset)}
            >
              {preset.label}
            </button>
          {/each}
        {/if}
      </div>
    </div>

    <!-- Format Selectors -->
    <div class="format-bar" class:format-bar-file={params.state.mode === "file"}>
      {#if params.state.mode === "text"}
        <div class="format-field">
          <label for="doc-conv-from">{t("docConv.sourceFormat")}</label>
          <select id="doc-conv-from" class="select-control" bind:value={params.state.from}>
            {#each Array.from(groupedInputFormats.entries()) as [group, items]}
              <optgroup label={t(groupLabelKey(group))}>
                {#each items as fmt}
                  <option value={fmt.id}>{fmt.label}</option>
                {/each}
              </optgroup>
            {/each}
          </select>
        </div>

        <button class="swap-btn" onclick={swapFormats} disabled={!canSwap} title={t("docConv.swapFormats")}>
          <Icon name="arrow-left-right" size={16} />
        </button>
      {/if}

      <div class="format-field">
        <label for="doc-conv-to">{t("docConv.targetFormat")}</label>
        <select
          id="doc-conv-to"
          class="select-control"
          value={params.state.to}
          onchange={(e) => handleTargetFormatChange((e.currentTarget as HTMLSelectElement).value)}
        >
          {#each Array.from(groupedOutputFormats.entries()) as [group, items]}
            <optgroup label={t(groupLabelKey(group))}>
              {#each items as fmt}
                <option value={fmt.id}>{fmt.label}</option>
              {/each}
            </optgroup>
          {/each}
        </select>
      </div>

      <div class="convert-cta">
        <button class="btn btn-primary btn-convert" onclick={runConversion} disabled={!canConvert}>
          {#if converting}
            <span class="spinner"></span>
            {t("docConv.converting")}
          {:else}
            <Icon name="sparkles" size={16} />
            {t("docConv.convertNow")}
          {/if}
        </button>
      </div>
    </div>

    {#if hasPdfInput || params.state.to === "pdf"}
      <div class="bridge-note">
        <Icon name="info" size={14} />
        <span>
          {hasPdfInput && params.state.to === "pdf"
            ? t("docConv.pdfBothNote")
            : hasPdfInput
              ? t("docConv.pdfInputNote")
              : t("docConv.pdfOutputNote")}
        </span>
      </div>
    {/if}

    <!-- Collapsible Conversion Options -->
    <div class="options-section">
      <button class="options-toggle" onclick={() => (showOptions = !showOptions)}>
        <Icon name="settings" size={14} />
        <span>{t("docConv.optionsTitle")}</span>
        <Icon name={showOptions ? "chevron-down" : "chevron-right"} size={14} />
      </button>

      {#if showOptions}
        <div class="options-grid">
          <label class="checkbox-item">
            <input type="checkbox" bind:checked={standalone} disabled={params.state.to === "pdf"} />
            <span>{t("docConv.optStandalone")}</span>
          </label>

          <label class="checkbox-item">
            <input type="checkbox" bind:checked={tableOfContents} />
            <span>{t("docConv.optToc")}</span>
          </label>

          <label class="checkbox-item">
            <input type="checkbox" bind:checked={numberSections} />
            <span>{t("docConv.optNumberSections")}</span>
          </label>

          <label class="checkbox-item">
            <input type="checkbox" bind:checked={extractMedia} />
            <span>{t("docConv.optExtractMedia")}</span>
          </label>

          {#if hasPdfInput}
            <label class="checkbox-item">
              <input type="checkbox" bind:checked={pdfPageBreaks} />
              <span>{t("docConv.optPdfPageBreaks")}</span>
            </label>
          {/if}

          <div class="option-field">
            <label for="opt-wrap">{t("docConv.optWrap")}</label>
            <select id="opt-wrap" class="select-control select-sm" bind:value={wrapMode}>
              <option value="auto">{t("docConv.wrapAuto")}</option>
              <option value="none">{t("docConv.wrapNone")}</option>
              <option value="preserve">{t("docConv.wrapPreserve")}</option>
            </select>
          </div>

          {#if tableOfContents}
            <div class="option-field">
              <label for="opt-toc-depth">{t("docConv.optTocDepth")}</label>
              <input
                id="opt-toc-depth"
                type="number"
                min="1"
                max="6"
                class="input-control input-sm"
                bind:value={tocDepth}
              />
            </div>
          {/if}

          <div class="option-field">
            <label for="opt-title">{t("docConv.optTitle")}</label>
            <input
              id="opt-title"
              type="text"
              class="input-control input-sm"
              placeholder={t("docConv.optTitlePlaceholder")}
              bind:value={customTitle}
            />
          </div>

          <div class="option-field">
            <label for="opt-author">{t("docConv.optAuthor")}</label>
            <input
              id="opt-author"
              type="text"
              class="input-control input-sm"
              placeholder={t("docConv.optAuthorPlaceholder")}
              bind:value={customAuthor}
            />
          </div>

          <div class="option-field option-field-wide">
            <label for="opt-extra-json">{t("docConv.optExtraJson")}</label>
            <input
              id="opt-extra-json"
              type="text"
              class="input-control input-sm mono"
              placeholder={'{"shift-heading-level-by": 1, "citeproc": true}'}
              bind:value={extraOptionsJson}
            />
          </div>
        </div>
      {/if}
    </div>
  </section>

  <!-- Main Workspace: Input & Output -->
  <div class="workspace">
    <!-- Input Panel -->
    <section class="panel input-panel">
      {#if params.state.mode === "file"}
        <div class="panel-header">
          <h3>{t("docConv.inputFilesTitle")}</h3>
          <div class="panel-actions">
            {#if queuedFiles.length > 0}
              <button class="btn btn-xs btn-ghost" onclick={clearQueuedFiles}>
                <Icon name="trash" size={13} />
                {t("common.clear")}
              </button>
            {/if}
            <button class="btn btn-xs btn-secondary" onclick={() => fileInputEl?.click()}>
              <Icon name="plus" size={13} />
              {t("docConv.addFiles")}
            </button>
          </div>
        </div>

        <input
          bind:this={fileInputEl}
          type="file"
          multiple
          accept={ACCEPT_STRING}
          class="hidden-input"
          onchange={(e) => {
            const files = (e.currentTarget as HTMLInputElement).files;
            if (files) addFiles(files);
            (e.currentTarget as HTMLInputElement).value = "";
          }}
        />

        <!-- Dropzone -->
        <div
          class="dropzone"
          class:drag-over={isDragOver}
          class:compact={queuedFiles.length > 0}
          role="button"
          tabindex="0"
          onclick={() => fileInputEl?.click()}
          onkeydown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputEl?.click();
            }
          }}
          ondragover={(e) => {
            e.preventDefault();
            isDragOver = true;
          }}
          ondragleave={() => (isDragOver = false)}
          ondrop={handleDrop}
        >
          <Icon name="upload" size={queuedFiles.length > 0 ? 18 : 28} />
          <div class="dropzone-text">
            <strong>{t("docConv.dropTitle")}</strong>
            <span>{t("docConv.dropSubtitle")}</span>
          </div>
        </div>

        {#if queuedFiles.length > 0}
          <div class="file-list">
            {#each queuedFiles as item (item.id)}
              <div class="file-row" class:warn={item.isLegacyDoc}>
                <div class="file-meta">
                  <Icon name="file-text" size={16} />
                  <div class="file-name-wrap">
                    <span class="file-name" title={item.file.name}>{item.file.name}</span>
                    <span class="file-size">
                      {formatBytes(item.file.size)}
                      {#if item.isLegacyDoc}
                        · <span class="legacy-warn">{t("docConv.legacyDocWarning")}</span>
                      {/if}
                    </span>
                  </div>
                </div>
                <div class="file-controls">
                  {#if !item.isLegacyDoc}
                    <select
                      class="select-control select-xs"
                      value={item.detectedFormat}
                      onchange={(e) => updateQueuedFileFormat(item.id, (e.currentTarget as HTMLSelectElement).value)}
                    >
                      {#each INPUT_FORMATS as fmt}
                        <option value={fmt.id}>{fmt.shortLabel}</option>
                      {/each}
                    </select>
                  {/if}
                  <button class="icon-btn" onclick={() => removeQueuedFile(item.id)} title={t("docConv.removeFile")}>
                    <Icon name="x" size={14} />
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}

        <!-- Optional Attachment / Resource Files -->
        <div class="resource-box">
          <div class="resource-header">
            <span class="resource-label">{t("docConv.resourcesTitle")}</span>
            <button class="btn btn-xs btn-ghost" onclick={() => resourceInputEl?.click()}>
              <Icon name="plus" size={12} />
              {t("docConv.addResources")}
            </button>
          </div>
          <input
            bind:this={resourceInputEl}
            type="file"
            multiple
            class="hidden-input"
            onchange={(e) => {
              const files = (e.currentTarget as HTMLInputElement).files;
              if (files) addResourceFiles(files);
              (e.currentTarget as HTMLInputElement).value = "";
            }}
          />
          {#if resourceFiles.length > 0}
            <div class="resource-chips">
              {#each resourceFiles as rf (rf.name)}
                <span class="resource-chip">
                  <span>{rf.name}</span>
                  <button onclick={() => removeResourceFile(rf.name)} aria-label="Remove">
                    <Icon name="x" size={11} />
                  </button>
                </span>
              {/each}
            </div>
          {:else}
            <p class="resource-hint">{t("docConv.resourcesHint")}</p>
          {/if}
        </div>
      {:else}
        <!-- Text Input Mode -->
        <div class="panel-header">
          <h3>{t("docConv.textInputTitle")}</h3>
          <div class="panel-actions">
            <button title="Markdown" class="btn btn-xs btn-ghost" onclick={() => loadSample("markdown")}>MD</button>
            <button title="HTML" class="btn btn-xs btn-ghost" onclick={() => loadSample("html")}>HTML</button>
            <button title="LaTeX" class="btn btn-xs btn-ghost" onclick={() => loadSample("latex")}>LaTeX</button>
            <button title="Mediawiki" class="btn btn-xs btn-ghost" onclick={() => loadSample("mediawiki")}>Wiki</button>
            <button title="RST" class="btn btn-xs btn-ghost" onclick={() => loadSample("rst")}>RST</button>
            <button class="btn btn-xs btn-ghost" onclick={() => (textInput = "")}>
              <Icon name="trash" size={13} />
              {t("common.clear")}
            </button>
          </div>
        </div>

        <textarea
          class="code-editor"
          bind:value={textInput}
          placeholder={t("docConv.textPlaceholder")}
          spellcheck="false"></textarea>

        <div class="editor-footer">
          <span>{t("docConv.charCount", { count: textInput.length })}</span>
          <div class="filename-inline">
            <label for="text-filename">{t("docConv.outputBaseName")}:</label>
            <input
              id="text-filename"
              type="text"
              class="input-control input-xs"
              bind:value={textFilename}
              placeholder="document"
            />
          </div>
        </div>
      {/if}
    </section>

    <!-- Output Panel -->
    <section class="panel output-panel">
      <div class="panel-header">
        <h3>{t("docConv.outputTitle")}</h3>
        <div class="panel-actions">
          {#if results.length > 1 && results.some((r) => r.ok)}
            <button class="btn btn-xs btn-primary" onclick={downloadAllResults}>
              <Icon name="download" size={13} />
              {t("docConv.downloadAll")}
            </button>
          {/if}
          {#if activeResult?.ok && activeResult.textOutput !== undefined}
            {#if activeResult.htmlPreview}
              <div class="view-toggle">
                <button class:active={previewTab === "preview"} onclick={() => (previewTab = "preview")}>
                  <Icon name="eye" size={13} />
                  {t("docConv.tabPreview")}
                </button>
                <button class:active={previewTab === "code"} onclick={() => (previewTab = "code")}>
                  <Icon name="code" size={13} />
                  {t("docConv.tabSource")}
                </button>
              </div>
            {/if}
            <CopyButton text={activeResult.textOutput} />
          {/if}
          {#if activeResult?.ok && activeResult.isPdfPrint}
            <button class="btn btn-xs btn-primary" onclick={() => printAsPdf(activeResult)}>
              <Icon name="file-text" size={13} />
              {t("docConv.printPdf")}
            </button>
          {/if}
          {#if activeResult?.ok && activeResult.blobUrl}
            <button class="btn btn-xs btn-secondary" onclick={() => downloadResult(activeResult)}>
              <Icon name="download" size={13} />
              {activeResult.isPdfPrint ? t("docConv.downloadHtml") : t("common.download")}
            </button>
          {/if}
        </div>
      </div>

      {#if errorMsg}
        <div class="alert-error">
          <Icon name="info" size={15} />
          <span>{errorMsg}</span>
        </div>
      {/if}

      {#if converting}
        <div class="empty-state">
          <span class="spinner spinner-lg"></span>
          <strong>{convertStatus || t("docConv.converting")}</strong>
          <span>{t("docConv.convertingHint")}</span>
        </div>
      {:else if results.length === 0}
        <div class="empty-state">
          <Icon name="arrow-left-right" size={32} />
          <strong>{t("docConv.emptyTitle")}</strong>
          <span>{t("docConv.emptySubtitle")}</span>
        </div>
      {:else}
        <!-- Batch Result Tabs when multiple files were converted -->
        {#if results.length > 1}
          <div class="batch-tabs">
            {#each results as r (r.id)}
              <button
                class="batch-tab"
                class:active={activeResult?.id === r.id}
                class:failed={!r.ok}
                onclick={() => (activeResultId = r.id)}
              >
                <Icon name={r.ok ? "check" : "x"} size={12} />
                <span class="batch-tab-name">{r.outputName}</span>
                {#if r.ok}
                  <span class="batch-tab-size">{formatBytes(r.sizeBytes)}</span>
                {/if}
              </button>
            {/each}
          </div>
        {/if}

        {#if activeResult}
          {#if !activeResult.ok}
            <div class="alert-error">
              <Icon name="info" size={15} />
              <div class="error-detail">
                <strong>{t("docConv.convertFailed")}</strong>
                <pre>{activeResult.error}</pre>
              </div>
            </div>
          {:else}
            <!-- Result Meta Strip -->
            <div class="result-meta">
              <span class="meta-pill">
                {activeResult.fromFormat.toUpperCase()} → {activeResult.toFormat.toUpperCase()}
              </span>
              <span class="meta-item">{activeResult.outputName}</span>
              <span class="meta-item">{formatBytes(activeResult.sizeBytes)}</span>
              <span class="meta-item">{activeResult.durationMs} ms</span>
              {#if activeResult.pdfPageCount}
                <span class="meta-item">{t("docConv.pdfPages", { count: activeResult.pdfPageCount })}</span>
              {/if}
              {#if activeResult.warnings.length > 0 || activeResult.stderr.trim()}
                <button class="meta-warn-btn" onclick={() => (showWarnings = !showWarnings)}>
                  <Icon name="info" size={13} />
                  {t("docConv.warningsCount", { count: activeResult.warnings.length || 1 })}
                </button>
              {/if}
            </div>

            {#if showWarnings && (activeResult.warnings.length > 0 || activeResult.stderr.trim())}
              <div class="warnings-box">
                {#each activeResult.warnings as w}
                  <div class="warning-line">[{w.verbosity || "WARNING"}] {w.pretty || w.type}</div>
                {/each}
                {#if activeResult.stderr.trim()}
                  <pre class="stderr-pre">{activeResult.stderr}</pre>
                {/if}
              </div>
            {/if}

            <!-- Output Body -->
            {#if activeResult.textOutput !== undefined}
              {#if activeResult.htmlPreview && previewTab === "preview"}
                <div class="preview-frame-wrap">
                  <iframe
                    title="Converted Document Preview"
                    class="preview-frame"
                    sandbox="allow-same-origin"
                    srcdoc={activeResult.htmlPreview}
                  ></iframe>
                </div>
              {:else}
                <textarea class="code-editor output-editor" readonly value={activeResult.textOutput} spellcheck="false"
                ></textarea>
              {/if}
            {:else}
              <!-- Binary Output Card -->
              <div class="binary-card">
                <div class="binary-icon">
                  <Icon name="file-text" size={36} />
                </div>
                <div class="binary-info">
                  <strong>{activeResult.outputName}</strong>
                  <span>
                    {getFormatSpec(activeResult.toFormat)?.label || activeResult.toFormat.toUpperCase()} ·
                    {formatBytes(activeResult.sizeBytes)}
                  </span>
                </div>
                <button class="btn btn-primary" onclick={() => downloadResult(activeResult)}>
                  <Icon name="download" size={16} />
                  {t("docConv.downloadFile")}
                </button>
              </div>
            {/if}

            <!-- Extracted Media Files -->
            {#if activeResult.media.length > 0}
              <div class="media-section">
                <div class="media-header">
                  <strong>{t("docConv.extractedMedia", { count: activeResult.media.length })}</strong>
                </div>
                <div class="media-grid">
                  {#each activeResult.media as m (m.name)}
                    <div class="media-card">
                      {#if m.isImage}
                        <img src={m.url} alt={m.name} class="media-thumb" />
                      {:else}
                        <div class="media-thumb media-thumb-file">
                          <Icon name="file" size={22} />
                        </div>
                      {/if}
                      <div class="media-footer">
                        <span class="media-name" title={m.name}>{m.name.split("/").pop()}</span>
                        <button class="icon-btn" onclick={() => downloadMediaItem(m)} title={t("common.download")}>
                          <Icon name="download" size={13} />
                        </button>
                      </div>
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          {/if}
        {/if}
      {/if}
    </section>
  </div>
</div>

<style>
  .doc-conv {
    display: flex;
    flex-direction: column;
    gap: 14px;
    max-width: 1360px;
    margin: 0 auto;
    width: 100%;
  }

  /* Engine bar */
  .engine-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 14px;
    padding: 10px 14px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .engine-bar.loaded {
    border-color: color-mix(in srgb, var(--success) 35%, var(--border));
  }

  .engine-info {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
  }

  .engine-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .engine-badge.ready {
    background: var(--success-soft);
    color: var(--success);
  }

  .engine-badge.cached {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .engine-hint {
    font-size: 12px;
    color: var(--text-muted);
  }

  .engine-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .engine-progress {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .progress-track {
    height: 6px;
    background: var(--bg-subtle);
    border-radius: 999px;
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
    transition: width 0.15s ease;
  }

  .progress-meta {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--text-muted);
  }

  /* Toolbar card */
  .toolbar-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .top-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .mode-tabs {
    display: inline-flex;
    background: var(--bg-subtle);
    padding: 3px;
    border-radius: var(--radius-sm);
    gap: 2px;
  }

  .mode-tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 13px;
    font-weight: 500;
    transition:
      background 0.15s,
      color 0.15s;
  }

  .mode-tab.active {
    background: var(--bg-elevated);
    color: var(--text);
    box-shadow: var(--shadow-sm);
  }

  .preset-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .preset-pill {
    padding: 4px 9px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    transition: all 0.15s;
  }

  .preset-pill:hover {
    border-color: var(--primary);
    color: var(--primary);
  }

  .preset-pill.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .format-bar {
    display: grid;
    grid-template-columns: 1fr auto 1fr auto;
    align-items: end;
    gap: 10px;
  }

  .format-bar.format-bar-file {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .format-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .format-field label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .select-control,
  .input-control {
    width: 100%;
    height: 36px;
    padding: 0 10px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text);
    font-size: 13px;
  }

  .select-sm,
  .input-sm {
    height: 32px;
    font-size: 12.5px;
  }

  .select-xs,
  .input-xs {
    height: 28px;
    padding: 0 7px;
    font-size: 12px;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .swap-btn {
    height: 36px;
    width: 36px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text-secondary);
    transition: all 0.15s;
  }

  .swap-btn:hover:not(:disabled) {
    border-color: var(--primary);
    color: var(--primary);
    background: var(--primary-soft);
  }

  .swap-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .btn-convert {
    height: 36px;
    padding: 0 18px;
    white-space: nowrap;
  }

  .bridge-note {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--primary-soft);
    color: var(--primary);
    font-size: 12.5px;
  }

  /* Options */
  .options-section {
    border-top: 1px solid var(--border);
    padding-top: 10px;
  }

  .options-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    border: none;
    padding: 2px 0;
    color: var(--text-secondary);
    font-size: 13px;
    font-weight: 500;
  }

  .options-toggle:hover {
    color: var(--text);
  }

  .options-grid {
    margin-top: 10px;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    gap: 10px 14px;
    align-items: end;
  }

  .checkbox-item {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 13px;
    color: var(--text);
    cursor: pointer;
    height: 32px;
  }

  .option-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .option-field label {
    font-size: 11.5px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .option-field-wide {
    grid-column: 1 / -1;
  }

  /* Workspace */
  .workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 14px;
    min-height: 460px;
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    min-width: 0;
  }

  .panel-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .panel-header h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .panel-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .hidden-input {
    display: none;
  }

  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 36px 20px;
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg);
    color: var(--text-secondary);
    cursor: pointer;
    text-align: center;
    transition: all 0.15s;
  }

  .dropzone.compact {
    flex-direction: row;
    padding: 12px 14px;
    text-align: left;
  }

  .dropzone:hover,
  .dropzone.drag-over {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
  }

  .dropzone-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .dropzone-text strong {
    font-size: 13.5px;
    color: var(--text);
  }

  .dropzone-text span {
    font-size: 12px;
    color: var(--text-muted);
  }

  .file-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 280px;
    overflow-y: auto;
  }

  .file-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
  }

  .file-row.warn {
    border-color: var(--warning);
    background: var(--warning-soft);
  }

  .file-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }

  .file-name-wrap {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .file-name {
    font-size: 13px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-size {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .legacy-warn {
    color: var(--warning);
    font-weight: 500;
  }

  .file-controls {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .file-controls select {
    width: auto;
    min-width: 74px;
  }

  .resource-box {
    margin-top: auto;
    padding-top: 10px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .resource-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .resource-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .resource-hint {
    margin: 0;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .resource-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .resource-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--bg-subtle);
    font-size: 12px;
  }

  .resource-chip button {
    display: inline-flex;
    border: none;
    background: transparent;
    padding: 0;
    color: var(--text-muted);
  }

  .code-editor {
    width: 100%;
    flex: 1;
    min-height: 360px;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 13px;
    line-height: 1.55;
    resize: vertical;
  }

  .editor-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .filename-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .filename-inline input {
    width: 140px;
  }

  /* Output panel */
  .empty-state {
    flex: 1;
    min-height: 320px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: var(--text-muted);
    text-align: center;
    padding: 24px;
  }

  .empty-state strong {
    color: var(--text-secondary);
    font-size: 14px;
  }

  .empty-state span {
    font-size: 12.5px;
    max-width: 340px;
  }

  .batch-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .batch-tab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    font-size: 12px;
    max-width: 220px;
  }

  .batch-tab.active {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
  }

  .batch-tab.failed {
    border-color: var(--danger);
    color: var(--danger);
  }

  .batch-tab-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .batch-tab-size {
    font-size: 11px;
    opacity: 0.75;
  }

  .result-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .meta-pill {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
    font-size: 11.5px;
  }

  .meta-warn-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--warning);
    background: var(--warning-soft);
    color: var(--warning);
    font-size: 11.5px;
    font-weight: 500;
  }

  .warnings-box {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--warning-soft);
    border: 1px solid color-mix(in srgb, var(--warning) 40%, transparent);
    font-size: 12px;
    max-height: 140px;
    overflow-y: auto;
  }

  .warning-line {
    font-family: var(--font-mono);
    margin-bottom: 3px;
  }

  .stderr-pre {
    margin: 4px 0 0;
    white-space: pre-wrap;
    font-family: var(--font-mono);
    font-size: 11.5px;
  }

  .view-toggle {
    display: inline-flex;
    background: var(--bg-subtle);
    padding: 2px;
    border-radius: var(--radius-sm);
    gap: 2px;
  }

  .view-toggle button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border: none;
    border-radius: 4px;
    background: transparent;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .view-toggle button.active {
    background: var(--bg-elevated);
    color: var(--text);
    box-shadow: var(--shadow-sm);
  }

  .preview-frame-wrap {
    flex: 1;
    min-height: 360px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
    background: #ffffff;
  }

  .preview-frame {
    width: 100%;
    height: 100%;
    min-height: 360px;
    border: none;
    background: #ffffff;
  }

  .binary-card {
    flex: 1;
    min-height: 260px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    padding: 28px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg);
    text-align: center;
  }

  .binary-icon {
    width: 64px;
    height: 64px;
    border-radius: 16px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .binary-info {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .binary-info strong {
    font-size: 15px;
    word-break: break-all;
  }

  .binary-info span {
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .media-section {
    border-top: 1px solid var(--border);
    padding-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .media-header {
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .media-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
    gap: 8px;
  }

  .media-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
    background: var(--bg);
  }

  .media-thumb {
    width: 100%;
    height: 76px;
    object-fit: cover;
    display: block;
    background: var(--bg-subtle);
  }

  .media-thumb-file {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted);
  }

  .media-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 4px 6px;
  }

  .media-name {
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .alert-error {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 13px;
    width: 100%;
  }

  .error-detail {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .error-detail pre {
    margin: 0;
    white-space: pre-wrap;
    font-family: var(--font-mono);
    font-size: 12px;
  }

  /* Buttons */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 7px 14px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    font-size: 13px;
    font-weight: 500;
    transition: all 0.15s;
  }

  .btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .btn-sm {
    padding: 5px 10px;
    font-size: 12.5px;
  }

  .btn-xs {
    padding: 4px 8px;
    font-size: 12px;
  }

  .btn-primary {
    background: var(--primary);
    color: var(--primary-text);
  }

  .btn-primary:hover:not(:disabled) {
    background: var(--primary-hover);
  }

  .btn-secondary {
    background: var(--bg-subtle);
    color: var(--text);
    border-color: var(--border-strong);
  }

  .btn-secondary:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .btn-ghost {
    background: transparent;
    color: var(--text-secondary);
  }

  .btn-ghost:hover:not(:disabled) {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-muted);
  }

  .icon-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }

  .spinner-lg {
    width: 26px;
    height: 26px;
    border-width: 3px;
    color: var(--primary);
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (max-width: 900px) {
    .format-bar {
      grid-template-columns: 1fr;
    }

    .swap-btn {
      width: 100%;
    }

    .workspace {
      grid-template-columns: 1fr;
    }
  }
</style>
