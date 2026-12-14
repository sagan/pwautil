import type { BlendMode, EditorJimpImage, ResizeStrategy } from "./jimp-instance";

export type ToolId =
  | "move"
  | "select"
  | "crop"
  | "text"
  | "brush"
  | "eraser"
  | "fill"
  | "gradient"
  | "line"
  | "rect"
  | "ellipse"
  | "eyedropper"
  | "pan";

export type RightPanelTab = "layers" | "colors" | "filters" | "transform";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextLayerData {
  text: string;
  fontSize: number;
  color: string;
  fontFamily: string;
  fontWeight: "normal" | "bold";
  fontStyle: "normal" | "italic";
  align: "left" | "center" | "right";
  lineHeight: number;
  strokeColor: string;
  strokeWidth: number;
}

export const DEFAULT_TEXT_DATA: TextLayerData = {
  text: "Hello World",
  fontSize: 48,
  color: "#ffffff",
  fontFamily: "sans-serif",
  fontWeight: "bold",
  fontStyle: "normal",
  align: "left",
  lineHeight: 1.25,
  strokeColor: "#000000",
  strokeWidth: 0,
};

export interface EditorLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number; // 0..100
  blendMode: BlendMode;
  x: number;
  y: number;
  image: EditorJimpImage;
  textData?: TextLayerData;
}

export interface LayerSnapshot {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
  x: number;
  y: number;
  width: number;
  height: number;
  data: Uint8Array;
  textData?: TextLayerData;
}

export interface DocumentSnapshot {
  label: string;
  width: number;
  height: number;
  activeLayerId: string;
  layers: LayerSnapshot[];
}

export interface ColorAdjustments {
  brightness: number; // -100..100 (maps to -1..1)
  contrast: number; // -100..100 (maps to -1..1)
  exposure: number; // -200..200 (maps to -2..2 stops)
  hue: number; // -180..180 degrees
  saturation: number; // -100..100
  vibrance: number; // -100..100 (maps to -1..1)
  red: number; // -100..100
  green: number; // -100..100
  blue: number; // -100..100
}

export const DEFAULT_COLOR_ADJUSTMENTS: ColorAdjustments = {
  brightness: 0,
  contrast: 0,
  exposure: 0,
  hue: 0,
  saturation: 0,
  vibrance: 0,
  red: 0,
  green: 0,
  blue: 0,
};

export type FilterKind =
  | "blur"
  | "gaussian"
  | "sharpen"
  | "median"
  | "bilateral"
  | "pixelate"
  | "grain"
  | "fisheye"
  | "threshold"
  | "posterize"
  | "quantize"
  | "dither"
  | "morphology"
  | "convolute"
  | "roundCorners"
  | "border"
  | "boxShadow"
  | "circle";

export type ConvolutionPreset = "emboss" | "edge" | "sharpen" | "ridge" | "blur3x3";
export type MorphologyOp = "erode" | "dilate" | "open" | "close";

export interface FilterParams {
  kind: FilterKind;
  radius: number;
  amount: number;
  threshold: number;
  tolerance: number;
  levels: number;
  color: string;
  offsetX: number;
  offsetY: number;
  morphOp: MorphologyOp;
  convPreset: ConvolutionPreset;
}

export const DEFAULT_FILTER_PARAMS: FilterParams = {
  kind: "gaussian",
  radius: 4,
  amount: 1.0,
  threshold: 128,
  tolerance: 30,
  levels: 6,
  color: "#000000",
  offsetX: 0,
  offsetY: 8,
  morphOp: "dilate",
  convPreset: "emboss",
};

export interface HistogramData {
  r: number[];
  g: number[];
  b: number[];
  luma: number[];
  maxVal: number;
}

export type CanvasAnchor =
  | "tl"
  | "tc"
  | "tr"
  | "ml"
  | "mc"
  | "mr"
  | "bl"
  | "bc"
  | "br";

export interface ResizeDocumentOptions {
  width: number;
  height: number;
  strategy: ResizeStrategy;
}
