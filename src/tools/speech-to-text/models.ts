export type WhisperModelId =
  | "whisper-tiny"
  | "whisper-base"
  | "whisper-small"
  | "whisper-large-v3-turbo"
  | "lite-whisper-large-v3-turbo-fast"
  | "whisper-tiny.en"
  | "whisper-base.en"
  | "distil-whisper-small";

export type ComputeDevice = "auto" | "webgpu" | "wasm";
export type ResolvedDevice = "webgpu" | "wasm";
export type QuantizationMode = "hybrid" | "q8" | "q4" | "fp16" | "fp32";
export type WhisperTask = "transcribe" | "translate";

export interface WhisperModelSpec {
  id: WhisperModelId;
  hfId: string;
  label: string;
  zhDesc: string;
  enDesc: string;
  multilingual: boolean;
  estimatedBytes: number;
  webgpuRecommended?: boolean;
  hybridDtype: Record<string, string> | string;
}

const WHISPER_HYBRID_DTYPE = {
  encoder_model: "fp32",
  decoder_model_merged: "q4",
};

export const WHISPER_MODELS: WhisperModelSpec[] = [
  {
    id: "whisper-tiny",
    hfId: "onnx-community/whisper-tiny",
    label: "Whisper Tiny",
    zhDesc: "最快 · 多语言 · 适合快速预览或低配设备",
    enDesc: "Fastest · Multilingual · Best for quick drafts or CPU",
    multilingual: true,
    estimatedBytes: 75_000_000,
    hybridDtype: WHISPER_HYBRID_DTYPE,
  },
  {
    id: "whisper-base",
    hfId: "onnx-community/whisper-base",
    label: "Whisper Base",
    zhDesc: "推荐 · 多语言 · 速度与准确度均衡",
    enDesc: "Recommended · Multilingual · Balanced speed & accuracy",
    multilingual: true,
    estimatedBytes: 115_000_000,
    hybridDtype: WHISPER_HYBRID_DTYPE,
  },
  {
    id: "whisper-small",
    hfId: "onnx-community/whisper-small",
    label: "Whisper Small",
    zhDesc: "较高准确度 · 多语言 · 适合日常会议/播客转写",
    enDesc: "Higher accuracy · Multilingual · Great for meetings & podcasts",
    multilingual: true,
    estimatedBytes: 290_000_000,
    hybridDtype: WHISPER_HYBRID_DTYPE,
  },
  {
    id: "lite-whisper-large-v3-turbo-fast",
    hfId: "onnx-community/lite-whisper-large-v3-turbo-fast-ONNX",
    label: "Lite Whisper Large V3 Turbo (Fast)",
    zhDesc: "轻量化 Turbo · 多语言 · 兼顾高精度与速度",
    enDesc: "Compressed Turbo · Multilingual · High accuracy & faster inference",
    multilingual: true,
    estimatedBytes: 450_000_000,
    webgpuRecommended: true,
    hybridDtype: WHISPER_HYBRID_DTYPE,
  },
  {
    id: "whisper-large-v3-turbo",
    hfId: "onnx-community/whisper-large-v3-turbo",
    label: "Whisper Large V3 Turbo",
    zhDesc: "最高准确度 · 多语言 · 建议在 WebGPU 环境使用",
    enDesc: "Best accuracy · Multilingual · WebGPU strongly recommended",
    multilingual: true,
    estimatedBytes: 800_000_000,
    webgpuRecommended: true,
    hybridDtype: WHISPER_HYBRID_DTYPE,
  },
  {
    id: "whisper-tiny.en",
    hfId: "onnx-community/whisper-tiny.en",
    label: "Whisper Tiny (English)",
    zhDesc: "极速 · 仅英语 · 体积最小",
    enDesc: "Ultra fast · English only · Smallest download",
    multilingual: false,
    estimatedBytes: 75_000_000,
    hybridDtype: WHISPER_HYBRID_DTYPE,
  },
  {
    id: "whisper-base.en",
    hfId: "onnx-community/whisper-base.en",
    label: "Whisper Base (English)",
    zhDesc: "均衡 · 仅英语 · 英语识别更佳",
    enDesc: "Balanced · English only · Improved English accuracy",
    multilingual: false,
    estimatedBytes: 115_000_000,
    hybridDtype: WHISPER_HYBRID_DTYPE,
  },
  {
    id: "distil-whisper-small",
    hfId: "onnx-community/distil-small.en",
    label: "Distil-Whisper Small (English)",
    zhDesc: "蒸馏版 · 仅英语 · 英语长音频高速高精",
    enDesc: "Distilled · English only · Fast & accurate for long English audio",
    multilingual: false,
    estimatedBytes: 250_000_000,
    hybridDtype: WHISPER_HYBRID_DTYPE,
  },
];

export function getWhisperModel(id: WhisperModelId): WhisperModelSpec {
  return WHISPER_MODELS.find((m) => m.id === id) ?? WHISPER_MODELS[1];
}

export interface WhisperLanguageOption {
  code: string; // "" for auto-detect
  zhName: string;
  enName: string;
}

export const WHISPER_LANGUAGES: WhisperLanguageOption[] = [
  { code: "", zhName: "自动检测", enName: "Auto Detect" },
  { code: "chinese", zhName: "中文 (Chinese)", enName: "Chinese" },
  { code: "english", zhName: "英语 (English)", enName: "English" },
  { code: "japanese", zhName: "日语 (Japanese)", enName: "Japanese" },
  { code: "korean", zhName: "韩语 (Korean)", enName: "Korean" },
  { code: "cantonese", zhName: "粤语 (Cantonese)", enName: "Cantonese" },
  { code: "french", zhName: "法语 (French)", enName: "French" },
  { code: "german", zhName: "德语 (German)", enName: "German" },
  { code: "spanish", zhName: "西班牙语 (Spanish)", enName: "Spanish" },
  { code: "russian", zhName: "俄语 (Russian)", enName: "Russian" },
  { code: "portuguese", zhName: "葡萄牙语 (Portuguese)", enName: "Portuguese" },
  { code: "italian", zhName: "意大利语 (Italian)", enName: "Italian" },
  { code: "arabic", zhName: "阿拉伯语 (Arabic)", enName: "Arabic" },
  { code: "hindi", zhName: "印地语 (Hindi)", enName: "Hindi" },
  { code: "thai", zhName: "泰语 (Thai)", enName: "Thai" },
  { code: "vietnamese", zhName: "越南语 (Vietnamese)", enName: "Vietnamese" },
  { code: "indonesian", zhName: "印尼语 (Indonesian)", enName: "Indonesian" },
  { code: "turkish", zhName: "土耳其语 (Turkish)", enName: "Turkish" },
  { code: "dutch", zhName: "荷兰语 (Dutch)", enName: "Dutch" },
  { code: "polish", zhName: "波兰语 (Polish)", enName: "Polish" },
  { code: "ukrainian", zhName: "乌克兰语 (Ukrainian)", enName: "Ukrainian" },
];

export interface TranscriptSegment {
  id: number;
  start: number; // seconds
  end: number; // seconds
  text: string;
}

export interface TranscriptionResult {
  text: string;
  segments: TranscriptSegment[];
  durationMs: number;
  audioDurationSec: number;
  modelId: WhisperModelId;
  device: ResolvedDevice;
}

export interface ModelLoadProgress {
  status: "loading" | "warming" | "ready";
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  currentFile: string;
}
