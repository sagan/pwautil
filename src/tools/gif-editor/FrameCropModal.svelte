<script lang="ts">
  import { untrack } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { buildOrientedCanvas, renderTransformedFrame } from "./frame-utils";
  import type { CropRatioKey, FitMode, FrameTransformOptions, Rect } from "./types";

  export interface ImportCandidate {
    name: string;
    canvas: HTMLCanvasElement;
    delayMs: number;
  }

  export type InsertPosition = "after" | "end" | "before";

  interface Props {
    mode: "add" | "edit";
    candidates: ImportCandidate[];
    targetWidth: number;
    targetHeight: number;
    defaultDelayMs: number;
    onConfirm: (
      results: Array<{ canvas: HTMLCanvasElement; delayMs: number }>,
      insertPos: InsertPosition,
    ) => void;
    onClose: () => void;
  }

  let {
    mode,
    candidates,
    targetWidth,
    targetHeight,
    defaultDelayMs,
    onConfirm,
    onClose,
  }: Props = $props();

  type HandleDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "move";

  interface PerItemState {
    rotation: number;
    flipH: boolean;
    flipV: boolean;
    crop: Rect;
    cropRatio: CropRatioKey;
    fitMode: FitMode;
    scalePct: number;
    offsetX: number;
    offsetY: number;
    useTransparentBg: boolean;
    bgColor: string;
    delayMs: number;
    customized: boolean;
  }

  let activeIdx = $state(0);
  let insertPos = $state<InsertPosition>("after");

  function makeInitialState(cand: ImportCandidate): PerItemState {
    return {
      rotation: 0,
      flipH: false,
      flipV: false,
      crop: { x: 0, y: 0, w: cand.canvas.width, h: cand.canvas.height },
      cropRatio: "free",
      fitMode: "contain",
      scalePct: 100,
      offsetX: 0,
      offsetY: 0,
      useTransparentBg: true,
      bgColor: "#ffffff",
      delayMs: cand.delayMs || defaultDelayMs || 100,
      customized: false,
    };
  }

  let itemStates = $state<PerItemState[]>(untrack(() => candidates.map((c) => makeInitialState(c))));
  let activeCandidate = $derived(candidates[activeIdx] ?? candidates[0]);
  let activeState = $derived(itemStates[activeIdx] ?? itemStates[0]);

  let orientedCanvas = $derived(
    activeCandidate && activeState
      ? buildOrientedCanvas(
          activeCandidate.canvas,
          activeState.rotation,
          activeState.flipH,
          activeState.flipV,
        )
      : null,
  );

  let orientedUrl = $derived(orientedCanvas ? orientedCanvas.toDataURL("image/png") : "");
  let orientedDims = $derived(
    orientedCanvas ? { w: orientedCanvas.width, h: orientedCanvas.height } : { w: 1, h: 1 },
  );

  let previewCanvasEl = $state<HTMLCanvasElement | null>(null);
  let cropStageEl = $state<HTMLDivElement | null>(null);

  let activeDrag = $state<{
    dir: HandleDir;
    startX: number;
    startY: number;
    startRect: Rect;
  } | null>(null);

  // Render live output preview whenever transform parameters change
  $effect(() => {
    if (!previewCanvasEl || !orientedCanvas || !activeState) return;
    const opts: FrameTransformOptions = {
      crop: activeState.crop,
      rotation: activeState.rotation,
      flipH: activeState.flipH,
      flipV: activeState.flipV,
      fitMode: activeState.fitMode,
      scalePct: activeState.scalePct,
      offsetX: activeState.offsetX,
      offsetY: activeState.offsetY,
      bgColor: activeState.useTransparentBg ? "transparent" : activeState.bgColor,
    };
    const rendered = renderTransformedFrame(orientedCanvas, targetWidth, targetHeight, opts);
    previewCanvasEl.width = targetWidth;
    previewCanvasEl.height = targetHeight;
    const ctx = previewCanvasEl.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(rendered, 0, 0);
    }
  });

  function getRatioNumber(key: CropRatioKey): number | null {
    switch (key) {
      case "canvas":
        return targetWidth / Math.max(1, targetHeight);
      case "1:1":
        return 1;
      case "4:3":
        return 4 / 3;
      case "16:9":
        return 16 / 9;
      case "3:2":
        return 3 / 2;
      case "9:16":
        return 9 / 16;
      default:
        return null;
    }
  }

  function applyAspectRatio(key: CropRatioKey) {
    const st = itemStates[activeIdx];
    if (!st) return;
    st.cropRatio = key;
    st.customized = true;
    const r = getRatioNumber(key);
    if (!r) return;
    const { w: maxW, h: maxH } = orientedDims;
    let nw = maxW;
    let nh = Math.round(nw / r);
    if (nh > maxH) {
      nh = maxH;
      nw = Math.round(nh * r);
    }
    st.crop = {
      x: Math.round((maxW - nw) / 2),
      y: Math.round((maxH - nh) / 2),
      w: Math.max(1, nw),
      h: Math.max(1, nh),
    };
  }

  function rotateBy(delta: number) {
    const st = itemStates[activeIdx];
    if (!st) return;
    st.rotation = (st.rotation + delta + 360) % 360;
    st.customized = true;
    const nextOriented = buildOrientedCanvas(
      activeCandidate.canvas,
      st.rotation,
      st.flipH,
      st.flipV,
    );
    st.crop = { x: 0, y: 0, w: nextOriented.width, h: nextOriented.height };
    st.cropRatio = "free";
  }

  function toggleFlipH() {
    const st = itemStates[activeIdx];
    if (!st) return;
    st.flipH = !st.flipH;
    st.customized = true;
  }

  function toggleFlipV() {
    const st = itemStates[activeIdx];
    if (!st) return;
    st.flipV = !st.flipV;
    st.customized = true;
  }

  function resetTransform() {
    const st = itemStates[activeIdx];
    if (!st || !activeCandidate) return;
    itemStates[activeIdx] = makeInitialState(activeCandidate);
  }

  function startCropDrag(e: PointerEvent, dir: HandleDir) {
    e.preventDefault();
    e.stopPropagation();
    const st = itemStates[activeIdx];
    if (!st) return;
    st.customized = true;
    activeDrag = {
      dir,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...st.crop },
    };
  }

  function handleWindowPointerMove(e: PointerEvent) {
    if (!activeDrag || !cropStageEl) return;
    const st = itemStates[activeIdx];
    if (!st) return;

    const stageRect = cropStageEl.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;

    const scaleX = orientedDims.w / stageRect.width;
    const scaleY = orientedDims.h / stageRect.height;
    const dx = Math.round((e.clientX - activeDrag.startX) * scaleX);
    const dy = Math.round((e.clientY - activeDrag.startY) * scaleY);

    const maxW = orientedDims.w;
    const maxH = orientedDims.h;
    const minSize = Math.min(16, maxW, maxH);
    const s = activeDrag.startRect;
    const dir = activeDrag.dir;
    const ratio = getRatioNumber(st.cropRatio);

    if (dir === "move") {
      const nx = Math.max(0, Math.min(maxW - s.w, s.x + dx));
      const ny = Math.max(0, Math.min(maxH - s.h, s.y + dy));
      st.crop = { x: nx, y: ny, w: s.w, h: s.h };
      return;
    }

    let left = s.x;
    let top = s.y;
    let right = s.x + s.w;
    let bottom = s.y + s.h;

    if (dir.includes("w")) left = Math.max(0, Math.min(right - minSize, s.x + dx));
    if (dir.includes("e")) right = Math.min(maxW, Math.max(left + minSize, s.x + s.w + dx));
    if (dir.includes("n")) top = Math.max(0, Math.min(bottom - minSize, s.y + dy));
    if (dir.includes("s")) bottom = Math.min(maxH, Math.max(top + minSize, s.y + s.h + dy));

    let nw = right - left;
    let nh = bottom - top;

    if (ratio) {
      if (dir === "n" || dir === "s") {
        nw = Math.round(nh * ratio);
        const cx = s.x + s.w / 2;
        left = Math.max(0, Math.min(maxW - nw, Math.round(cx - nw / 2)));
        if (left + nw > maxW) {
          nw = maxW - left;
          nh = Math.round(nw / ratio);
        }
      } else {
        nh = Math.round(nw / ratio);
        if (dir.includes("n")) {
          top = Math.max(0, bottom - nh);
          nh = bottom - top;
          nw = Math.round(nh * ratio);
          if (dir.includes("w")) left = Math.max(0, right - nw);
        } else {
          if (top + nh > maxH) {
            nh = maxH - top;
            nw = Math.round(nh * ratio);
            if (dir.includes("w")) left = Math.max(0, right - nw);
          }
        }
      }
    }

    st.crop = {
      x: Math.max(0, Math.min(maxW - 1, Math.round(left))),
      y: Math.max(0, Math.min(maxH - 1, Math.round(top))),
      w: Math.max(minSize, Math.min(maxW - Math.round(left), Math.round(nw))),
      h: Math.max(minSize, Math.min(maxH - Math.round(top), Math.round(nh))),
    };
  }

  function handleWindowPointerUp() {
    activeDrag = null;
  }

  function clampCropInputs() {
    const st = itemStates[activeIdx];
    if (!st) return;
    st.customized = true;
    const maxW = orientedDims.w;
    const maxH = orientedDims.h;
    const x = Math.max(0, Math.min(maxW - 1, Math.round(st.crop.x || 0)));
    const y = Math.max(0, Math.min(maxH - 1, Math.round(st.crop.y || 0)));
    const w = Math.max(1, Math.min(maxW - x, Math.round(st.crop.w || 1)));
    const h = Math.max(1, Math.min(maxH - y, Math.round(st.crop.h || 1)));
    st.crop = { x, y, w, h };
  }

  function applySettingsToAll() {
    const src = itemStates[activeIdx];
    if (!src) return;
    for (let i = 0; i < itemStates.length; i++) {
      if (i === activeIdx) continue;
      const cand = candidates[i];
      const st = itemStates[i];
      st.fitMode = src.fitMode;
      st.scalePct = src.scalePct;
      st.offsetX = src.offsetX;
      st.offsetY = src.offsetY;
      st.useTransparentBg = src.useTransparentBg;
      st.bgColor = src.bgColor;
      st.delayMs = src.delayMs;
      if (st.cropRatio !== src.cropRatio) {
        st.cropRatio = src.cropRatio;
        const r = getRatioNumber(src.cropRatio);
        if (r) {
          const nw = cand.canvas.width;
          const nh = cand.canvas.height;
          let cw = nw;
          let ch = Math.round(cw / r);
          if (ch > nh) {
            ch = nh;
            cw = Math.round(ch * r);
          }
          st.crop = {
            x: Math.round((nw - cw) / 2),
            y: Math.round((nh - ch) / 2),
            w: Math.max(1, cw),
            h: Math.max(1, ch),
          };
        }
      }
    }
  }

  function handleConfirm() {
    const results: Array<{ canvas: HTMLCanvasElement; delayMs: number }> = [];
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const st = itemStates[i];
      const oriented = buildOrientedCanvas(cand.canvas, st.rotation, st.flipH, st.flipV);
      const rendered = renderTransformedFrame(oriented, targetWidth, targetHeight, {
        crop: st.crop,
        rotation: st.rotation,
        flipH: st.flipH,
        flipV: st.flipV,
        fitMode: st.fitMode,
        scalePct: st.scalePct,
        offsetX: st.offsetX,
        offsetY: st.offsetY,
        bgColor: st.useTransparentBg ? "transparent" : st.bgColor,
      });
      results.push({
        canvas: rendered,
        delayMs: Math.max(10, Math.round(st.delayMs || 100)),
      });
    }
    onConfirm(results, insertPos);
  }

  const RATIO_OPTIONS: Array<{ key: CropRatioKey; labelKey?: string; label?: string }> = [
    { key: "free", labelKey: "gifEditor.cropFree" },
    { key: "canvas", labelKey: "gifEditor.cropMatchCanvas" },
    { key: "1:1", label: "1:1" },
    { key: "4:3", label: "4:3" },
    { key: "16:9", label: "16:9" },
    { key: "3:2", label: "3:2" },
    { key: "9:16", label: "9:16" },
  ];
