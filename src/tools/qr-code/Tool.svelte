<script lang="ts">
  import { onDestroy } from "svelte";
  import QRCode from "qrcode";
  import jsQR from "jsqr";
  import Icon from "../../lib/components/Icon.svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";

  type Mode = "generate" | "scan";
  type ErrorCorrection = "L" | "M" | "Q" | "H";

  const SAMPLE_TEXT = "https://pwautil.app";
  const MAX_QR_BYTES = 2953;

  const params = createToolParams<{
    mode: Mode;
    text: string;
    ec: ErrorCorrection;
    size: number;
    margin: number;
    fg: string;
    bg: string;
  }>({
    mode: "generate",
    text: "",
    ec: "M",
    size: 256,
    margin: 2,
    fg: "#000000",
    bg: "#ffffff",
  });

  // Generator state
  let qrCanvas = $state<HTMLCanvasElement | null>(null);
  let genError = $state("");
  let imageCopied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let selectedFile = $state<{ name: string; size: number; bytes: Uint8Array | null } | null>(null);
  let genFileInputEl = $state<HTMLInputElement | null>(null);

  let qrPayload = $derived<string | QRCode.QRCodeSegment[] | null>(
    selectedFile
      ? selectedFile.bytes
        ? [{ data: selectedFile.bytes, mode: "byte" }]
        : null
      : params.state.text || null,
  );
  let hasGenInput = $derived(Boolean(selectedFile || params.state.text));
  let canExport = $derived(Boolean(qrPayload && !genError));

  // Scanner state
  let previewCanvas = $state<HTMLCanvasElement | null>(null);
  let videoEl = $state<HTMLVideoElement | null>(null);
  let hasPreview = $state(false);
  let scanResult = $state("");
  let scanError = $state("");
  let cameraActive = $state(false);
  let facingMode = $state<"environment" | "user">("environment");

  let mediaStream: MediaStream | null = null;
  let rafId: number | null = null;
  let lastScanTick = 0;
  let offscreenCanvas: HTMLCanvasElement | null = null;

  // Generate QR code whenever inputs change
  $effect(() => {
    params.syncToUrl();
    if (params.state.mode !== "generate") return;

    const payload = qrPayload;
    const file = selectedFile;
    const canvas = qrCanvas;
    if (!payload || !canvas) {
      if (!file || file.bytes !== null) {
        genError = "";
      }
      return;
    }

    const size = Math.min(512, Math.max(128, Number(params.state.size) || 256));
    const margin = Math.min(8, Math.max(0, Number(params.state.margin) || 0));

    let cancelled = false;
    QRCode.toCanvas(canvas, payload, {
      errorCorrectionLevel: params.state.ec,
      width: size,
      margin,
      color: {
        dark: params.state.fg || "#000000",
        light: params.state.bg || "#ffffff",
      },
    })
      .then(() => {
        if (cancelled) return;
        genError = "";
        const label = file ? file.name : params.state.text;
        historyStore.recordDebounced("qr-code", {
          summary: `${t("qr.tabGenerate")}: ${label.slice(0, 40)}`,
          inputPreview: file ? `${file.name} (${formatBytes(file.size)})` : params.state.text,
          outputPreview: `${size}×${size}px (${params.state.ec})`,
          params: { ...params.state, ...(file ? { text: "" } : {}) },
        });
      })
      .catch((err) => {
        if (!cancelled) {
          genError = err instanceof Error ? err.message : String(err);
        }
      });

    return () => {
      cancelled = true;
    };
  });

  // Stop camera if user switches away from scan mode
  $effect(() => {
    if (params.state.mode !== "scan" && cameraActive) {
      stopCamera();
    }
  });

  onDestroy(() => {
    stopCamera();
    if (copyTimer) clearTimeout(copyTimer);
  });

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  async function loadGenFile(file: File | undefined) {
    if (!file) return;
    if (file.size === 0) {
      selectedFile = { name: file.name, size: 0, bytes: null };
      genError = t("qr.fileEmpty");
      return;
    }
    if (file.size > MAX_QR_BYTES) {
      selectedFile = { name: file.name, size: file.size, bytes: null };
      genError = t("qr.fileTooLarge", { size: formatBytes(file.size) });
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      selectedFile = {
        name: file.name,
        size: file.size,
        bytes: new Uint8Array(buf),
      };
      genError = "";
    } catch (err) {
      genError = err instanceof Error ? err.message : String(err);
    }
  }

  function clearGenFile() {
    selectedFile = null;
    if (genFileInputEl) {
      genFileInputEl.value = "";
    }
  }

  function handleGenFileInput(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    loadGenFile(input.files?.[0]);
    input.value = "";
  }

  function handleGenDrop(e: DragEvent) {
    e.preventDefault();
    loadGenFile(e.dataTransfer?.files?.[0]);
  }

  function downloadPng() {
    if (!qrCanvas || !canExport) return;
    const a = document.createElement("a");
    a.href = qrCanvas.toDataURL("image/png");
    a.download = "qrcode.png";
    a.click();
  }

  async function downloadSvg() {
    if (!qrPayload || !canExport) return;
    try {
      const size = Math.min(512, Math.max(128, Number(params.state.size) || 256));
      const margin = Math.min(8, Math.max(0, Number(params.state.margin) || 0));
      const svg = await QRCode.toString(qrPayload, {
        type: "svg",
        errorCorrectionLevel: params.state.ec,
        width: size,
        margin,
        color: {
          dark: params.state.fg || "#000000",
          light: params.state.bg || "#ffffff",
        },
      });
      const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "qrcode.svg";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      genError = err instanceof Error ? err.message : String(err);
    }
  }

  async function copyQrImage() {
    if (!qrCanvas || !canExport) return;
    try {
      const blob = await new Promise<Blob | null>((resolve) => qrCanvas?.toBlob(resolve, "image/png"));
      if (!blob || !navigator.clipboard?.write) return;
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      imageCopied = true;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        imageCopied = false;
      }, 1500);
    } catch {
      // Clipboard image write may be unsupported in some browsers
    }
  }

  function resetColors() {
    params.state.fg = "#000000";
    params.state.bg = "#ffffff";
  }

  // --- Scanner logic ---
  function drawBoundingBox(
    ctx: CanvasRenderingContext2D,
    loc: ReturnType<typeof jsQR> extends infer R ? (R extends { location: infer L } ? L : never) : never,
  ) {
    ctx.save();
    ctx.strokeStyle = "#22c55e";
    ctx.lineWidth = Math.max(3, Math.round(ctx.canvas.width / 120));
    ctx.beginPath();
    ctx.moveTo(loc.topLeftCorner.x, loc.topLeftCorner.y);
    ctx.lineTo(loc.topRightCorner.x, loc.topRightCorner.y);
    ctx.lineTo(loc.bottomRightCorner.x, loc.bottomRightCorner.y);
    ctx.lineTo(loc.bottomLeftCorner.x, loc.bottomLeftCorner.y);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  async function decodeImageSource(
    source: HTMLImageElement | HTMLVideoElement,
    width: number,
    height: number,
    sourceLabel: string,
  ) {
    hasPreview = true;
    scanError = "";
    scanResult = "";

    // Wait a microtask if previewCanvas was just mounted
    await Promise.resolve();
    const canvas = previewCanvas;
    if (!canvas) return;

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    ctx.drawImage(source, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    const code = jsQR(imageData.data, width, height, { inversionAttempts: "attemptBoth" });

    if (code && code.data) {
      drawBoundingBox(ctx, code.location);
      recordScanSuccess(code.data, sourceLabel);
      return;
    }

    // Fallback to native BarcodeDetector if available
    if ("BarcodeDetector" in window) {
      try {
        const Detector = (
          window as unknown as {
            BarcodeDetector: new (opts: { formats: string[] }) => {
              detect: (img: ImageBitmapSource) => Promise<{ rawValue: string }[]>;
            };
          }
        ).BarcodeDetector;
        const detector = new Detector({ formats: ["qr_code"] });
        const detected = await detector.detect(canvas);
        if (detected.length > 0 && detected[0].rawValue) {
          recordScanSuccess(detected[0].rawValue, sourceLabel);
          return;
        }
      } catch {
        // Ignore BarcodeDetector errors and fall through
      }
    }

    scanError = t("qr.noQrFound");
  }

  function recordScanSuccess(data: string, sourceLabel: string) {
    scanResult = data;
    scanError = "";
    historyStore.recordDebounced("qr-code", {
      summary: `${t("qr.tabScan")} (${sourceLabel}): ${data.slice(0, 40)}`,
      inputPreview: sourceLabel,
      outputPreview: data,
      params: { ...params.state, mode: "scan" },
    });
  }

  async function handleImageFile(file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    stopCamera();
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      await decodeImageSource(img, img.naturalWidth, img.naturalHeight, file.name);
    } catch (err) {
      scanError = err instanceof Error ? err.message : String(err);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function handleFileInput(e: Event) {
    const input = e.target as HTMLInputElement;
    handleImageFile(input.files?.[0]);
    input.value = "";
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) handleImageFile(file);
  }

  function handlePaste(e: ClipboardEvent) {
    if (params.state.mode !== "scan") return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          handleImageFile(file);
          break;
        }
      }
    }
  }

  async function startCamera() {
    scanError = "";
    scanResult = "";
    hasPreview = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      scanError = t("qr.cameraUnsupported");
      return;
    }

    stopCamera();
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facingMode } },
        audio: false,
      });
      cameraActive = true;
      await Promise.resolve();
      if (videoEl) {
        videoEl.srcObject = mediaStream;
        await videoEl.play();
        lastScanTick = 0;
        rafId = requestAnimationFrame(scanVideoLoop);
      }
    } catch (err) {
      stopCamera();
      const msg = err instanceof Error ? err.message : String(err);
      scanError = t("qr.cameraError", { msg });
    }
  }

  function stopCamera() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        track.stop();
      }
      mediaStream = null;
    }
    if (videoEl) {
      videoEl.srcObject = null;
    }
    cameraActive = false;
  }

  function switchCamera() {
    facingMode = facingMode === "environment" ? "user" : "environment";
    if (cameraActive) {
      startCamera();
    }
  }

  function scanVideoLoop(ts: number) {
    if (!cameraActive || !videoEl) return;

    if (ts - lastScanTick >= 150 && videoEl.readyState >= videoEl.HAVE_ENOUGH_DATA) {
      lastScanTick = ts;
      const w = videoEl.videoWidth;
      const h = videoEl.videoHeight;
      if (w > 0 && h > 0) {
        if (!offscreenCanvas) offscreenCanvas = document.createElement("canvas");
        offscreenCanvas.width = w;
        offscreenCanvas.height = h;
        const ctx = offscreenCanvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(videoEl, 0, 0, w, h);
          const imageData = ctx.getImageData(0, 0, w, h);
          const code = jsQR(imageData.data, w, h, { inversionAttempts: "attemptBoth" });
          if (code && code.data) {
            // Freeze frame onto preview canvas and stop camera
            hasPreview = true;
            Promise.resolve().then(() => {
              if (previewCanvas) {
                previewCanvas.width = w;
                previewCanvas.height = h;
                const pCtx = previewCanvas.getContext("2d");
                if (pCtx) {
                  pCtx.drawImage(offscreenCanvas!, 0, 0);
                  drawBoundingBox(pCtx, code.location);
                }
              }
            });
            stopCamera();
            recordScanSuccess(code.data, "Camera");
            return;
          }
        }
      }
    }
    rafId = requestAnimationFrame(scanVideoLoop);
  }

  async function capturePhoto() {
    if (!cameraActive || !videoEl || videoEl.videoWidth === 0) return;
    const w = videoEl.videoWidth;
    const h = videoEl.videoHeight;
    // Copy frame before stopping camera
    if (!offscreenCanvas) offscreenCanvas = document.createElement("canvas");
    offscreenCanvas.width = w;
    offscreenCanvas.height = h;
    const oCtx = offscreenCanvas.getContext("2d");
    if (!oCtx) return;
    oCtx.drawImage(videoEl, 0, 0, w, h);

    stopCamera();
    hasPreview = true;
    scanError = "";
    scanResult = "";

    await Promise.resolve();
    const canvas = previewCanvas;
    if (!canvas) return;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(offscreenCanvas, 0, 0);

    const imageData = ctx.getImageData(0, 0, w, h);
    const code = jsQR(imageData.data, w, h, { inversionAttempts: "attemptBoth" });
    if (code && code.data) {
      drawBoundingBox(ctx, code.location);
      recordScanSuccess(code.data, "Camera Photo");
    } else {
      scanError = t("qr.noQrFound");
    }
  }

  let detectedUrl = $derived.by(() => {
    const trimmed = scanResult.trim();
    if (!trimmed) return "";
    try {
      const u = new URL(trimmed);
      return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
    } catch {
      return "";
    }
  });
