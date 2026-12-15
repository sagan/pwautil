export interface AudioFormatOption {
  mimeType: string;
  extension: string;
  shortLabel: string;
  label: string;
}

const CANDIDATE_FORMATS: AudioFormatOption[] = [
  {
    mimeType: "audio/webm;codecs=opus",
    extension: "webm",
    shortLabel: "WEBM · Opus",
    label: "WebM (Opus)",
  },
  {
    mimeType: "audio/webm",
    extension: "webm",
    shortLabel: "WEBM",
    label: "WebM",
  },
  {
    mimeType: "audio/ogg;codecs=opus",
    extension: "ogg",
    shortLabel: "OGG · Opus",
    label: "Ogg (Opus)",
  },
  {
    mimeType: "audio/mp4;codecs=mp4a.40.2",
    extension: "m4a",
    shortLabel: "M4A · AAC",
    label: "MP4 / M4A (AAC)",
  },
  {
    mimeType: "audio/mp4",
    extension: "m4a",
    shortLabel: "M4A",
    label: "MP4 / M4A",
  },
  {
    mimeType: "audio/aac",
    extension: "aac",
    shortLabel: "AAC",
    label: "AAC",
  },
  {
    mimeType: "audio/mpeg",
    extension: "mp3",
    shortLabel: "MP3",
    label: "MP3",
  },
];

export function supportsMediaRecorder(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined"
  );
}

export function getSupportedAudioFormats(): AudioFormatOption[] {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return [];
  }
  return CANDIDATE_FORMATS.filter((fmt) => {
    try {
      return MediaRecorder.isTypeSupported(fmt.mimeType);
    } catch {
      return false;
    }
  });
}

export function extensionForMimeType(mimeType: string): string {
  const lower = (mimeType || "").toLowerCase();
  if (lower.includes("webm")) return "webm";
  if (lower.includes("ogg")) return "ogg";
  if (lower.includes("mp4") || lower.includes("m4a")) return "m4a";
  if (lower.includes("aac")) return "aac";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  if (lower.includes("wav")) return "wav";
  return "webm";
}

export function shortLabelForMimeType(mimeType: string): string {
  const lower = (mimeType || "").toLowerCase();
  if (lower.includes("webm") && lower.includes("opus")) return "WEBM · Opus";
  if (lower.includes("webm")) return "WEBM";
  if (lower.includes("ogg") && lower.includes("opus")) return "OGG · Opus";
  if (lower.includes("ogg")) return "OGG";
  if (lower.includes("mp4") || lower.includes("m4a")) return "M4A · AAC";
  if (lower.includes("aac")) return "AAC";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "MP3";
  if (lower.includes("wav")) return "WAV";
  return (mimeType.split(";")[0] || "AUDIO").replace(/^audio\//i, "").toUpperCase();
}

/**
 * Format duration in milliseconds as MM:SS or HH:MM:SS.
 */
export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Format duration in milliseconds as MM:SS.d or HH:MM:SS.d (for live recorder display).
 */
export function formatPreciseDuration(ms: number): string {
  const safeMs = Math.max(0, ms);
  const tenths = Math.floor((safeMs % 1000) / 100);
  return `${formatDuration(safeMs)}.${tenths}`;
}

/**
 * Downsample an array of amplitude samples into a fixed number of normalized peaks [0.04..1].
 */
export function downsamplePeaks(samples: number[], targetCount = 140): number[] {
  if (samples.length === 0) return [];
  if (samples.length <= targetCount) {
    return samples.map((v) => Math.max(0.04, Math.min(1, Number(v.toFixed(3)))));
  }
  const result: number[] = [];
  const step = samples.length / targetCount;
  for (let i = 0; i < targetCount; i++) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let peak = 0;
    for (let j = start; j < end && j < samples.length; j++) {
      if (samples[j] > peak) peak = samples[j];
    }
    result.push(Math.max(0.04, Math.min(1, Number(peak.toFixed(3)))));
  }
  return result;
}

/**
 * Decode an audio Blob with Web Audio API and extract normalized waveform peaks.
 */
export async function extractPeaksFromBlob(blob: Blob, barCount = 140): Promise<number[]> {
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return [];
  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channelData = audioBuffer.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channelData.length / barCount));
    const peaks: number[] = [];
    let maxPeak = 0.01;
    for (let i = 0; i < barCount; i++) {
      const start = i * blockSize;
      const end = Math.min(channelData.length, start + blockSize);
      let sumSq = 0;
      for (let j = start; j < end; j++) {
        const s = channelData[j];
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, end - start));
      if (rms > maxPeak) maxPeak = rms;
      peaks.push(rms);
    }
    return peaks.map((v) => Math.max(0.04, Math.min(1, Number((v / maxPeak).toFixed(3)))));
  } catch {
    return [];
  } finally {
    void ctx.close();
  }
}

/**
 * Decode any browser-playable audio Blob and encode it as a standard 16-bit PCM WAV Blob.
 */
export async function encodeBlobToWav(blob: Blob): Promise<Blob> {
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("Web Audio API is not supported in this browser.");
  }
  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    return audioBufferToWavBlob(audioBuffer);
  } finally {
    void ctx.close();
  }
}

function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2; // 16-bit PCM
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const totalSize = 44 + dataSize;

  const arrayBuffer = new ArrayBuffer(totalSize);
  const view = new DataView(arrayBuffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: "audio/wav" });
}

function writeAscii(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

export function sanitizeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, " ");
  return cleaned || "recording";
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
