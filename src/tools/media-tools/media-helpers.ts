export type MediaKind = "video" | "audio";
export type OutputFormatId = "mp4" | "webm" | "mov" | "mkv" | "gif" | "mp3" | "wav" | "m4a" | "ogg" | "flac";
export type QualityPreset = "high" | "balanced" | "compact";
export type ResolutionOption = "original" | "1080" | "720" | "480" | "360";
export type AudioBitrateOption = "320k" | "192k" | "128k" | "96k" | "mute";

export interface OutputFormatSpec {
  id: OutputFormatId;
  label: string;
  ext: string;
  mime: string;
  kind: "video" | "audio" | "image";
  videoCodec?: string;
  audioCodec?: string;
  losslessAudio?: boolean;
  supportsCopy: boolean;
}

export const OUTPUT_FORMATS: OutputFormatSpec[] = [
  {
    id: "mp4",
    label: "MP4 (H.264 / AAC)",
    ext: "mp4",
    mime: "video/mp4",
    kind: "video",
    videoCodec: "libx264",
    audioCodec: "aac",
    supportsCopy: true,
  },
  {
    id: "webm",
    label: "WebM (VP8 / Vorbis)",
    ext: "webm",
    mime: "video/webm",
    kind: "video",
    videoCodec: "libvpx",
    audioCodec: "libvorbis",
    supportsCopy: true,
  },
  {
    id: "mov",
    label: "MOV (QuickTime)",
    ext: "mov",
    mime: "video/quicktime",
    kind: "video",
    videoCodec: "libx264",
    audioCodec: "aac",
    supportsCopy: true,
  },
  {
    id: "mkv",
    label: "MKV (Matroska)",
    ext: "mkv",
    mime: "video/x-matroska",
    kind: "video",
    videoCodec: "libx264",
    audioCodec: "aac",
    supportsCopy: true,
  },
  {
    id: "gif",
    label: "GIF (Animated)",
    ext: "gif",
    mime: "image/gif",
    kind: "image",
    supportsCopy: false,
  },
  {
    id: "mp3",
    label: "MP3",
    ext: "mp3",
    mime: "audio/mpeg",
    kind: "audio",
    audioCodec: "libmp3lame",
    supportsCopy: false,
  },
  {
    id: "m4a",
    label: "M4A (AAC)",
    ext: "m4a",
    mime: "audio/mp4",
    kind: "audio",
    audioCodec: "aac",
    supportsCopy: false,
  },
  {
    id: "wav",
    label: "WAV (PCM)",
    ext: "wav",
    mime: "audio/wav",
    kind: "audio",
    audioCodec: "pcm_s16le",
    losslessAudio: true,
    supportsCopy: false,
  },
  {
    id: "ogg",
    label: "OGG (Vorbis)",
    ext: "ogg",
    mime: "audio/ogg",
    kind: "audio",
    audioCodec: "libvorbis",
    supportsCopy: false,
  },
  {
    id: "flac",
    label: "FLAC (Lossless)",
    ext: "flac",
    mime: "audio/flac",
    kind: "audio",
    audioCodec: "flac",
    losslessAudio: true,
    supportsCopy: false,
  },
];

export const AUDIO_ONLY_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "flac",
  "ogg",
  "oga",
  "m4a",
  "aac",
  "opus",
  "wma",
  "aiff",
  "aif",
  "amr",
]);

export function getFormatSpec(id: OutputFormatId): OutputFormatSpec {
  return OUTPUT_FORMATS.find((f) => f.id === id) ?? OUTPUT_FORMATS[0];
}

export function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  if (idx <= 0 || idx === filename.length - 1) return "";
  return filename.slice(idx + 1).toLowerCase();
}

export function getBaseName(filename: string): string {
  const idx = filename.lastIndexOf(".");
  const base = idx > 0 ? filename.slice(0, idx) : filename;
  return base || "media";
}

export function detectMediaKind(file: File): MediaKind {
  if (file.type.startsWith("audio/")) return "audio";
  if (file.type.startsWith("video/")) return "video";
  const ext = getFileExtension(file.name);
  if (AUDIO_ONLY_EXTENSIONS.has(ext)) return "audio";
  return "video";
}

export function guessMimeFromExt(ext: string, fallbackKind: MediaKind): string {
  const found = OUTPUT_FORMATS.find((f) => f.ext === ext.toLowerCase());
  if (found) return found.mime;
  return fallbackKind === "audio" ? "audio/mpeg" : "video/mp4";
}

export function formatTime(seconds: number, includeMs = true): string {
  if (!Number.isFinite(seconds) || seconds < 0) return includeMs ? "00:00.0" : "00:00";
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);

  const hh = h > 0 ? `${String(h).padStart(2, "0")}:` : "";
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");

  if (!includeMs) return `${hh}${mm}:${ss}`;
  const tenths = Math.floor(ms / 100);
  return `${hh}${mm}:${ss}.${tenths}`;
}

export function formatFFmpegTime(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return clamped.toFixed(3);
}

export function parseTime(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Plain numeric seconds (e.g. "12.5" or "90")
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) ? val : null;
  }

  // MM:SS(.ms) or HH:MM:SS(.ms)
  const parts = trimmed.split(":");
  if (parts.length < 2 || parts.length > 3) return null;

  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (nums.length === 2) {
    return nums[0] * 60 + nums[1];
  }
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

