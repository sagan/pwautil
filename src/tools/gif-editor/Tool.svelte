<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import { decodeAnimationFile } from "./decoders";
  import {
    cloneFrame,
    createBlankCanvas,
    createFrameFromCanvas,
    createSampleAnimation,
    generateThumbUrl,
    resizeFrameCanvas,
  } from "./frame-utils";
  import FrameCropModal, {
    type ImportCandidate,
    type InsertPosition,
  } from "./FrameCropModal.svelte";
  import NewProjectModal from "./NewProjectModal.svelte";
  import ExportModal from "./ExportModal.svelte";
  import type { AnimFrame, ExportResult, PreviewBg } from "./types";

  interface HistorySnapshot {
    width: number;
    height: number;
    loopCount: number;
    frames: AnimFrame[];
    selectedIndex: number;
  }

  // Project state
  let projectOpen = $state(false);
  let projectName = $state("animation");
  let sourceFormatLabel = $state("");
  let canvasWidth = $state(480);
  let canvasHeight = $state(320);
  let loopCount = $state(0);
  let frames = $state<AnimFrame[]>([]);
  let selectedIndex = $state(0);

  // Playback state
  let playing = $state(false);
  let playbackSpeed = $state(1);
  let onionSkin = $state(false);
  let previewBg = $state<PreviewBg>("checker");
  let playTimer: ReturnType<typeof setTimeout> | null = null;

  // UI state
  let loading = $state(false);
  let error = $state("");
  let statusMessage = $state("");
  let dragOverStage = $state(false);
  let draggingFrameIdx = $state<number | null>(null);
  let dragOverFrameIdx = $state<number | null>(null);

  // Batch & resize UI
  let batchDelayMs = $state(100);
  let resizeOpen = $state(false);
  let resizeW = $state(480);
  let resizeH = $state(320);
  let resizeMode = $state<"contain" | "cover" | "stretch" | "crop">("contain");

  // Modals
  let showNewModal = $state(false);
  let showExportModal = $state(false);
  let cropModalState = $state<{
    mode: "add" | "edit";
    candidates: ImportCandidate[];
    editIndex?: number;
  } | null>(null);

  // Undo / Redo stacks
  const MAX_HISTORY = 30;
  let undoStack = $state<HistorySnapshot[]>([]);
  let redoStack = $state<HistorySnapshot[]>([]);

  // DOM refs
  let openFileInputEl = $state<HTMLInputElement | null>(null);
  let addFrameInputEl = $state<HTMLInputElement | null>(null);
  let stageCanvasEl = $state<HTMLCanvasElement | null>(null);

  let selectedFrame = $derived(frames[selectedIndex] ?? null);
  let totalDurationMs = $derived(frames.reduce((sum, f) => sum + f.delayMs, 0));

  function stopPlayback() {
    playing = false;
    if (playTimer) {
      clearTimeout(playTimer);
      playTimer = null;
    }
  }

  function scheduleNextTick() {
    if (!playing || frames.length <= 1) {
      stopPlayback();
      return;
    }
    const cur = frames[selectedIndex];
    const delay = Math.max(10, Math.round((cur?.delayMs ?? 100) / playbackSpeed));
    playTimer = setTimeout(() => {
      if (!playing) return;
      selectedIndex = (selectedIndex + 1) % frames.length;
      scheduleNextTick();
    }, delay);
  }

  function togglePlayback() {
    if (frames.length <= 1) return;
    if (playing) {
      stopPlayback();
    } else {
      playing = true;
      scheduleNextTick();
    }
  }

  function setStatus(msg: string) {
    statusMessage = msg;
    setTimeout(() => {
      if (statusMessage === msg) statusMessage = "";
    }, 3000);
  }

  // Render preview canvas whenever selectedIndex, frames, dimensions, or onionSkin changes
  $effect(() => {
    const canvas = stageCanvasEl;
    if (!canvas || !projectOpen) return;
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvasWidth, canvasHeight);

    if (onionSkin && !playing && frames.length > 1) {
      const prevIdx = (selectedIndex - 1 + frames.length) % frames.length;
      const prevFrame = frames[prevIdx];
      if (prevFrame) {
        ctx.save();
        ctx.globalAlpha = 0.28;
        ctx.drawImage(prevFrame.canvas, 0, 0, canvasWidth, canvasHeight);
        ctx.restore();
      }
    }

    const cur = frames[selectedIndex];
    if (cur) {
      ctx.drawImage(cur.canvas, 0, 0, canvasWidth, canvasHeight);
    }
  });

  onDestroy(() => {
    stopPlayback();
  });

  // ============================================================================
  // Undo / Redo
  // ============================================================================

  function pushUndo() {
    const snapshot: HistorySnapshot = {
      width: canvasWidth,
      height: canvasHeight,
      loopCount,
      frames: frames.map((f) => ({ ...f })),
      selectedIndex,
    };
    undoStack = [...undoStack.slice(-(MAX_HISTORY - 1)), snapshot];
    redoStack = [];
  }

  function handleUndo() {
    if (undoStack.length === 0) return;
    stopPlayback();
    const current: HistorySnapshot = {
      width: canvasWidth,
      height: canvasHeight,
      loopCount,
      frames: frames.map((f) => ({ ...f })),
      selectedIndex,
    };
    const prev = undoStack[undoStack.length - 1];
    undoStack = undoStack.slice(0, -1);
    redoStack = [...redoStack, current];

    canvasWidth = prev.width;
    canvasHeight = prev.height;
    loopCount = prev.loopCount;
    frames = prev.frames;
    selectedIndex = Math.max(0, Math.min(prev.frames.length - 1, prev.selectedIndex));
  }

  function handleRedo() {
    if (redoStack.length === 0) return;
    stopPlayback();
    const current: HistorySnapshot = {
      width: canvasWidth,
      height: canvasHeight,
      loopCount,
      frames: frames.map((f) => ({ ...f })),
      selectedIndex,
    };
    const next = redoStack[redoStack.length - 1];
    redoStack = redoStack.slice(0, -1);
    undoStack = [...undoStack, current];

    canvasWidth = next.width;
    canvasHeight = next.height;
    loopCount = next.loopCount;
    frames = next.frames;
    selectedIndex = Math.max(0, Math.min(next.frames.length - 1, next.selectedIndex));
  }

  // ============================================================================
  // Open / New / Sample / Add Frames
  // ============================================================================

  async function openImageAsProject(file: File) {
    stopPlayback();
    loading = true;
    error = "";
    try {
      const decoded = await decodeAnimationFile(file);
      canvasWidth = decoded.width;
      canvasHeight = decoded.height;
      resizeW = decoded.width;
      resizeH = decoded.height;
      loopCount = decoded.loopCount;
      frames = decoded.frames.map((f) => createFrameFromCanvas(f.canvas, f.delayMs));
      selectedIndex = 0;
      projectName = file.name.replace(/\.[^.]+$/, "") || "animation";
      sourceFormatLabel = decoded.format.toUpperCase();
      projectOpen = true;
      undoStack = [];
      redoStack = [];
      if (frames.length > 0) {
        batchDelayMs = frames[0].delayMs;
      }
      if (frames.length > 1) {
        playing = true;
        scheduleNextTick();
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  async function openFilesToAdd(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter(
      (f) => f.type.startsWith("image/") || /\.(gif|apng|png|webp|jpe?g|bmp|svg|avif)$/i.test(f.name),
    );
    if (files.length === 0) return;

    // If no project is open yet, open the first file as the project (and queue rest if multiple)
    if (!projectOpen) {
      await openImageAsProject(files[0]);
      if (files.length === 1) return;
      await prepareAddCandidates(files.slice(1));
      return;
    }

    await prepareAddCandidates(files);
  }

  async function prepareAddCandidates(files: File[]) {
    stopPlayback();
    loading = true;
    error = "";
    try {
      const candidates: ImportCandidate[] = [];
      for (const file of files) {
        const decoded = await decodeAnimationFile(file);
        if (decoded.frames.length === 1) {
          candidates.push({
            name: file.name,
            canvas: decoded.frames[0].canvas,
            delayMs: selectedFrame?.delayMs ?? batchDelayMs ?? 100,
          });
        } else {
          decoded.frames.forEach((f, idx) => {
            candidates.push({
              name: `${file.name} #${idx + 1}`,
              canvas: f.canvas,
              delayMs: f.delayMs,
            });
          });
        }
      }
      if (candidates.length > 0) {
        cropModalState = {
          mode: "add",
          candidates,
        };
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  function handleOpenInputChange(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void openImageAsProject(file);
    input.value = "";
  }

  function handleAddInputChange(e: Event) {
    const input = e.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      void openFilesToAdd(input.files);
    }
    input.value = "";
  }

  function handleCreateNewProject(opts: {
    width: number;
    height: number;
    bgColor: string;
    delayMs: number;
    initialFrames: number;
  }) {
    stopPlayback();
    canvasWidth = opts.width;
    canvasHeight = opts.height;
    resizeW = opts.width;
    resizeH = opts.height;
    loopCount = 0;
    batchDelayMs = opts.delayMs;
    projectName = "new-animation";
    sourceFormatLabel = "NEW";
    const created: AnimFrame[] = [];
    for (let i = 0; i < opts.initialFrames; i++) {
      created.push(createFrameFromCanvas(createBlankCanvas(opts.width, opts.height, opts.bgColor), opts.delayMs));
    }
    frames = created;
    selectedIndex = 0;
    undoStack = [];
    redoStack = [];
    projectOpen = true;
    showNewModal = false;
  }

  function handleLoadSample() {
    stopPlayback();
    const sample = createSampleAnimation();
    canvasWidth = sample.width;
    canvasHeight = sample.height;
    resizeW = sample.width;
    resizeH = sample.height;
    loopCount = 0;
    frames = sample.frames;
    selectedIndex = 0;
    batchDelayMs = 90;
    projectName = "pwautil-sample";
    sourceFormatLabel = "SAMPLE";
    undoStack = [];
    redoStack = [];
    projectOpen = true;
    playing = true;
    scheduleNextTick();
  }

  function handleCropModalConfirm(
    results: Array<{ canvas: HTMLCanvasElement; delayMs: number }>,
    insertPos: InsertPosition,
  ) {
    if (!cropModalState || results.length === 0) {
      cropModalState = null;
      return;
    }

    pushUndo();

    if (cropModalState.mode === "edit" && cropModalState.editIndex != null) {
      const idx = cropModalState.editIndex;
      const updated = results[0];
      const nextFrames = [...frames];
      nextFrames[idx] = {
        ...nextFrames[idx],
        canvas: updated.canvas,
        thumbUrl: generateThumbUrl(updated.canvas),
        delayMs: updated.delayMs,
      };
      frames = nextFrames;
      selectedIndex = idx;
    } else {
      const newFrames = results.map((r) => createFrameFromCanvas(r.canvas, r.delayMs));
      const nextFrames = [...frames];
      let targetIdx = nextFrames.length;
      if (insertPos === "after" && frames.length > 0) {
        targetIdx = selectedIndex + 1;
      } else if (insertPos === "before" && frames.length > 0) {
        targetIdx = selectedIndex;
      }
      nextFrames.splice(targetIdx, 0, ...newFrames);
      frames = nextFrames;
      selectedIndex = targetIdx;
    }

    cropModalState = null;
  }

  // ============================================================================
  // Frame Operations
  // ============================================================================

  function openEditSelectedFrame() {
    if (!selectedFrame) return;
    stopPlayback();
    cropModalState = {
      mode: "edit",
      editIndex: selectedIndex,
      candidates: [
        {
          name: `#${selectedIndex + 1}`,
          canvas: selectedFrame.canvas,
          delayMs: selectedFrame.delayMs,
        },
      ],
    };
  }

  function duplicateFrame(index: number) {
    const frame = frames[index];
    if (!frame) return;
    stopPlayback();
    pushUndo();
    const copy = cloneFrame(frame);
    const next = [...frames];
    next.splice(index + 1, 0, copy);
    frames = next;
    selectedIndex = index + 1;
  }

  function deleteFrame(index: number) {
    if (frames.length <= 1) return;
    stopPlayback();
    pushUndo();
    const next = frames.filter((_, i) => i !== index);
    frames = next;
    selectedIndex = Math.max(0, Math.min(next.length - 1, index));
  }

  function moveFrame(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || from >= frames.length || to >= frames.length) return;
    stopPlayback();
    pushUndo();
    const next = [...frames];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    frames = next;
    selectedIndex = to;
  }

  function addBlankFrame() {
    stopPlayback();
    pushUndo();
    const blank = createFrameFromCanvas(
      createBlankCanvas(canvasWidth, canvasHeight, "transparent"),
      selectedFrame?.delayMs ?? batchDelayMs ?? 100,
    );
    const next = [...frames];
    const insertAt = frames.length > 0 ? selectedIndex + 1 : 0;
    next.splice(insertAt, 0, blank);
    frames = next;
    selectedIndex = insertAt;
  }

  function updateSelectedDelay(ms: number) {
    if (!selectedFrame) return;
    const clamped = Math.max(10, Math.min(60000, Math.round(ms || 100)));
    const next = [...frames];
    next[selectedIndex] = { ...next[selectedIndex], delayMs: clamped };
    frames = next;
  }

  function applyBatchDelay(ms: number) {
    if (frames.length === 0) return;
    pushUndo();
    const clamped = Math.max(10, Math.min(60000, Math.round(ms || 100)));
    batchDelayMs = clamped;
    frames = frames.map((f) => ({ ...f, delayMs: clamped }));
    setStatus(t("gifEditor.delayAppliedAll", { ms: clamped }));
  }

  function reverseAllFrames() {
    if (frames.length <= 1) return;
    stopPlayback();
    pushUndo();
    frames = [...frames].reverse();
    selectedIndex = frames.length - 1 - selectedIndex;
  }

  function makePingPong() {
    if (frames.length <= 1) return;
    stopPlayback();
    pushUndo();
    const tail = frames.slice(1, -1).reverse().map((f) => cloneFrame(f));
    if (tail.length === 0) {
      // 2 frames -> add clone of first
      frames = [...frames, cloneFrame(frames[0])];
    } else {
      frames = [...frames, ...tail];
    }
    setStatus(t("gifEditor.pingPongApplied"));
  }

  function applyCanvasResize() {
    const nw = Math.max(16, Math.min(4096, Math.round(resizeW || canvasWidth)));
    const nh = Math.max(16, Math.min(4096, Math.round(resizeH || canvasHeight)));
    if (nw === canvasWidth && nh === canvasHeight) {
      resizeOpen = false;
      return;
    }
    stopPlayback();
    pushUndo();
    frames = frames.map((f) => {
      const resized = resizeFrameCanvas(f.canvas, nw, nh, resizeMode, "transparent");
      return {
        ...f,
        canvas: resized,
        thumbUrl: generateThumbUrl(resized),
      };
    });
    canvasWidth = nw;
    canvasHeight = nh;
    resizeOpen = false;
    setStatus(t("gifEditor.resizedTo", { w: nw, h: nh }));
  }

  function downloadCurrentFramePng() {
    if (!selectedFrame) return;
    selectedFrame.canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${projectName}-frame-${selectedIndex + 1}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, "image/png");
  }

  function handleExported(res: ExportResult) {
    void historyStore.add("gif-editor", {
      summary: `${projectName}.${res.extension} (${res.width}×${res.height}, ${res.frameCount}f)`,
      inputPreview: `${projectName} (${canvasWidth}×${canvasHeight}, ${frames.length} frames)`,
      outputPreview: `${res.format.toUpperCase()} · ${res.width}×${res.height} · ${formatBytes(res.blob.size)} · ${(res.durationMs / 1000).toFixed(2)}s`,
      params: {},
    });
  }

  // ============================================================================
  // Drag & Drop + Paste + Keyboard shortcuts
  // ============================================================================

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    dragOverStage = false;
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void openFilesToAdd(e.dataTransfer.files);
    }
  }

  function handlePaste(e: ClipboardEvent) {
    if (cropModalState || showNewModal || showExportModal) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void openFilesToAdd(pastedFiles);
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (cropModalState || showNewModal || showExportModal) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
      return;
    }
    if (!projectOpen) return;

    if (e.code === "Space") {
      e.preventDefault();
      togglePlayback();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      stopPlayback();
      selectedIndex = (selectedIndex - 1 + frames.length) % frames.length;
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      stopPlayback();
      selectedIndex = (selectedIndex + 1) % frames.length;
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
    }
  }

  // Filmstrip drag-and-drop reorder
  function handleFrameDragStart(e: DragEvent, idx: number) {
    draggingFrameIdx = idx;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(idx));
    }
  }

  function handleFrameDragOver(e: DragEvent, idx: number) {
    if (draggingFrameIdx === null) return;
    e.preventDefault();
    dragOverFrameIdx = idx;
  }

  function handleFrameDrop(e: DragEvent, idx: number) {
    if (draggingFrameIdx === null) return;
    e.preventDefault();
    e.stopPropagation();
    const from = draggingFrameIdx;
    draggingFrameIdx = null;
    dragOverFrameIdx = null;
    if (from !== idx) {
      moveFrame(from, idx);
    }
  }

  function handleFrameDragEnd() {
    draggingFrameIdx = null;
    dragOverFrameIdx = null;
  }
