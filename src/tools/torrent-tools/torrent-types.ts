export type TorrentVersion = "v1" | "v2" | "hybrid";

export interface TorrentFileItem {
  /** Normalized POSIX path relative to torrent root (e.g. "folder/video.mkv" or "single.bin") */
  path: string;
  /** File basename */
  name: string;
  /** Parent directory path ("" for root) */
  parentPath: string;
  /** File size in bytes */
  length: number;
  /** Starting byte offset in v1 piece stream (if v1 or hybrid) */
  offset?: number;
  /** BEP 47 file attributes (e.g. "p" padding, "x" executable, "h" hidden, "l" symlink) */
  attr?: string;
  /** True if BEP 47 padding file (attr includes 'p' or path starts with .pad/____padding_file) */
  isPadding: boolean;
  /** True if symlink (attr includes 'l') */
  isSymlink: boolean;
  /** BEP 47 symlink target path */
  symlinkPath?: string;
  /** BEP 47 per-file SHA-1 hex */
  sha1?: string;
  /** Legacy per-file MD5 hex */
  md5sum?: string;
  /** BEP 52 SHA-256 Merkle root hex (64 chars) */
  piecesRoot?: string;
  /** Number of piece layer hashes present in top-level `piece layers` for this file */
  pieceLayerCount?: number;
}

export interface TorrentDhtNode {
  host: string;
  port: number;
}

export interface DetectedBep {
  id: string;
  code: string;
  name: string;
  detail?: string;
}

export interface ParsedTorrent {
  /** Original .torrent filename (if opened from file) */
  sourceFileName: string;
  /** Size of the .torrent file itself in bytes */
  torrentFileSize: number;
  /** Detected torrent protocol version */
  version: TorrentVersion;
  /** Meta version field (2 for v2/hybrid, undefined for v1) */
  metaVersion?: number;

  /** Torrent display name (`info.name` or `info.name.utf-8`) */
  name: string;
  /** Single-file or multi-file mode */
  isMultiFile: boolean;

  /** BEP 3 InfoHash v1 (40 hex chars) — present for v1 and hybrid */
  infoHashV1?: string;
  /** BEP 3 InfoHash v1 Base32 (32 chars) */
  infoHashV1Base32?: string;
  /** BEP 52 InfoHash v2 (64 hex chars) — present for v2 and hybrid */
  infoHashV2?: string;
  /** BEP 52 Truncated InfoHash v2 (first 40 hex chars, used by v1-compatible trackers/DHT) */
  infoHashV2Truncated?: string;

  /** Full Magnet URI (including trackers & webseeds) */
  magnetUri: string;
  /** Short Magnet URI (xt + dn only) */
  magnetUriShort: string;

  /** Piece length in bytes */
  pieceLength: number;
  /** Number of v1 SHA-1 pieces (if v1/hybrid) */
  v1PieceCount: number;
  /** Total v2 piece layer entries (files with piece layers) */
  v2PieceLayerFiles: number;
  /** Total v2 piece layer hashes across all files */
  v2PieceLayerHashCount: number;

  /** Total content size (excluding BEP 47 padding files) */
  totalSize: number;
  /** Total BEP 47 padding bytes */
  paddingSize: number;
  /** Count of real content files */
  fileCount: number;
  /** Count of padding files */
  paddingFileCount: number;
  /** All files (including padding files, marked with isPadding) */
  files: TorrentFileItem[];

  /** Primary announce URL (BEP 3) */
  announce?: string;
  /** Multi-tracker tiers (BEP 12) */
  announceList: string[][];
  /** Flattened unique tracker list */
  allTrackers: string[];

  /** Creation date (Unix seconds) */
  creationDate?: number;
  /** Created by software string */
  createdBy?: string;
  /** Comment */
  comment?: string;
  /** Encoding string (legacy) */
  encoding?: string;

  /** BEP 27 Private flag */
  isPrivate: boolean;
  /** Private tracker `info.source` tag */
  source?: string;

  /** BEP 19 WebSeeds (`url-list`) */
  urlList: string[];
  /** BEP 17 HTTP Seeds (`httpseeds`) */
  httpSeeds: string[];
  /** BEP 5 DHT bootstrap nodes (`nodes`) */
  dhtNodes: TorrentDhtNode[];

  /** BEP 38 Similar torrent infohashes */
  similar: string[];
  /** BEP 38 Collections */
  collections: string[];

  /** BEP 30 Legacy Merkle root hash */
  legacyRootHash?: string;
  /** SSL certificate (BEP 46 / libtorrent SSL) */
  hasSslCert: boolean;

  /** Detected BEPs present in this torrent */
  detectedBeps: DetectedBep[];

