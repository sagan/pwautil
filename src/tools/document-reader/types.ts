export type DocumentFormat = "epub" | "pdf" | "docx" | "txt" | "md";

export type StorageMode = "fsa" | "opfs" | "memory";

export type ReaderThemeId = "light" | "sepia" | "green" | "dark" | "oled";

export type ReadingFlow = "paginated" | "scroll";

export type FontFamilyId = "sans" | "serif" | "kai" | "mono";

export type PdfFitMode = "fit-width" | "fit-page" | "custom";

export type PageTurnAnimation = "slide" | "fade" | "none";

export interface ReaderSettings {
  theme: ReaderThemeId;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  fontFamily: FontFamilyId;
  marginTop: number;
  marginBottom: number;
  marginLeft: number;
  marginRight: number;
  flow: ReadingFlow;
  pageTurnAnimation: PageTurnAnimation;
  pageTurnDuration: number;
  brightness: number;
  pdfFit: PdfFitMode;
  pdfScale: number;
  pdfNightFilter: boolean;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  theme: "sepia",
  fontSize: 18,
  lineHeight: 1.75,
  paragraphSpacing: 0.85,
  fontFamily: "serif",
  marginTop: 16,
  marginBottom: 16,
  marginLeft: 24,
  marginRight: 24,
  flow: "paginated",
  pageTurnAnimation: "slide",
  pageTurnDuration: 220,
  brightness: 100,
  pdfFit: "fit-width",
  pdfScale: 1,
  pdfNightFilter: true,
};

export interface ReaderThemePalette {
  id: ReaderThemeId;
  bg: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  isDark: boolean;
}

export const READER_THEMES: Record<ReaderThemeId, ReaderThemePalette> = {
  light: {
    id: "light",
    bg: "#ffffff",
    surface: "#f8fafc",
    text: "#1e293b",
    muted: "#64748b",
    border: "#e2e8f0",
    accent: "#2563eb",
    isDark: false,
  },
  sepia: {
    id: "sepia",
    bg: "#f5eedc",
    surface: "#ece3cc",
    text: "#3b2f1e",
    muted: "#7c6a51",
    border: "#ddd0b4",
    accent: "#9a5b13",
    isDark: false,
  },
  green: {
    id: "green",
    bg: "#cce8cf",
    surface: "#bfe0c3",
    text: "#1e3322",
    muted: "#4d6b52",
    border: "#aed3b3",
    accent: "#1f7a38",
    isDark: false,
  },
  dark: {
    id: "dark",
    bg: "#1a1d24",
    surface: "#232730",
    text: "#d4d8e0",
    muted: "#8b92a1",
    border: "#2f3542",
    accent: "#60a5fa",
    isDark: true,
  },
  oled: {
    id: "oled",
    bg: "#000000",
    surface: "#0d0f14",
    text: "#c7ccd4",
    muted: "#757c8a",
    border: "#1e222b",
    accent: "#60a5fa",
    isDark: true,
  },
};

export const FONT_FAMILY_CSS: Record<FontFamilyId, string> = {
  sans: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif',
  serif: '"Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "STSong", Georgia, "Times New Roman", serif',
  kai: '"Kaiti SC", "STKaiti", "KaiTi", "BiauKai", Georgia, serif',
  mono: 'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace',
};

export interface ReadingProgress {
  percentage: number;
  label: string;
  chapterTitle?: string;
  epubCfi?: string;
  pdfPage?: number;
  pdfTotalPages?: number;
  scrollRatio?: number;
  pageIndex?: number;
  totalPages?: number;
  updatedAt: number;
}

export interface Bookmark {
  id: string;
  label: string;
  percentage: number;
  epubCfi?: string;
  pdfPage?: number;
  scrollRatio?: number;
  pageIndex?: number;
  createdAt: number;
}

export interface TocItem {
  id: string;
  label: string;
  href?: string;
  pdfPage?: number;
  anchorId?: string;
  level: number;
  subitems?: TocItem[];
}

export interface SearchResultItem {
  id: string;
  excerpt: string;
  matchStart: number;
  matchLength: number;
  locationLabel: string;
  epubCfi?: string;
  pdfPage?: number;
  reflowMatchIndex?: number;
}

export interface ReaderBookRecord {
  id: string;
  fileName: string;
  title: string;
  author?: string;
  format: DocumentFormat;
  fileSize: number;
  storageMode: "fsa" | "opfs";
  fileHandle?: FileSystemFileHandle;
  opfsFileName?: string;
  progress: ReadingProgress;
  bookmarks: Bookmark[];
  addedAt: number;
  lastReadAt: number;
}