export interface TimeSegment {
  index: number;
  start: number;
  end: number;
}

export function computeFixedDurationSegments(totalDuration: number, chunkSeconds: number): TimeSegment[] {
  if (!Number.isFinite(totalDuration) || totalDuration <= 0) return [];
  const step = Math.max(1, Number.isFinite(chunkSeconds) ? chunkSeconds : 30);
  const segments: TimeSegment[] = [];
  let cursor = 0;
  let index = 1;
  while (cursor < totalDuration - 0.05 && segments.length < 100) {
    const end = Math.min(totalDuration, cursor + step);
    if (end - cursor >= 0.05) {
      segments.push({ index, start: cursor, end });
      index += 1;
    }
    cursor = end;
  }
  return segments;
}

export function computePointSegments(totalDuration: number, splitPoints: number[]): TimeSegment[] {
  if (!Number.isFinite(totalDuration) || totalDuration <= 0) return [];
  const sorted = [...splitPoints]
    .filter((p) => Number.isFinite(p) && p > 0.05 && p < totalDuration - 0.05)
    .sort((a, b) => a - b);

  // Deduplicate points closer than 0.1s
  const unique: number[] = [];
  for (const p of sorted) {
    if (unique.length === 0 || p - unique[unique.length - 1] >= 0.1) {
      unique.push(p);
    }
  }

  const boundaries = [0, ...unique, totalDuration];
  const segments: TimeSegment[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    segments.push({
      index: i + 1,
      start: boundaries[i],
      end: boundaries[i + 1],
    });
  }
  return segments;
}

export interface EncodeOptions {
  formatId: OutputFormatId;
  quality: QualityPreset;
  resolution: ResolutionOption;
  audioBitrate: AudioBitrateOption;
  gifFps: number;
  gifWidth: number;
  streamCopy: boolean;
}

function getH264Crf(quality: QualityPreset): string {
  if (quality === "high") return "18";
  if (quality === "compact") return "28";
  return "23";
}

function getVp8Bitrate(quality: QualityPreset): string {
  if (quality === "high") return "2M";
  if (quality === "compact") return "600k";
  return "1M";
}

export function buildEncodeOutputArgs(opts: EncodeOptions): string[] {
  const spec = getFormatSpec(opts.formatId);
  const args: string[] = [];

  if (spec.kind === "image" && spec.id === "gif") {
    const fps = Math.max(5, Math.min(30, opts.gifFps || 12));
    const scaleExpr = opts.gifWidth > 0 ? `,scale=${opts.gifWidth}:-1:flags=lanczos` : "";
    args.push("-vf", `fps=${fps}${scaleExpr}`, "-loop", "0");
    return args;
  }

  if (spec.kind === "audio") {
    args.push("-vn");
    if (spec.audioCodec) {
      args.push("-c:a", spec.audioCodec);
    }
    if (!spec.losslessAudio && opts.audioBitrate !== "mute") {
      args.push("-b:a", opts.audioBitrate);
    }
    return args;
  }

  // Video output
  if (opts.streamCopy && spec.supportsCopy && opts.resolution === "original" && opts.audioBitrate !== "mute") {
    args.push("-c", "copy");
    if (spec.id === "mp4" || spec.id === "mov") {
      args.push("-movflags", "+faststart");
    }
    return args;
  }

  if (spec.videoCodec === "libx264") {
    args.push("-c:v", "libx264", "-preset", "ultrafast", "-crf", getH264Crf(opts.quality), "-pix_fmt", "yuv420p");
  } else if (spec.videoCodec === "libvpx") {
    args.push("-c:v", "libvpx", "-b:v", getVp8Bitrate(opts.quality), "-deadline", "realtime", "-cpu-used", "4");
  }

  if (opts.resolution !== "original") {
    args.push("-vf", `scale=-2:${opts.resolution}`);
  }

  if (opts.audioBitrate === "mute") {
    args.push("-an");
  } else if (spec.audioCodec) {
    args.push("-c:a", spec.audioCodec, "-b:a", opts.audioBitrate);
  }

  if (spec.id === "mp4" || spec.id === "mov") {
    args.push("-movflags", "+faststart");
  }

  return args;
}

export function buildConvertArgs(inputName: string, outputName: string, opts: EncodeOptions): string[] {
  return ["-i", inputName, ...buildEncodeOutputArgs(opts), outputName];
}

export function buildTrimArgs(
  inputName: string,
  outputName: string,
  startSec: number,
  endSec: number,
  fastCopy: boolean,
  encodeOpts?: EncodeOptions,
): string[] {
  const safeStart = Math.max(0, startSec);
  const safeDuration = Math.max(0.05, endSec - safeStart);

  if (fastCopy) {
    return [
      "-ss",
      formatFFmpegTime(safeStart),
      "-i",
      inputName,
      "-t",
      formatFFmpegTime(safeDuration),
      "-c",
      "copy",
      "-avoid_negative_ts",
      "make_zero",
      outputName,
    ];
  }

  const encodeArgs = encodeOpts ? buildEncodeOutputArgs({ ...encodeOpts, streamCopy: false }) : [];
  return [
    "-ss",
    formatFFmpegTime(safeStart),
    "-i",
    inputName,
    "-t",
    formatFFmpegTime(safeDuration),
    ...encodeArgs,
    outputName,
  ];
}

export function formatCommandPreview(args: string[]): string {
  return `ffmpeg ${args.map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ")}`;
}
