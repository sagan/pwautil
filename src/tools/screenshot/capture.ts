export type OutputFormat = "image/png" | "image/webp" | "image/jpeg";
export type DisplaySurfacePreference = "auto" | "monitor" | "window" | "browser";
export type CursorPreference = "always" | "motion" | "never";
export type CropRatioKey = "free" | "original" | "16:9" | "4:3" | "1:1" | "3:2" | "9:16";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ExactSizePreset {
  label: string;
  w: number;
  h: number;
}

export const EXACT_SIZE_PRESETS: ExactSizePreset[] = [
  { label: "1920×1080 (1080p)", w: 1920, h: 1080 },
  { label: "1280×720 (720p)", w: 1280, h: 720 },
  { label: "1200×630 (OG)", w: 1200, h: 630 },
  { label: "1080×1080 (1:1)", w: 1080, h: 1080 },
  { label: "800×600", w: 800, h: 600 },
  { label: "640×480", w: 640, h: 480 },
];

export interface CaptureOptions {
  displaySurface: DisplaySurfacePreference;
  cursor: CursorPreference;
  excludeSelfTab: boolean;
  delaySeconds: number;
}

export interface CapturedFrame {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  capturedAt: number;
  surface: string;
  label: string;
}

interface ExtendedVideoConstraints extends MediaTrackConstraints {
  displaySurface?: "monitor" | "window" | "browser";
  cursor?: CursorPreference;
}

interface ExtendedDisplayMediaOptions extends DisplayMediaStreamOptions {
  video: ExtendedVideoConstraints;
  audio: false;
  selfBrowserSurface?: "include" | "exclude";
  surfaceSwitching?: "include" | "exclude";
  preferCurrentTab?: boolean;
}

interface ExtendedTrackSettings extends MediaTrackSettings {
  displaySurface?: string;
}

export function isDisplayMediaSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices !== "undefined" &&
    typeof navigator.mediaDevices.getDisplayMedia === "function"
  );
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped track errors
    }
  }
}

export async function requestDisplayStream(options: CaptureOptions): Promise<MediaStream> {
  if (!isDisplayMediaSupported()) {
    throw new Error("UNSUPPORTED");
  }

  const videoConstraints: ExtendedVideoConstraints = {
    cursor: options.cursor,
  };
  if (options.displaySurface !== "auto") {
    videoConstraints.displaySurface = options.displaySurface;
  }

  const displayOptions: ExtendedDisplayMediaOptions = {
    video: videoConstraints,
    audio: false,
    selfBrowserSurface: options.excludeSelfTab ? "exclude" : "include",
    surfaceSwitching: "exclude",
  };

  return navigator.mediaDevices.getDisplayMedia(displayOptions);
}

function waitForVideoReady(video: HTMLVideoElement, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }

    const cleanup = () => {
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
    };

    const onReady = () => {
      cleanup();
      resolve();
    };

    const onError = () => {
      cleanup();
      reject(new Error("Failed to load display video stream"));
    };

    const onAbort = () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };

    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
      resolve();
      return;
    }

    video.addEventListener("loadeddata", onReady, { once: true });
    video.addEventListener("error", onError, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function waitForNextFrame(video: HTMLVideoElement, settleMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const onAbort = () => {
      if (timer !== null) clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const done = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };

    timer = setTimeout(() => {
      const videoWithCallback = video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      };
      if (typeof videoWithCallback.requestVideoFrameCallback === "function") {
        videoWithCallback.requestVideoFrameCallback(() => done());
      } else {
        requestAnimationFrame(() => requestAnimationFrame(() => done()));
      }
    }, settleMs);
  });
}

function waitCountdown(
  seconds: number,
  onTick: (remaining: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (seconds <= 0) {
      resolve();
      return;
    }
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }

    let remaining = seconds;
    onTick(remaining);

    const onAbort = () => {
      clearInterval(interval);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const interval = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(interval);
        signal?.removeEventListener("abort", onAbort);
        onTick(0);
        resolve();
      } else {
        onTick(remaining);
      }
    }, 1000);
  });
}

