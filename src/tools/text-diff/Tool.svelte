<script lang="ts">
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import type { DataFormat, InputFormatOption } from "../../lib/formats";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { copyToClipboard, formatBytes } from "../../lib/utils/clipboard";
  import { buildSideBySideRows, computeLineDiff, generateUnifiedPatch } from "./diff-engine";
  import {
    computeStructuralDiff,
    formatInlineValue,
    isStructuredFileName,
  } from "./structural-diff";
  import StructuralTreeNode from "./StructuralTreeNode.svelte";

  const SAMPLE_TEXT_A = `name: pwautil
version: 0.1.0
framework: svelte
offline: false
theme: light
features:
  - diff
  - hash`;

  const SAMPLE_TEXT_B = `name: pwautil
version: 1.0.0
framework: svelte 5
offline: true
pwa: enabled
theme: system
features:
  - diff
  - structural-diff
  - patch-export`;

  const SAMPLE_STRUCT_A = JSON.stringify(
    {
      name: "pwautil",
      version: "0.1.0",
      server: {
        host: "localhost",
        port: 5173,
        tls: false,
      },
      features: ["text-diff", "hash", "base64"],
      deprecated: true,
    },
    null,
    2,
  );

  const SAMPLE_STRUCT_B = `name: pwautil
version: "1.0.0"
features:
  - text-diff
  - structural-diff
  - base64
server:
  port: 8443
  host: "0.0.0.0"
  tls: true
  http2: true
pwa:
  offline: true`;

  const STRUCTURAL_FORMATS: { id: InputFormatOption; label: string }[] = [
    { id: "auto", label: "Auto" },
    { id: "json", label: "JSON" },
    { id: "yaml", label: "YAML" },
    { id: "toml", label: "TOML" },
    { id: "xml", label: "XML" },
    { id: "csv", label: "CSV" },
  ];

  interface FileMeta {
    name: string;
    size: number;
    isBinary: boolean;
  }

  const params = createToolParams({
    left: "",
    right: "",
    mode: "text",
    ignoreWhitespace: false,
    ignoreCase: false,
    format: "auto",
    ignoreArrayOrder: false,
  });

  let safeMode = $derived<"text" | "structural">(
    params.state.mode === "structural" ? "structural" : "text",
  );

  let safeFormat = $derived<InputFormatOption>(
    STRUCTURAL_FORMATS.some((f) => f.id === params.state.format)
      ? (params.state.format as InputFormatOption)
      : "auto",
  );

  // View modes
  let textView = $derived.by(() => textViewState);
  let textViewState = $state<"unified" | "split" | "patch">("unified");
  let structViewState = $state<"tree" | "changes" | "json-patch" | "unified-patch">("tree");
  let contextLines = $state<number>(3);
  let onlyChanges = $state<boolean>(false);
  let inputsCollapsed = $state<boolean>(false);
  let expandSignal = $state<{ mode: "auto" | "expand" | "collapse"; tick: number }>({
    mode: "auto",
    tick: 0,
  });

  // File metadata & upload refs
  let srcMeta = $state<FileMeta | null>(null);
  let dstMeta = $state<FileMeta | null>(null);
  let multiFileInputEl = $state<HTMLInputElement | null>(null);
  let srcFileInputEl = $state<HTMLInputElement | null>(null);
  let dstFileInputEl = $state<HTMLInputElement | null>(null);

  let dragTarget = $state<"none" | "both" | "src" | "dst">("none");
  let notice = $state<string>("");
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let suggestStructural = $state<boolean>(false);

  function showNotice(msg: string) {
    notice = msg;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = "";
    }, 3000);
  }

  function isLikelyBinary(bytes: Uint8Array): boolean {
    const len = Math.min(bytes.length, 8192);
    for (let i = 0; i < len; i++) {
      if (bytes[i] === 0) return true;
    }
    return false;
  }

  async function readFileEntry(file: File): Promise<{ text: string; meta: FileMeta }> {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const isBinary = isLikelyBinary(bytes);
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    return {
      text,
      meta: {
        name: file.name,
        size: file.size,
        isBinary,
      },
    };
  }

  async function loadSingleFile(file: File, side: "src" | "dst") {
    const { text, meta } = await readFileEntry(file);
    if (side === "src") {
      params.state.left = text;
      srcMeta = meta;
    } else {
      params.state.right = text;
      dstMeta = meta;
    }
    checkStructuredSuggestion();
  }

  async function loadFileList(fileList: FileList | File[], preferredSide?: "src" | "dst") {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    if (files.length >= 2) {
      const [f1, f2] = files;
      const [r1, r2] = await Promise.all([readFileEntry(f1), readFileEntry(f2)]);
      params.state.left = r1.text;
      srcMeta = r1.meta;
      params.state.right = r2.text;
      dstMeta = r2.meta;
      if (files.length > 2) {
        showNotice(t("diff.moreThanTwoFiles", { count: files.length }));
      } else {
        showNotice(t("diff.loadedTwoFiles", { src: f1.name, dst: f2.name }));
      }
      checkStructuredSuggestion();
      return;
    }

    const targetSide =
      preferredSide ?? (!params.state.left ? "src" : !params.state.right ? "dst" : "src");
    await loadSingleFile(files[0], targetSide);
    showNotice(
      t("diff.loadedOneFile", {
        side: targetSide === "src" ? "Src" : "Dst",
        name: files[0].name,
      }),
    );
  }

  function checkStructuredSuggestion() {
    if (safeMode === "text") {
      const srcStruct = isStructuredFileName(srcMeta?.name);
      const dstStruct = isStructuredFileName(dstMeta?.name);
      suggestStructural = srcStruct || dstStruct;
    } else {
      suggestStructural = false;
    }
  }

  function swapSides() {
    const tmpText = params.state.left;
    params.state.left = params.state.right;
    params.state.right = tmpText;
    const tmpMeta = srcMeta;
    srcMeta = dstMeta;
    dstMeta = tmpMeta;
  }

  function clearAll() {
    params.state.left = "";
    params.state.right = "";
    srcMeta = null;
    dstMeta = null;
    suggestStructural = false;
    notice = "";
  }

  function loadSample() {
    if (safeMode === "structural") {
      params.state.left = SAMPLE_STRUCT_A;
      params.state.right = SAMPLE_STRUCT_B;
      srcMeta = { name: "config.old.json", size: SAMPLE_STRUCT_A.length, isBinary: false };
      dstMeta = { name: "config.new.yaml", size: SAMPLE_STRUCT_B.length, isBinary: false };
    } else {
      params.state.left = SAMPLE_TEXT_A;
      params.state.right = SAMPLE_TEXT_B;
      srcMeta = { name: "config.old.yaml", size: SAMPLE_TEXT_A.length, isBinary: false };
      dstMeta = { name: "config.new.yaml", size: SAMPLE_TEXT_B.length, isBinary: false };
    }
    suggestStructural = false;
  }

  function downloadFile(content: string, fileName: string, mime = "text/plain;charset=utf-8") {
    if (!content) return;
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function getPatchBaseName(): string {
    const s = srcMeta?.name?.replace(/\.[^.]+$/, "");
    const d = dstMeta?.name?.replace(/\.[^.]+$/, "");
    if (s && d && s !== d) return `${s}_vs_${d}`;
    if (d) return d;
    if (s) return s;
    return "changes";
  }

  // Computed line diff & unified patch
  let lineDiff = $derived.by(() =>
    computeLineDiff(params.state.left, params.state.right, {
      ignoreWhitespace: params.state.ignoreWhitespace,
      ignoreCase: params.state.ignoreCase,
    }),
  );

  let sideBySideRows = $derived.by(() =>
    textViewState === "split" ? buildSideBySideRows(lineDiff.lines) : [],
  );

  let textUnifiedPatch = $derived.by(() =>
    generateUnifiedPatch(params.state.left, params.state.right, {
      oldFileName: srcMeta?.name || "original.txt",
      newFileName: dstMeta?.name || "modified.txt",
      contextLines,
      ignoreWhitespace: params.state.ignoreWhitespace,
      ignoreCase: params.state.ignoreCase,
    }),
  );

  // Computed structural diff
  let structDiff = $derived.by(() => {
    if (safeMode !== "structural") return null;
    return computeStructuralDiff(params.state.left, params.state.right, {
      format: safeFormat,
      srcFileName: srcMeta?.name,
      dstFileName: dstMeta?.name,
      ignoreArrayOrder: params.state.ignoreArrayOrder,
      contextLines,
    });
  });

  let structJsonPatchText = $derived.by(() => {
    if (!structDiff || !structDiff.ok || structDiff.jsonPatch.length === 0) return "";
    return JSON.stringify(structDiff.jsonPatch, null, 2) + "\n";
  });

  let srcLineCount = $derived(params.state.left ? params.state.left.split(/\r?\n/).length : 0);
  let dstLineCount = $derived(params.state.right ? params.state.right.split(/\r?\n/).length : 0);

  let hasInput = $derived(Boolean(params.state.left || params.state.right));

  let activePatchText = $derived.by(() => {
    if (safeMode === "text") return textUnifiedPatch;
    if (!structDiff || !structDiff.ok) return "";
    return structViewState === "json-patch" ? structJsonPatchText : structDiff.unifiedPatch;
  });

  function formatLabel(fmt: DataFormat | null): string {
    return fmt ? fmt.toUpperCase() : "-";
  }

  async function handleCopyPath(path: string) {
    const ok = await copyToClipboard(path);
    if (ok) showNotice(t("diff.pathCopied", { path }));
  }

  function handleContainerDrop(e: DragEvent) {
    e.preventDefault();
    dragTarget = "none";
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      void loadFileList(files);
    }
  }

  function handlePaneDrop(e: DragEvent, side: "src" | "dst") {
    e.preventDefault();
    e.stopPropagation();
    dragTarget = "none";
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    if (files.length >= 2) {
      void loadFileList(files);
    } else {
      void loadFileList(files, side);
    }
  }

  $effect(() => {
    params.syncToUrl();
    if (params.state.left || params.state.right) {
      const summary =
        safeMode === "structural" && structDiff?.ok
          ? `Structural Diff (+${structDiff.stats.added} / -${structDiff.stats.removed} / ~${structDiff.stats.modified})`
          : `Diff (+${lineDiff.added} / -${lineDiff.removed})`;
      historyStore.recordDebounced("text-diff", {
        summary,
        inputPreview: srcMeta?.name || params.state.left.slice(0, 120),
        outputPreview: dstMeta?.name || params.state.right.slice(0, 120),
        params: {
          ...params.state,
          left: params.state.left.slice(0, 4000),
          right: params.state.right.slice(0, 4000),
        },
      });
    }
  });