</script>

<svelte:window onpaste={handlePaste} onkeydown={handleKeydown} />

<input
  bind:this={openFileInputEl}
  type="file"
  accept="image/*,.gif,.apng,.png,.webp"
  class="hidden-input"
  onchange={handleOpenInputChange}
/>
<input
  bind:this={addFrameInputEl}
  type="file"
  accept="image/*,.gif,.apng,.png,.webp"
  multiple
  class="hidden-input"
  onchange={handleAddInputChange}
/>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="gif-editor-root"
  class:drag-over={dragOverStage}
  ondragover={(e) => {
    if (draggingFrameIdx === null) {
      e.preventDefault();
      dragOverStage = true;
    }
  }}
  ondragleave={() => (dragOverStage = false)}
  ondrop={handleDrop}
>
  {#if !projectOpen}
    <div class="welcome-panel panel">
      <div class="welcome-icon">
        <Icon name="clapperboard" size={38} />
      </div>
      <h2>{t("gifEditor.welcomeTitle")}</h2>
      <p class="welcome-desc">{t("gifEditor.welcomeDesc")}</p>

      {#if error}
        <div class="error-banner">{error}</div>
      {/if}

      {#if loading}
        <div class="loading-pill">{t("gifEditor.decoding")}</div>
      {:else}
        <div class="welcome-actions">
          <button class="btn btn-primary" onclick={() => openFileInputEl?.click()}>
            <Icon name="upload" size={16} />
            {t("gifEditor.openImage")}
          </button>
          <button class="btn" onclick={() => (showNewModal = true)}>
            <Icon name="file-plus" size={16} />
            {t("gifEditor.newAnimation")}
          </button>
          <button class="btn" onclick={handleLoadSample}>
            <Icon name="sparkles" size={16} />
            {t("gifEditor.loadSample")}
          </button>
        </div>
        <p class="welcome-hint">{t("gifEditor.dropOrPasteHint")}</p>
      {/if}
    </div>
  {:else}
    <!-- Top Toolbar -->
    <div class="toolbar editor-toolbar">
      <button class="btn" onclick={() => openFileInputEl?.click()}>
        <Icon name="folder-open" size={15} />
        {t("gifEditor.open")}
      </button>
      <button class="btn" onclick={() => (showNewModal = true)}>
        <Icon name="file-plus" size={15} />
        {t("gifEditor.new")}
      </button>
      <button class="btn" onclick={() => addFrameInputEl?.click()}>
        <Icon name="plus" size={15} />
        {t("gifEditor.addFrames")}
      </button>

      <div class="toolbar-divider"></div>

      <button class="btn" disabled={undoStack.length === 0} onclick={handleUndo} title={t("gifEditor.undo")}>
        <Icon name="undo" size={15} />
      </button>
      <button class="btn" disabled={redoStack.length === 0} onclick={handleRedo} title={t("gifEditor.redo")}>
        <Icon name="redo" size={15} />
      </button>

      <div class="toolbar-spacer"></div>

      {#if statusMessage}
        <span class="status-chip">{statusMessage}</span>
      {/if}

      <span class="meta-pill mono">
        {canvasWidth}×{canvasHeight} · {frames.length} {t("gifEditor.framesUnit")} · {(totalDurationMs / 1000).toFixed(2)}s
        {#if sourceFormatLabel}
          · {sourceFormatLabel}
        {/if}
      </span>

      <button class="btn btn-primary" onclick={() => { stopPlayback(); showExportModal = true; }}>
        <Icon name="download" size={15} />
        {t("gifEditor.export")}
      </button>
    </div>

    {#if error}
      <div class="error-banner">{error}</div>
    {/if}

    <!-- Main Workspace: Preview + Inspector -->
    <div class="workspace-grid">
      <!-- Preview Stage -->
      <div class="panel stage-panel">
        <div class="stage-header">
          <span class="field-label">
            {t("gifEditor.preview")} — #{selectedIndex + 1} / {frames.length}
            {#if selectedFrame}
              ({selectedFrame.delayMs}ms)
            {/if}
          </span>
          <div class="stage-bg-switcher">
            <button
              class="mini-btn"
              class:active={onionSkin}
              onclick={() => (onionSkin = !onionSkin)}
              title={t("gifEditor.onionSkin")}
            >
              <Icon name="layers" size={14} />
              <span>{t("gifEditor.onionSkin")}</span>
            </button>
            <div class="bg-dots">
              <button
                class="bg-dot checker"
                class:active={previewBg === "checker"}
                onclick={() => (previewBg = "checker")}
                title={t("gifEditor.bgChecker")}
                aria-label={t("gifEditor.bgChecker")}
              ></button>
              <button
                class="bg-dot dark"
                class:active={previewBg === "dark"}
                onclick={() => (previewBg = "dark")}
                title={t("gifEditor.bgDark")}
                aria-label={t("gifEditor.bgDark")}
              ></button>
              <button
                class="bg-dot light"
                class:active={previewBg === "light"}
                onclick={() => (previewBg = "light")}
                title={t("gifEditor.bgLight")}
                aria-label={t("gifEditor.bgLight")}
              ></button>
            </div>
          </div>
        </div>

        <div
          class="stage-viewport"
          class:bg-checker={previewBg === "checker"}
          class:bg-dark={previewBg === "dark"}
          class:bg-light={previewBg === "light"}
        >
          <canvas bind:this={stageCanvasEl} class="stage-canvas"></canvas>
        </div>

        <!-- Playback Controls -->
        <div class="playback-bar">
          <div class="playback-buttons">
            <button
              class="btn btn-sm"
              disabled={frames.length <= 1}
              onclick={() => { stopPlayback(); selectedIndex = 0; }}
              title={t("gifEditor.firstFrame")}
            >
              <Icon name="skip-back" size={14} />
            </button>
            <button
              class="btn btn-sm"
              disabled={frames.length <= 1}
              onclick={() => {
                stopPlayback();
                selectedIndex = (selectedIndex - 1 + frames.length) % frames.length;
              }}
              title={t("gifEditor.prevFrame")}
            >
              <Icon name="chevron-left" size={14} />
            </button>
            <button
              class="btn btn-sm btn-primary"
              disabled={frames.length <= 1}
              onclick={togglePlayback}
              title={playing ? t("gifEditor.pause") : t("gifEditor.play")}
            >
              <Icon name={playing ? "pause" : "play"} size={14} />
              <span>{playing ? t("gifEditor.pause") : t("gifEditor.play")}</span>
            </button>
            <button
              class="btn btn-sm"
              disabled={frames.length <= 1}
              onclick={() => {
                stopPlayback();
                selectedIndex = (selectedIndex + 1) % frames.length;
              }}
              title={t("gifEditor.nextFrame")}
            >
              <Icon name="chevron-right" size={14} />
            </button>
            <button
              class="btn btn-sm"
              disabled={frames.length <= 1}
              onclick={() => { stopPlayback(); selectedIndex = frames.length - 1; }}
              title={t("gifEditor.lastFrame")}
            >
              <Icon name="skip-forward" size={14} />
            </button>
          </div>

          <div class="speed-control">
            <span class="speed-label">{t("gifEditor.speed")}</span>
            <select class="select speed-select mono" bind:value={playbackSpeed}>
              <option value={0.25}>0.25×</option>
              <option value={0.5}>0.5×</option>
              <option value={1}>1×</option>
              <option value={1.5}>1.5×</option>
              <option value={2}>2×</option>
            </select>
          </div>
        </div>
      </div>

      <!-- Right Inspector -->
      <div class="inspector-col">
        <!-- Current Frame Card -->
        <div class="panel inspector-card">
          <div class="field-header">
            <span class="field-label">{t("gifEditor.currentFrame")} (#{selectedIndex + 1})</span>
          </div>

          {#if selectedFrame}
            <div class="inspector-row">
              <label class="delay-field">
                <span>{t("gifEditor.frameDelay")} (ms)</span>
                <input
                  type="number"
                  class="input mono"
                  min="10"
                  max="60000"
                  step="10"
                  value={selectedFrame.delayMs}
                  onchange={(e) => updateSelectedDelay(Number((e.target as HTMLInputElement).value))}
                />
              </label>
            </div>

            <div class="delay-presets">
              {#each [50, 80, 100, 150, 200, 500] as ms}
                <button
                  class="chip-btn mono"
                  class:active={selectedFrame.delayMs === ms}
                  onclick={() => updateSelectedDelay(ms)}
                >
                  {ms}ms
                </button>
              {/each}
            </div>

            <div class="action-grid">
              <button class="btn btn-sm" onclick={openEditSelectedFrame}>
                <Icon name="crop" size={14} />
                {t("gifEditor.cropScaleFrame")}
              </button>
              <button class="btn btn-sm" onclick={() => duplicateFrame(selectedIndex)}>
                <Icon name="copy" size={14} />
                {t("gifEditor.duplicateFrame")}
              </button>
              <button
                class="btn btn-sm"
                disabled={selectedIndex <= 0}
                onclick={() => moveFrame(selectedIndex, selectedIndex - 1)}
              >
                <Icon name="chevron-left" size={14} />
                {t("gifEditor.moveLeft")}
              </button>
              <button
                class="btn btn-sm"
                disabled={selectedIndex >= frames.length - 1}
                onclick={() => moveFrame(selectedIndex, selectedIndex + 1)}
              >
                <Icon name="chevron-right" size={14} />
                {t("gifEditor.moveRight")}
              </button>
              <button class="btn btn-sm" onclick={downloadCurrentFramePng}>
                <Icon name="download" size={14} />
                {t("gifEditor.saveFramePng")}
              </button>
              <button
                class="btn btn-sm btn-danger-outline"
                disabled={frames.length <= 1}
                onclick={() => deleteFrame(selectedIndex)}
              >
                <Icon name="trash" size={14} />
                {t("gifEditor.deleteFrame")}
              </button>
            </div>
          {/if}
        </div>

        <!-- Global / Batch Settings Card -->
        <div class="panel inspector-card">
          <div class="field-header">
            <span class="field-label">{t("gifEditor.animationSettings")}</span>
          </div>

          <div class="batch-delay-row">
            <input
              type="number"
              class="input mono"
              min="10"
              max="60000"
              step="10"
              bind:value={batchDelayMs}
            />
            <button class="btn btn-sm" onclick={() => applyBatchDelay(batchDelayMs)}>
              {t("gifEditor.applyAllDelay")}
            </button>
          </div>

          <div class="fps-presets">
            {#each [5, 10, 12, 15, 24] as fps}
              <button
                class="chip-btn mono"
                onclick={() => applyBatchDelay(Math.round(1000 / fps))}
              >
                {fps} FPS
              </button>
            {/each}
          </div>

          <div class="action-grid">
            <button class="btn btn-sm" onclick={addBlankFrame}>
              <Icon name="plus" size={14} />
              {t("gifEditor.addBlankFrame")}
            </button>
            <button class="btn btn-sm" disabled={frames.length <= 1} onclick={reverseAllFrames}>
              <Icon name="arrow-left-right" size={14} />
              {t("gifEditor.reverseFrames")}
            </button>
            <button class="btn btn-sm" disabled={frames.length <= 1} onclick={makePingPong}>
              <Icon name="repeat" size={14} />
              {t("gifEditor.pingPong")}
            </button>
            <button
              class="btn btn-sm"
              onclick={() => {
                resizeW = canvasWidth;
                resizeH = canvasHeight;
                resizeOpen = !resizeOpen;
              }}
            >
              <Icon name="maximize" size={14} />
              {t("gifEditor.resizeCanvas")}
            </button>
          </div>

          {#if resizeOpen}
            <div class="resize-box">
              <div class="resize-inputs">
                <label class="mini-field">
                  <span>W</span>
                  <input type="number" class="input mono" min="16" max="4096" bind:value={resizeW} />
                </label>
                <label class="mini-field">
                  <span>H</span>
                  <input type="number" class="input mono" min="16" max="4096" bind:value={resizeH} />
                </label>
              </div>
              <select class="select" bind:value={resizeMode}>
                <option value="contain">{t("gifEditor.fitContain")}</option>
                <option value="cover">{t("gifEditor.fitCover")}</option>
                <option value="stretch">{t("gifEditor.fitStretch")}</option>
                <option value="crop">{t("gifEditor.resizeCropCenter")}</option>
              </select>
              <div class="resize-actions">
                <button class="btn btn-sm" onclick={() => (resizeOpen = false)}>{t("common.cancel")}</button>
                <button class="btn btn-sm btn-primary" onclick={applyCanvasResize}>{t("gifEditor.applyResize")}</button>
              </div>
            </div>
          {/if}
        </div>
      </div>
    </div>

    <!-- Bottom Filmstrip Timeline -->
    <div class="panel filmstrip-panel">
      <div class="filmstrip-header">
        <span class="field-label">{t("gifEditor.framesTimeline")} ({frames.length})</span>
        <span class="drag-hint">{t("gifEditor.dragReorderHint")}</span>
      </div>

      <div class="filmstrip-scroll">
        {#each frames as frame, idx (frame.id)}
          <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
          <div
            class="frame-card"
            class:selected={idx === selectedIndex}
            class:dragging={draggingFrameIdx === idx}
            class:drag-target={dragOverFrameIdx === idx && draggingFrameIdx !== idx}
            draggable="true"
            onclick={() => {
              stopPlayback();
              selectedIndex = idx;
            }}
            ondragstart={(e) => handleFrameDragStart(e, idx)}
            ondragover={(e) => handleFrameDragOver(e, idx)}
            ondrop={(e) => handleFrameDrop(e, idx)}
            ondragend={handleFrameDragEnd}
          >
            <div class="frame-thumb-wrap bg-checker">
              <img src={frame.thumbUrl} alt={`Frame ${idx + 1}`} draggable="false" />
              <span class="frame-index-badge mono">#{idx + 1}</span>
              {#if frames.length > 1}
                <button
                  class="frame-del-btn"
                  title={t("gifEditor.deleteFrame")}
                  onclick={(e) => {
                    e.stopPropagation();
                    deleteFrame(idx);
                  }}
                >
                  <Icon name="x" size={12} />
                </button>
              {/if}
            </div>
            <div class="frame-card-footer">
              <span class="mono delay-tag">{frame.delayMs}ms</span>
              <div class="frame-mini-actions">
                <button
                  class="frame-act-btn"
                  disabled={idx === 0}
                  title={t("gifEditor.moveLeft")}
                  onclick={(e) => {
                    e.stopPropagation();
                    moveFrame(idx, idx - 1);
                  }}
                >
                  <Icon name="chevron-left" size={12} />
                </button>
                <button
                  class="frame-act-btn"
                  disabled={idx === frames.length - 1}
                  title={t("gifEditor.moveRight")}
                  onclick={(e) => {
                    e.stopPropagation();
                    moveFrame(idx, idx + 1);
                  }}
                >
                  <Icon name="chevron-right" size={12} />
                </button>
              </div>
            </div>
          </div>
        {/each}

        <button class="add-frame-card" onclick={() => addFrameInputEl?.click()}>
          <Icon name="plus" size={22} />
          <span>{t("gifEditor.addFrameShort")}</span>
        </button>
      </div>
    </div>
  {/if}
</div>

{#if showNewModal}
  <NewProjectModal
    onCreate={handleCreateNewProject}
    onClose={() => (showNewModal = false)}
  />
{/if}

{#if cropModalState}
  <FrameCropModal
    mode={cropModalState.mode}
    candidates={cropModalState.candidates}
    targetWidth={canvasWidth}
    targetHeight={canvasHeight}
    defaultDelayMs={selectedFrame?.delayMs ?? batchDelayMs ?? 100}
    onConfirm={handleCropModalConfirm}
    onClose={() => (cropModalState = null)}
  />
{/if}

{#if showExportModal}
  <ExportModal
    {frames}
    width={canvasWidth}
    height={canvasHeight}
    {loopCount}
    {projectName}
    onExported={handleExported}
    onClose={() => (showExportModal = false)}
  />
{/if}

<style>
  .hidden-input {
    display: none;
  }

  .gif-editor-root {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-height: 0;
  }

  .gif-editor-root.drag-over {
    outline: 2px dashed var(--primary);
    outline-offset: 4px;
    border-radius: var(--radius-lg);
  }

  /* Welcome State */
  .welcome-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 52px 24px;
    gap: 12px;
    border: 2px dashed var(--border-strong);
  }

  .welcome-icon {
    width: 68px;
    height: 68px;
    border-radius: 18px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .welcome-panel h2 {
    margin: 4px 0 0;
    font-size: 19px;
    font-weight: 650;
  }

  .welcome-desc {
    margin: 0;
    max-width: 520px;
    color: var(--text-secondary);
    font-size: 13.5px;
  }

  .welcome-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-top: 8px;
  }

  .welcome-hint {
    margin: 6px 0 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .loading-pill {
    padding: 8px 16px;
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary);
    font-size: 13px;
    font-weight: 500;
  }

  /* Toolbar */
  .editor-toolbar {
    margin-bottom: 0;
  }

  .toolbar-divider {
    width: 1px;
    height: 22px;
    background: var(--border-strong);
    margin: 0 2px;
  }

  .meta-pill {
    font-size: 12px;
    color: var(--text-secondary);
    background: var(--bg-subtle);
    padding: 4px 10px;
    border-radius: 999px;
  }

  .status-chip {
    font-size: 12px;
    color: var(--success);
    background: var(--success-soft);
    padding: 4px 10px;
    border-radius: 999px;
    font-weight: 500;
  }

  .error-banner {
    padding: 10px 14px;
    border-radius: var(--radius-md);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 13px;
  }

  /* Main Grid */
  .workspace-grid {
    display: grid;
    grid-template-columns: 1fr 300px;
    gap: 12px;
    align-items: start;
  }

  @media (max-width: 960px) {
    .workspace-grid {
      grid-template-columns: 1fr;
    }
  }

  .stage-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .stage-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }

  .stage-bg-switcher {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .mini-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12px;
  }

  .mini-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .bg-dots {
    display: inline-flex;
    gap: 5px;
  }

  .bg-dot {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2px solid var(--border-strong);
    padding: 0;
  }

  .bg-dot.active {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  .bg-dot.checker {
    background-image:
      linear-gradient(45deg, #94a3b8 25%, transparent 25%),
      linear-gradient(-45deg, #94a3b8 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #94a3b8 75%),
      linear-gradient(-45deg, transparent 75%, #94a3b8 75%);
    background-size: 8px 8px;
    background-position: 0 0, 0 4px, 4px -4px, -4px 0;
    background-color: #f8fafc;
  }

  .bg-dot.dark {
    background: #0f172a;
  }

  .bg-dot.light {
    background: #ffffff;
  }

  .stage-viewport {
    min-height: 300px;
    max-height: 460px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 12px;
    overflow: hidden;
  }

  .bg-checker {
    background-image:
      linear-gradient(45deg, rgba(128, 128, 128, 0.14) 25%, transparent 25%),
      linear-gradient(-45deg, rgba(128, 128, 128, 0.14) 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, rgba(128, 128, 128, 0.14) 75%),
      linear-gradient(-45deg, transparent 75%, rgba(128, 128, 128, 0.14) 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  }

  .bg-dark {
    background: #0f172a;
  }

  .bg-light {
    background: #ffffff;
  }

  .stage-canvas {
    max-width: 100%;
    max-height: 432px;
    object-fit: contain;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.18);
  }

  .playback-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .playback-buttons {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .speed-control {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .speed-label {
    font-size: 12px;
    color: var(--text-muted);
  }

  .speed-select {
    width: auto;
    padding: 4px 8px;
    font-size: 12.5px;
  }

  /* Inspector */
  .inspector-col {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .inspector-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .delay-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--text-secondary);
    width: 100%;
  }

  .delay-presets,
  .fps-presets {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .chip-btn {
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-secondary);
    padding: 3px 7px;
    border-radius: var(--radius-sm);
    font-size: 11.5px;
  }

  .chip-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .action-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .btn-sm {
    padding: 6px 9px;
    font-size: 12.5px;
  }

  .btn-danger-outline {
    color: var(--danger);
    border-color: var(--border-strong);
  }

  .btn-danger-outline:hover:not(:disabled) {
    background: var(--danger-soft);
    border-color: var(--danger);
  }

  .batch-delay-row {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 6px;
  }

  .resize-box {
    border-top: 1px solid var(--border);
    padding-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .resize-inputs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .mini-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .resize-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  /* Filmstrip Timeline */
  .filmstrip-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .filmstrip-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .drag-hint {
    font-size: 12px;
    color: var(--text-muted);
  }

  .filmstrip-scroll {
    display: flex;
    align-items: stretch;
    gap: 10px;
    overflow-x: auto;
    padding-bottom: 6px;
  }

  .frame-card {
    flex: 0 0 116px;
    border: 2px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg);
    overflow: hidden;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    transition: border-color 0.12s, transform 0.12s, opacity 0.12s;
  }

  .frame-card:hover {
    border-color: var(--border-strong);
  }

  .frame-card.selected {
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .frame-card.dragging {
    opacity: 0.45;
  }

  .frame-card.drag-target {
    border-color: var(--primary);
    transform: translateY(-2px);
  }

  .frame-thumb-wrap {
    position: relative;
    height: 78px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4px;
    overflow: hidden;
  }

  .frame-thumb-wrap img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    pointer-events: none;
  }

  .frame-index-badge {
    position: absolute;
    top: 4px;
    left: 4px;
    font-size: 10.5px;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(15, 23, 42, 0.72);
    color: #ffffff;
  }

  .frame-del-btn {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 4px;
    background: rgba(15, 23, 42, 0.72);
    color: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    transition: opacity 0.12s, background 0.12s;
  }

  .frame-card:hover .frame-del-btn,
  .frame-card.selected .frame-del-btn {
    opacity: 1;
  }

  .frame-del-btn:hover {
    background: var(--danger);
  }

  .frame-card-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 6px;
    border-top: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .delay-tag {
    font-size: 11px;
    color: var(--text-secondary);
  }

  .frame-mini-actions {
    display: inline-flex;
    gap: 2px;
  }

  .frame-act-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 2px;
    border-radius: 4px;
    display: inline-flex;
  }

  .frame-act-btn:hover:not(:disabled) {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .frame-act-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .add-frame-card {
    flex: 0 0 96px;
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg);
    color: var(--text-muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 12px;
    min-height: 106px;
  }

  .add-frame-card:hover {
    border-color: var(--primary);
    color: var(--primary);
    background: var(--primary-soft);
  }
</style>
