export type ViewMode = "grid" | "waterfall" | "slideshow" | "manga";

export type MangaDirection = "ltr" | "rtl";

export type MangaLayout = "single" | "double" | "strip";

export type SortBy =
  | "name-asc"
  | "name-desc"
  | "date-desc"
  | "date-asc"
  | "size-desc"
  | "size-asc";

export type GridDensity = "sm" | "md" | "lg";

export type FitMode = "contain" | "width" | "height" | "original";

export type SourceKind = "single" | "files" | "folder" | "archive";

export interface ImageItem {
  id: string;
  name: string;
  relPath: string;
  dirPath: string;
  ext: string;
  size: number;
  lastModified: number;
  sourceType: "file" | "fsa-handle" | "archive";
  file?: File;
  fileHandle?: FileSystemFileHandle;
  archiveRawPath?: string;
  width?: number;
  height?: number;
}

export interface ImageViewerSessionRecord {
  id: string;
  kind: SourceKind;
  name: string;
  storageMode: "fsa" | "opfs" | "memory";
  dirHandle?: FileSystemDirectoryHandle;
  fileHandles?: FileSystemFileHandle[];
  opfsFileName?: string;
  totalImages: number;
  currentIndex: number;
  currentRelPath: string;
  viewMode: ViewMode;
  mangaDirection: MangaDirection;
  mangaLayout: MangaLayout;
  mangaCoverOffset: boolean;
  sortBy: SortBy;
  createdAt: number;
  lastViewedAt: number;
}

export interface ImageViewerSettings {
  defaultViewMode: ViewMode;
  gridDensity: GridDensity;
  waterfallCols: number; // 0 = auto, 1..6 = fixed
  slideshowIntervalSec: number;
  slideshowLoop: boolean;
  mangaDirection: MangaDirection;
  mangaLayout: MangaLayout;
  mangaCoverOffset: boolean;
  showFileNames: boolean;
  showMetadataPanel: boolean;
}

export const DEFAULT_VIEWER_SETTINGS: ImageViewerSettings = {
  defaultViewMode: "grid",
  gridDensity: "md",
  waterfallCols: 0,
  slideshowIntervalSec: 4,
  slideshowLoop: true,
  mangaDirection: "ltr",
  mangaLayout: "single",
  mangaCoverOffset: true,
  showFileNames: true,
  showMetadataPanel: false,
};

export interface PngTextChunk {
  type: "tEXt" | "iTXt" | "zTXt";
  keyword: string;
  text: string;
  languageTag?: string;
  translatedKeyword?: string;
  isJson?: boolean;
  prettyJson?: string;
}

export interface ExifEntry {
  tagId: number;
  tagName: string;
  group: "camera" | "exposure" | "datetime" | "image" | "gps" | "other";
  value: string;
  rawValue?: string | number | number[];
}

export interface AiGenerationSummary {
  tool: "ComfyUI" | "Automatic1111" | "NovelAI" | "InvokeAI" | "Unknown AI";
  positivePrompt?: string;
  negativePrompt?: string;
  model?: string;
  sampler?: string;
  scheduler?: string;
  steps?: string;
  cfgScale?: string;
  seed?: string;
  size?: string;
  loras?: string[];
  extraParams?: Record<string, string>;
  comfyPromptJson?: string;
  comfyWorkflowJson?: string;
}

export interface GpsCoordinates {
  latitude: number;
  longitude: number;
  altitude?: number;
  formatted: string;
}

export interface ParsedImageMetadata {
  basic: {
    fileName: string;
    relPath: string;
    fileSize: number;
    mimeType: string;
    format: string;
    lastModified?: number;
    width?: number;
    height?: number;
    bitDepth?: number;
    colorType?: string;
    dpi?: string;
    megapixels?: string;
    aspectRatio?: string;
  };
  exif: ExifEntry[];
  gps?: GpsCoordinates;
  pngChunks: PngTextChunk[];
  ai?: AiGenerationSummary;
  xmpRaw?: string;
  comments: string[];
}
