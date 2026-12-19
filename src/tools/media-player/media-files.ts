import chardet from "chardet";
import iconv from "iconv-lite";
import { Buffer } from "buffer";
import type { MatchedSubtitleFile, PlaylistItem, SubtitleFormat } from "./types";

export const VIDEO_EXTENSIONS = new Set([
  "mp4",
  "m4v",
  "mkv",
  "webm",
  "mov",
  "avi",
  "flv",
  "f4v",
  "ts",
  "m2ts",
  "mts",
  "mpg",
  "mpeg",
  "mpe",
  "vob",
  "ogv",
  "ogg",
  "3gp",
  "3g2",
  "wmv",
  "asf",
  "rm",
  "rmvb",
  "divx",
  "mxf",
  "nut",
  "y4m",
  "h264",
  "264",
  "h265",
  "hevc",
  "265",
  "ivf",
  "m3u8",
  "mpd",
]);

export const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "flac",
  "wav",
  "aac",
  "m4a",
  "m4b",
  "m4r",
  "oga",
  "opus",
  "wma",
  "alac",
  "ac3",
  "eac3",
  "dts",
  "aiff",
  "aif",
  "ape",
  "wv",
  "mka",
  "amr",
  "spx",
  "caf",
  "pcm",
]);

export const SUBTITLE_EXTENSIONS = new Set<SubtitleFormat>([
  "srt",
  "ass",
  "ssa",
  "vtt",
  "sub",
  "ttml",
  "xml",
]);

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function getExtension(filename: string): string {
  const clean = filename.split("?")[0].split("#")[0];
  const idx = clean.lastIndexOf(".");
  if (idx <= 0 || idx === clean.length - 1) return "";
  return clean.slice(idx + 1).toLowerCase();
}

export function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx > 0 ? filename.slice(0, idx) : filename;
}

export function getDirPath(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  return idx >= 0 ? relPath.slice(0, idx) : "";
}

export function isVideoFile(filename: string): boolean {
  return VIDEO_EXTENSIONS.has(getExtension(filename));
}

export function isAudioFile(filename: string): boolean {
  return AUDIO_EXTENSIONS.has(getExtension(filename));
}

export function isMediaFile(filename: string): boolean {
  const ext = getExtension(filename);
  return VIDEO_EXTENSIONS.has(ext) || AUDIO_EXTENSIONS.has(ext);
}

export function isSubtitleFile(filename: string): boolean {
  return SUBTITLE_EXTENSIONS.has(getExtension(filename) as SubtitleFormat);
}

export function fileProgressKey(name: string, size: number): string {
  return `${name}::${size}`;
}

export function formatTimeMs(ms: number, includeMs = false): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return includeMs ? "00:00.000" : "00:00";
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const millis = Math.floor(ms % 1000);

  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  const base = hours > 0 ? `${String(hours).padStart(2, "0")}:${mm}:${ss}` : `${mm}:${ss}`;
  return includeMs ? `${base}.${String(millis).padStart(3, "0")}` : base;
}

export interface ScannedEntry {
  relPath: string;
  name: string;
  file?: File;
  fileHandle?: FileSystemFileHandle;
  size: number;
  lastModified: number;
}

/**
 * Recursively scan a FileSystemDirectoryHandle for media and subtitle files.
 */
export async function scanDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  maxDepth = 5,
): Promise<ScannedEntry[]> {
  const results: ScannedEntry[] = [];

  async function walk(handle: FileSystemDirectoryHandle, prefix: string, depth: number) {
    if (depth > maxDepth) return;
    // FileSystemDirectoryHandle is async-iterable in Chrome/Edge
    const iterable = handle as FileSystemDirectoryHandle & {
      entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
    };
    for await (const [name, entry] of iterable.entries()) {
      if (name.startsWith(".")) continue;
      const relPath = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === "directory") {
        await walk(entry as FileSystemDirectoryHandle, relPath, depth + 1);
      } else if (entry.kind === "file") {
        if (!isMediaFile(name) && !isSubtitleFile(name)) continue;
        const fh = entry as FileSystemFileHandle;
        let size = 0;
        let lastModified = 0;
        try {
          const f = await fh.getFile();
          size = f.size;
          lastModified = f.lastModified;
          results.push({ relPath, name, file: f, fileHandle: fh, size, lastModified });
        } catch {
          results.push({ relPath, name, fileHandle: fh, size, lastModified });
        }
      }
    }
  }

  await walk(dirHandle, "", 0);
  return results;
}

