export interface ArchiveEntry {
  /** Normalized POSIX path inside archive (no leading slash, no trailing slash) */
  path: string;
  /** Original raw path reported by 7zz (used when extracting specific entries) */
  rawPath: string;
  /** File or folder basename */
  name: string;
  /** Parent directory path ("" for root) */
  parentPath: string;
  isDir: boolean;
  size: number;
  packedSize: number;
  modified: string;
  attributes: string;
  crc: string;
  encrypted: boolean;
  method: string;
}

export interface ArchiveMetadata {
  fileName: string;
  fileSize: number;
  type: string;
  physicalSize: number;
  method: string;
  solid: boolean;
  blocks: number;
  /** True when a .tar.gz / .tgz / .tar.bz2 / .tar.xz / .tar.zst outer layer was transparently unwrapped */
  unwrappedTar: boolean;
  outerType?: string;
  totalFiles: number;
  totalFolders: number;
  totalSize: number;
  totalPackedSize: number;
  hasEncryptedEntries: boolean;
}

export interface OpenArchiveResult {
  metadata: ArchiveMetadata;
  entries: ArchiveEntry[];
}

export type CompressFormat = "zip" | "7z" | "tar.gz" | "tar.xz" | "tar.bz2" | "tar" | "gz" | "bz2" | "xz";

export type CompressionLevel = 0 | 1 | 3 | 5 | 7 | 9;

export interface WorkspaceEntry {
  id: string;
  /** Relative POSIX path in archive, e.g. "docs/readme.txt" or "empty-dir" */
  path: string;
  isDir: boolean;
  size: number;
  lastModified: number;
  file?: File;
}

export interface CompressOptions {
  archiveName: string;
  format: CompressFormat;
  level: CompressionLevel;
  password?: string;
  encryptHeaders?: boolean;
}

export interface CompressResult {
  fileName: string;
  data: Uint8Array;
  originalSize: number;
  compressedSize: number;
  fileCount: number;
}

export interface ExtractedFilePayload {
  path: string;
  isDir: boolean;
  data?: Uint8Array;
  index: number;
  total: number;
}

export type PreviewKind = "image" | "text" | "audio" | "video" | "pdf" | "binary";
