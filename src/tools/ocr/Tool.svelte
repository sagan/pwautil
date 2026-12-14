<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { copyToClipboard, formatBytes } from "../../lib/utils/clipboard";
  import {
    OCR_LANGUAGES,
    getLanguageEstimatedBytes,
    getOcrLanguage,
    getRuntimeEstimatedBytes,
    type OcrLangId,
    type OcrLanguageSpec,
  } from "./ocr-languages";
  import {
    checkOcrCacheStatus,
    clearAllOcrCache,
    deleteLanguageCache,
    getLoadedOcrLang,
    prefetchLanguagePack,
    recognizeImage,
    type OcrCacheSummary,
    type OcrDownloadProgress,
    type OcrRunResult,
  } from "./ocr-engine";

  type OutputTab = "text" | "blocks" | "json";

  const params = createToolParams<{ lang: OcrLangId }>({
    lang: i18n.locale === "zh-CN" ? "ch" : "en",
  });

  // Cache & model manager state
  let cacheSummary = $state<OcrCacheSummary | null>(null);
  let loadedLang = $state<OcrLangId | null>(getLoadedOcrLang());
  let showCacheManager = $state(false);
  let busyLang = $state<OcrLangId | null>(null);

  // Image state
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let isDragOver = $state(false);
  let sourceName = $state("");
  let sourceSize = $state(0);
  let sourceImg = $state<HTMLImageElement | null>(null);
  let rotation = $state(0); // 0 | 90 | 180 | 270
  let renderedCanvas = $state<HTMLCanvasElement | null>(null);
  let previewUrl = $state("");
  let imageDims = $state({ w: 0, h: 0 });

  // Recognition & progress state
  let running = $state(false);
  let progress = $state<OcrDownloadProgress | null>(null);
  let errorMsg = $state("");
  let abortController: AbortController | null = null;

  // Results state
  let result = $state<OcrRunResult | null>(null);
  let editableText = $state("");
  let outputTab = $state<OutputTab>("text");
  let showBoxes = $state(true);
  let activeItemId = $state<number | null>(null);
  let copiedItemId = $state<number | null>(null);
  let copiedItemTimer: ReturnType<typeof setTimeout> | null = null;

  let selectedLang = $derived(getOcrLanguage(params.state.lang));
  let selectedLangCached = $derived(
    Boolean(cacheSummary?.runtimeCached && cacheSummary?.languages[params.state.lang]?.cached),
  );
  let selectedLangDownloadEstimate = $derived.by(() => {
    const langEst = getLanguageEstimatedBytes(selectedLang);
    if (!cacheSummary) return getRuntimeEstimatedBytes() + langEst;
    let bytes = 0;
    if (!cacheSummary.runtimeCached) bytes += getRuntimeEstimatedBytes();
    if (!cacheSummary.languages[params.state.lang]?.cached) bytes += langEst;
    return bytes;
  });

  let cachedLangCount = $derived.by(() => {
    if (!cacheSummary) return 0;
    return OCR_LANGUAGES.filter((l) => cacheSummary?.languages[l.id]?.cached).length;
  });

  let formattedJson = $derived.by(() => {
    if (!result) return "";
    return JSON.stringify(
      {
        language: result.langId,
        durationMs: result.durationMs,
        confidence: Number(result.confidence.toFixed(4)),
        text: result.text,
        items: result.items.map((item) => ({
          line: item.lineIndex,
          text: item.text,
          confidence: Number(item.confidence.toFixed(4)),
          box: item.box,
        })),
      },
      null,
      2,
    );
  });

  function langLabel(lang: OcrLanguageSpec): string {
    return i18n.locale === "zh-CN" ? lang.zhName : lang.enName;
  }

  function langCovers(lang: OcrLanguageSpec): string {
    return i18n.locale === "zh-CN" ? lang.coversZh : lang.coversEn;
  }

  function revokePreview() {
    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }
    previewUrl = "";
  }

  async function refreshCacheStatus() {
    cacheSummary = await checkOcrCacheStatus();
    loadedLang = getLoadedOcrLang();
  }

  onMount(() => {
    refreshCacheStatus();
    window.addEventListener("paste", handleWindowPaste);
  });

  onDestroy(() => {
    window.removeEventListener("paste", handleWindowPaste);
    abortController?.abort();
    revokePreview();
    if (copiedItemTimer) clearTimeout(copiedItemTimer);
  });

  async function renderRotatedCanvas(img: HTMLImageElement, deg: number): Promise<void> {
    const swap = deg === 90 || deg === 270;
    const w = swap ? img.naturalHeight : img.naturalWidth;
    const h = swap ? img.naturalWidth : img.naturalHeight;

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas 2D context unavailable");

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate((deg * Math.PI) / 180);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    ctx.restore();

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    revokePreview();
    if (blob) {
      previewUrl = URL.createObjectURL(blob);
    }
    renderedCanvas = canvas;
    imageDims = { w, h };
  }

  async function loadImageFile(file: File) {
    if (!file.type.startsWith("image/")) {
      errorMsg = t("ocr.invalidImage");
      return;
    }
    errorMsg = "";
    result = null;
    editableText = "";
    activeItemId = null;

    const tempUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = tempUrl;
      await img.decode();
      sourceImg = img;
      sourceName = file.name || "pasted-image.png";
      sourceSize = file.size;
      rotation = 0;
      await renderRotatedCanvas(img, 0);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      URL.revokeObjectURL(tempUrl);
    }
  }

  function handleFileChange(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) loadImageFile(file);
    input.value = "";
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragOver = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) loadImageFile(file);
  }

  function handleWindowPaste(e: ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          loadImageFile(file);
          return;
        }
      }
    }
  }

  async function handlePasteButton() {
    errorMsg = "";
    if (!navigator.clipboard?.read) {
      errorMsg = t("ocr.pasteHint");
      return;
    }
    try {
      const clipItems = await navigator.clipboard.read();
      for (const clipItem of clipItems) {
        const imgType = clipItem.types.find((type) => type.startsWith("image/"));
        if (imgType) {
          const blob = await clipItem.getType(imgType);
          const ext = imgType.split("/")[1] || "png";
          const file = new File([blob], `clipboard.${ext}`, { type: imgType });
          await loadImageFile(file);
          return;
        }
      }
      errorMsg = t("ocr.noClipboardImage");
    } catch {
      errorMsg = t("ocr.pasteHint");
    }
  }

  async function rotateImage(delta: number) {
    if (!sourceImg || running) return;
    rotation = (rotation + delta + 360) % 360;
    result = null;
    editableText = "";
    activeItemId = null;
    await renderRotatedCanvas(sourceImg, rotation);
  }

  function clearImage() {
    if (running) return;
    revokePreview();
    sourceImg = null;
    renderedCanvas = null;
    sourceName = "";
    sourceSize = 0;
    imageDims = { w: 0, h: 0 };
    rotation = 0;
    result = null;
    editableText = "";
    activeItemId = null;
    errorMsg = "";
  }

  async function runOcr() {
    if (!renderedCanvas || running) return;
    errorMsg = "";
    running = true;
    progress = null;
    abortController = new AbortController();

    try {
      const res = await recognizeImage(
        renderedCanvas,
        params.state.lang,
        (p) => {
          progress = p;
        },
        abortController.signal,
      );
      result = res;
      editableText = res.text;
      activeItemId = null;
      loadedLang = getLoadedOcrLang();
      await refreshCacheStatus();

      if (res.text.trim()) {
        historyStore.add("ocr", {
          summary: `${selectedLang.nativeName} · ${res.items.length} ${t("ocr.blocksCount")}`,
          inputPreview: `${sourceName} (${imageDims.w}×${imageDims.h})`,
          outputPreview: res.text,
          params: { lang: params.state.lang },
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        errorMsg = t("ocr.cancelled");
      } else {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    } finally {
      running = false;
      abortController = null;
      progress = null;
    }
  }

  function cancelOperation() {
    abortController?.abort();
  }

  async function handleDownloadLang(langId: OcrLangId) {
    if (running || busyLang) return;
    errorMsg = "";
    busyLang = langId;
    running = true;
    progress = null;
    abortController = new AbortController();

    try {
      await prefetchLanguagePack(
        langId,
        (p) => {
          progress = p;
        },
        abortController.signal,
      );
      await refreshCacheStatus();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        errorMsg = t("ocr.cancelled");
      } else {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    } finally {
      running = false;
      busyLang = null;
      abortController = null;
      progress = null;
    }
  }

  async function handleDeleteLangCache(langId: OcrLangId) {
    if (running || busyLang) return;
    await deleteLanguageCache(langId);
    await refreshCacheStatus();
  }

  async function handleClearAllCache() {
    if (running || busyLang) return;
    await clearAllOcrCache();
    await refreshCacheStatus();
  }

  function downloadFile(content: string, filename: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportTxt() {
    const base = sourceName ? sourceName.replace(/\.[^.]+$/, "") : "ocr-result";
    downloadFile(editableText, `${base}.txt`, "text/plain;charset=utf-8");
  }

  function exportJson() {
    const base = sourceName ? sourceName.replace(/\.[^.]+$/, "") : "ocr-result";
    downloadFile(formattedJson, `${base}.json`, "application/json;charset=utf-8");
  }

  async function copyBlock(id: number, text: string) {
    const ok = await copyToClipboard(text);
    if (!ok) return;
    copiedItemId = id;
    if (copiedItemTimer) clearTimeout(copiedItemTimer);
    copiedItemTimer = setTimeout(() => {
      copiedItemId = null;
    }, 1400);
  }

  function confidenceClass(conf: number): string {
    if (conf >= 0.85) return "conf-high";
    if (conf >= 0.6) return "conf-mid";
    return "conf-low";
  }

  function phaseLabel(p: OcrDownloadProgress): string {
    switch (p.phase) {
      case "checking":
        return t("ocr.phaseChecking");
      case "downloading":
        return `${t("ocr.phaseDownloading")} ${p.currentFile}`;
      case "initializing":
        return t("ocr.phaseInitializing");
      case "recognizing":
        return t("ocr.phaseRecognizing");
      default:
        return t("ocr.phaseReady");
    }
  }
</script>

<div class="ocr-tool">
  <!-- Top Language & Cache Bar -->
  <div class="panel ocr-topbar">
    <div class="ocr-topbar-row">
      <div class="lang-picker-group">
        <label class="field-label" for="ocr-lang-select">{t("ocr.language")}</label>
        <div class="lang-select-wrap">
          <select
            id="ocr-lang-select"
            class="select"
            value={params.state.lang}
            disabled={running}
            onchange={(e) => {
              params.state.lang = (e.target as HTMLSelectElement).value as OcrLangId;
            }}
          >
            {#each OCR_LANGUAGES as lang (lang.id)}
              {@const isCached = Boolean(cacheSummary?.runtimeCached && cacheSummary?.languages[lang.id]?.cached)}
              <option value={lang.id}>
                {isCached ? "✓ " : ""}{langLabel(lang)} ({formatBytes(getLanguageEstimatedBytes(lang))})
              </option>
            {/each}
          </select>
        </div>
      </div>

      <div class="lang-status-group">
        {#if selectedLangCached}
          <span class="badge badge-success">
            <Icon name="check" size={13} />
            {t("ocr.cachedReady")}
          </span>
        {:else}
          <span class="badge badge-muted">
            <Icon name="download" size={13} />
            {t("ocr.onDemandSize")} ~{formatBytes(selectedLangDownloadEstimate)}
          </span>
          <button
            type="button"
            class="btn btn-sm"
            disabled={running}
            onclick={() => handleDownloadLang(params.state.lang)}
          >
            <Icon name="download" size={14} />
            <span>{t("ocr.downloadPack")}</span>
          </button>
        {/if}

        <button
          type="button"
          class="btn btn-sm btn-ghost"
          class:active-toggle={showCacheManager}
          onclick={() => (showCacheManager = !showCacheManager)}
        >
          <Icon name="hard-drive" size={14} />
          <span>
            {t("ocr.manageCache")}
            {#if cacheSummary && cacheSummary.totalSizeBytes > 0}
              ({formatBytes(cacheSummary.totalSizeBytes)})
            {/if}
          </span>
        </button>
      </div>
    </div>

    <div class="lang-meta-line">
      <span class="lang-covers">{langCovers(selectedLang)}</span>
      <span class="lang-engine-tag">PaddleOCR {selectedLang.version} · WASM</span>
    </div>

    <!-- Live Progress Bar -->
    {#if running && progress}
      <div class="ocr-progress-box">
        <div class="ocr-progress-head">
          <span class="ocr-progress-label">{phaseLabel(progress)}</span>
          <div class="ocr-progress-right">
            {#if progress.phase === "downloading" && progress.totalBytes > 0}
              <span class="mono-stat">
                {formatBytes(progress.loadedBytes)} / {formatBytes(progress.totalBytes)} ({progress.percent}%)
              </span>
            {/if}
            {#if progress.phase === "downloading" || progress.phase === "checking"}
              <button type="button" class="btn btn-sm btn-ghost" onclick={cancelOperation}>
                <Icon name="x" size={13} />
                <span>{t("common.cancel")}</span>
              </button>
            {/if}
          </div>
        </div>
        <div class="progress-track">
          {#if progress.phase === "recognizing" || progress.phase === "initializing" || progress.phase === "checking"}
            <div class="progress-fill indeterminate"></div>
          {:else}
            <div class="progress-fill" style="width: {progress.percent}%"></div>
          {/if}
        </div>
      </div>
    {/if}

    <!-- Collapsible Model & Cache Manager -->
    {#if showCacheManager}
      <div class="cache-manager">
        <div class="cache-manager-head">
          <div class="cache-summary-text">
            <strong>{t("ocr.cacheManagerTitle")}</strong>
            <span class="muted">
              {#if cacheSummary}
                {t("ocr.runtimeStatus")}:
                {cacheSummary.runtimeCached
                  ? `${t("ocr.cached")} (${formatBytes(cacheSummary.runtimeSizeBytes)})`
                  : `${t("ocr.notCached")} (~${formatBytes(getRuntimeEstimatedBytes())})`}
                · {cachedLangCount}/{OCR_LANGUAGES.length} {t("ocr.langsCached")}
              {/if}
            </span>
          </div>
          {#if cacheSummary && cacheSummary.totalSizeBytes > 0}
            <button
              type="button"
              class="btn btn-sm btn-danger-ghost"
              disabled={running}
              onclick={handleClearAllCache}
            >
              <Icon name="trash" size={13} />
              <span>{t("ocr.clearAllCache")}</span>
            </button>
          {/if}
        </div>

        <div class="cache-lang-grid">
          {#each OCR_LANGUAGES as lang (lang.id)}
            {@const entry = cacheSummary?.languages[lang.id]}
            {@const isLangCached = Boolean(entry?.cached)}
            <div class="cache-lang-card" class:is-selected={params.state.lang === lang.id}>
              <div class="cache-lang-info">
                <div class="cache-lang-title">
                  <span>{langLabel(lang)}</span>
                  {#if loadedLang === lang.id}
                    <span class="mini-pill active">{t("ocr.inMemory")}</span>
                  {/if}
                </div>
                <div class="cache-lang-sub">
                  {lang.version} ·
                  {#if isLangCached && entry}
                    <span class="text-success">{t("ocr.cached")} ({formatBytes(entry.sizeBytes)})</span>
                  {:else}
                    <span>~{formatBytes(getLanguageEstimatedBytes(lang))}</span>
                  {/if}
                </div>
              </div>
              <div class="cache-lang-actions">
                {#if isLangCached}
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    disabled={running}
                    title={t("ocr.deleteLangCache")}
                    onclick={() => handleDeleteLangCache(lang.id)}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                {:else}
                  <button
                    type="button"
                    class="btn btn-sm"
                    disabled={running}
                    onclick={() => handleDownloadLang(lang.id)}
                  >
                    <Icon name="download" size={13} />
                    <span>{t("ocr.download")}</span>
                  </button>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </div>

  {#if errorMsg}
    <div class="ocr-error">
      <span>{errorMsg}</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => (errorMsg = "")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  <!-- Main Two-Column Workspace -->
  <div class="ocr-workspace">
    <!-- Left: Image Input & Bounding Box Preview -->
    <div class="panel ocr-pane">
      <div class="pane-header">
        <div class="pane-title-group">
          <span class="field-label">{t("ocr.sourceImage")}</span>
          {#if imageDims.w > 0}
            <span class="dim-pill">{imageDims.w}×{imageDims.h}</span>
          {/if}
          {#if sourceSize > 0}
            <span class="dim-pill">{formatBytes(sourceSize)}</span>
          {/if}
        </div>

        <div class="pane-actions">
          {#if sourceImg}
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              disabled={running}
              title={t("ocr.rotateLeft")}
              onclick={() => rotateImage(-90)}
            >
              <Icon name="rotate-ccw" size={14} />
            </button>
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              disabled={running}
              title={t("ocr.rotateRight")}
              onclick={() => rotateImage(90)}
            >
              <Icon name="rotate-cw" size={14} />
            </button>
            {#if result && result.items.length > 0}
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                class:active-toggle={showBoxes}
                title={t("ocr.toggleBoxes")}
                onclick={() => (showBoxes = !showBoxes)}
              >
                <Icon name={showBoxes ? "eye" : "eye-off"} size={14} />
                <span>{t("ocr.boxes")}</span>
              </button>
            {/if}
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              disabled={running}
              onclick={() => fileInputEl?.click()}
            >
              <Icon name="upload" size={14} />
              <span>{t("ocr.replace")}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              disabled={running}
              title={t("common.clear")}
              onclick={clearImage}
            >
              <Icon name="trash" size={14} />
            </button>
          {/if}
        </div>
      </div>

      <input
        bind:this={fileInputEl}
        type="file"
        accept="image/*"
        class="sr-only"
        onchange={handleFileChange}
      />

      {#if !previewUrl}
        <div
          class="drop-zone"
          class:drag-over={isDragOver}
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
          <div class="drop-icon">
            <Icon name="scan-text" size={34} />
          </div>
          <p class="drop-title">{t("ocr.dropTitle")}</p>
          <p class="drop-sub">{t("ocr.dropSubtitle")}</p>
          <div class="drop-buttons">
            <button
              type="button"
              class="btn btn-primary btn-sm"
              onclick={(e) => {
                e.stopPropagation();
                fileInputEl?.click();
              }}
            >
              <Icon name="upload" size={14} />
              <span>{t("ocr.selectImage")}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm"
              onclick={(e) => {
                e.stopPropagation();
                handlePasteButton();
              }}
            >
              <Icon name="copy" size={14} />
              <span>{t("ocr.pasteImage")}</span>
            </button>
          </div>
        </div>
      {:else}
        <div
          class="preview-stage"
          class:drag-over={isDragOver}
          role="region"
          aria-label={t("ocr.sourceImage")}
          ondragover={(e) => {
            e.preventDefault();
            isDragOver = true;
          }}
          ondragleave={() => (isDragOver = false)}
          ondrop={handleDrop}
        >
          <div class="preview-canvas-wrap">
            <img src={previewUrl} alt={sourceName || "OCR input"} class="preview-img" />
            {#if showBoxes && result && result.items.length > 0 && imageDims.w > 0}
              <svg
                class="overlay-svg"
                viewBox="0 0 {imageDims.w} {imageDims.h}"
                preserveAspectRatio="xMidYMid meet"
              >
                {#each result.items as item (item.id)}
                  {@const isActive = activeItemId === item.id}
                  <rect
                    x={item.box.x}
                    y={item.box.y}
                    width={item.box.width}
                    height={item.box.height}
                    class="ocr-box"
                    class:is-active={isActive}
                    role="button"
                    tabindex="0"
                    onmouseenter={() => (activeItemId = item.id)}
                    onmouseleave={() => {
                      if (activeItemId === item.id) activeItemId = null;
                    }}
                    onclick={() => {
                      activeItemId = item.id;
                      outputTab = "blocks";
                    }}
                    onkeydown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        activeItemId = item.id;
                        outputTab = "blocks";
                      }
                    }}
                  >
                    <title>{item.text} ({Math.round(item.confidence * 100)}%)</title>
                  </rect>
                {/each}
              </svg>
            {/if}
          </div>
        </div>

        <div class="recognize-bar">
          <button type="button" class="btn btn-primary recognize-btn" disabled={running} onclick={runOcr}>
            <Icon name="scan-text" size={16} />
            <span>
              {#if running}
                {t("ocr.recognizingBtn")}
              {:else if result}
                {t("ocr.reRecognizeBtn")}
              {:else}
                {t("ocr.recognizeBtn")}
              {/if}
            </span>
          </button>
          <button type="button" class="btn btn-sm" disabled={running} onclick={handlePasteButton}>
            <Icon name="copy" size={14} />
            <span>{t("ocr.pasteImage")}</span>
          </button>
        </div>
      {/if}
    </div>

    <!-- Right: Recognition Results -->
    <div class="panel ocr-pane">
      <div class="pane-header">
        <div class="tab-pills" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={outputTab === "text"}
            class="tab-pill"
            class:active={outputTab === "text"}
            onclick={() => (outputTab = "text")}
          >
            <Icon name="file-text" size={14} />
            <span>{t("ocr.tabText")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={outputTab === "blocks"}
            class="tab-pill"
            class:active={outputTab === "blocks"}
            onclick={() => (outputTab = "blocks")}
          >
            <Icon name="layers" size={14} />
            <span>
              {t("ocr.tabBlocks")}
              {#if result}
                ({result.items.length})
              {/if}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={outputTab === "json"}
            class="tab-pill"
            class:active={outputTab === "json"}
            onclick={() => (outputTab = "json")}
          >
            <Icon name="braces" size={14} />
            <span>JSON</span>
          </button>
        </div>

        <div class="pane-actions">
          {#if outputTab === "json"}
            <CopyButton text={formattedJson} disabled={!result} />
            <button type="button" class="btn btn-sm" disabled={!result} onclick={exportJson}>
              <Icon name="download" size={14} />
              <span>.json</span>
            </button>
          {:else}
            <CopyButton text={editableText} disabled={!editableText} />
            <button type="button" class="btn btn-sm" disabled={!editableText} onclick={exportTxt}>
              <Icon name="download" size={14} />
              <span>.txt</span>
            </button>
          {/if}
        </div>
      </div>

      {#if result}
        <div class="result-stats">
          <span>{result.items.length} {t("ocr.blocksCount")}</span>
          <span>·</span>
          <span>{editableText.length} {t("ocr.charsCount")}</span>
          <span>·</span>
          <span>{t("ocr.avgConfidence")}: {Math.round(result.confidence * 100)}%</span>
          <span>·</span>
          <span>{result.durationMs} ms</span>
        </div>
      {/if}

      {#if !result}
        <div class="empty-result">
          <Icon name="file-text" size={28} />
          <p>{sourceImg ? t("ocr.readyHint") : t("ocr.emptyHint")}</p>
        </div>
      {:else if result.items.length === 0}
        <div class="empty-result">
          <Icon name="search" size={28} />
          <p>{t("ocr.noTextFound")}</p>
        </div>
      {:else if outputTab === "text"}
        <textarea
          class="textarea ocr-textarea"
          bind:value={editableText}
          spellcheck="false"
          aria-label={t("ocr.tabText")}
        ></textarea>
      {:else if outputTab === "blocks"}
        <div class="blocks-list">
          {#each result.items as item (item.id)}
            <div
              class="block-row"
              class:is-active={activeItemId === item.id}
              role="button"
              tabindex="0"
              onmouseenter={() => (activeItemId = item.id)}
              onmouseleave={() => {
                if (activeItemId === item.id) activeItemId = null;
              }}
              onclick={() => (activeItemId = item.id)}
              onkeydown={(e) => {
                if (e.key === "Enter" || e.key === " ") activeItemId = item.id;
              }}
            >
              <span class="block-idx">#{item.id + 1}</span>
              <span class="block-text">{item.text}</span>
              <span class="conf-badge {confidenceClass(item.confidence)}">
                {Math.round(item.confidence * 100)}%
              </span>
              <button
                type="button"
                class="btn btn-sm btn-ghost block-copy"
                title={t("common.copy")}
                onclick={(e) => {
                  e.stopPropagation();
                  copyBlock(item.id, item.text);
                }}
              >
                <Icon name={copiedItemId === item.id ? "check" : "copy"} size={13} />
              </button>
            </div>
          {/each}
        </div>
      {:else}
        <pre class="json-pre">{formattedJson}</pre>
      {/if}
    </div>
  </div>
</div>

<style>
  .ocr-tool {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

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

  .ocr-topbar {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .ocr-topbar-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .lang-picker-group {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1 1 280px;
    min-width: 0;
  }

  .lang-select-wrap {
    flex: 1;
    min-width: 200px;
    max-width: 420px;
  }

  .lang-select-wrap .select {
    width: 100%;
  }

  .lang-status-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .lang-meta-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .lang-engine-tag {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
  }

  .badge-success {
    background: var(--success-soft);
    color: var(--success);
  }

  .badge-muted {
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .active-toggle {
    background: var(--primary-soft) !important;
    color: var(--primary) !important;
  }

  .ocr-progress-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .ocr-progress-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
  }

  .ocr-progress-label {
    font-weight: 500;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ocr-progress-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .mono-stat {
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text-secondary);
  }

  .progress-track {
    height: 6px;
    border-radius: 999px;
    background: var(--border);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
    transition: width 0.15s ease;
  }

  .progress-fill.indeterminate {
    width: 35%;
    animation: ocr-indeterminate 1.2s ease-in-out infinite;
  }

  @keyframes ocr-indeterminate {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(380%);
    }
  }

  .cache-manager {
    border-top: 1px solid var(--border);
    padding-top: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .cache-manager-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .cache-summary-text {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 8px;
    font-size: 13px;
  }

  .cache-summary-text .muted {
    font-size: 12px;
    color: var(--text-muted);
  }

  .btn-danger-ghost {
    color: var(--danger);
    background: transparent;
    border-color: transparent;
  }

  .btn-danger-ghost:hover:not(:disabled) {
    background: var(--danger-soft);
  }

  .cache-lang-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
    gap: 8px;
  }

  .cache-lang-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
  }

  .cache-lang-card.is-selected {
    border-color: var(--primary);
  }

  .cache-lang-info {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .cache-lang-title {
    font-size: 12.5px;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cache-lang-sub {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .text-success {
    color: var(--success);
    font-weight: 500;
  }

  .mini-pill {
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .ocr-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 14px;
    border-radius: var(--radius-md);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 13px;
  }

  .ocr-workspace {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
    align-items: stretch;
  }

  @media (max-width: 960px) {
    .ocr-workspace {
      grid-template-columns: 1fr;
    }
  }

  .ocr-pane {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-height: 460px;
  }

  .pane-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .pane-title-group {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .dim-pill {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .pane-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .drop-zone {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 36px 20px;
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg);
    text-align: center;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
  }

  .drop-zone:hover,
  .drop-zone.drag-over {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .drop-icon {
    width: 60px;
    height: 60px;
    border-radius: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--primary-soft);
    color: var(--primary);
  }

  .drop-title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--text);
  }

  .drop-sub {
    margin: 0;
    font-size: 12.5px;
    color: var(--text-muted);
    max-width: 340px;
  }

  .drop-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 6px;
  }

  .preview-stage {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 10px;
    overflow: hidden;
    min-height: 320px;
    max-height: 540px;
  }

  .preview-stage.drag-over {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .preview-canvas-wrap {
    position: relative;
    display: inline-flex;
    max-width: 100%;
    max-height: 516px;
    line-height: 0;
  }

  .preview-img {
    display: block;
    max-width: 100%;
    max-height: 516px;
    width: auto;
    height: auto;
    object-fit: contain;
    border-radius: 4px;
  }

  .overlay-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .ocr-box {
    fill: rgba(37, 99, 235, 0.14);
    stroke: #2563eb;
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
    cursor: pointer;
    transition: fill 0.12s, stroke 0.12s;
  }

  .ocr-box:hover,
  .ocr-box.is-active {
    fill: rgba(234, 88, 12, 0.25);
    stroke: #ea580c;
    stroke-width: 3;
  }

  .recognize-bar {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .recognize-btn {
    flex: 1;
    justify-content: center;
  }

  .tab-pills {
    display: inline-flex;
    gap: 4px;
    padding: 3px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
  }

  .tab-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: 12.5px;
    font-weight: 500;
    transition: background 0.12s, color 0.12s;
  }

  .tab-pill.active {
    background: var(--bg-elevated);
    color: var(--text);
    box-shadow: var(--shadow-sm);
  }

  .result-stats {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .empty-result {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-muted);
    text-align: center;
    padding: 32px 16px;
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
  }

  .empty-result p {
    margin: 0;
    font-size: 13px;
    max-width: 300px;
  }

  .ocr-textarea {
    flex: 1;
    min-height: 360px;
    resize: vertical;
    line-height: 1.65;
    font-family: var(--font-sans);
    font-size: 14px;
  }

  .blocks-list {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 460px;
    overflow-y: auto;
    padding-right: 4px;
  }

  .block-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
    cursor: pointer;
    transition: border-color 0.12s, background 0.12s;
  }

  .block-row:hover,
  .block-row.is-active {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .block-idx {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--text-muted);
    min-width: 26px;
  }

  .block-text {
    flex: 1;
    min-width: 0;
    word-break: break-word;
    font-size: 13.5px;
  }

  .conf-badge {
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 600;
    padding: 2px 6px;
    border-radius: 999px;
    flex-shrink: 0;
  }

  .conf-high {
    background: var(--success-soft);
    color: var(--success);
  }

  .conf-mid {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .conf-low {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .block-copy {
    flex-shrink: 0;
  }

  .json-pre {
    flex: 1;
    margin: 0;
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.5;
    overflow: auto;
    max-height: 460px;
    white-space: pre-wrap;
    word-break: break-word;
  }
</style>