</script>

<!-- Hidden file inputs -->
<input
  bind:this={multiFileInputEl}
  type="file"
  multiple
  class="sr-only"
  onchange={(e) => {
    const input = e.currentTarget;
    if (input.files) void loadFileList(input.files);
    input.value = "";
  }}
/>
<input
  bind:this={srcFileInputEl}
  type="file"
  class="sr-only"
  onchange={(e) => {
    const input = e.currentTarget;
    if (input.files && input.files[0]) void loadFileList(input.files, "src");
    input.value = "";
  }}
/>
<input
  bind:this={dstFileInputEl}
  type="file"
  class="sr-only"
  onchange={(e) => {
    const input = e.currentTarget;
    if (input.files && input.files[0]) void loadFileList(input.files, "dst");
    input.value = "";
  }}
/>

<div class="panel">
  <!-- Primary Toolbar -->
  <div class="toolbar">
    <div class="segmented" role="tablist" aria-label={t("diff.mode")}>
      <button
        type="button"
        role="tab"
        aria-selected={safeMode === "text"}
        class:active={safeMode === "text"}
        onclick={() => {
          params.state.mode = "text";
          checkStructuredSuggestion();
        }}
      >
        {t("diff.modeText")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={safeMode === "structural"}
        class:active={safeMode === "structural"}
        onclick={() => {
          params.state.mode = "structural";
          suggestStructural = false;
        }}
      >
        {t("diff.modeStructural")}
      </button>
    </div>

    <button
      type="button"
      class="btn btn-sm btn-primary"
      onclick={() => multiFileInputEl?.click()}
      title={t("diff.selectTwoFilesHint")}
    >
      <Icon name="folder-open" size={14} />
      <span>{t("diff.selectTwoFiles")}</span>
    </button>

    <button
      type="button"
      class="btn btn-sm"
      onclick={swapSides}
      disabled={!hasInput}
      title={t("diff.swap")}
    >
      <Icon name="arrow-left-right" size={14} />
      <span>{t("diff.swap")}</span>
    </button>

    <div class="toolbar-spacer"></div>

    {#if hasInput}
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        onclick={() => (inputsCollapsed = !inputsCollapsed)}
      >
        <Icon name={inputsCollapsed ? "chevron-down" : "chevron-right"} size={14} />
        <span>{inputsCollapsed ? t("diff.expandInputs") : t("diff.collapseInputs")}</span>
      </button>
    {/if}

    <button type="button" class="btn btn-sm" onclick={loadSample}>
      {t("common.sample")}
    </button>
    <button type="button" class="btn btn-sm" onclick={clearAll}>
      {t("common.clear")}
    </button>
  </div>

  <!-- Notices & Structured Suggestion -->
  {#if suggestStructural && safeMode === "text"}
    <div class="info-banner">
      <Icon name="sparkles" size={14} />
      <span>{t("diff.structuredDetectedHint")}</span>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => {
          params.state.mode = "structural";
          suggestStructural = false;
        }}
      >
        {t("diff.switchToStructural")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        onclick={() => (suggestStructural = false)}
        aria-label="Dismiss"
      >
        <Icon name="x" size={13} />
      </button>
    </div>
  {/if}

  {#if notice}
    <div class="notice-bar">
      <Icon name="info" size={14} />
      <span>{notice}</span>
    </div>
  {/if}

  {#if srcMeta?.isBinary || dstMeta?.isBinary}
    <div class="alert alert-error">
      {t("diff.binaryWarning")}
    </div>
  {/if}

  <!-- Dual Input Area (supports dropping 2 files at once or 1 file per pane) -->
  {#if !inputsCollapsed}
    <div
      class="split-grid drop-container"
      class:drag-both={dragTarget === "both"}
      role="region"
      aria-label={t("diff.dropZoneHint")}
      ondragover={(e) => {
        e.preventDefault();
        if (dragTarget === "none") dragTarget = "both";
      }}
      ondragleave={(e) => {
        if (e.currentTarget === e.target) dragTarget = "none";
      }}
      ondrop={handleContainerDrop}
    >
      <!-- Src Pane -->
      <div
        class="field-group pane-box"
        class:drag-over={dragTarget === "src"}
        role="region"
        aria-label={t("diff.original")}
        ondragover={(e) => {
          e.preventDefault();
          e.stopPropagation();
          dragTarget = "src";
        }}
        ondragleave={() => {
          if (dragTarget === "src") dragTarget = "none";
        }}
        ondrop={(e) => handlePaneDrop(e, "src")}
      >
        <div class="field-header">
          <div class="pane-title">
            <span class="field-label">{t("diff.original")}</span>
            {#if srcMeta}
              <span class="file-chip" title={srcMeta.name}>
                <Icon name="file-text" size={12} />
                <span class="file-chip-name">{srcMeta.name}</span>
                <span class="file-chip-size">{formatBytes(srcMeta.size)}</span>
              </span>
            {/if}
          </div>
          <div class="pane-actions">
            {#if srcLineCount > 0}
              <span class="line-count">{srcLineCount}L</span>
            {/if}
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              onclick={() => srcFileInputEl?.click()}
            >
              <Icon name="upload" size={13} />
              <span>{t("diff.chooseFile")}</span>
            </button>
          </div>
        </div>
        <textarea
          class="textarea mono diff-textarea"
          rows="8"
          placeholder={t("diff.srcPlaceholder")}
          bind:value={params.state.left}
        ></textarea>
      </div>

      <!-- Dst Pane -->
      <div
        class="field-group pane-box"
        class:drag-over={dragTarget === "dst"}
        role="region"
        aria-label={t("diff.modified")}
        ondragover={(e) => {
          e.preventDefault();
          e.stopPropagation();
          dragTarget = "dst";
        }}
        ondragleave={() => {
          if (dragTarget === "dst") dragTarget = "none";
        }}
        ondrop={(e) => handlePaneDrop(e, "dst")}
      >
        <div class="field-header">
          <div class="pane-title">
            <span class="field-label">{t("diff.modified")}</span>
            {#if dstMeta}
              <span class="file-chip" title={dstMeta.name}>
                <Icon name="file-text" size={12} />
                <span class="file-chip-name">{dstMeta.name}</span>
                <span class="file-chip-size">{formatBytes(dstMeta.size)}</span>
              </span>
            {/if}
          </div>
          <div class="pane-actions">
            {#if dstLineCount > 0}
              <span class="line-count">{dstLineCount}L</span>
            {/if}
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              onclick={() => dstFileInputEl?.click()}
            >
              <Icon name="upload" size={13} />
              <span>{t("diff.chooseFile")}</span>
            </button>
          </div>
        </div>
        <textarea
          class="textarea mono diff-textarea"
          rows="8"
          placeholder={t("diff.dstPlaceholder")}
          bind:value={params.state.right}
        ></textarea>
      </div>
    </div>
  {:else}
    <div class="collapsed-summary">
      <span class="file-chip">
        <strong>Src:</strong>
        {srcMeta?.name || t("diff.pastedText")} ({srcLineCount}L)
      </span>
      <Icon name="arrow-right" size={14} />
      <span class="file-chip">
        <strong>Dst:</strong>
        {dstMeta?.name || t("diff.pastedText")} ({dstLineCount}L)
      </span>
    </div>
  {/if}

  <!-- Options & Export Toolbar -->
  {#if safeMode === "text"}
    <div class="sub-toolbar">
      <div class="segmented" role="tablist">
        <button
          type="button"
          class:active={textViewState === "unified"}
          onclick={() => (textViewState = "unified")}
        >
          {t("diff.viewUnified")}
        </button>
        <button
          type="button"
          class:active={textViewState === "split"}
          onclick={() => (textViewState = "split")}
        >
          {t("diff.viewSplit")}
        </button>
        <button
          type="button"
          class:active={textViewState === "patch"}
          onclick={() => (textViewState = "patch")}
        >
          {t("diff.viewPatch")}
        </button>
      </div>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.ignoreWhitespace} />
        <span>{t("diff.ignoreWhitespace")}</span>
      </label>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.ignoreCase} />
        <span>{t("diff.ignoreCase")}</span>
      </label>

      {#if textViewState !== "patch"}
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={onlyChanges} />
          <span>{t("diff.onlyChanges")}</span>
        </label>
      {:else}
        <label class="inline-select">
          <span>{t("diff.contextLines")}</span>
          <select class="select select-xs" bind:value={contextLines}>
            <option value={0}>0</option>
            <option value={3}>3</option>
            <option value={5}>5</option>
            <option value={10}>10</option>
          </select>
        </label>
      {/if}

      <div class="toolbar-spacer"></div>

      <CopyButton
        text={textUnifiedPatch}
        disabled={!textUnifiedPatch}
        label={t("diff.copyPatch")}
      />
      <button
        type="button"
        class="btn btn-sm"
        disabled={!textUnifiedPatch}
        onclick={() => downloadFile(textUnifiedPatch, `${getPatchBaseName()}.patch`)}
      >
        <Icon name="download" size={14} />
        <span>{t("diff.downloadPatch")}</span>
      </button>
    </div>
  {:else}
    <div class="sub-toolbar">
      <label class="inline-select">
        <span>{t("diff.format")}</span>
        <select class="select select-xs" bind:value={params.state.format}>
          {#each STRUCTURAL_FORMATS as fmt}
            <option value={fmt.id}>
              {fmt.id === "auto" ? t("diff.formatAuto") : fmt.label}
            </option>
          {/each}
        </select>
      </label>

      <div class="segmented" role="tablist">
        <button
          type="button"
          class:active={structViewState === "tree"}
          onclick={() => (structViewState = "tree")}
        >
          {t("diff.viewTree")}
        </button>
        <button
          type="button"
          class:active={structViewState === "changes"}
          onclick={() => (structViewState = "changes")}
        >
          {t("diff.viewChanges")}
        </button>
        <button
          type="button"
          class:active={structViewState === "json-patch"}
          onclick={() => (structViewState = "json-patch")}
        >
          JSON Patch
        </button>
        <button
          type="button"
          class:active={structViewState === "unified-patch"}
          onclick={() => (structViewState = "unified-patch")}
        >
          Unified Patch
        </button>
      </div>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={onlyChanges} />
        <span>{t("diff.onlyChanges")}</span>
      </label>

      <label class="checkbox-label">
        <input type="checkbox" bind:checked={params.state.ignoreArrayOrder} />
        <span>{t("diff.ignoreArrayOrder")}</span>
      </label>

      {#if structViewState === "tree"}
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onclick={() => (expandSignal = { mode: "expand", tick: expandSignal.tick + 1 })}
        >
          {t("diff.expandAll")}
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onclick={() => (expandSignal = { mode: "collapse", tick: expandSignal.tick + 1 })}
        >
          {t("diff.collapseAll")}
        </button>
      {/if}

      <div class="toolbar-spacer"></div>

      <CopyButton
        text={activePatchText}
        disabled={!activePatchText}
        label={structViewState === "json-patch" ? t("diff.copyJsonPatch") : t("diff.copyPatch")}
      />
      <button
        type="button"
        class="btn btn-sm"
        disabled={!structDiff?.ok || !structDiff?.unifiedPatch}
        onclick={() =>
          structDiff && downloadFile(structDiff.unifiedPatch, `${getPatchBaseName()}.patch`)}
      >
        <Icon name="download" size={14} />
        <span>{t("diff.downloadPatch")}</span>
      </button>
      {#if structViewState === "json-patch" || structJsonPatchText}
        <button
          type="button"
          class="btn btn-sm"
          disabled={!structJsonPatchText}
          onclick={() =>
            downloadFile(
              structJsonPatchText,
              `${getPatchBaseName()}.patch.json`,
              "application/json;charset=utf-8",
            )}
        >
          <Icon name="file-json" size={14} />
          <span>{t("diff.downloadJsonPatch")}</span>
        </button>
      {/if}
    </div>
  {/if}

  <!-- TEXT DIFF OUTPUT -->
  {#if safeMode === "text" && lineDiff.lines.length > 0}
    <div class="diff-stats">
      <span class="badge badge-success">{t("diff.added", { count: lineDiff.added })}</span>
      <span class="badge badge-danger">{t("diff.removed", { count: lineDiff.removed })}</span>
      <span class="badge">{t("diff.unchanged", { count: lineDiff.unchanged })}</span>
      {#if lineDiff.added === 0 && lineDiff.removed === 0}
        <span class="badge badge-primary">{t("diff.identical")}</span>
      {/if}
    </div>

    {#if textView === "unified"}
      <div class="diff-view mono">
        {#each lineDiff.lines as line}
          {#if !onlyChanges || line.type !== "same"}
            <div class="diff-line" class:add={line.type === "add"} class:del={line.type === "del"}>
              <span class="ln">{line.oldLine ?? ""}</span>
              <span class="ln">{line.newLine ?? ""}</span>
              <span class="sign">{line.type === "add" ? "+" : line.type === "del" ? "-" : " "}</span>
              <span class="code">
                {#if line.inlineSegments}
                  {#each line.inlineSegments as seg}
                    <span
                      class:inline-add={seg.type === "add"}
                      class:inline-del={seg.type === "del"}
                    >{seg.text}</span>
                  {/each}
                {:else}
                  {line.text}
                {/if}
              </span>
            </div>
          {/if}
        {/each}
      </div>
    {:else if textView === "split"}
      <div class="split-diff-view mono">
        <div class="split-diff-header">
          <span>{srcMeta?.name || t("diff.original")}</span>
          <span>{dstMeta?.name || t("diff.modified")}</span>
        </div>
        {#each sideBySideRows as row}
          {#if !onlyChanges || row.left?.type !== "same" || row.right?.type !== "same"}
            <div class="split-row">
              <div
                class="split-cell"
                class:del={row.left?.type === "del"}
                class:empty={!row.left}
              >
                <span class="ln">{row.left?.lineNumber ?? ""}</span>
                <span class="sign">{row.left?.type === "del" ? "-" : " "}</span>
                <span class="code">
                  {#if row.left?.inlineSegments}
                    {#each row.left.inlineSegments as seg}
                      <span class:inline-del={seg.type === "del"}>{seg.text}</span>
                    {/each}
                  {:else}
                    {row.left?.text ?? ""}
                  {/if}
                </span>
              </div>
              <div
                class="split-cell"
                class:add={row.right?.type === "add"}
                class:empty={!row.right}
              >
                <span class="ln">{row.right?.lineNumber ?? ""}</span>
                <span class="sign">{row.right?.type === "add" ? "+" : " "}</span>
                <span class="code">
                  {#if row.right?.inlineSegments}
                    {#each row.right.inlineSegments as seg}
                      <span class:inline-add={seg.type === "add"}>{seg.text}</span>
                    {/each}
                  {:else}
                    {row.right?.text ?? ""}
                  {/if}
                </span>
              </div>
            </div>
          {/if}
        {/each}
      </div>
    {:else}
      {#if textUnifiedPatch}
        <div class="diff-view mono patch-view">
          {#each textUnifiedPatch.split("\n") as pLine}
            <div
              class="patch-line"
              class:patch-hunk={pLine.startsWith("@@")}
              class:patch-meta={pLine.startsWith("--- ") || pLine.startsWith("+++ ")}
              class:add={pLine.startsWith("+") && !pLine.startsWith("+++ ")}
              class:del={pLine.startsWith("-") && !pLine.startsWith("--- ")}
            >
              {pLine}
            </div>
          {/each}
        </div>
      {:else}
        <div class="empty-diff-msg">{t("diff.noPatchChanges")}</div>
      {/if}
    {/if}
  {/if}

  <!-- STRUCTURAL DIFF OUTPUT -->
  {#if safeMode === "structural" && structDiff && hasInput}
    {#if !structDiff.ok && structDiff.error}
      <div class="alert alert-error">
        <strong>
          {structDiff.error.side === "src" ? t("diff.original") : t("diff.modified")}
          ({structDiff.error.format.toUpperCase()}):
        </strong>
        {structDiff.error.message}
        {#if structDiff.error.line}
          (L{structDiff.error.line}{structDiff.error.column ? `:${structDiff.error.column}` : ""})
        {/if}
      </div>
    {:else if structDiff.root}
      <div class="diff-stats">
        {#if structDiff.srcFormat || structDiff.dstFormat}
          <span class="badge badge-primary">
            {formatLabel(structDiff.srcFormat)} → {formatLabel(structDiff.dstFormat)}
          </span>
        {/if}
        <span class="badge badge-success">
          {t("diff.structAdded", { count: structDiff.stats.added })}
        </span>
        <span class="badge badge-danger">
          {t("diff.structRemoved", { count: structDiff.stats.removed })}
        </span>
        <span class="badge badge-warning">
          {t("diff.structModified", { count: structDiff.stats.modified })}
        </span>
        <span class="badge">
          {t("diff.structUnchanged", { count: structDiff.stats.unchanged })}
        </span>
        {#if structDiff.changes.length === 0}
          <span class="badge badge-primary">{t("diff.structIdentical")}</span>
        {/if}
      </div>

      {#if structViewState === "tree"}
        {#if onlyChanges && structDiff.changes.length === 0}
          <div class="empty-diff-msg">{t("diff.structIdentical")}</div>
        {:else}
          <div class="tree-container">
            <StructuralTreeNode
              node={structDiff.root}
              {onlyChanges}
              {expandSignal}
              onCopyPath={handleCopyPath}
            />
          </div>
        {/if}
      {:else if structViewState === "changes"}
        {#if structDiff.changes.length === 0}
          <div class="empty-diff-msg">{t("diff.structIdentical")}</div>
        {:else}
          <div class="changes-table-wrap">
            <table class="kv-table mono">
              <thead>
                <tr>
                  <th style="width: 78px">{t("diff.colOp")}</th>
                  <th>{t("diff.colPath")}</th>
                  <th>{t("diff.colOld")}</th>
                  <th>{t("diff.colNew")}</th>
                </tr>
              </thead>
              <tbody>
                {#each structDiff.changes as ch}
                  <tr>
                    <td>
                      <span
                        class="badge"
                        class:badge-success={ch.kind === "added"}
                        class:badge-danger={ch.kind === "removed"}
                        class:badge-warning={ch.kind === "modified"}
                      >
                        {ch.kind === "added" ? "ADD" : ch.kind === "removed" ? "DEL" : "MOD"}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        class="path-link"
                        title={ch.pointer}
                        onclick={() => handleCopyPath(ch.path)}
                      >
                        {ch.path}
                      </button>
                    </td>
                    <td class="cell-old">
                      {ch.kind === "added" ? "—" : formatInlineValue(ch.oldValue, 120)}
                    </td>
                    <td class="cell-new">
                      {ch.kind === "removed" ? "—" : formatInlineValue(ch.newValue, 120)}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      {:else if structViewState === "json-patch"}
        {#if structJsonPatchText}
          <pre class="diff-view mono patch-pre">{structJsonPatchText}</pre>
        {:else}
          <div class="empty-diff-msg">{t("diff.noPatchChanges")}</div>
        {/if}
      {:else}
        {#if structDiff.unifiedPatch}
          <div class="diff-view mono patch-view">
            {#each structDiff.unifiedPatch.split("\n") as pLine}
              <div
                class="patch-line"
                class:patch-hunk={pLine.startsWith("@@")}
                class:patch-meta={pLine.startsWith("--- ") || pLine.startsWith("+++ ")}
                class:add={pLine.startsWith("+") && !pLine.startsWith("+++ ")}
                class:del={pLine.startsWith("-") && !pLine.startsWith("--- ")}
              >
                {pLine}
              </div>
            {/each}
          </div>
        {:else}
          <div class="empty-diff-msg">{t("diff.noPatchChanges")}</div>
        {/if}
      {/if}
    {/if}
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

  .info-banner {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 12px;
    margin-bottom: 12px;
    border-radius: var(--radius-sm);
    background: var(--primary-soft);
    color: var(--primary);
    font-size: 13px;
  }

  .notice-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    margin-bottom: 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font-size: 12.5px;
  }

  .drop-container {
    border-radius: var(--radius-sm);
    transition: box-shadow 0.15s;
  }

  .drop-container.drag-both {
    box-shadow: 0 0 0 2px var(--primary);
  }

  .pane-box {
    border-radius: var(--radius-sm);
    transition: box-shadow 0.15s;
  }

  .pane-box.drag-over {
    box-shadow: 0 0 0 2px var(--primary);
  }

  .pane-title {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex-wrap: wrap;
  }

  .pane-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .file-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    font-size: 11.5px;
    color: var(--text-secondary);
    max-width: 240px;
  }

  .file-chip-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
  }

  .file-chip-size {
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .line-count {
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .diff-textarea {
    min-height: 170px;
  }

  .collapsed-summary {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 12px;
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text-muted);
  }

  .sub-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .inline-select {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .select-xs {
    width: auto;
    padding: 4px 8px;
    font-size: 12.5px;
  }

  .diff-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 14px 0 10px;
  }

  .diff-view {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow-x: auto;
    background: var(--bg);
    font-size: 12.5px;
  }

  .diff-line {
    display: grid;
    grid-template-columns: 44px 44px 20px 1fr;
    padding: 2px 8px;
    white-space: pre-wrap;
    word-break: break-all;
  }

  .diff-line.add,
  .patch-line.add {
    background: var(--success-soft);
    color: var(--success);
  }

  .diff-line.del,
  .patch-line.del {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .inline-add {
    background: color-mix(in srgb, var(--success) 28%, transparent);
    border-radius: 2px;
  }

  .inline-del {
    background: color-mix(in srgb, var(--danger) 28%, transparent);
    border-radius: 2px;
  }

  .ln {
    color: var(--text-muted);
    user-select: none;
    text-align: right;
    padding-right: 8px;
    font-size: 11px;
  }

  .sign {
    font-weight: 700;
    user-select: none;
  }

  /* Side-by-side view */
  .split-diff-view {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow-x: auto;
    background: var(--bg);
    font-size: 12.5px;
  }

  .split-diff-header {
    display: grid;
    grid-template-columns: 1fr 1fr;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-muted);
  }

  .split-diff-header span {
    padding: 5px 10px;
  }

  .split-diff-header span:first-child {
    border-right: 1px solid var(--border);
  }

  .split-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 45%, transparent);
  }

  .split-cell {
    display: grid;
    grid-template-columns: 40px 16px 1fr;
    padding: 2px 8px;
    white-space: pre-wrap;
    word-break: break-all;
    min-width: 0;
  }

  .split-cell:first-child {
    border-right: 1px solid var(--border);
  }

  .split-cell.add {
    background: var(--success-soft);
    color: var(--success);
  }

  .split-cell.del {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .split-cell.empty {
    background: color-mix(in srgb, var(--bg-subtle) 55%, transparent);
  }

  /* Patch preview */
  .patch-view {
    padding: 6px 0;
  }

  .patch-line {
    padding: 1px 12px;
    white-space: pre;
    min-height: 18px;
  }

  .patch-meta {
    font-weight: 600;
    color: var(--text);
    background: var(--bg-subtle);
  }

  .patch-hunk {
    color: var(--primary);
    background: var(--primary-soft);
    font-weight: 600;
  }

  .patch-pre {
    margin: 0;
    padding: 12px;
    white-space: pre;
  }

  .tree-container {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    overflow-x: auto;
    padding: 4px 0;
  }

  .changes-table-wrap {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow-x: auto;
    background: var(--bg);
  }

  .path-link {
    border: none;
    background: transparent;
    padding: 0;
    text-align: left;
    color: var(--primary);
    font-family: var(--font-mono);
    font-size: 12.5px;
    word-break: break-all;
  }

  .path-link:hover {
    text-decoration: underline;
  }

  .cell-old {
    color: var(--danger);
  }

  .cell-new {
    color: var(--success);
  }

  .empty-diff-msg {
    padding: 20px;
    text-align: center;
    color: var(--text-muted);
    border: 1px dashed var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
  }

  @media (max-width: 720px) {
    .split-diff-header,
    .split-row {
      grid-template-columns: 1fr;
    }

    .split-cell:first-child,
    .split-diff-header span:first-child {
      border-right: none;
      border-bottom: 1px dashed var(--border);
    }
  }
</style>
