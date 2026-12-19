import type AVPlayer from "@libmedia/avplayer";

/**
 * Sanitize only characters illegal in common OS filesystems while preserving
 * CJK characters, brackets, spaces, dots, etc. just like PotPlayer.
 */
function sanitizeFilenamePart(name: string): string {
  return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim() || "video";
}

/**
 * Format a PotPlayer-style snapshot filename combining:
 * - Original video filename (including extension)
 * - Current local date & time (YYYYMMDD_HHMMSS)
 * - Exact current frame timestamp in the video (HHMMSS.mmm)
 *
 * Example:
 * `青天を衝け（４１）「青春はつづく」 - [1920-1920x1080@KFMVFR.hevc10_crf 20][字].mkv_20250411_123631_001542.976.png`
 */
export function buildPotPlayerSnapshotFilename(
  mediaFileName: string,
  capturedAtMs: number,
  mediaTimeMs: number,
): string {
  const safeBase = sanitizeFilenamePart(mediaFileName);
  const now = new Date(capturedAtMs);
  const yyyy = String(now.getFullYear());
  const mo = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const mi = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");

  const clampedMs = Math.max(0, Math.floor(Number.isFinite(mediaTimeMs) ? mediaTimeMs : 0));
  const totalSec = Math.floor(clampedMs / 1000);
  const vH = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const vM = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const vS = String(totalSec % 60).padStart(2, "0");
  const vMs = String(clampedMs % 1000).padStart(3, "0");

  return `${safeBase}_${yyyy}${mo}${dd}_${hh}${mi}${ss}_${vH}${vM}${vS}.${vMs}.png`;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(",");
  const mimeMatch = header.match(/data:([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : "image/png";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas export returned empty blob"));
      },
      "image/png",
      1,
    );
  });
}

function waitAnimationFrames(count = 2, extraMs = 40): Promise<void> {
  return new Promise((resolve) => {
    let remaining = count;
    const step = () => {
      remaining -= 1;
      if (remaining <= 0) {
        if (extraMs > 0) {
          setTimeout(resolve, extraMs);
        } else {
          resolve();
        }
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  });
}

export interface CapturedFrameResult {
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Capture ONLY the raw video frame at its original native resolution and lossless PNG quality,
 * excluding all player UI controls and subtitle overlays.
 */
export async function captureRawVideoFrame(
  player: AVPlayer,
  containerEl: HTMLElement,
  nativeWidth: number,
  nativeHeight: number,
): Promise<CapturedFrameResult> {
  // 1. MSE mode: capture directly from the underlying <video> at exact videoWidth x videoHeight
  if (player.isMSE()) {
    const videoEl = containerEl.querySelector("video");
    if (videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      const w = videoEl.videoWidth;
      const h = videoEl.videoHeight;
      const offscreen = document.createElement("canvas");
      offscreen.width = w;
      offscreen.height = h;
      const ctx = offscreen.getContext("2d");
      if (!ctx) throw new Error("2D canvas context unavailable");
      ctx.drawImage(videoEl, 0, 0, w, h);
      const blob = await canvasToPngBlob(offscreen);
      return { blob, width: w, height: h };
    }
  }

  // 2. WebCodecs / WASM WebGL Canvas mode:
  // Temporarily resize the WebGL viewport to exact native resolution with FILL mode (0 letterboxing),
  // capture lossless PNG directly from the raw video canvas (subtitles live in a separate DOM layer),
  // then immediately restore the original viewport and render mode.
  const canvasEl = containerEl.querySelector("canvas.avplayer-canvas") as HTMLCanvasElement | null;
  const targetW = nativeWidth > 0 ? nativeWidth : canvasEl?.width || 0;
  const targetH = nativeHeight > 0 ? nativeHeight : canvasEl?.height || 0;

  if (!canvasEl || targetW <= 0 || targetH <= 0) {
    // Fallback to player.snapshot()
    const dataUrl = player.snapshot("png", 1);
    if (!dataUrl) throw new Error("No video frame available to capture");
    const blob = dataUrlToBlob(dataUrl);
    return { blob, width: targetW, height: targetH };
  }

  const prevRenderMode = player.getRenderMode();
  const rect = containerEl.getBoundingClientRect();
  const restoreW = Math.max(1, Math.round(rect.width));
  const restoreH = Math.max(1, Math.round(rect.height));
  const dpr = window.devicePixelRatio || 1;

  const needsResize =
    Math.abs(canvasEl.width - targetW) > 1 ||
    Math.abs(canvasEl.height - targetH) > 1 ||
    prevRenderMode !== 1;

  try {
    if (needsResize) {
      // 1 = RenderMode.FILL so the raw video fills 100% of nativeW x nativeH with zero black bars
      player.setRenderMode(1 as never);
      player.resize(targetW / dpr, targetH / dpr);
      await waitAnimationFrames(2, 45);
    }

    let blob: Blob;
    try {
      blob = await canvasToPngBlob(canvasEl);
    } catch {
      const dataUrl = player.snapshot("png", 1);
      if (!dataUrl) throw new Error("Failed to read canvas snapshot");
      blob = dataUrlToBlob(dataUrl);
    }

    return {
      blob,
      width: canvasEl.width || targetW,
      height: canvasEl.height || targetH,
    };
  } finally {
    if (needsResize) {
      player.setRenderMode(prevRenderMode);
      player.resize(restoreW, restoreH);
    }
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
