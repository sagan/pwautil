export type ToolType =
  | "select"
  | "hand"
  | "pen"
  | "rect"
  | "diamond"
  | "ellipse"
  | "line"
  | "arrow"
  | "text"
  | "eraser";

export type ElementType = "pen" | "rect" | "diamond" | "ellipse" | "line" | "arrow" | "text" | "image";

export type StrokeStyle = "solid" | "dashed" | "dotted";
export type FillStyle = "hachure" | "solid" | "cross-hatch";
export type FontFamily = "hand" | "sans" | "mono";
export type TextAlign = "left" | "center" | "right";
export type GridMode = "dots" | "grid" | "none";
export type CanvasBgMode = "auto" | "white" | "paper" | "dark";

export interface WhiteboardElement {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor: string;
  fillColor: string;
  fillStyle: FillStyle;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  roughness: number;
  opacity: number;
  seed: number;
  /** For pen: [dx, dy, pressure] relative to (x, y) */
  points?: Array<[number, number, number]>;
  /** For line/arrow: [dx, dy] relative to (x, y), typically [[0, 0], [endDx, endDy]] */
  linePoints?: Array<[number, number]>;
  /** For text */
  text?: string;
  fontSize?: number;
  fontFamily?: FontFamily;
  textAlign?: TextAlign;
  /** For image */
  dataUrl?: string;
  naturalWidth?: number;
  naturalHeight?: number;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface WhiteboardDocumentPayload {
  version: 1;
  elements: WhiteboardElement[];
  viewport: Viewport;
  gridMode: GridMode;
  canvasBg: CanvasBgMode;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "start" | "end";

export interface StyleConfig {
  strokeColor: string;
  fillColor: string;
  fillStyle: FillStyle;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  roughness: number;
  opacity: number;
  fontSize: number;
  fontFamily: FontFamily;
  textAlign: TextAlign;
}

export const STROKE_COLORS = [
  "#1e293b",
  "#dc2626",
  "#ea580c",
  "#ca8a04",
  "#16a34a",
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#ffffff",
];

export const FILL_COLORS = [
  "transparent",
  "#fee2e2",
  "#ffedd5",
  "#fef9c3",
  "#dcfce7",
  "#dbeafe",
  "#ede9fe",
  "#fce7f3",
  "#f1f5f9",
];

export const DEFAULT_STYLE: StyleConfig = {
  strokeColor: "#1e293b",
  fillColor: "transparent",
  fillStyle: "hachure",
  strokeWidth: 2.5,
  strokeStyle: "solid",
  roughness: 1.2,
  opacity: 1,
  fontSize: 22,
  fontFamily: "hand",
  textAlign: "left",
};

export function createElementId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().slice(0, 12);
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createSeed(): number {
  return Math.floor(Math.random() * 2147483647) + 1;
}

export function getFontCss(family: FontFamily | undefined): string {
  switch (family) {
    case "hand":
      return '"Segoe Print", "Bradley Hand", "Chalkboard SE", "Comic Sans MS", "Kaiti SC", "STKaiti", cursive, sans-serif';
    case "mono":
      return 'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
    case "sans":
    default:
      return '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif';
  }
}

export function resolveCanvasBackground(mode: CanvasBgMode, isDarkTheme: boolean): { bg: string; isDark: boolean } {
  if (mode === "white") return { bg: "#ffffff", isDark: false };
  if (mode === "paper") return { bg: "#fdfbf7", isDark: false };
  if (mode === "dark") return { bg: "#121826", isDark: true };
  return isDarkTheme ? { bg: "#121826", isDark: true } : { bg: "#ffffff", isDark: false };
}