  /** Raw v1 SHA-1 pieces buffer (20 bytes per piece), used for verification */
  v1PiecesBytes?: Uint8Array;
  /** Raw v2 piece layers map (hex piecesRoot -> concatenated 32-byte piece hashes), used for verification */
  v2PieceLayers?: Record<string, Uint8Array>;

  /** Human-readable JSON-safe summary of the raw bencode structure */
  rawStructure: unknown;
}

// ── Verification Types ───────────────────────────────────────────────────────

export type VerifyMode = "metadata" | "quick" | "full";

export type VerifyFileStatus =
  | "matched"
  | "size_mismatch"
  | "hash_mismatch"
  | "missing"
  | "partial";

export interface VerifyFileResult {
  path: string;
  expectedSize: number;
  actualSize?: number;
  status: VerifyFileStatus;
  checkedPieces: number;
  failedPieces: number;
  totalPieces: number;
  note?: string;
}

export interface VerifyExtraFile {
  path: string;
  size: number;
}

export interface VerifyTorrentOptions {
  mode: VerifyMode;
  /** For quick hash mode: bytes to check at start & end of each file (minimum 1 piece) */
  quickSampleBytes: number;
}

export interface VerifyTorrentProgress {
  phase: "matching" | "hashing";
  bytesProcessed: number;
  totalBytes: number;
  currentFile: string;
  percent: number;
}

export interface VerifyTorrentResult {
  mode: VerifyMode;
  hashAlgorithm?: "v2-sha256" | "v1-sha1";
  passed: boolean;
  totalTorrentFiles: number;
  matchedCount: number;
  sizeMismatchCount: number;
  hashMismatchCount: number;
  missingCount: number;
  partialCount: number;
  extraFiles: VerifyExtraFile[];
  files: VerifyFileResult[];
  /** Prefix stripped from local folder paths during matching (if any) */
  strippedPrefix?: string;
}

// ── Comparison Types ─────────────────────────────────────────────────────────

export type CompareItemStatus = "same" | "size_diff" | "only_a" | "only_b";

export interface CompareFileItem {
  path: string;
  status: CompareItemStatus;
  sizeA?: number;
  sizeB?: number;
  sizeDiff?: number;
}

export interface CompareTorrentResult {
  identicalContent: boolean;
  sameCount: number;
  sizeDiffCount: number;
  onlyACount: number;
  onlyBCount: number;
  totalSizeA: number;
  totalSizeB: number;
  items: CompareFileItem[];
}

export interface TorrentWorkspaceEntry {
  id: string;
  /** Relative POSIX path inside torrent, e.g. "docs/readme.txt" or "empty-dir" */
  path: string;
  isDir: boolean;
  size: number;
  lastModified: number;
  file?: File;
}

export interface CreateTorrentOptions {
  /** Torrent format: v1 (BEP 3), v2 (BEP 52), or hybrid (v1 + v2) */
  version: TorrentVersion;
  /** Root name inside `info.name` (and default .torrent filename) */
  name: string;
  /** Piece length in bytes (0 = auto-calculate based on total size) */
  pieceLength: number;
  /** Primary announce URL (optional; if empty, first tracker from announceList is used) */
  announce?: string;
  /** BEP 12 tracker tiers */
  announceList: string[][];
  /** BEP 27 private torrent flag */
  isPrivate: boolean;
  /** Optional `info.source` field (commonly used on private trackers) */
  source?: string;
  /** Comment */
  comment?: string;
  /** Created by string */
  createdBy?: string;
  /** Include creation date timestamp */
  includeCreationDate: boolean;
  /** BEP 19 WebSeeds (`url-list`) */
  urlList: string[];
  /** BEP 17 HTTP Seeds (`httpseeds`) */
  httpSeeds: string[];
  /** BEP 5 DHT bootstrap nodes */
  dhtNodes: TorrentDhtNode[];
  /** BEP 47: align files to piece boundaries using padding files (always on for multi-file hybrid; optional for v1) */
  alignPiecesV1?: boolean;
  /** BEP 47: compute per-file SHA-1 attribute */
  includePerFileSha1?: boolean;
  /** BEP 38 collections */
  collections?: string[];
}

export interface CreateTorrentProgress {
  phase: "hashing" | "encoding";
  bytesProcessed: number;
  totalBytes: number;
  currentFile: string;
  fileIndex: number;
  totalFiles: number;
  percent: number;
}

export interface CreateTorrentResult {
  fileName: string;
  data: Uint8Array;
  version: TorrentVersion;
  pieceLength: number;
  totalSize: number;
  fileCount: number;
  infoHashV1?: string;
  infoHashV2?: string;
  magnetUri: string;
}
