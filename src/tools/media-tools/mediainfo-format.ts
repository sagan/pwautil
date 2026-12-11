export interface FFProbeTags {
  [key: string]: string | undefined;
}

export interface FFProbeDisposition {
  default?: number;
  forced?: number;
  attached_pic?: number;
}

export interface FFProbeSideData {
  side_data_type?: string;
  rotation?: number;
}

export interface FFProbeStream {
  index?: number;
  codec_name?: string;
  codec_long_name?: string;
  profile?: string;
  codec_type?: string;
  codec_tag_string?: string;
  codec_tag?: string;
  width?: number;
  height?: number;
  coded_width?: number;
  coded_height?: number;
  display_aspect_ratio?: string;
  sample_aspect_ratio?: string;
  pix_fmt?: string;
  level?: number;
  color_range?: string;
  color_space?: string;
  color_transfer?: string;
  color_primaries?: string;
  chroma_location?: string;
  field_order?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  time_base?: string;
  duration?: string;
  bit_rate?: string;
  bits_per_raw_sample?: string;
  bits_per_sample?: number;
  nb_frames?: string;
  sample_fmt?: string;
  sample_rate?: string;
  channels?: number;
  channel_layout?: string;
  disposition?: FFProbeDisposition;
  tags?: FFProbeTags;
  side_data_list?: FFProbeSideData[];
}

export interface FFProbeFormat {
  filename?: string;
  nb_streams?: number;
  nb_programs?: number;
  format_name?: string;
  format_long_name?: string;
  start_time?: string;
  duration?: string;
  size?: string;
  bit_rate?: string;
  probe_score?: number;
  tags?: FFProbeTags;
}

export interface FFProbeChapter {
  id?: number;
  start_time?: string;
  end_time?: string;
  tags?: FFProbeTags;
}

export interface FFProbeResult {
  format?: FFProbeFormat;
  streams?: FFProbeStream[];
  chapters?: FFProbeChapter[];
}

export interface MediaInfoField {
  label: string;
  value: string;
}

export interface MediaInfoSection {
  title: string;
  kind: "general" | "video" | "audio" | "text" | "menu" | "other";
  fields: MediaInfoField[];
}

const CODEC_DISPLAY_MAP: Record<string, string> = {
  h264: "AVC (H.264)",
  hevc: "HEVC (H.265)",
  h265: "HEVC (H.265)",
  vp8: "VP8",
  vp9: "VP9",
  av1: "AV1",
  mpeg4: "MPEG-4 Visual",
  mpeg2video: "MPEG-2 Video",
  mjpeg: "Motion JPEG",
  prores: "Apple ProRes",
  gif: "GIF",
  aac: "AAC",
  mp3: "MPEG Audio (MP3)",
  opus: "Opus",
  vorbis: "Vorbis",
  flac: "FLAC",
  ac3: "AC-3 (Dolby Digital)",
  eac3: "E-AC-3 (Dolby Digital Plus)",
  dts: "DTS",
  alac: "ALAC",
  pcm_s16le: "PCM (16-bit LE)",
  pcm_s24le: "PCM (24-bit LE)",
  pcm_s32le: "PCM (32-bit LE)",
  pcm_f32le: "PCM (32-bit Float)",
  subrip: "UTF-8 (SRT)",
  ass: "ASS / SSA",
  webvtt: "WebVTT",
  mov_text: "Timed Text (tx3g)",
};

const FORMAT_DISPLAY_MAP: Record<string, string> = {
  "mov,mp4,m4a,3gp,3g2,mj2": "MPEG-4 / QuickTime",
  "matroska,webm": "Matroska / WebM",
  mp3: "MPEG Audio",
  ogg: "Ogg",
  wav: "Wave",
  flac: "FLAC",
  avi: "AVI",
  flv: "Flash Video",
  mpegts: "MPEG-TS",
  gif: "GIF",
};

function getTagInsensitive(tags: FFProbeTags | undefined, key: string): string | undefined {
  if (!tags) return undefined;
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(tags)) {
    if (k.toLowerCase() === lower && v !== undefined && v !== "") {
      return v;
    }
  }
  return undefined;
}

function formatMediaInfoSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${kib.toFixed(1)} KiB`;
  const mib = kib / 1024;
  if (mib < 1024) return `${mib.toFixed(2)} MiB`;
  const gib = mib / 1024;
  return `${gib.toFixed(2)} GiB`;
}

function formatMediaInfoDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);

  const parts: string[] = [];
  if (h > 0) parts.push(`${h} h`);
  if (m > 0) parts.push(`${m} min`);
  if (s > 0 || parts.length === 0) parts.push(`${s} s`);
  if (h === 0 && m === 0 && ms > 0) parts.push(`${ms} ms`);
  return parts.join(" ");
}

function formatBitrate(bpsStr: string | undefined): string {
  const bps = Number(bpsStr);
  if (!Number.isFinite(bps) || bps <= 0) return "";
  if (bps >= 1_000_000) {
    return `${(bps / 1_000_000).toFixed(2)} Mb/s`;
  }
  if (bps >= 1_000) {
    return `${Math.round(bps / 1_000)} kb/s`;
  }
  return `${Math.round(bps)} b/s`;
}

function formatSampleRate(hzStr: string | undefined): string {
  const hz = Number(hzStr);
  if (!Number.isFinite(hz) || hz <= 0) return "";
  return `${(hz / 1000).toFixed(1)} kHz`;
}

function parseFraction(frac: string | undefined): number | null {
  if (!frac) return null;
  const parts = frac.split("/");
  if (parts.length === 1) {
    const n = Number(parts[0]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0 && num > 0) {
      return num / den;
    }
  }
  return null;
}

function formatFrameRate(avg: string | undefined, r: string | undefined): string {
  const fps = parseFraction(avg) ?? parseFraction(r);
  if (!fps || fps > 1000) return "";
  const formatted = Number.isInteger(fps) ? `${fps}.000` : fps.toFixed(3);
  return `${formatted} FPS`;
}

function formatCodecLevel(codec: string | undefined, level: number | undefined): string {
  if (!level || level <= 0) return "";
  if (codec === "h264" || codec === "hevc" || codec === "h265") {
    const divisor = codec === "hevc" || codec === "h265" ? 30 : 10;
    return `L${(level / divisor).toFixed(1)}`;
  }
  return String(level);
}

function inferChromaSubsampling(pixFmt: string | undefined): string {
  if (!pixFmt) return "";
  if (pixFmt.includes("420")) return "4:2:0";
  if (pixFmt.includes("422")) return "4:2:2";
  if (pixFmt.includes("444")) return "4:4:4";
  if (pixFmt.includes("411")) return "4:1:1";
  if (pixFmt.includes("gray")) return "Grayscale";
  if (pixFmt.includes("rgb") || pixFmt.includes("bgr")) return "RGB";
  return "";
}

function inferBitDepth(stream: FFProbeStream): string {
  if (stream.bits_per_raw_sample && Number(stream.bits_per_raw_sample) > 0) {
    return `${stream.bits_per_raw_sample} bits`;
  }
  if (stream.bits_per_sample && stream.bits_per_sample > 0) {
    return `${stream.bits_per_sample} bits`;
  }
  const pix = stream.pix_fmt ?? "";
  if (pix.includes("10le") || pix.includes("10be") || pix.includes("p010")) return "10 bits";
  if (pix.includes("12le") || pix.includes("12be")) return "12 bits";
  if (pix.includes("16le") || pix.includes("16be")) return "16 bits";
  if (pix.startsWith("yuv") || pix.startsWith("rgb") || pix.startsWith("nv12")) return "8 bits";
  return "";
}

function formatChapterTimestamp(secondsStr: string | undefined): string {
  const sec = Number(secondsStr);
  if (!Number.isFinite(sec) || sec < 0) return "00:00:00.000";
  const totalMs = Math.round(sec * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

function pushField(fields: MediaInfoField[], label: string, value: string | number | undefined) {
  if (value === undefined || value === null) return;
  const str = String(value).trim();
  if (!str || str === "N/A" || str === "unknown" || str === "[0][0][0][0]") return;
  fields.push({ label, value: str });
}

export function buildMediaInfoSections(probe: FFProbeResult, file: File): MediaInfoSection[] {
  const sections: MediaInfoSection[] = [];
  const fmt = probe.format ?? {};
  const streams = probe.streams ?? [];
  const chapters = probe.chapters ?? [];

  // 1. General section
  const generalFields: MediaInfoField[] = [];
  pushField(generalFields, "Complete name", file.name);
  const fmtName = fmt.format_name ? (FORMAT_DISPLAY_MAP[fmt.format_name] ?? fmt.format_name.toUpperCase()) : "";
  pushField(generalFields, "Format", fmtName);
  pushField(generalFields, "Format/Info", fmt.format_long_name);
  if (file.type) pushField(generalFields, "MIME type", file.type);

  const fileSize = Number(fmt.size) || file.size;
  pushField(generalFields, "File size", formatMediaInfoSize(fileSize));

  const duration = Number(fmt.duration);
  if (Number.isFinite(duration) && duration > 0) {
    pushField(generalFields, "Duration", formatMediaInfoDuration(duration));
  }
  pushField(generalFields, "Overall bit rate", formatBitrate(fmt.bit_rate));
  if (fmt.nb_streams !== undefined) {
    pushField(generalFields, "Stream count", String(fmt.nb_streams));
  }

  // Common container metadata tags
  const tagFields: [string, string][] = [
    ["title", "Title"],
    ["artist", "Performer"],
    ["album", "Album"],
    ["date", "Recorded date"],
    ["creation_time", "Encoded date"],
    ["encoder", "Writing application"],
    ["major_brand", "Codec ID"],
    ["comment", "Comment"],
  ];
  for (const [tagKey, label] of tagFields) {
    pushField(generalFields, label, getTagInsensitive(fmt.tags, tagKey));
  }

  sections.push({
    title: "General",
    kind: "general",
    fields: generalFields,
  });

  // Group streams by type so we know whether to number them (#1, #2)
  const videoStreams = streams.filter((s) => s.codec_type === "video");
  const audioStreams = streams.filter((s) => s.codec_type === "audio");
  const subtitleStreams = streams.filter((s) => s.codec_type === "subtitle");
  const otherStreams = streams.filter(
    (s) => s.codec_type !== "video" && s.codec_type !== "audio" && s.codec_type !== "subtitle",
  );

  // 2. Video streams
  videoStreams.forEach((s, idx) => {
    const fields: MediaInfoField[] = [];
    pushField(fields, "ID", s.index !== undefined ? String(s.index + 1) : String(idx + 1));
    const codecLabel = s.codec_name ? (CODEC_DISPLAY_MAP[s.codec_name] ?? s.codec_name.toUpperCase()) : "";
    pushField(fields, "Format", codecLabel);
    pushField(fields, "Format/Info", s.codec_long_name);

    const levelStr = formatCodecLevel(s.codec_name, s.level);
    const profileStr = [s.profile, levelStr ? `@${levelStr}` : ""].filter(Boolean).join("");
    pushField(fields, "Format profile", profileStr);
    pushField(fields, "Codec ID", s.codec_tag_string);

    const sDur = Number(s.duration);
    if (Number.isFinite(sDur) && sDur > 0) {
      pushField(fields, "Duration", formatMediaInfoDuration(sDur));
    }
    pushField(fields, "Bit rate", formatBitrate(s.bit_rate));

    if (s.width && s.height) {
      pushField(fields, "Width", `${s.width} pixels`);
      pushField(fields, "Height", `${s.height} pixels`);
    }
    pushField(fields, "Display aspect ratio", s.display_aspect_ratio);
    pushField(fields, "Frame rate", formatFrameRate(s.avg_frame_rate, s.r_frame_rate));
    if (s.nb_frames && Number(s.nb_frames) > 0) {
      pushField(fields, "Frame count", s.nb_frames);
    }
    pushField(fields, "Pixel format", s.pix_fmt);
    pushField(fields, "Chroma subsampling", inferChromaSubsampling(s.pix_fmt));
    pushField(fields, "Bit depth", inferBitDepth(s));
    pushField(fields, "Color range", s.color_range);
    pushField(fields, "Color space", s.color_space);
    pushField(fields, "Color primaries", s.color_primaries);
    pushField(fields, "Transfer characteristics", s.color_transfer);
    pushField(fields, "Scan type", s.field_order === "progressive" ? "Progressive" : s.field_order);

    const sideRotation = s.side_data_list?.find((d) => typeof d.rotation === "number")?.rotation;
    const tagRotation = getTagInsensitive(s.tags, "rotate");
    if (sideRotation !== undefined && sideRotation !== 0) {
      pushField(fields, "Rotation", `${sideRotation}°`);
    } else if (tagRotation && tagRotation !== "0") {
      pushField(fields, "Rotation", `${tagRotation}°`);
    }

    pushField(fields, "Title", getTagInsensitive(s.tags, "title"));
    pushField(fields, "Language", getTagInsensitive(s.tags, "language"));
    if (s.disposition?.default !== undefined) {
      pushField(fields, "Default", s.disposition.default ? "Yes" : "No");
    }
    if (s.disposition?.forced) {
      pushField(fields, "Forced", "Yes");
    }

    sections.push({
      title: videoStreams.length > 1 ? `Video #${idx + 1}` : "Video",
      kind: "video",
      fields,
    });
  });

  // 3. Audio streams
  audioStreams.forEach((s, idx) => {
    const fields: MediaInfoField[] = [];
    pushField(fields, "ID", s.index !== undefined ? String(s.index + 1) : String(idx + 1));
    const codecLabel = s.codec_name ? (CODEC_DISPLAY_MAP[s.codec_name] ?? s.codec_name.toUpperCase()) : "";
    pushField(fields, "Format", codecLabel);
    pushField(fields, "Format/Info", s.codec_long_name);
    pushField(fields, "Format profile", s.profile);
    pushField(fields, "Codec ID", s.codec_tag_string);

    const sDur = Number(s.duration);
    if (Number.isFinite(sDur) && sDur > 0) {
      pushField(fields, "Duration", formatMediaInfoDuration(sDur));
    }
    pushField(fields, "Bit rate", formatBitrate(s.bit_rate));
    if (s.channels) {
      pushField(fields, "Channel(s)", `${s.channels} ${s.channels === 1 ? "channel" : "channels"}`);
    }
    pushField(fields, "Channel layout", s.channel_layout);
    pushField(fields, "Sampling rate", formatSampleRate(s.sample_rate));
    pushField(fields, "Sample format", s.sample_fmt);
    pushField(fields, "Bit depth", inferBitDepth(s));
    pushField(fields, "Title", getTagInsensitive(s.tags, "title"));
    pushField(fields, "Language", getTagInsensitive(s.tags, "language"));
    if (s.disposition?.default !== undefined) {
      pushField(fields, "Default", s.disposition.default ? "Yes" : "No");
    }
    if (s.disposition?.forced) {
      pushField(fields, "Forced", "Yes");
    }

    sections.push({
      title: audioStreams.length > 1 ? `Audio #${idx + 1}` : "Audio",
      kind: "audio",
      fields,
    });
  });

  // 4. Subtitle / Text streams
  subtitleStreams.forEach((s, idx) => {
    const fields: MediaInfoField[] = [];
    pushField(fields, "ID", s.index !== undefined ? String(s.index + 1) : String(idx + 1));
    const codecLabel = s.codec_name ? (CODEC_DISPLAY_MAP[s.codec_name] ?? s.codec_name.toUpperCase()) : "";
    pushField(fields, "Format", codecLabel);
    pushField(fields, "Format/Info", s.codec_long_name);
    pushField(fields, "Codec ID", s.codec_tag_string);
    pushField(fields, "Title", getTagInsensitive(s.tags, "title"));
    pushField(fields, "Language", getTagInsensitive(s.tags, "language"));
    if (s.disposition?.default !== undefined) {
      pushField(fields, "Default", s.disposition.default ? "Yes" : "No");
    }
    if (s.disposition?.forced) {
      pushField(fields, "Forced", "Yes");
    }

    sections.push({
      title: subtitleStreams.length > 1 ? `Text #${idx + 1}` : "Text",
      kind: "text",
      fields,
    });
  });

  // 5. Other streams (data / attachment)
  otherStreams.forEach((s, idx) => {
    const fields: MediaInfoField[] = [];
    pushField(fields, "ID", s.index !== undefined ? String(s.index + 1) : String(idx + 1));
    pushField(fields, "Type", s.codec_type);
    pushField(fields, "Format", s.codec_name?.toUpperCase());
    pushField(fields, "Format/Info", s.codec_long_name);
    pushField(fields, "Codec ID", s.codec_tag_string);
    sections.push({
      title: otherStreams.length > 1 ? `Other #${idx + 1}` : "Other",
      kind: "other",
      fields,
    });
  });

  // 6. Chapters / Menu
  if (chapters.length > 0) {
    const chapterFields: MediaInfoField[] = chapters.map((ch, idx) => ({
      label: formatChapterTimestamp(ch.start_time),
      value: getTagInsensitive(ch.tags, "title") ?? `Chapter ${idx + 1}`,
    }));
    sections.push({
      title: "Menu",
      kind: "menu",
      fields: chapterFields,
    });
  }

  return sections;
}

export function formatMediaInfoText(sections: MediaInfoSection[]): string {
  const LABEL_WIDTH = 41;
  return sections
    .map((sec) => {
      const lines = [sec.title];
      for (const f of sec.fields) {
        const padded = f.label.length >= LABEL_WIDTH ? `${f.label} ` : f.label.padEnd(LABEL_WIDTH, " ");
        lines.push(`${padded}: ${f.value}`);
      }
      return lines.join("\n");
    })
    .join("\n\n");
}