/**
 * Convert a FileList or File[] (including webkitdirectory files) into ScannedEntry[].
 */
export function scanFileList(files: FileList | File[]): ScannedEntry[] {
  const list = Array.from(files);
  const results: ScannedEntry[] = [];
  for (const file of list) {
    const name = file.name;
    if (name.startsWith(".")) continue;
    if (!isMediaFile(name) && !isSubtitleFile(name)) continue;
    const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || name;
    results.push({
      relPath,
      name,
      file,
      size: file.size,
      lastModified: file.lastModified,
    });
  }
  return results;
}

/**
 * Scan DataTransfer items (supports dragging folders & multiple files).
 */
export async function scanDataTransfer(dt: DataTransfer): Promise<ScannedEntry[]> {
  const results: ScannedEntry[] = [];
  const items = Array.from(dt.items || []);

  type WebkitEntry = {
    isFile: boolean;
    isDirectory: boolean;
    name: string;
    fullPath: string;
    file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
    createReader?: () => {
      readEntries: (cb: (entries: WebkitEntry[]) => void, err?: (e: unknown) => void) => void;
    };
  };

  async function walkEntry(entry: WebkitEntry, prefix: string, depth: number): Promise<void> {
    if (depth > 5 || entry.name.startsWith(".")) return;
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isFile && entry.file) {
      if (!isMediaFile(entry.name) && !isSubtitleFile(entry.name)) return;
      const file = await new Promise<File | null>((resolve) => {
        entry.file!(
          (f) => resolve(f),
          () => resolve(null),
        );
      });
      if (file) {
        results.push({
          relPath,
          name: file.name,
          file,
          size: file.size,
          lastModified: file.lastModified,
        });
      }
    } else if (entry.isDirectory && entry.createReader) {
      const reader = entry.createReader();
      const children: WebkitEntry[] = [];
      while (true) {
        const batch = await new Promise<WebkitEntry[]>((resolve) => {
          reader.readEntries(
            (entries) => resolve(entries),
            () => resolve([]),
          );
        });
        if (!batch.length) break;
        children.push(...batch);
      }
      for (const child of children) {
        await walkEntry(child, relPath, depth + 1);
      }
    }
  }

  let usedEntries = false;
  for (const item of items) {
    const webkitGetAsEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntry | null })
      .webkitGetAsEntry;
    if (typeof webkitGetAsEntry === "function") {
      const entry = webkitGetAsEntry.call(item);
      if (entry) {
        usedEntries = true;
        await walkEntry(entry, "", 0);
      }
    }
  }

  if (!usedEntries && dt.files?.length) {
    return scanFileList(dt.files);
  }
  return results;
}

/**
 * Extract language/tag suffix when subtitle stem starts with video stem.
 * E.g. video "foo.mp4", subtitle "foo.zh-Hans.ass" -> { matched: true, tag: "zh-Hans" }
 * E.g. video "foo.mp4", subtitle "foo.srt" -> { matched: true, tag: "" }
 */
