export type PlaylistSourceKind = "folder" | "files" | "url";

export type LoopMode = "sequence" | "repeat-all" | "repeat-one" | "shuffle";

export type SubtitleFormat = "srt" | "ass" | "ssa" | "vtt" | "sub" | "ttml" | "xml";

export interface MatchedSubtitleFile {
  id: string;
  name: string;
  relPath: string;
  ext: SubtitleFormat;
  lang: string;
  label: string;
  file?: File;
  fileHandle?: FileSystemFileHandle;
}

export interface PlaylistItem {
  id: string;
  name: string;
  relPath: string;
  dirPath: string;
  ext: string;
  isAudioOnly: boolean;
  size: number;
  lastModified: number;
  file?: File;
  fileHandle?: FileSystemFileHandle;
  url?: string;
  subtitles: MatchedSubtitleFile[];
  durationMs?: number;
  positionMs?: number;
  completed?: boolean;
}

export interface PersistedPlaylistItemMeta {
  relPath: string;
  name: string;
  size: number;
  lastModified: number;
  isAudioOnly: boolean;
  durationMs?: number;
  positionMs?: number;
  completed?: boolean;
}

export interface MediaSessionRecord {
  id: string;
  kind: PlaylistSourceKind;
  name: string;
  storageMode: "fsa" | "memory" | "url";
  dirHandle?: FileSystemDirectoryHandle;
  fileHandles?: FileSystemFileHandle[];
  subtitleHandles?: FileSystemFileHandle[];
  streamUrl?: string;
  items: PersistedPlaylistItemMeta[];
  currentItemPath: string;
  currentPositionMs: number;
  currentDurationMs: number;
  createdAt: number;
  lastPlayedAt: number;
}

export interface FileProgressRecord {
  /** Keyed by `${name}::${size}` or URL */
  key: string;
  fileName: string;
  positionMs: number;
  durationMs: number;
  completed: boolean;
  subtitleDelayMs?: number;
  updatedAt: number;
}

export interface SnapshotRecord {
  id: string;
  fileName: string;
  mediaFileName: string;
  mediaTimeMs: number;
  capturedAt: number;
  width: number;
  height: number;
  sizeBytes: number;
  blob: Blob;
}

export interface TrackOption {
  id: number;
  label: string;
  lang?: string;
  codec?: string;
  detail?: string;
  isExternal?: boolean;
  externalSource?: File | string;
}

export interface ChapterInfo {
  id: number;
  title: string;
  startMs: number;
  endMs: number;
}

export interface MediaPlayerSettings {
  volume: number;
  muted: boolean;
  playbackRate: number;
  loopMode: LoopMode;
  renderMode: 0 | 1; // 0 = Fit, 1 = Fill
  enableHardware: boolean;
  enableWebCodecs: boolean;
  autoResume: boolean;
  playlistOpen: boolean;
}

export const DEFAULT_PLAYER_SETTINGS: MediaPlayerSettings = {
  volume: 1,
  muted: false,
  playbackRate: 1,
  loopMode: "sequence",
  renderMode: 0,
  enableHardware: true,
  enableWebCodecs: true,
  autoResume: true,
  playlistOpen: true,
};
