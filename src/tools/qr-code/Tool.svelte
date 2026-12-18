<script lang="ts">
  import { onDestroy } from "svelte";
  import QRCode from "qrcode";
  import jsQR from "jsqr";
  import Icon from "../../lib/components/Icon.svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { buildQrText, parseQrPayload, type QrContentType, type WifiSecurity } from "./qr-payload";
  import {
    BARCODE_FORMATS,
    decodeWithZxing,
    renderBarcodeToCanvas,
    renderBarcodeToSvg,
    type BarcodeFormatId,
  } from "./barcode";

  type Mode = "generate" | "scan";
  type CodeKind = "qr" | "barcode";
  type ErrorCorrection = "L" | "M" | "Q" | "H";

  const SAMPLE_TEXT = "https://pwautil.app";
  const MAX_QR_BYTES = 2953;

  const QR_TYPES: { id: QrContentType; labelKey: string }[] = [
    { id: "text", labelKey: "qr.typeText" },
    { id: "wifi", labelKey: "qr.typeWifi" },
    { id: "totp", labelKey: "qr.typeTotp" },
    { id: "phone", labelKey: "qr.typePhone" },
    { id: "sms", labelKey: "qr.typeSms" },
    { id: "email", labelKey: "qr.typeEmail" },
    { id: "bitcoin", labelKey: "qr.typeBitcoin" },
  ];

  const params = createToolParams<{
    mode: Mode;
    codeKind: CodeKind;
    qrType: QrContentType;
    text: string;
    wifiSec: WifiSecurity;
    wifiSsid: string;
    wifiPass: string;
    wifiHidden: boolean;
    totpIssuer: string;
    totpAccount: string;
    totpSecret: string;
    phone: string;
    smsPhone: string;
    smsBody: string;
    emailTo: string;
    emailSubject: string;
    emailBody: string;
    btcAddress: string;
    btcAmount: string;
    btcLabel: string;
    btcMessage: string;
    ec: ErrorCorrection;
    size: number;
    margin: number;
    fg: string;
    bg: string;
    barcodeFormat: BarcodeFormatId;
    barcodeText: string;
    barcodeWidth: number;
    barcodeHeight: number;
    barcodeMargin: number;
    barcodeDisplayValue: boolean;
    barcodeFontSize: number;
  }>({
    mode: "generate",
    codeKind: "qr",
    qrType: "text",
    text: "",
    wifiSec: "WPA",
    wifiSsid: "",
    wifiPass: "",
    wifiHidden: false,
    totpIssuer: "",
    totpAccount: "",
    totpSecret: "",
    phone: "",
    smsPhone: "",
    smsBody: "",
    emailTo: "",
    emailSubject: "",
    emailBody: "",
    btcAddress: "",
    btcAmount: "",
    btcLabel: "",
    btcMessage: "",
    ec: "M",
    size: 256,
    margin: 2,
    fg: "#000000",
    bg: "#ffffff",
    barcodeFormat: "CODE128",
    barcodeText: "",
    barcodeWidth: 2,
    barcodeHeight: 100,
    barcodeMargin: 10,
    barcodeDisplayValue: true,
    barcodeFontSize: 18,
  });

  // Generator state
  let qrCanvas = $state<HTMLCanvasElement | null>(null);
  let genError = $state("");
  let imageCopied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let selectedFile = $state<{ name: string; size: number; bytes: Uint8Array | null } | null>(null);
  let genFileInputEl = $state<HTMLInputElement | null>(null);

  let activeBarcodeMeta = $derived(
    BARCODE_FORMATS.find((f) => f.id === params.state.barcodeFormat) ?? BARCODE_FORMATS[0],
  );
  let generatedText = $derived(buildQrText(params.state));
  let qrPayload = $derived<string | QRCode.QRCodeSegment[] | null>(
    selectedFile
      ? selectedFile.bytes
        ? [{ data: selectedFile.bytes, mode: "byte" }]
        : null
      : generatedText || null,
  );
  let hasPreviewTarget = $derived(
    params.state.codeKind === "barcode" ? Boolean(params.state.barcodeText.trim()) : Boolean(qrPayload),
  );
  let hasGenInput = $derived(
    params.state.codeKind === "barcode"
      ? Boolean(params.state.barcodeText)
      : Boolean(selectedFile || generatedText || hasActiveTypeFields()),
  );
  let canExport = $derived(hasPreviewTarget && !genError);

  function hasActiveTypeFields(): boolean {
    const s = params.state;
    switch (s.qrType) {
      case "wifi":
        return Boolean(s.wifiSsid || s.wifiPass || s.wifiHidden);
      case "totp":
        return Boolean(s.totpSecret || s.totpIssuer || s.totpAccount);
      case "phone":
        return Boolean(s.phone);
      case "sms":
        return Boolean(s.smsPhone || s.smsBody);
      case "email":
        return Boolean(s.emailTo || s.emailSubject || s.emailBody);
      case "bitcoin":
        return Boolean(s.btcAddress || s.btcAmount || s.btcLabel || s.btcMessage);
      case "text":
      default:
        return Boolean(s.text);
    }
  }

  function fillSampleForType() {
    clearGenFile();
    genError = "";
    const s = params.state;
    if (s.codeKind === "barcode") {
      s.barcodeText = activeBarcodeMeta.sample;
      return;
    }
    switch (s.qrType) {
      case "wifi":
        s.wifiSec = "WPA";
        s.wifiSsid = "HomeWiFi";
        s.wifiPass = "secret123";
        s.wifiHidden = false;
        break;
      case "totp":
        s.totpIssuer = "Issuer";
        s.totpAccount = "Account";
        s.totpSecret = "BASE32SECRET";
        break;
      case "phone":
        s.phone = "+81312345678";
        break;
      case "sms":
        s.smsPhone = "+819012345678";
        s.smsBody = "Hello there";
        break;
      case "email":
        s.emailTo = "info@example.com";
        s.emailSubject = "";
        s.emailBody = "";
        break;
      case "bitcoin":
        s.btcAddress = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
        s.btcAmount = "0.01";
        s.btcLabel = "";
        s.btcMessage = "";
        break;
      case "text":
      default:
        s.text = SAMPLE_TEXT;
        break;
    }
  }

  function clearActiveType() {
    clearGenFile();
    genError = "";
    const s = params.state;
    if (s.codeKind === "barcode") {
      s.barcodeText = "";
      return;
    }
    switch (s.qrType) {
      case "wifi":
        s.wifiSec = "WPA";
        s.wifiSsid = "";
        s.wifiPass = "";
        s.wifiHidden = false;
        break;
      case "totp":
        s.totpIssuer = "";
        s.totpAccount = "";
        s.totpSecret = "";
        break;
      case "phone":
        s.phone = "";
        break;
      case "sms":
        s.smsPhone = "";
        s.smsBody = "";
        break;
      case "email":
        s.emailTo = "";
        s.emailSubject = "";
        s.emailBody = "";
        break;
      case "bitcoin":
        s.btcAddress = "";
        s.btcAmount = "";
        s.btcLabel = "";
        s.btcMessage = "";
        break;
      case "text":
      default:
        s.text = "";
        break;
    }
  }

  // Scanner state
  let previewCanvas = $state<HTMLCanvasElement | null>(null);
  let videoEl = $state<HTMLVideoElement | null>(null);
  let hasPreview = $state(false);
  let scanResult = $state("");
  let scanFormat = $state("");
  let scanError = $state("");
  let cameraActive = $state(false);
  let facingMode = $state<"environment" | "user">("environment");

  let mediaStream: MediaStream | null = null;
  let rafId: number | null = null;
  let lastScanTick = 0;
  let offscreenCanvas: HTMLCanvasElement | null = null;

  // Generate QR code or barcode whenever inputs change
  $effect(() => {
    params.syncToUrl();
    if (params.state.mode !== "generate") return;

    const canvas = qrCanvas;

    if (params.state.codeKind === "barcode") {
      const bcText = params.state.barcodeText.trim();
      if (!bcText || !canvas) {
        genError = "";
        return;
      }
      try {
        renderBarcodeToCanvas(canvas, bcText, {
          format: params.state.barcodeFormat,
          width: params.state.barcodeWidth,
          height: params.state.barcodeHeight,
          margin: params.state.barcodeMargin,
          displayValue: params.state.barcodeDisplayValue,
          fontSize: params.state.barcodeFontSize,
          lineColor: params.state.fg || "#000000",
          background: params.state.bg || "#ffffff",
        });
        genError = "";
        historyStore.recordDebounced("qr-code", {
          summary: `${t("qr.kindBarcode")} (${activeBarcodeMeta.label}): ${bcText.slice(0, 40)}`,
          inputPreview: bcText,
          outputPreview: `${activeBarcodeMeta.label}`,
          params: { ...params.state },
        });
      } catch {
        // Clear stale canvas pixels if validation failed
        const ctx = canvas.getContext("2d");
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
        genError = t("qr.barcodeInvalid", { format: activeBarcodeMeta.label });
      }
      return;
    }

    const payload = qrPayload;
    const file = selectedFile;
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
        const label = file ? file.name : generatedText;
        historyStore.recordDebounced("qr-code", {
          summary: `${t("qr.tabGenerate")}: ${label.slice(0, 40)}`,
          inputPreview: file ? `${file.name} (${formatBytes(file.size)})` : generatedText,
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
    a.download = params.state.codeKind === "barcode" ? "barcode.png" : "qrcode.png";
    a.click();
  }

  async function downloadSvg() {
    if (!canExport) return;
    try {
      let svg: string;
      if (params.state.codeKind === "barcode") {
        const bcText = params.state.barcodeText.trim();
        if (!bcText) return;
        svg = renderBarcodeToSvg(bcText, {
          format: params.state.barcodeFormat,
          width: params.state.barcodeWidth,
          height: params.state.barcodeHeight,
          margin: params.state.barcodeMargin,
          displayValue: params.state.barcodeDisplayValue,
          fontSize: params.state.barcodeFontSize,
          lineColor: params.state.fg || "#000000",
          background: params.state.bg || "#ffffff",
        });
      } else {
        if (!qrPayload) return;
        const size = Math.min(512, Math.max(128, Number(params.state.size) || 256));
        const margin = Math.min(8, Math.max(0, Number(params.state.margin) || 0));
        svg = await QRCode.toString(qrPayload, {
          type: "svg",
          errorCorrectionLevel: params.state.ec,
          width: size,
          margin,
          color: {
            dark: params.state.fg || "#000000",
            light: params.state.bg || "#ffffff",
          },
        });
      }
      const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = params.state.codeKind === "barcode" ? "barcode.svg" : "qrcode.svg";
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

  function drawZxingOverlay(ctx: CanvasRenderingContext2D, points: { x: number; y: number }[]) {
    if (points.length === 0) return;
    ctx.save();
    ctx.strokeStyle = "#22c55e";
    ctx.fillStyle = "#22c55e";
    const lw = Math.max(3, Math.round(ctx.canvas.width / 120));
    ctx.lineWidth = lw;
    if (points.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
      ctx.closePath();
      ctx.stroke();
    } else if (points.length === 2) {
      // 1D barcode: draw scan line across endpoints + endpoint circles
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      ctx.lineTo(points[1].x, points[1].y);
      ctx.stroke();
      for (const p of points) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, lw * 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  interface DecodedCode {
    text: string;
    format: string;
    qrLocation?: ReturnType<typeof jsQR> extends infer R ? (R extends { location: infer L } ? L : never) : never;
    zxingPoints?: { x: number; y: number }[];
  }

  function decodeSyncFromImageData(imageData: ImageData, width: number, height: number): DecodedCode | null {
    const qr = jsQR(imageData.data, width, height, { inversionAttempts: "attemptBoth" });
    if (qr && qr.data) {
      return { text: qr.data, format: "QR Code", qrLocation: qr.location };
    }
    const zxing = decodeWithZxing(imageData, width, height);
    if (zxing) {
      return { text: zxing.text, format: zxing.format, zxingPoints: zxing.points };
    }
    return null;
  }

  async function decodeWithNativeDetector(canvas: HTMLCanvasElement): Promise<DecodedCode | null> {
    if (!("BarcodeDetector" in window)) return null;
    try {
      const Detector = (
        window as unknown as {
          BarcodeDetector: {
            getSupportedFormats?: () => Promise<string[]>;
            new (opts?: { formats: string[] }): {
              detect: (img: ImageBitmapSource) => Promise<{ rawValue: string; format?: string }[]>;
            };
          };
        }
      ).BarcodeDetector;
      const formats = Detector.getSupportedFormats
        ? await Detector.getSupportedFormats()
        : [
            "qr_code",
            "code_128",
            "code_39",
            "code_93",
            "codabar",
            "ean_13",
            "ean_8",
            "itf",
            "upc_a",
            "upc_e",
            "data_matrix",
            "aztec",
            "pdf417",
          ];
      const detector = new Detector({ formats });
      const detected = await detector.detect(canvas);
      if (detected.length > 0 && detected[0].rawValue) {
        return {
          text: detected[0].rawValue,
          format: detected[0].format ? detected[0].format.toUpperCase() : "Barcode",
        };
      }
    } catch {
      // Ignore BarcodeDetector errors and fall through
    }
    return null;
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
    scanFormat = "";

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
    const decoded = decodeSyncFromImageData(imageData, width, height) ?? (await decodeWithNativeDetector(canvas));

    if (decoded) {
      if (decoded.qrLocation) {
        drawBoundingBox(ctx, decoded.qrLocation);
      } else if (decoded.zxingPoints) {
        drawZxingOverlay(ctx, decoded.zxingPoints);
      }
      recordScanSuccess(decoded.text, sourceLabel, decoded.format);
      return;
    }

    scanError = t("qr.noQrFound");
  }

  function recordScanSuccess(data: string, sourceLabel: string, format = "") {
    scanResult = data;
    scanFormat = format;
    scanError = "";
    historyStore.recordDebounced("qr-code", {
      summary: `${t("qr.tabScan")} (${format || sourceLabel}): ${data.slice(0, 40)}`,
      inputPreview: format ? `${sourceLabel} · ${format}` : sourceLabel,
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
    scanFormat = "";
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
          const decoded = decodeSyncFromImageData(imageData, w, h);
          if (decoded) {
            // Freeze frame onto preview canvas and stop camera
            hasPreview = true;
            Promise.resolve().then(() => {
              if (previewCanvas) {
                previewCanvas.width = w;
                previewCanvas.height = h;
                const pCtx = previewCanvas.getContext("2d");
                if (pCtx) {
                  pCtx.drawImage(offscreenCanvas!, 0, 0);
                  if (decoded.qrLocation) {
                    drawBoundingBox(pCtx, decoded.qrLocation);
                  } else if (decoded.zxingPoints) {
                    drawZxingOverlay(pCtx, decoded.zxingPoints);
                  }
                }
              }
            });
            stopCamera();
            recordScanSuccess(decoded.text, "Camera", decoded.format);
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
    scanFormat = "";

    await Promise.resolve();
    const canvas = previewCanvas;
    if (!canvas) return;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(offscreenCanvas, 0, 0);

    const imageData = ctx.getImageData(0, 0, w, h);
    const decoded = decodeSyncFromImageData(imageData, w, h) ?? (await decodeWithNativeDetector(canvas));
    if (decoded) {
      if (decoded.qrLocation) {
        drawBoundingBox(ctx, decoded.qrLocation);
      } else if (decoded.zxingPoints) {
        drawZxingOverlay(ctx, decoded.zxingPoints);
      }
      recordScanSuccess(decoded.text, "Camera Photo", decoded.format);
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

  let parsedScan = $derived(scanResult ? parseQrPayload(scanResult) : null);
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
      <div class="segmented" role="tablist" aria-label={t("qr.codeKindLabel")}>
        <button
          type="button"
          role="tab"
          aria-selected={params.state.codeKind === "qr"}
          class:active={params.state.codeKind === "qr"}
          onclick={() => {
            genError = "";
            params.state.codeKind = "qr";
          }}
        >
          {t("qr.kindQr")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={params.state.codeKind === "barcode"}
          class:active={params.state.codeKind === "barcode"}
          onclick={() => {
            genError = "";
            params.state.codeKind = "barcode";
          }}
        >
          {t("qr.kindBarcode")}
        </button>
      </div>
      <div class="toolbar-spacer"></div>
      <button type="button" class="btn btn-sm" onclick={fillSampleForType}>
        {t("common.sample")}
      </button>
      <button type="button" class="btn btn-sm" disabled={!hasGenInput} onclick={clearActiveType}>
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
        {#if params.state.codeKind === "barcode"}
          <div class="field-header">
            <span class="field-label">{t("common.input")}</span>
            <div class="action-row">
              <CopyButton text={params.state.barcodeText} />
            </div>
          </div>

          <div class="qr-form">
            <label class="qr-field">
              <span>{t("qr.barcodeFormat")}</span>
              <select class="select" bind:value={params.state.barcodeFormat}>
                {#each BARCODE_FORMATS as fmt}
                  <option value={fmt.id}>{fmt.label}</option>
                {/each}
              </select>
            </label>

            <label class="qr-field">
              <span>{t("qr.barcodeContent")}</span>
              <input
                class="input mono"
                type="text"
                placeholder={t("qr.barcodePlaceholder", { sample: activeBarcodeMeta.sample })}
                bind:value={params.state.barcodeText}
              />
            </label>
            <p class="barcode-hint">{t(activeBarcodeMeta.hintKey)}</p>
          </div>

          <div class="options-grid">
            <label class="opt-item">
              <span>{t("qr.barcodeBarWidth")} ({params.state.barcodeWidth}px)</span>
              <input type="range" min="1" max="4" step="0.5" bind:value={params.state.barcodeWidth} />
            </label>

            <label class="opt-item">
              <span>{t("qr.barcodeHeight")} ({params.state.barcodeHeight}px)</span>
              <input type="range" min="40" max="200" step="10" bind:value={params.state.barcodeHeight} />
            </label>

            <label class="opt-item">
              <span>{t("qr.margin")} ({params.state.barcodeMargin}px)</span>
              <input type="range" min="0" max="30" step="2" bind:value={params.state.barcodeMargin} />
            </label>

            <label class="opt-item">
              <span>{t("qr.barcodeFontSize")} ({params.state.barcodeFontSize}px)</span>
              <input
                type="range"
                min="10"
                max="28"
                step="1"
                disabled={!params.state.barcodeDisplayValue}
                bind:value={params.state.barcodeFontSize}
              />
            </label>

            <div class="opt-colors">
              <label class="qr-checkbox">
                <input type="checkbox" bind:checked={params.state.barcodeDisplayValue} />
                <span>{t("qr.barcodeShowText")}</span>
              </label>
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
        {:else}
        <div class="field-header">
          <span class="field-label">{selectedFile ? t("qr.fileInput") : t("common.input")}</span>
          <div class="action-row">
            <input bind:this={genFileInputEl} type="file" style="display: none" onchange={handleGenFileInput} />
            {#if params.state.qrType === "text" || selectedFile}
              <button type="button" class="btn btn-sm" onclick={() => genFileInputEl?.click()}>
                {t("qr.selectFile")}
              </button>
            {/if}
            {#if !selectedFile}
              <CopyButton text={generatedText} />
            {/if}
          </div>
        </div>

        <div class="qr-type-tabs" role="tablist">
          {#each QR_TYPES as item}
            <button
              type="button"
              role="tab"
              aria-selected={!selectedFile && params.state.qrType === item.id}
              class="qr-type-btn"
              class:active={!selectedFile && params.state.qrType === item.id}
              onclick={() => {
                clearGenFile();
                genError = "";
                params.state.qrType = item.id;
              }}
            >
              {t(item.labelKey)}
            </button>
          {/each}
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
        {:else if params.state.qrType === "text"}
          <textarea class="textarea mono" placeholder={t("qr.inputPlaceholder")} bind:value={params.state.text}
          ></textarea>
        {:else if params.state.qrType === "wifi"}
          <div class="qr-form">
            <label class="qr-field">
              <span>{t("qr.wifiSecurity")}</span>
              <select class="select" bind:value={params.state.wifiSec}>
                <option value="WPA">{t("qr.wifiSecWpa")}</option>
                <option value="WEP">{t("qr.wifiSecWep")}</option>
                <option value="nopass">{t("qr.wifiSecNone")}</option>
              </select>
            </label>
            <label class="qr-field">
              <span>{t("qr.wifiSsid")}</span>
              <input
                class="input"
                type="text"
                placeholder={t("qr.wifiSsidPlaceholder")}
                bind:value={params.state.wifiSsid}
              />
            </label>
            {#if params.state.wifiSec !== "nopass"}
              <label class="qr-field">
                <span>{t("qr.wifiPassword")}</span>
                <input
                  class="input mono"
                  type="text"
                  placeholder={t("qr.wifiPasswordPlaceholder")}
                  bind:value={params.state.wifiPass}
                />
              </label>
            {/if}
            <label class="qr-checkbox">
              <input type="checkbox" bind:checked={params.state.wifiHidden} />
              <span>{t("qr.wifiHidden")}</span>
            </label>
          </div>
        {:else if params.state.qrType === "totp"}
          <div class="qr-form">
            <label class="qr-field">
              <span>{t("qr.totpSecret")}</span>
              <input
                class="input mono"
                type="text"
                placeholder={t("qr.totpSecretPlaceholder")}
                bind:value={params.state.totpSecret}
              />
            </label>
            <div class="qr-form-row">
              <label class="qr-field">
                <span>{t("qr.totpIssuer")}</span>
                <input
                  class="input"
                  type="text"
                  placeholder={t("qr.totpIssuerPlaceholder")}
                  bind:value={params.state.totpIssuer}
                />
              </label>
              <label class="qr-field">
                <span>{t("qr.totpAccount")}</span>
                <input
                  class="input"
                  type="text"
                  placeholder={t("qr.totpAccountPlaceholder")}
                  bind:value={params.state.totpAccount}
                />
              </label>
            </div>
          </div>
        {:else if params.state.qrType === "phone"}
          <div class="qr-form">
            <label class="qr-field">
              <span>{t("qr.phoneNumber")}</span>
              <input
                class="input mono"
                type="tel"
                placeholder={t("qr.phonePlaceholder")}
                bind:value={params.state.phone}
              />
            </label>
          </div>
        {:else if params.state.qrType === "sms"}
          <div class="qr-form">
            <label class="qr-field">
              <span>{t("qr.smsPhone")}</span>
              <input
                class="input mono"
                type="tel"
                placeholder={t("qr.smsPhonePlaceholder")}
                bind:value={params.state.smsPhone}
              />
            </label>
            <label class="qr-field">
              <span>{t("qr.smsBody")}</span>
              <textarea
                class="textarea qr-textarea-sm"
                placeholder={t("qr.smsBodyPlaceholder")}
                bind:value={params.state.smsBody}
              ></textarea>
            </label>
          </div>
        {:else if params.state.qrType === "email"}
          <div class="qr-form">
            <label class="qr-field">
              <span>{t("qr.emailTo")}</span>
              <input
                class="input"
                type="email"
                placeholder={t("qr.emailToPlaceholder")}
                bind:value={params.state.emailTo}
              />
            </label>
            <label class="qr-field">
              <span>{t("qr.emailSubject")}</span>
              <input
                class="input"
                type="text"
                placeholder={t("qr.emailSubjectPlaceholder")}
                bind:value={params.state.emailSubject}
              />
            </label>
            <label class="qr-field">
              <span>{t("qr.emailBody")}</span>
              <textarea
                class="textarea qr-textarea-sm"
                placeholder={t("qr.emailBodyPlaceholder")}
                bind:value={params.state.emailBody}
              ></textarea>
            </label>
          </div>
        {:else if params.state.qrType === "bitcoin"}
          <div class="qr-form">
            <label class="qr-field">
              <span>{t("qr.btcAddress")}</span>
              <input
                class="input mono"
                type="text"
                placeholder={t("qr.btcAddressPlaceholder")}
                bind:value={params.state.btcAddress}
              />
            </label>
            <div class="qr-form-row">
              <label class="qr-field">
                <span>{t("qr.btcAmount")}</span>
                <input
                  class="input mono"
                  type="text"
                  inputmode="decimal"
                  placeholder={t("qr.btcAmountPlaceholder")}
                  bind:value={params.state.btcAmount}
                />
              </label>
              <label class="qr-field">
                <span>{t("qr.btcLabel")}</span>
                <input
                  class="input"
                  type="text"
                  placeholder={t("qr.btcLabelPlaceholder")}
                  bind:value={params.state.btcLabel}
                />
              </label>
            </div>
            <label class="qr-field">
              <span>{t("qr.btcMessage")}</span>
              <input
                class="input"
                type="text"
                placeholder={t("qr.btcMessagePlaceholder")}
                bind:value={params.state.btcMessage}
              />
            </label>
          </div>
        {/if}

        {#if !selectedFile && params.state.qrType !== "text" && generatedText}
          <div class="payload-preview">
            <span class="payload-label">{t("qr.encodedContent")}</span>
            <code class="payload-code mono">{generatedText}</code>
          </div>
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
        {/if}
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
          {#if hasPreviewTarget}
            <canvas bind:this={qrCanvas} class="qr-canvas"></canvas>
          {:else}
            <div class="empty-hint">
              <Icon name="qr-code" size={44} />
              <p>{params.state.codeKind === "barcode" ? t("qr.barcodeEmptyHint") : t("qr.emptyHint")}</p>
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
          <div class="result-title-row">
            <span class="field-label">{t("qr.scanResult")}</span>
            {#if scanFormat}
              <span class="badge">{scanFormat}</span>
            {/if}
            {#if parsedScan}
              <span class="badge">{t(parsedScan.typeLabelKey)}</span>
            {/if}
          </div>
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

        {#if parsedScan}
          <div class="parsed-grid">
            {#each parsedScan.fields as field}
              <div class="parsed-item">
                <span class="parsed-label">{t(field.labelKey)}</span>
                <div class="parsed-value-row">
                  <span class="parsed-value" class:mono={field.mono}>{field.value}</span>
                  <CopyButton text={field.value} />
                </div>
              </div>
            {/each}
          </div>
          <div class="raw-section">
            <div class="raw-header">
              <span class="raw-label">{t("qr.rawContent")}</span>
              <CopyButton text={scanResult} />
            </div>
            <pre class="result-text mono">{scanResult}</pre>
          </div>
        {:else}
          <pre class="result-text mono">{scanResult}</pre>
        {/if}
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

  .qr-type-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .qr-type-btn {
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 500;
    transition:
      background 0.15s,
      border-color 0.15s,
      color 0.15s;
  }

  .qr-type-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .qr-type-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 600;
  }

  .qr-form {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .qr-form-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  @media (max-width: 560px) {
    .qr-form-row {
      grid-template-columns: 1fr;
    }
  }

  .qr-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .qr-textarea-sm {
    min-height: 84px;
  }

  .qr-checkbox {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text);
    cursor: pointer;
    user-select: none;
  }

  .qr-checkbox input[type="checkbox"] {
    width: 15px;
    height: 15px;
    accent-color: var(--primary);
    cursor: pointer;
  }

  .payload-preview {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 10px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .payload-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .payload-code {
    font-size: 12px;
    color: var(--text-secondary);
    word-break: break-all;
    user-select: all;
  }

  .result-title-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .parsed-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 8px;
    margin-top: 10px;
  }

  .parsed-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .parsed-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
  }

  .parsed-value-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }

  .parsed-value {
    font-size: 13px;
    color: var(--text);
    word-break: break-all;
    white-space: pre-wrap;
    user-select: all;
  }

  .raw-section {
    margin-top: 10px;
  }

  .raw-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .raw-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
  }

  .barcode-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.4;
  }
</style>