</script>

<svelte:window onpaste={handlePaste} />

<div class="panel">
  <div class="toolbar">
    <div class="segmented" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={params.state.mode === "generate"}
        class:active={params.state.mode === "generate"}
        onclick={() => (params.state.mode = "generate")}
      >
        {t("qr.tabGenerate")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={params.state.mode === "scan"}
        class:active={params.state.mode === "scan"}
        onclick={() => (params.state.mode = "scan")}
      >
        {t("qr.tabScan")}
      </button>
    </div>

    {#if params.state.mode === "generate"}
      <div class="toolbar-spacer"></div>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => {
          clearGenFile();
          params.state.text = SAMPLE_TEXT;
        }}
      >
        {t("common.sample")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        disabled={!hasGenInput}
        onclick={() => {
          clearGenFile();
          params.state.text = "";
          genError = "";
        }}
      >
        {t("common.clear")}
      </button>
    {/if}
  </div>

  {#if params.state.mode === "generate"}
    <div class="split-grid">
      <div
        class="field-group"
        role="region"
        aria-label={t("common.input")}
        ondragover={(e) => e.preventDefault()}
        ondrop={handleGenDrop}
      >
        <div class="field-header">
          <span class="field-label">{selectedFile ? t("qr.fileInput") : t("common.input")}</span>
          <div class="action-row">
            <input bind:this={genFileInputEl} type="file" style="display: none" onchange={handleGenFileInput} />
            <button type="button" class="btn btn-sm" onclick={() => genFileInputEl?.click()}>
              {t("qr.selectFile")}
            </button>
            {#if !selectedFile}
              <CopyButton text={params.state.text} />
            {/if}
          </div>
        </div>
        {#if selectedFile}
          <div class="file-card">
            <div class="file-info">
              <span class="file-name mono">{selectedFile.name}</span>
              <span class="badge">{formatBytes(selectedFile.size)}</span>
            </div>
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => {
                clearGenFile();
                genError = "";
              }}
            >
              {t("qr.clearFile")}
            </button>
          </div>
        {:else}
          <textarea class="textarea mono" placeholder={t("qr.inputPlaceholder")} bind:value={params.state.text}
          ></textarea>
        {/if}

        <div class="options-grid">
          <label class="opt-item">
            <span>{t("qr.errorCorrection")}</span>
            <select class="select" bind:value={params.state.ec}>
              <option value="L">{t("qr.ecL")}</option>
              <option value="M">{t("qr.ecM")}</option>
              <option value="Q">{t("qr.ecQ")}</option>
              <option value="H">{t("qr.ecH")}</option>
            </select>
          </label>

          <label class="opt-item">
            <span>{t("qr.size")} ({params.state.size}px)</span>
            <input type="range" min="128" max="512" step="16" bind:value={params.state.size} />
          </label>

          <label class="opt-item">
            <span>{t("qr.margin")} ({params.state.margin})</span>
            <input type="range" min="0" max="6" step="1" bind:value={params.state.margin} />
          </label>

          <div class="opt-colors">
            <label class="color-pick">
              <span>{t("qr.fgColor")}</span>
              <input type="color" bind:value={params.state.fg} />
            </label>
            <label class="color-pick">
              <span>{t("qr.bgColor")}</span>
              <input type="color" bind:value={params.state.bg} />
            </label>
            <button type="button" class="btn btn-sm btn-ghost" onclick={resetColors}>
              {t("common.reset")}
            </button>
          </div>
        </div>
      </div>

      <div class="field-group">
        <div class="field-header">
          <span class="field-label">{t("common.output")}</span>
          <div class="action-row">
            <button type="button" class="btn btn-sm" disabled={!canExport} onclick={copyQrImage}>
              <Icon name={imageCopied ? "check" : "copy"} size={14} />
              <span>{imageCopied ? t("qr.imageCopied") : t("qr.copyImage")}</span>
            </button>
            <button type="button" class="btn btn-sm" disabled={!canExport} onclick={downloadSvg}>
              <Icon name="download" size={14} />
              <span>{t("qr.downloadSvg")}</span>
            </button>
            <button type="button" class="btn btn-primary btn-sm" disabled={!canExport} onclick={downloadPng}>
              <Icon name="download" size={14} />
              <span>{t("qr.downloadPng")}</span>
            </button>
          </div>
        </div>

        <div class="qr-preview-box">
          {#if qrPayload}
            <canvas bind:this={qrCanvas} class="qr-canvas"></canvas>
          {:else}
            <div class="empty-hint">
              <Icon name="qr-code" size={44} />
              <p>{t("qr.emptyHint")}</p>
            </div>
          {/if}
        </div>

        {#if genError}
          <div class="alert alert-error">{genError}</div>
        {/if}
      </div>
    </div>
  {:else}
    <div class="scan-controls">
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <label class="drop-zone" ondragover={(e) => e.preventDefault()} ondrop={handleDrop}>
        <input type="file" accept="image/*" onchange={handleFileInput} />
        <Icon name="upload" size={22} />
        <div class="drop-text">
          <strong>{t("qr.uploadTitle")}</strong>
          <span>{t("qr.uploadHint")}</span>
        </div>
      </label>

      <div class="camera-bar">
        {#if !cameraActive}
          <button type="button" class="btn btn-primary" onclick={startCamera}>
            <Icon name="camera" size={16} />
            <span>{t("qr.openCamera")}</span>
          </button>
        {:else}
          <button type="button" class="btn btn-primary" onclick={capturePhoto}>
            <Icon name="camera" size={16} />
            <span>{t("qr.capturePhoto")}</span>
          </button>
          <button type="button" class="btn" onclick={switchCamera}>
            <Icon name="refresh" size={15} />
            <span>{t("qr.switchCamera")}</span>
          </button>
          <button type="button" class="btn btn-danger" onclick={stopCamera}>
            <Icon name="x" size={15} />
            <span>{t("qr.closeCamera")}</span>
          </button>
        {/if}

        {#if hasPreview && !cameraActive}
          <button type="button" class="btn" onclick={startCamera}>
            <Icon name="camera" size={15} />
            <span>{t("qr.retake")}</span>
          </button>
        {/if}
      </div>
    </div>

    {#if cameraActive}
      <div class="media-stage">
        <!-- svelte-ignore a11y_media_has_caption -->
        <video bind:this={videoEl} playsinline muted class="camera-video"></video>
        <p class="stage-hint">{t("qr.scanningHint")}</p>
      </div>
    {:else if hasPreview}
      <div class="media-stage">
        <canvas bind:this={previewCanvas} class="scan-preview-canvas"></canvas>
      </div>
    {/if}

    {#if scanError}
      <div class="alert alert-error">{scanError}</div>
    {/if}

    {#if scanResult}
      <div class="result-box">
        <div class="field-header">
          <span class="field-label">{t("qr.scanResult")}</span>
          <div class="action-row">
            {#if detectedUrl}
              <a href={detectedUrl} target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">
                <Icon name="link" size={14} />
                <span>{t("qr.openLink")}</span>
              </a>
            {/if}
            <CopyButton text={scanResult} />
          </div>
        </div>
        <pre class="result-text mono">{scanResult}</pre>
      </div>
    {/if}
  {/if}
</div>

<style>
  .options-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 12px;
    margin-top: 8px;
    padding: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .opt-item {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .opt-colors {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
  }

  .color-pick {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .color-pick input[type="color"] {
    width: 30px;
    height: 26px;
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: transparent;
    cursor: pointer;
  }

  .action-row {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .file-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    background: var(--bg);
    border: 1px dashed var(--border);
    border-radius: var(--radius-sm);
    padding: 12px 14px;
  }

  .file-info {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .file-name {
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .qr-preview-box {
    flex: 1;
    min-height: 290px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 18px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .qr-canvas {
    max-width: 100%;
    height: auto;
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-sm);
  }

  .empty-hint {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: var(--text-muted);
    text-align: center;
    font-size: 13px;
  }

  .empty-hint p {
    margin: 0;
  }

  .scan-controls {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .drop-zone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 112px;
    padding: 20px;
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-md);
    color: var(--text-secondary);
    cursor: pointer;
    text-align: center;
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .drop-zone:hover {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .drop-zone input {
    display: none;
  }

  .drop-text {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .drop-text strong {
    font-size: 14px;
    color: var(--text);
  }

  .drop-text span {
    font-size: 12px;
    color: var(--text-muted);
  }

  .camera-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .media-stage {
    margin-top: 14px;
    padding: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }

  .camera-video,
  .scan-preview-canvas {
    max-width: 100%;
    max-height: 400px;
    border-radius: var(--radius-sm);
    object-fit: contain;
    background: #000;
  }

  .stage-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .result-box {
    margin-top: 14px;
    padding: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .result-text {
    margin: 8px 0 0;
    padding: 10px 12px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    white-space: pre-wrap;
    word-break: break-all;
    user-select: all;
  }
</style>