</script>

<svelte:window
  onpointermove={handleWindowPointerMove}
  onpointerup={handleWindowPointerUp}
  onkeydown={(e) => {
    if (e.key === "Escape") onClose();
  }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  class="modal-backdrop"
  role="dialog"
  aria-modal="true"
  tabindex="-1"
  onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}
>
  <div class="modal-card crop-modal">
    <div class="modal-header">
      <div class="modal-title-group">
        <h3>
          <Icon name="crop" size={18} />
          {mode === "add" ? t("gifEditor.addFrameModalTitle") : t("gifEditor.editFrameModalTitle")}
        </h3>
        {#if activeCandidate}
          <span class="file-badge mono">
            {activeCandidate.name} ({orientedDims.w}×{orientedDims.h} → {targetWidth}×{targetHeight})
          </span>
        {/if}
      </div>
      <button class="icon-btn" onclick={onClose} aria-label={t("common.close")}>
        <Icon name="x" size={18} />
      </button>
    </div>

    {#if candidates.length > 1}
      <div class="batch-bar">
        <span class="batch-label">
          {t("gifEditor.batchItem", { current: activeIdx + 1, total: candidates.length })}
        </span>
        <div class="batch-nav">
          <button
            class="btn btn-sm"
            disabled={activeIdx <= 0}
            onclick={() => (activeIdx = Math.max(0, activeIdx - 1))}
          >
            <Icon name="chevron-left" size={14} />
          </button>
          <button
            class="btn btn-sm"
            disabled={activeIdx >= candidates.length - 1}
            onclick={() => (activeIdx = Math.min(candidates.length - 1, activeIdx + 1))}
          >
            <Icon name="chevron-right" size={14} />
          </button>
          <button class="btn btn-sm" onclick={applySettingsToAll}>
            {t("gifEditor.applyToAllItems")}
          </button>
        </div>
      </div>
    {/if}

    <div class="crop-modal-body">
      <!-- Left: Interactive crop stage -->
      <div class="crop-stage-column">
        <div class="stage-toolbar">
          <div class="ratio-pills">
            {#each RATIO_OPTIONS as opt}
              <button
                class="pill-btn"
                class:active={activeState.cropRatio === opt.key}
                onclick={() => applyAspectRatio(opt.key)}
              >
                {opt.labelKey ? t(opt.labelKey) : opt.label}
              </button>
            {/each}
          </div>
          <div class="transform-btns">
            <button class="btn btn-sm" onclick={() => rotateBy(-90)} title={t("gifEditor.rotateCCW")}>
              <Icon name="rotate-ccw" size={14} />
            </button>
            <button class="btn btn-sm" onclick={() => rotateBy(90)} title={t("gifEditor.rotateCW")}>
              <Icon name="rotate-cw" size={14} />
            </button>
            <button class="btn btn-sm" class:active-toggle={activeState.flipH} onclick={toggleFlipH} title={t("gifEditor.flipH")}>
              <Icon name="flip-h" size={14} />
            </button>
            <button class="btn btn-sm" class:active-toggle={activeState.flipV} onclick={toggleFlipV} title={t("gifEditor.flipV")}>
              <Icon name="flip-v" size={14} />
            </button>
            <button class="btn btn-sm" onclick={resetTransform} title={t("common.reset")}>
              <Icon name="refresh" size={14} />
            </button>
          </div>
        </div>

        <div class="crop-viewport checker-bg">
          <div class="crop-stage" bind:this={cropStageEl}>
            <img src={orientedUrl} alt="" class="crop-source-img" draggable="false" />
            {#if orientedDims.w > 0 && orientedDims.h > 0}
              {@const leftPct = (activeState.crop.x / orientedDims.w) * 100}
              {@const topPct = (activeState.crop.y / orientedDims.h) * 100}
              {@const widthPct = (activeState.crop.w / orientedDims.w) * 100}
              {@const heightPct = (activeState.crop.h / orientedDims.h) * 100}
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                class="crop-box"
                style:left="{leftPct}%"
                style:top="{topPct}%"
                style:width="{widthPct}%"
                style:height="{heightPct}%"
                onpointerdown={(e) => startCropDrag(e, "move")}
              >
                <div class="crop-grid"></div>
                <div class="handle nw" onpointerdown={(e) => startCropDrag(e, "nw")}></div>
                <div class="handle n" onpointerdown={(e) => startCropDrag(e, "n")}></div>
                <div class="handle ne" onpointerdown={(e) => startCropDrag(e, "ne")}></div>
                <div class="handle e" onpointerdown={(e) => startCropDrag(e, "e")}></div>
                <div class="handle se" onpointerdown={(e) => startCropDrag(e, "se")}></div>
                <div class="handle s" onpointerdown={(e) => startCropDrag(e, "s")}></div>
                <div class="handle sw" onpointerdown={(e) => startCropDrag(e, "sw")}></div>
                <div class="handle w" onpointerdown={(e) => startCropDrag(e, "w")}></div>
              </div>
            {/if}
          </div>
        </div>

        <div class="crop-coords-row">
          <label class="coord-field">
            <span>X</span>
            <input type="number" class="input mono" bind:value={activeState.crop.x} onchange={clampCropInputs} />
          </label>
          <label class="coord-field">
            <span>Y</span>
            <input type="number" class="input mono" bind:value={activeState.crop.y} onchange={clampCropInputs} />
          </label>
          <label class="coord-field">
            <span>W</span>
            <input type="number" class="input mono" bind:value={activeState.crop.w} onchange={clampCropInputs} />
          </label>
          <label class="coord-field">
            <span>H</span>
            <input type="number" class="input mono" bind:value={activeState.crop.h} onchange={clampCropInputs} />
          </label>
        </div>
      </div>

      <!-- Right: Fit / Scale / Preview / Delay controls -->
      <div class="crop-controls-column">
        <div class="preview-box">
          <div class="section-label">
            {t("gifEditor.outputPreview")} ({targetWidth}×{targetHeight})
          </div>
          <div class="preview-canvas-wrap checker-bg">
            <canvas bind:this={previewCanvasEl} class="preview-canvas"></canvas>
          </div>
        </div>

        <div class="control-block">
          <div class="section-label">{t("gifEditor.scaleFitMode")}</div>
          <div class="fit-grid">
            <button
              class="fit-btn"
              class:active={activeState.fitMode === "contain"}
              onclick={() => (activeState.fitMode = "contain")}
            >
              {t("gifEditor.fitContain")}
            </button>
            <button
              class="fit-btn"
              class:active={activeState.fitMode === "cover"}
              onclick={() => (activeState.fitMode = "cover")}
            >
              {t("gifEditor.fitCover")}
            </button>
            <button
              class="fit-btn"
              class:active={activeState.fitMode === "stretch"}
              onclick={() => (activeState.fitMode = "stretch")}
            >
              {t("gifEditor.fitStretch")}
            </button>
            <button
              class="fit-btn"
              class:active={activeState.fitMode === "custom"}
              onclick={() => (activeState.fitMode = "custom")}
            >
              {t("gifEditor.fitCustom")}
            </button>
          </div>

          {#if activeState.fitMode === "custom"}
            <div class="custom-scale-controls">
              <div class="slider-row">
                <span>{t("gifEditor.scalePercent")}</span>
                <span class="mono">{activeState.scalePct}%</span>
              </div>
              <input
                type="range"
                min="10"
                max="300"
                step="1"
                bind:value={activeState.scalePct}
              />
              <div class="offset-grid">
                <label class="coord-field">
                  <span>{t("gifEditor.offsetX")}</span>
                  <input type="number" class="input mono" bind:value={activeState.offsetX} />
                </label>
                <label class="coord-field">
                  <span>{t("gifEditor.offsetY")}</span>
                  <input type="number" class="input mono" bind:value={activeState.offsetY} />
                </label>
              </div>
            </div>
          {/if}
        </div>

        <div class="control-block">
          <div class="section-label">{t("gifEditor.bgFill")}</div>
          <div class="bg-row">
            <label class="checkbox-label">
              <input type="checkbox" bind:checked={activeState.useTransparentBg} />
              <span>{t("gifEditor.transparentBg")}</span>
            </label>
            {#if !activeState.useTransparentBg}
              <input type="color" class="color-input" bind:value={activeState.bgColor} />
            {/if}
          </div>
        </div>

        <div class="control-block">
          <div class="section-label">{t("gifEditor.frameDelay")} (ms)</div>
          <input
            type="number"
            class="input mono"
            min="10"
            max="60000"
            step="10"
            bind:value={activeState.delayMs}
          />
        </div>

        {#if mode === "add"}
          <div class="control-block">
            <div class="section-label">{t("gifEditor.insertPosition")}</div>
            <select class="select" bind:value={insertPos}>
              <option value="after">{t("gifEditor.insertAfterCurrent")}</option>
              <option value="end">{t("gifEditor.insertAtEnd")}</option>
              <option value="before">{t("gifEditor.insertBeforeCurrent")}</option>
            </select>
          </div>
        {/if}
      </div>
    </div>

    <div class="modal-footer">
      <button class="btn" onclick={onClose}>{t("common.cancel")}</button>
      <button class="btn btn-primary" onclick={handleConfirm}>
        <Icon name="check" size={15} />
        {#if mode === "add"}
          {candidates.length > 1
            ? t("gifEditor.confirmAddFrames", { count: candidates.length })
            : t("gifEditor.confirmAddFrame")}
        {:else}
          {t("gifEditor.applyFrameChanges")}
        {/if}
      </button>
    </div>
  </div>
</div>

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1200;
    background: rgba(15, 23, 42, 0.62);
    backdrop-filter: blur(3px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .modal-card.crop-modal {
    width: min(980px, 100%);
    max-height: min(90vh, 820px);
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
    gap: 12px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
  }

  .modal-title-group {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    min-width: 0;
  }

  .modal-header h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }

  .file-badge {
    font-size: 12px;
    color: var(--text-muted);
    background: var(--bg-subtle);
    padding: 2px 8px;
    border-radius: 999px;
    max-width: 420px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .icon-btn {
    background: transparent;
    border: none;
    color: var(--text-muted);
    padding: 4px;
    border-radius: var(--radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .icon-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .batch-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 16px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
  }

  .batch-nav {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .crop-modal-body {
    display: grid;
    grid-template-columns: 1fr 270px;
    gap: 16px;
    padding: 16px;
    overflow-y: auto;
    min-height: 0;
    flex: 1;
  }

  @media (max-width: 780px) {
    .crop-modal-body {
      grid-template-columns: 1fr;
    }
  }

  .crop-stage-column {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }

  .stage-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .ratio-pills,
  .transform-btns {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }

  .pill-btn {
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-secondary);
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 500;
  }

  .pill-btn.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .btn-sm {
    padding: 5px 8px;
    font-size: 12px;
  }

  .active-toggle {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .crop-viewport {
    position: relative;
    min-height: 280px;
    max-height: 440px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    padding: 12px;
    user-select: none;
    touch-action: none;
  }

  .checker-bg {
    background-image:
      linear-gradient(45deg, rgba(128, 128, 128, 0.14) 25%, transparent 25%),
      linear-gradient(-45deg, rgba(128, 128, 128, 0.14) 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, rgba(128, 128, 128, 0.14) 75%),
      linear-gradient(-45deg, transparent 75%, rgba(128, 128, 128, 0.14) 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  }

  .crop-stage {
    position: relative;
    display: inline-block;
    max-width: 100%;
    max-height: 416px;
    line-height: 0;
  }

  .crop-source-img {
    display: block;
    max-width: 100%;
    max-height: 416px;
    width: auto;
    height: auto;
    pointer-events: none;
  }

  .crop-box {
    position: absolute;
    border: 2px solid #ffffff;
    box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.52);
    cursor: move;
    box-sizing: border-box;
  }

  .crop-grid {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background-image:
      linear-gradient(to right, rgba(255, 255, 255, 0.35) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255, 255, 255, 0.35) 1px, transparent 1px);
    background-size: 33.333% 33.333%;
  }

  .handle {
    position: absolute;
    width: 11px;
    height: 11px;
    background: #ffffff;
    border: 1.5px solid var(--primary);
    border-radius: 2px;
    transform: translate(-50%, -50%);
  }

  .handle.nw { left: 0; top: 0; cursor: nwse-resize; }
  .handle.n { left: 50%; top: 0; cursor: ns-resize; }
  .handle.ne { left: 100%; top: 0; cursor: nesw-resize; }
  .handle.e { left: 100%; top: 50%; cursor: ew-resize; }
  .handle.se { left: 100%; top: 100%; cursor: nwse-resize; }
  .handle.s { left: 50%; top: 100%; cursor: ns-resize; }
  .handle.sw { left: 0; top: 100%; cursor: nesw-resize; }
  .handle.w { left: 0; top: 50%; cursor: ew-resize; }

  .crop-coords-row {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
  }

  .coord-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .coord-field .input {
    padding: 5px 8px;
    font-size: 12.5px;
  }

  .crop-controls-column {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .section-label {
    font-size: 11.5px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    margin-bottom: 5px;
  }

  .preview-canvas-wrap {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    height: 148px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    padding: 6px;
  }

  .preview-canvas {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }

  .fit-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .fit-btn {
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-secondary);
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    font-weight: 500;
  }

  .fit-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .custom-scale-controls {
    margin-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .slider-row {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .offset-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .bg-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .checkbox-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    cursor: pointer;
  }

  .color-input {
    width: 36px;
    height: 28px;
    padding: 1px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    cursor: pointer;
  }

  .modal-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 16px;
    border-top: 1px solid var(--border);
  }
</style>