function matchSubtitleStem(videoStem: string, subStem: string): { matched: boolean; tag: string } {
  const vLower = videoStem.toLowerCase();
  const sLower = subStem.toLowerCase();
  if (sLower === vLower) {
    return { matched: true, tag: "" };
  }
  if (sLower.startsWith(vLower)) {
    const rest = subStem.slice(videoStem.length);
    if (rest.length > 0 && /^[._\-\s\[\(]/.test(rest)) {
      const tag = rest.replace(/^[._\-\s\[\(]+/, "").replace(/[\]\)\s]+$/, "");
      return { matched: true, tag };
    }
  }
  return { matched: false, tag: "" };
}

/**
 * Build naturally-sorted PlaylistItem[] from scanned entries and auto-match
 * companion external subtitle files in the same directory.
 */
export function buildPlaylistFromEntries(entries: ScannedEntry[]): {
  playlist: PlaylistItem[];
  allSubtitles: MatchedSubtitleFile[];
} {
  const mediaEntries: ScannedEntry[] = [];
  const subEntries: ScannedEntry[] = [];

  for (const e of entries) {
    if (isMediaFile(e.name)) {
      mediaEntries.push(e);
    } else if (isSubtitleFile(e.name)) {
      subEntries.push(e);
    }
  }

  // Group subtitles by directory for fast same-folder matching
  const subsByDir = new Map<string, ScannedEntry[]>();
  for (const sub of subEntries) {
    const dir = getDirPath(sub.relPath);
    const list = subsByDir.get(dir) || [];
    list.push(sub);
    subsByDir.set(dir, list);
  }

  mediaEntries.sort((a, b) => naturalCollator.compare(a.relPath, b.relPath));

  const allSubtitles: MatchedSubtitleFile[] = subEntries.map((sub, idx) => {
    const ext = getExtension(sub.name) as SubtitleFormat;
    return {
      id: `sub-${idx}-${sub.relPath}`,
      name: sub.name,
      relPath: sub.relPath,
      ext,
      lang: "",
      label: sub.name,
      file: sub.file,
      fileHandle: sub.fileHandle,
    };
  });

  const playlist: PlaylistItem[] = mediaEntries.map((media) => {
    const ext = getExtension(media.name);
    const dirPath = getDirPath(media.relPath);
    const videoStem = stripExtension(media.name);
    const dirSubs = subsByDir.get(dirPath) || [];

    const matchedSubs: MatchedSubtitleFile[] = [];
    for (const sub of dirSubs) {
      const subStem = stripExtension(sub.name);
      const { matched, tag } = matchSubtitleStem(videoStem, subStem);
      if (matched) {
        const subExt = getExtension(sub.name) as SubtitleFormat;
        const label = tag ? `${tag} (${subExt.toUpperCase()})` : `${sub.name}`;
        matchedSubs.push({
          id: `ext-sub-${sub.relPath}`,
          name: sub.name,
          relPath: sub.relPath,
          ext: subExt,
          lang: tag || "und",
          label,
          file: sub.file,
          fileHandle: sub.fileHandle,
        });
      }
    }

    // Prefer ASS/SSA first, then SRT, then VTT, sorted naturally
    const extPriority: Record<string, number> = { ass: 0, ssa: 1, srt: 2, vtt: 3 };
    matchedSubs.sort((a, b) => {
      const pa = extPriority[a.ext] ?? 9;
      const pb = extPriority[b.ext] ?? 9;
      if (pa !== pb) return pa - pb;
      return naturalCollator.compare(a.name, b.name);
    });

    return {
      id: `item-${media.relPath}-${media.size}`,
      name: media.name,
      relPath: media.relPath,
      dirPath,
      ext,
      isAudioOnly: AUDIO_EXTENSIONS.has(ext),
      size: media.size,
      lastModified: media.lastModified,
      file: media.file,
      fileHandle: media.fileHandle,
      subtitles: matchedSubs,
    };
  });

  return { playlist, allSubtitles };
}

/**
 * Normalize an external subtitle File:
 * 1. Detects character encoding (UTF-8, UTF-16LE/BE, GB18030/GBK, Big5, Shift_JIS, EUC-KR, etc.)
 *    and transcodes to UTF-8 so non-UTF-8 SRT/ASS subtitles render cleanly without mojibake.
 * 2. Lowercases the filename extension because `@libmedia/avplayer` matches extension keys
 *    case-sensitively (e.g., `.SRT` -> `.srt`).
 */
export async function normalizeSubtitleFile(file: File): Promise<File> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let text = "";

  // Check BOM first
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    text = new TextDecoder("utf-8").decode(buf.subarray(3));
  } else if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    text = new TextDecoder("utf-16le").decode(buf.subarray(2));
  } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    text = new TextDecoder("utf-16be").decode(buf.subarray(2));
  } else {
    // Try strict UTF-8 first
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch {
      const detected = chardet.detect(buf) || "gb18030";
      const enc = detected.toLowerCase();
      const mapped =
        enc === "gb2312" || enc === "gbk" || enc === "gb18030"
          ? "gb18030"
          : enc === "big5" || enc === "big5-hkscs"
            ? "big5"
            : enc.includes("shift") || enc === "sjis"
              ? "shift_jis"
              : enc.includes("euc-kr") || enc === "ks_c_5601-1987"
                ? "euc-kr"
                : enc.includes("euc-jp")
                  ? "euc-jp"
                  : iconv.encodingExists(detected)
                    ? detected
                    : "gb18030";
      try {
        text = iconv.decode(Buffer.from(buf), mapped);
      } catch {
        text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
      }
    }
  }

  // Normalize lowercase extension
  const ext = getExtension(file.name) || "srt";
  const stem = stripExtension(file.name);
  const normalizedName = `${stem}.${ext}`;

  return new File([text], normalizedName, {
    type: "text/plain;charset=utf-8",
    lastModified: file.lastModified,
  });
}