export async function captureFrameFromStream(
  stream: MediaStream,
  delaySeconds: number,
  onCountdownTick: (remaining: number) => void,
  signal?: AbortSignal,
): Promise<CapturedFrame> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = stream;

  const track = stream.getVideoTracks()[0];
  const internalAbort = new AbortController();

  const onExternalAbort = () => internalAbort.abort();
  const onTrackEnded = () => internalAbort.abort();

  signal?.addEventListener("abort", onExternalAbort, { once: true });
  track?.addEventListener("ended", onTrackEnded, { once: true });

  try {
    await waitForVideoReady(video, internalAbort.signal);
    await video.play();

    if (delaySeconds > 0) {
      await waitCountdown(delaySeconds, onCountdownTick, internalAbort.signal);
      await waitForNextFrame(video, 50, internalAbort.signal);
    } else {
      // Allow browser screen-picker dialog to finish dismissing so the first frame is clean
      await waitForNextFrame(video, 160, internalAbort.signal);
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (width <= 0 || height <= 0) {
      throw new Error("Captured frame has invalid dimensions");
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }
    ctx.drawImage(video, 0, 0, width, height);

    const settings = (track?.getSettings?.() ?? {}) as ExtendedTrackSettings;
    return {
      canvas,
      width,
      height,
      capturedAt: Date.now(),
      surface: settings.displaySurface || "",
      label: track?.label || "",
    };
  } finally {
    signal?.removeEventListener("abort", onExternalAbort);
    track?.removeEventListener("ended", onTrackEnded);
    video.pause();
    video.srcObject = null;
    stopMediaStream(stream);
  }
}

export function clampRect(rect: Rect, imgW: number, imgH: number, minSize = 1): Rect {
  if (imgW <= 0 || imgH <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  const w = Math.max(minSize, Math.min(imgW, Math.round(rect.w)));
  const h = Math.max(minSize, Math.min(imgH, Math.round(rect.h)));
  const x = Math.max(0, Math.min(imgW - w, Math.round(rect.x)));
  const y = Math.max(0, Math.min(imgH - h, Math.round(rect.y)));
  return { x, y, w, h };
}

export function applyExactSize(current: Rect, targetW: number, targetH: number, imgW: number, imgH: number): Rect {
  if (imgW <= 0 || imgH <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  const w = Math.max(1, Math.min(imgW, Math.round(targetW)));
  const h = Math.max(1, Math.min(imgH, Math.round(targetH)));
  const centerX = current.x + current.w / 2;
  const centerY = current.y + current.h / 2;
  const x = Math.max(0, Math.min(imgW - w, Math.round(centerX - w / 2)));
  const y = Math.max(0, Math.min(imgH - h, Math.round(centerY - h / 2)));
  return { x, y, w, h };
}

export function centerRect(rect: Rect, imgW: number, imgH: number): Rect {
  if (imgW <= 0 || imgH <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  const w = Math.max(1, Math.min(imgW, Math.round(rect.w)));
  const h = Math.max(1, Math.min(imgH, Math.round(rect.h)));
  return {
    x: Math.floor((imgW - w) / 2),
    y: Math.floor((imgH - h) / 2),
    w,
    h,
  };
}

export function getNumericRatio(key: CropRatioKey, imgW: number, imgH: number): number | null {
  if (key === "free") return null;
  if (key === "original") return imgH > 0 ? imgW / imgH : null;
  const [a, b] = key.split(":").map(Number);
  return a && b ? a / b : null;
}

export async function renderOutputBlob(
  sourceCanvas: HTMLCanvasElement,
  crop: Rect,
  format: OutputFormat,
  qualityPct: number,
): Promise<{ canvas: HTMLCanvasElement; blob: Blob }> {
  const safe = clampRect(crop, sourceCanvas.width, sourceCanvas.height, 1);
  const canvas = document.createElement("canvas");
  canvas.width = safe.w;
  canvas.height = safe.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  if (format === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, safe.w, safe.h);
  }

  ctx.drawImage(sourceCanvas, safe.x, safe.y, safe.w, safe.h, 0, 0, safe.w, safe.h);

  const q = Math.max(0.1, Math.min(1, qualityPct / 100));
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, format, format === "image/png" ? undefined : q),
  );
  if (!blob) throw new Error("Failed to encode screenshot");
  return { canvas, blob };
}

export function buildScreenshotFilename(
  capturedAt: number,
  dims: { w: number; h: number },
  isCropped: boolean,
  format: OutputFormat,
): string {
  const d = new Date(capturedAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const ext = format.split("/")[1].replace("jpeg", "jpg");
  const sizePart = isCropped ? `-${dims.w}x${dims.h}` : "";
  return `screenshot-${stamp}${sizePart}.${ext}`;
}
