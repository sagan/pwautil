<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from '../../lib/components/Icon.svelte';
  import { createToolParams } from '../../lib/router/router.svelte';
  import { historyStore } from '../../lib/storage/history.svelte';
  import { t } from '../../lib/i18n/i18n.svelte';
  import { formatBytes } from '../../lib/utils/clipboard';

  type OutputFormat = 'image/webp' | 'image/jpeg' | 'image/png';
  type ResizeMode = 'original' | 'pixels' | 'percent' | 'max';
  type ViewMode = 'preview' | 'compare' | 'crop';
  type CropRatioKey = 'free' | 'original' | '1:1' | '4:3' | '16:9' | '3:2' | '9:16';
  type HandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move';

  interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
  }

  const params = createToolParams<{
    format: OutputFormat;
    quality: number;
    resizeMode: ResizeMode;
    maxWidth: number;
    maxHeight: number;
    scalePct: number;
  }>({
    format: 'image/webp',
    quality: 82,
    resizeMode: 'original',
    maxWidth: 1920,
    maxHeight: 0,
    scalePct: 100,
  });

  // Source image state
  let sourceFile = $state<File | null>(null);
  let sourceUrl = $state('');
  let loadedImg = $state<HTMLImageElement | null>(null);
  let origDims = $state({ w: 0, h: 0 });

  // Transform state (rotate & flip)
  let rotation = $state(0); // 0, 90, 180, 270
  let flipH = $state(false);
  let flipV = $state(false);
  let transformedCanvas = $state<HTMLCanvasElement | null>(null);
  let transformedUrl = $state('');
  let transformedDims = $state({ w: 0, h: 0 });

  // Crop state (in transformedDims coordinates)
  let crop = $state<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  let draftCrop = $state<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  let cropRatio = $state<CropRatioKey>('free');
  let cropStageEl = $state<HTMLDivElement | null>(null);

  // Resize pixel inputs
  let pixelW = $state(0);
  let pixelH = $state(0);
  let lockAspect = $state(true);

  // Format options
  let bgFill = $state('#ffffff');

  // View & comparison state
  let viewMode = $state<ViewMode>('preview');
  let splitPos = $state(50);
  let compareWrapEl = $state<HTMLDivElement | null>(null);
  let compareBeforeUrl = $state('');

  // Output state
  let outputCanvasEl: HTMLCanvasElement | null = null;
  let outputBlob = $state<Blob | null>(null);
  let outputUrl = $state('');
  let outputSize = $state(0);
  let outDims = $state({ w: 0, h: 0 });
  let processing = $state(false);
  let error = $state('');
  let imageCopied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let fileInputEl = $state<HTMLInputElement | null>(null);

  // Drag state for crop & split compare
  let activeDrag = $state<{
    kind: 'crop';
    dir: HandleDir;
    startX: number;
    startY: number;
    startRect: Rect;
  } | {
    kind: 'split';
  } | null>(null);

  let isCropped = $derived(
    transformedDims.w > 0 &&
      (crop.x !== 0 || crop.y !== 0 || crop.w !== transformedDims.w || crop.h !== transformedDims.h)
  );

  let savedPct = $derived(
    sourceFile && outputSize > 0
      ? Math.round(((sourceFile.size - outputSize) / sourceFile.size) * 100)
      : 0
  );

  let effectiveSourceDims = $derived({
    w: crop.w > 0 ? crop.w : transformedDims.w,
    h: crop.h > 0 ? crop.h : transformedDims.h,
  });

  function revokeUrl(url: string) {
    if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
  }

  onDestroy(() => {
    revokeUrl(sourceUrl);
    revokeUrl(transformedUrl);
    revokeUrl(compareBeforeUrl);
    revokeUrl(outputUrl);
    if (copyTimer) clearTimeout(copyTimer);
  });

  async function onFileSelect(file: File | undefined) {
    if (!file || !file.type.startsWith('image/')) return;
    error = '';
    revokeUrl(sourceUrl);
    sourceFile = file;
    sourceUrl = URL.createObjectURL(file);

    try {
      const img = new Image();
      img.src = sourceUrl;
      await img.decode();
      loadedImg = img;
      origDims = { w: img.naturalWidth, h: img.naturalHeight };
      rotation = 0;
      flipH = false;
      flipV = false;
      viewMode = 'preview';
      await rebuildTransformed(true);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  function handleInputChange(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    onFileSelect(file);
    input.value = '';
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    onFileSelect(file);
  }

  function handlePaste(e: ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          onFileSelect(file);
          break;
        }
      }
    }
  }

  async function loadSampleImage() {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 800;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, 1200, 800);
    grad.addColorStop(0, '#2563eb');
    grad.addColorStop(0.5, '#7c3aed');
    grad.addColorStop(1, '#db2777');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1200, 800);

    // Decorative shapes
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.arc(280, 260, 180, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(920, 560, 220, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 64px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PWAUtil Image Studio', 600, 380);
    ctx.font = '28px sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fillText('1200 × 800 · Sample PNG', 600, 440);

    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return;
    const file = new File([blob], 'sample-studio.png', { type: 'image/png' });
    await onFileSelect(file);
  }

  async function rebuildTransformed(resetCrop = true) {
    if (!loadedImg) return;
    const swap = rotation % 180 !== 0;
    const tw = swap ? loadedImg.naturalHeight : loadedImg.naturalWidth;
    const th = swap ? loadedImg.naturalWidth : loadedImg.naturalHeight;

    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.translate(tw / 2, th / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    ctx.drawImage(loadedImg, -loadedImg.naturalWidth / 2, -loadedImg.naturalHeight / 2);
    ctx.restore();

    transformedCanvas = canvas;
    transformedDims = { w: tw, h: th };

    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (blob) {
      revokeUrl(transformedUrl);
      transformedUrl = URL.createObjectURL(blob);
    }

    if (resetCrop) {
      crop = { x: 0, y: 0, w: tw, h: th };
      draftCrop = { ...crop };
      pixelW = tw;
      pixelH = th;
    }

    await processImage();
  }

  function computeTargetDims(srcW: number, srcH: number): { w: number; h: number } {
    const mode = params.state.resizeMode;
    if (mode === 'pixels') {
      const w = Math.max(1, Math.round(Number(pixelW) || srcW));
      const h = Math.max(1, Math.round(Number(pixelH) || srcH));
      return { w, h };
    }
    if (mode === 'percent') {
      const pct = Math.max(5, Math.min(400, Number(params.state.scalePct) || 100));
      return {
        w: Math.max(1, Math.round((srcW * pct) / 100)),
        h: Math.max(1, Math.round((srcH * pct) / 100)),
      };
    }
    if (mode === 'max') {
      const maxW = Number(params.state.maxWidth) || 0;
      const maxH = Number(params.state.maxHeight) || 0;
      let scale = 1;
      if (maxW > 0 && srcW > maxW) scale = Math.min(scale, maxW / srcW);
      if (maxH > 0 && srcH > maxH) scale = Math.min(scale, maxH / srcH);
      return {
        w: Math.max(1, Math.round(srcW * scale)),
        h: Math.max(1, Math.round(srcH * scale)),
      };
    }
    return { w: srcW, h: srcH };
  }

  async function processImage() {
    if (!sourceFile || !transformedCanvas) return;
    processing = true;
    error = '';
    try {
      const sx = Math.max(0, Math.min(transformedDims.w - 1, crop.x));
      const sy = Math.max(0, Math.min(transformedDims.h - 1, crop.y));
      const sw = Math.max(1, Math.min(transformedDims.w - sx, crop.w || transformedDims.w));
      const sh = Math.max(1, Math.min(transformedDims.h - sy, crop.h || transformedDims.h));

      const { w: targetW, h: targetH } = computeTargetDims(sw, sh);
      outDims = { w: targetW, h: targetH };

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D unavailable');

      if (params.state.format === 'image/jpeg') {
        ctx.fillStyle = bgFill || '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(transformedCanvas, sx, sy, sw, sh, 0, 0, targetW, targetH);
      outputCanvasEl = canvas;

      const q = Math.max(0.05, Math.min(1, params.state.quality / 100));
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, params.state.format, q)
      );
      if (!blob) throw new Error('Failed to encode image');

      revokeUrl(outputUrl);
      outputBlob = blob;
      outputUrl = URL.createObjectURL(blob);
      outputSize = blob.size;

      // Update compareBeforeUrl if cropped so before/after align
      if (isCropped) {
        const cmpCanvas = document.createElement('canvas');
        cmpCanvas.width = sw;
        cmpCanvas.height = sh;
        const cmpCtx = cmpCanvas.getContext('2d');
        if (cmpCtx) {
          cmpCtx.drawImage(transformedCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
          const cmpBlob = await new Promise<Blob | null>((r) => cmpCanvas.toBlob(r, 'image/png'));
          if (cmpBlob) {
            revokeUrl(compareBeforeUrl);
            compareBeforeUrl = URL.createObjectURL(cmpBlob);
          }
        }
      } else {
        revokeUrl(compareBeforeUrl);
        compareBeforeUrl = '';
      }

      historyStore.recordDebounced('image-tools', {
        summary: `${sourceFile.name} → ${params.state.format.split('/')[1].toUpperCase()} (${outDims.w}×${outDims.h}, ${formatBytes(blob.size)})`,
        inputPreview: `${sourceFile.name} (${formatBytes(sourceFile.size)}, ${origDims.w}×${origDims.h})`,
        outputPreview: `${formatBytes(blob.size)}, ${outDims.w}×${outDims.h}`,
        params: { ...params.state },
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      processing = false;
    }
  }

  // Sync URL params & re-process when format/quality/resize params change
  $effect(() => {
    void params.state.format;
    void params.state.quality;
    void params.state.resizeMode;
    void params.state.maxWidth;
    void params.state.maxHeight;
    void params.state.scalePct;
    void bgFill;
    params.syncToUrl();
    if (transformedCanvas) processImage();
  });

  function onPixelWidthInput(val: number) {
    const w = Math.max(1, Math.round(val) || 1);
    pixelW = w;
    if (lockAspect && effectiveSourceDims.w > 0) {
      pixelH = Math.max(1, Math.round((w * effectiveSourceDims.h) / effectiveSourceDims.w));
    }
    if (params.state.resizeMode === 'pixels') processImage();
  }

  function onPixelHeightInput(val: number) {
    const h = Math.max(1, Math.round(val) || 1);
    pixelH = h;
    if (lockAspect && effectiveSourceDims.h > 0) {
      pixelW = Math.max(1, Math.round((h * effectiveSourceDims.w) / effectiveSourceDims.h));
    }
    if (params.state.resizeMode === 'pixels') processImage();
  }

  function rotateBy(deg: number) {
    rotation = (rotation + deg + 360) % 360;
    rebuildTransformed(true);
  }

  function toggleFlipH() {
    flipH = !flipH;
    rebuildTransformed(true);
  }

  function toggleFlipV() {
    flipV = !flipV;
    rebuildTransformed(true);
  }

  function resetAll() {
    if (!loadedImg) return;
    rotation = 0;
    flipH = false;
    flipV = false;
    params.state.resizeMode = 'original';
    params.state.scalePct = 100;
    params.state.quality = 82;
    cropRatio = 'free';
    viewMode = 'preview';
    rebuildTransformed(true);
  }

  // Crop helpers
  function getNumericRatio(key: CropRatioKey): number | null {
    if (key === 'free') return null;
    if (key === 'original') {
      return transformedDims.h > 0 ? transformedDims.w / transformedDims.h : null;
    }
    const [a, b] = key.split(':').map(Number);
    return a / b;
  }

  function enterCropMode() {
    draftCrop = { ...crop };
    viewMode = 'crop';
  }

  function setCropRatio(key: CropRatioKey) {
    cropRatio = key;
    const ratio = getNumericRatio(key);
    if (!ratio || transformedDims.w === 0) return;

    const tw = transformedDims.w;
    const th = transformedDims.h;
    let w = draftCrop.w;
    let h = Math.round(w / ratio);
    if (h > th) {
      h = th;
      w = Math.round(h * ratio);
    }
    if (w > tw) {
      w = tw;
      h = Math.round(w / ratio);
    }
    const x = Math.max(0, Math.min(tw - w, Math.round(draftCrop.x + (draftCrop.w - w) / 2)));
    const y = Math.max(0, Math.min(th - h, Math.round(draftCrop.y + (draftCrop.h - h) / 2)));
    draftCrop = { x, y, w: Math.max(16, w), h: Math.max(16, h) };
  }

  function resetDraftCrop() {
    draftCrop = { x: 0, y: 0, w: transformedDims.w, h: transformedDims.h };
    cropRatio = 'free';
  }

  function applyCrop() {
    crop = { ...draftCrop };
    pixelW = crop.w;
    pixelH = crop.h;
    viewMode = 'preview';
    processImage();
  }

  function clearCrop() {
    crop = { x: 0, y: 0, w: transformedDims.w, h: transformedDims.h };
    draftCrop = { ...crop };
    pixelW = transformedDims.w;
    pixelH = transformedDims.h;
    cropRatio = 'free';
    processImage();
  }

  function startCropDrag(e: PointerEvent, dir: HandleDir) {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    activeDrag = {
      kind: 'crop',
      dir,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...draftCrop },
    };
  }

  function onCropPointerMove(e: PointerEvent) {
    if (!activeDrag || activeDrag.kind !== 'crop' || !cropStageEl) return;
    const rect = cropStageEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const scaleX = transformedDims.w / rect.width;
    const scaleY = transformedDims.h / rect.height;
    const dx = Math.round((e.clientX - activeDrag.startX) * scaleX);
    const dy = Math.round((e.clientY - activeDrag.startY) * scaleY);

    const s = activeDrag.startRect;
    const tw = transformedDims.w;
    const th = transformedDims.h;
    const minSize = 16;
    const ratio = getNumericRatio(cropRatio);

    if (activeDrag.dir === 'move') {
      draftCrop = {
        x: Math.max(0, Math.min(tw - s.w, s.x + dx)),
        y: Math.max(0, Math.min(th - s.h, s.y + dy)),
        w: s.w,
        h: s.h,
      };
      return;
    }

    let left = s.x;
    let top = s.y;
    let right = s.x + s.w;
    let bottom = s.y + s.h;

    if (activeDrag.dir.includes('w')) left = Math.max(0, Math.min(right - minSize, s.x + dx));
    if (activeDrag.dir.includes('e')) right = Math.min(tw, Math.max(left + minSize, s.x + s.w + dx));
    if (activeDrag.dir.includes('n')) top = Math.max(0, Math.min(bottom - minSize, s.y + dy));
    if (activeDrag.dir.includes('s')) bottom = Math.min(th, Math.max(top + minSize, s.y + s.h + dy));

    let w = right - left;
    let h = bottom - top;

    if (ratio) {
      if (activeDrag.dir === 'n' || activeDrag.dir === 's') {
        w = Math.round(h * ratio);
        if (left + w > tw) {
          w = tw - left;
          h = Math.round(w / ratio);
        }
      } else {
        h = Math.round(w / ratio);
        if (top + h > th) {
          h = th - top;
          w = Math.round(h * ratio);
        }
      }
      if (activeDrag.dir.includes('w')) left = Math.max(0, right - w);
      if (activeDrag.dir.includes('n')) top = Math.max(0, bottom - h);
    }

    draftCrop = {
      x: Math.max(0, left),
      y: Math.max(0, top),
      w: Math.max(minSize, Math.min(tw - left, w)),
      h: Math.max(minSize, Math.min(th - top, h)),
    };
  }

  function stopDrag() {
    activeDrag = null;
  }

  function startSplitDrag(e: PointerEvent) {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    activeDrag = { kind: 'split' };
    updateSplitFromEvent(e);
  }

  function onSplitMove(e: PointerEvent) {
    if (!activeDrag || activeDrag.kind !== 'split') return;
    updateSplitFromEvent(e);
  }

  function updateSplitFromEvent(e: PointerEvent) {
    if (!compareWrapEl) return;
    const rect = compareWrapEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    splitPos = Math.max(2, Math.min(98, Math.round(pct)));
  }

  function downloadResult() {
    if (!outputUrl || !sourceFile) return;
    const ext = params.state.format.split('/')[1].replace('jpeg', 'jpg');
    const base = sourceFile.name.replace(/\.[^.]+$/, '');
    const a = document.createElement('a');
    a.href = outputUrl;
    a.download = `${base}-optimized.${ext}`;
    a.click();
  }

  async function copyImage() {
    if (!outputCanvasEl || !outputBlob) return;
    try {
      let blobToCopy = outputBlob;
      if (blobToCopy.type !== 'image/png') {
        const pngBlob = await new Promise<Blob | null>((r) => outputCanvasEl!.toBlob(r, 'image/png'));
        if (pngBlob) blobToCopy = pngBlob;
      }
      await navigator.clipboard.write([new ClipboardItem({ [blobToCopy.type]: blobToCopy })]);
      imageCopied = true;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (imageCopied = false), 1800);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
</script>

<svelte:window onpaste={handlePaste} />

<input
  type="file"
  accept="image/*"
  bind:this={fileInputEl}
  onchange={handleInputChange}
  style="display: none"
/>

{#if !sourceFile}
  <div class="panel">
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="drop-hero"
      ondragover={(e) => e.preventDefault()}
      ondrop={handleDrop}
      onclick={() => fileInputEl?.click()}
      onkeydown={(e) => e.key === 'Enter' && fileInputEl?.click()}
      role="button"
      tabindex="0"
    >
      <div class="drop-icon">
        <Icon name="upload" size={28} />
      </div>
      <div class="drop-title">{t('img.dropTitle')}</div>
      <div class="drop-hint">{t('img.dropHint')}</div>
      <div class="drop-badges">
        <span class="badge">PNG</span>
        <span class="badge">JPEG</span>
        <span class="badge">WebP</span>
        <span class="badge">GIF</span>
        <span class="badge">SVG</span>
      </div>
      <button
        type="button"
        class="btn btn-sm"
        style="margin-top: 8px"
        onclick={(e) => {
          e.stopPropagation();
          loadSampleImage();
        }}
      >
        <Icon name="sparkles" size={14} />
        {t('img.loadSample')}
      </button>
    </div>
  </div>
{:else}
  <div class="panel studio-panel">
    <!-- Top Action Bar -->
    <div class="toolbar studio-topbar">
      <div class="file-meta">
        <span class="file-name" title={sourceFile.name}>{sourceFile.name}</span>
        <span class="badge">{origDims.w}×{origDims.h}</span>
        <span class="badge">{formatBytes(sourceFile.size)}</span>
      </div>

      <div class="toolbar-spacer"></div>

      <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()}>
        <Icon name="upload" size={14} />
        {t('img.replace')}
      </button>
      <button type="button" class="btn btn-sm btn-ghost" onclick={resetAll}>
        <Icon name="refresh" size={14} />
        {t('img.resetAll')}
      </button>
      <button type="button" class="btn btn-sm" onclick={copyImage} disabled={!outputBlob}>
        <Icon name={imageCopied ? 'check' : 'copy'} size={14} />
        {imageCopied ? t('img.imageCopied') : t('img.copyImage')}
      </button>
      <button type="button" class="btn btn-primary btn-sm" onclick={downloadResult} disabled={!outputUrl}>
        <Icon name="download" size={14} />
        {t('common.download')}
      </button>
    </div>

    {#if error}
      <div class="alert alert-error" style="margin-bottom: 12px">{error}</div>
    {/if}

    <div class="studio-grid">
      <!-- Left: Interactive Viewport -->
      <div class="studio-main">
        <div class="viewport-bar">
          <div class="segmented">
            <button
              type="button"
              class:active={viewMode === 'preview'}
              onclick={() => (viewMode = 'preview')}
            >
              {t('img.tabPreview')}
            </button>
            <button
              type="button"
              class:active={viewMode === 'compare'}
              onclick={() => (viewMode = 'compare')}
            >
              {t('img.tabCompare')}
            </button>
            <button
              type="button"
              class:active={viewMode === 'crop'}
              onclick={enterCropMode}
            >
              <Icon name="crop" size={13} />
              {t('img.tabCrop')}
            </button>
          </div>

          <div class="transform-btns">
            <button type="button" class="btn btn-sm" title={t('img.rotateLeft')} onclick={() => rotateBy(-90)}>
              <Icon name="rotate-ccw" size={14} />
            </button>
            <button type="button" class="btn btn-sm" title={t('img.rotateRight')} onclick={() => rotateBy(90)}>
              <Icon name="rotate-cw" size={14} />
            </button>
            <button
              type="button"
              class="btn btn-sm"
              class:btn-primary={flipH}
              title={t('img.flipH')}
              onclick={toggleFlipH}
            >
              <Icon name="flip-h" size={14} />
            </button>
            <button
              type="button"
              class="btn btn-sm"
              class:btn-primary={flipV}
              title={t('img.flipV')}
              onclick={toggleFlipV}
            >
              <Icon name="flip-v" size={14} />
            </button>
          </div>
        </div>

        <!-- Viewport Canvas Area -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="viewport-stage checkerboard"
          ondragover={(e) => e.preventDefault()}
          ondrop={handleDrop}
        >
          {#if viewMode === 'preview' && outputUrl}
            <img src={outputUrl} alt="Output preview" class="stage-img" />
            {#if processing}
              <span class="badge stage-badge">Processing...</span>
            {/if}
          {:else if viewMode === 'compare' && outputUrl && (compareBeforeUrl || transformedUrl)}
            <div
              class="compare-wrap"
              bind:this={compareWrapEl}
              onpointerdown={startSplitDrag}
              onpointermove={onSplitMove}
              onpointerup={stopDrag}
              onpointercancel={stopDrag}
            >
              <img
                src={outputUrl}
                alt="After"
                class="stage-img compare-after"
                draggable="false"
              />
              <div class="compare-before-clip" style="clip-path: inset(0 {100 - splitPos}% 0 0);">
                <img
                  src={compareBeforeUrl || transformedUrl}
                  alt="Before"
                  class="stage-img"
                  draggable="false"
                />
              </div>
              <div class="split-divider" style="left: {splitPos}%;">
                <div class="split-handle">↔</div>
              </div>
              <span class="compare-tag compare-tag-left">{t('img.before')}</span>
              <span class="compare-tag compare-tag-right">{t('img.after')}</span>
            </div>
          {:else if viewMode === 'crop' && transformedUrl}
            <div
              class="crop-stage"
              bind:this={cropStageEl}
              onpointermove={onCropPointerMove}
              onpointerup={stopDrag}
              onpointercancel={stopDrag}
            >
              <img src={transformedUrl} alt="Crop source" class="stage-img" draggable="false" />
              {#if transformedDims.w > 0}
                {@const leftPct = (draftCrop.x / transformedDims.w) * 100}
                {@const topPct = (draftCrop.y / transformedDims.h) * 100}
                {@const widthPct = (draftCrop.w / transformedDims.w) * 100}
                {@const heightPct = (draftCrop.h / transformedDims.h) * 100}
                <div
                  class="crop-box"
                  style="left: {leftPct}%; top: {topPct}%; width: {widthPct}%; height: {heightPct}%;"
                  onpointerdown={(e) => startCropDrag(e, 'move')}
                >
                  <div class="crop-grid"></div>
                  <div class="crop-dims-pill">{draftCrop.w} × {draftCrop.h}</div>
                  {#each ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as HandleDir[] as dir}
                    <div
                      class="crop-handle handle-{dir}"
                      onpointerdown={(e) => startCropDrag(e, dir)}
                    ></div>
                  {/each}
                </div>
              {/if}
            </div>
          {/if}
        </div>

        {#if viewMode === 'crop'}
          <div class="crop-toolbar">
            <div class="crop-ratios">
              <span class="field-label">{t('img.cropRatio')}:</span>
              {#each (['free', 'original', '1:1', '4:3', '16:9', '3:2', '9:16'] as CropRatioKey[]) as r}
                <button
                  type="button"
                  class="btn btn-sm"
                  class:btn-primary={cropRatio === r}
                  onclick={() => setCropRatio(r)}
                >
                  {r === 'free' ? t('img.cropFree') : r === 'original' ? t('img.cropOriginal') : r}
                </button>
              {/each}
            </div>
            <div class="crop-coords">
              <label class="coord-field">
                <span>X</span>
                <input
                  type="number"
                  class="input input-xs"
                  min="0"
                  max={Math.max(0, transformedDims.w - draftCrop.w)}
                  bind:value={draftCrop.x}
                />
              </label>
              <label class="coord-field">
                <span>Y</span>
                <input
                  type="number"
                  class="input input-xs"
                  min="0"
                  max={Math.max(0, transformedDims.h - draftCrop.h)}
                  bind:value={draftCrop.y}
                />
              </label>
              <label class="coord-field">
                <span>W</span>
                <input
                  type="number"
                  class="input input-xs"
                  min="16"
                  max={Math.max(16, transformedDims.w - draftCrop.x)}
                  bind:value={draftCrop.w}
                />
              </label>
              <label class="coord-field">
                <span>H</span>
                <input
                  type="number"
                  class="input input-xs"
                  min="16"
                  max={Math.max(16, transformedDims.h - draftCrop.y)}
                  bind:value={draftCrop.h}
                />
              </label>
              <div class="toolbar-spacer"></div>
              <button type="button" class="btn btn-sm" onclick={resetDraftCrop}>
                {t('img.cropReset')}
              </button>
              <button type="button" class="btn btn-primary btn-sm" onclick={applyCrop}>
                <Icon name="check" size={14} />
                {t('img.cropApply')}
              </button>
            </div>
          </div>
        {/if}

        <!-- Stats Footer -->
        <div class="stat-grid">
          <div class="stat-card">
            <div class="stat-value">{formatBytes(sourceFile.size)}</div>
            <div class="stat-label">{t('img.originalSize')} ({origDims.w}×{origDims.h})</div>
          </div>
          <div class="stat-card">
            <div class="stat-value">{formatBytes(outputSize)}</div>
            <div class="stat-label">{t('img.outputSize')} ({outDims.w}×{outDims.h})</div>
          </div>
          <div class="stat-card">
            <div class="stat-value" style="color: {savedPct >= 0 ? 'var(--success)' : 'var(--warning)'}">
              {savedPct >= 0 ? `-${savedPct}%` : `+${Math.abs(savedPct)}%`}
            </div>
            <div class="stat-label">
              {savedPct >= 0 ? t('img.saved', { pct: savedPct }) : t('img.larger', { pct: Math.abs(savedPct) })}
            </div>
          </div>
        </div>
      </div>

      <!-- Right: Settings Sidebar -->
      <aside class="studio-sidebar">
        <!-- Format & Quality -->
        <section class="ctrl-card">
          <div class="field-label">{t('img.formatSection')}</div>
          <div class="segmented full-width">
            <button
              type="button"
              class:active={params.state.format === 'image/webp'}
              onclick={() => (params.state.format = 'image/webp')}
            >
              WebP
            </button>
            <button
              type="button"
              class:active={params.state.format === 'image/jpeg'}
              onclick={() => (params.state.format = 'image/jpeg')}
            >
              JPEG
            </button>
            <button
              type="button"
              class:active={params.state.format === 'image/png'}
              onclick={() => (params.state.format = 'image/png')}
            >
              PNG
            </button>
          </div>

          {#if params.state.format !== 'image/png'}
            <div class="ctrl-row">
              <div class="ctrl-row-head">
                <span>{t('img.quality')}</span>
                <strong>{params.state.quality}%</strong>
              </div>
              <input
                type="range"
                min="10"
                max="100"
                class="range-full"
                bind:value={params.state.quality}
              />
              <div class="preset-pills">
                <button
                  type="button"
                  class="btn btn-sm"
                  class:btn-primary={params.state.quality === 92}
                  onclick={() => (params.state.quality = 92)}
                >
                  {t('img.qualityHigh')} 92%
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  class:btn-primary={params.state.quality === 82}
                  onclick={() => (params.state.quality = 82)}
                >
                  {t('img.qualityBalanced')} 82%
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  class:btn-primary={params.state.quality === 60}
                  onclick={() => (params.state.quality = 60)}
                >
                  {t('img.qualityCompact')} 60%
                </button>
              </div>
            </div>
          {/if}

          {#if params.state.format === 'image/jpeg'}
            <div class="ctrl-row-inline">
              <span>{t('img.bgFill')}</span>
              <div class="color-choices">
                <button
                  type="button"
                  class="color-dot"
                  style="background: #ffffff"
                  class:selected={bgFill === '#ffffff'}
                  onclick={() => (bgFill = '#ffffff')}
                  aria-label="White"
                ></button>
                <button
                  type="button"
                  class="color-dot"
                  style="background: #000000"
                  class:selected={bgFill === '#000000'}
                  onclick={() => (bgFill = '#000000')}
                  aria-label="Black"
                ></button>
                <input type="color" bind:value={bgFill} class="color-picker" />
              </div>
            </div>
          {/if}
        </section>

        <!-- Resize -->
        <section class="ctrl-card">
          <div class="field-label">{t('img.resizeSection')}</div>
          <div class="segmented full-width">
            <button
              type="button"
              class:active={params.state.resizeMode === 'original'}
              onclick={() => (params.state.resizeMode = 'original')}
            >
              {t('img.resizeOriginal')}
            </button>
            <button
              type="button"
              class:active={params.state.resizeMode === 'pixels'}
              onclick={() => {
                pixelW = effectiveSourceDims.w;
                pixelH = effectiveSourceDims.h;
                params.state.resizeMode = 'pixels';
              }}
            >
              {t('img.resizePixels')}
            </button>
            <button
              type="button"
              class:active={params.state.resizeMode === 'percent'}
              onclick={() => (params.state.resizeMode = 'percent')}
            >
              {t('img.resizePercent')}
            </button>
            <button
              type="button"
              class:active={params.state.resizeMode === 'max'}
              onclick={() => (params.state.resizeMode = 'max')}
            >
              {t('img.resizeMax')}
            </button>
          </div>

          {#if params.state.resizeMode === 'pixels'}
            <div class="pixel-grid">
              <label class="field-group">
                <span class="sub-label">{t('img.width')}</span>
                <input
                  type="number"
                  class="input"
                  min="1"
                  max="16000"
                  value={pixelW}
                  oninput={(e) => onPixelWidthInput(Number((e.target as HTMLInputElement).value))}
                />
              </label>
              <button
                type="button"
                class="btn btn-sm lock-btn"
                class:btn-primary={lockAspect}
                title={t('img.lockRatio')}
                onclick={() => (lockAspect = !lockAspect)}
              >
                <Icon name={lockAspect ? 'lock' : 'unlock'} size={14} />
              </button>
              <label class="field-group">
                <span class="sub-label">{t('img.height')}</span>
                <input
                  type="number"
                  class="input"
                  min="1"
                  max="16000"
                  value={pixelH}
                  oninput={(e) => onPixelHeightInput(Number((e.target as HTMLInputElement).value))}
                />
              </label>
            </div>
          {:else if params.state.resizeMode === 'percent'}
            <div class="ctrl-row">
              <div class="ctrl-row-head">
                <span>{t('img.scale')}</span>
                <strong>{params.state.scalePct}% ({outDims.w}×{outDims.h})</strong>
              </div>
              <input
                type="range"
                min="10"
                max="200"
                step="5"
                class="range-full"
                bind:value={params.state.scalePct}
              />
              <div class="preset-pills">
                {#each [25, 50, 75, 100, 150] as pct}
                  <button
                    type="button"
                    class="btn btn-sm"
                    class:btn-primary={params.state.scalePct === pct}
                    onclick={() => (params.state.scalePct = pct)}
                  >
                    {pct}%
                  </button>
                {/each}
              </div>
            </div>
          {:else if params.state.resizeMode === 'max'}
            <div class="max-grid">
              <label class="field-group">
                <span class="sub-label">{t('img.maxWidth')}</span>
                <input type="number" class="input" min="0" step="100" bind:value={params.state.maxWidth} />
              </label>
              <label class="field-group">
                <span class="sub-label">{t('img.maxHeight')}</span>
                <input type="number" class="input" min="0" step="100" bind:value={params.state.maxHeight} />
              </label>
            </div>
            <div class="sub-hint">{t('img.zeroUnlimited')}</div>
          {/if}
        </section>

        <!-- Crop Summary -->
        <section class="ctrl-card">
          <div class="field-label">{t('img.cropSection')}</div>
          <div class="crop-summary">
            {#if isCropped}
              <span class="badge badge-primary">
                {t('img.cropActive', { w: crop.w, h: crop.h, x: crop.x, y: crop.y })}
              </span>
            {:else}
              <span class="sub-hint">{t('img.cropNone')}</span>
            {/if}
          </div>
          <div class="preset-pills">
            <button type="button" class="btn btn-sm" onclick={enterCropMode}>
              <Icon name="crop" size={14} />
              {t('img.editCrop')}
            </button>
            {#if isCropped}
              <button type="button" class="btn btn-sm btn-danger" onclick={clearCrop}>
                {t('img.clearCrop')}
              </button>
            {/if}
          </div>
        </section>
      </aside>
    </div>
  </div>
{/if}

<style>
  .drop-hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    min-height: 280px;
    padding: 36px 24px;
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-md);
    cursor: pointer;
    text-align: center;
    transition: border-color 0.15s, background 0.15s;
  }

  .drop-hero:hover {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .drop-icon {
    width: 56px;
    height: 56px;
    border-radius: 14px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .drop-title {
    font-size: 16px;
    font-weight: 600;
    color: var(--text);
  }

  .drop-hint {
    font-size: 13px;
    color: var(--text-muted);
    max-width: 460px;
  }

  .drop-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    justify-content: center;
  }

  .studio-topbar {
    padding-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }

  .file-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .file-name {
    font-weight: 600;
    font-size: 14px;
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .studio-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 310px;
    gap: 16px;
    align-items: start;
  }

  @media (max-width: 920px) {
    .studio-grid {
      grid-template-columns: 1fr;
    }
  }

  .studio-main {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .viewport-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .segmented button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .transform-btns {
    display: flex;
    gap: 6px;
  }

  .viewport-stage {
    position: relative;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    min-height: 320px;
    padding: 14px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    user-select: none;
  }

  .checkerboard {
    background-color: var(--bg);
    background-image:
      linear-gradient(45deg, var(--bg-subtle) 25%, transparent 25%),
      linear-gradient(-45deg, var(--bg-subtle) 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, var(--bg-subtle) 75%),
      linear-gradient(-45deg, transparent 75%, var(--bg-subtle) 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  }

  .stage-img {
    display: block;
    max-width: 100%;
    max-height: 440px;
    object-fit: contain;
    border-radius: 4px;
    pointer-events: none;
  }

  .stage-badge {
    position: absolute;
    top: 10px;
    right: 10px;
  }

  /* Split Compare */
  .compare-wrap {
    position: relative;
    display: inline-block;
    max-width: 100%;
    cursor: ew-resize;
    touch-action: none;
  }

  .compare-before-clip {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .compare-before-clip .stage-img {
    width: 100%;
    height: 100%;
  }

  .split-divider {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: #ffffff;
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.45);
    transform: translateX(-1px);
    pointer-events: none;
  }

  .split-handle {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: 28px;
    height: 28px;
    border-radius: 999px;
    background: var(--primary);
    color: #ffffff;
    font-size: 12px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: var(--shadow-md);
  }

  .compare-tag {
    position: absolute;
    bottom: 8px;
    padding: 2px 8px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    background: rgba(15, 23, 42, 0.72);
    color: #ffffff;
    pointer-events: none;
  }

  .compare-tag-left {
    left: 8px;
  }

  .compare-tag-right {
    right: 8px;
  }

  /* Interactive Crop */
  .crop-stage {
    position: relative;
    display: inline-block;
    max-width: 100%;
    touch-action: none;
  }

  .crop-box {
    position: absolute;
    border: 2px solid #ffffff;
    box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.58);
    cursor: move;
  }

  .crop-grid {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(to right, rgba(255, 255, 255, 0.35) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255, 255, 255, 0.35) 1px, transparent 1px);
    background-size: 33.333% 33.333%;
    pointer-events: none;
  }

  .crop-dims-pill {
    position: absolute;
    top: 6px;
    left: 6px;
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 11px;
    font-family: var(--font-mono);
    background: rgba(15, 23, 42, 0.75);
    color: #ffffff;
    pointer-events: none;
  }

  .crop-handle {
    position: absolute;
    width: 12px;
    height: 12px;
    background: #ffffff;
    border: 2px solid var(--primary);
    border-radius: 2px;
  }

  .handle-nw { top: -6px; left: -6px; cursor: nwse-resize; }
  .handle-n  { top: -6px; left: 50%; transform: translateX(-50%); cursor: ns-resize; }
  .handle-ne { top: -6px; right: -6px; cursor: nesw-resize; }
  .handle-e  { top: 50%; right: -6px; transform: translateY(-50%); cursor: ew-resize; }
  .handle-se { bottom: -6px; right: -6px; cursor: nwse-resize; }
  .handle-s  { bottom: -6px; left: 50%; transform: translateX(-50%); cursor: ns-resize; }
  .handle-sw { bottom: -6px; left: -6px; cursor: nesw-resize; }
  .handle-w  { top: 50%; left: -6px; transform: translateY(-50%); cursor: ew-resize; }

  .crop-toolbar {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .crop-ratios,
  .crop-coords {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .coord-field {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .input-xs {
    width: 72px;
    padding: 4px 7px;
    font-size: 12px;
    font-family: var(--font-mono);
  }

  /* Sidebar Controls */
  .studio-sidebar {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .ctrl-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .full-width {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    width: 100%;
  }

  .full-width button {
    padding: 6px 4px;
    font-size: 12px;
    text-align: center;
    justify-content: center;
  }

  .ctrl-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .ctrl-row-head {
    display: flex;
    justify-content: space-between;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .ctrl-row-inline {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .range-full {
    width: 100%;
    accent-color: var(--primary);
  }

  .preset-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .color-choices {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .color-dot {
    width: 22px;
    height: 22px;
    border-radius: 999px;
    border: 2px solid var(--border-strong);
    padding: 0;
  }

  .color-dot.selected {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  .color-picker {
    width: 26px;
    height: 24px;
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: transparent;
    cursor: pointer;
  }

  .pixel-grid {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: 8px;
    align-items: end;
  }

  .lock-btn {
    height: 36px;
    padding: 0 8px;
  }

  .max-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .sub-label {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .sub-hint {
    font-size: 12px;
    color: var(--text-muted);
  }
</style>
