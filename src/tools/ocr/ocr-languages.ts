export type OcrLangId =
  | "ch"
  | "en"
  | "latin"
  | "korean"
  | "japan"
  | "cyrillic"
  | "eslav"
  | "arabic"
  | "devanagari"
  | "th"
  | "el"
  | "ta"
  | "te";

export interface OcrAssetSpec {
  id: string;
  filename: string;
  cacheKey: string;
  urls: string[];
  mimeType: string;
  estimatedBytes: number;
}

export interface OcrLanguageSpec {
  id: OcrLangId;
  nativeName: string;
  enName: string;
  zhName: string;
  coversEn: string;
  coversZh: string;
  version: "PP-OCRv5" | "PP-OCRv3";
  recAsset: OcrAssetSpec;
  dictAsset: OcrAssetSpec;
}

export const OCR_CACHE_NAME = "pwautil-paddleocr-v1";
export const ORT_WASM_VERSION = "1.31.1";

const ORT_WASM_FILENAME = "ort-wasm-simd-threaded.jsep.wasm";

const ORT_CDN_BASES = [
  `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_WASM_VERSION}/dist`,
  `https://unpkg.com/onnxruntime-web@${ORT_WASM_VERSION}/dist`,
];

const MODEL_CDN_BASES = [
  "https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main",
  "https://hf-mirror.com/snowfluke/ppu-paddle-ocr-models/resolve/main",
  "https://media.githubusercontent.com/media/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main",
];

function makeModelAsset(
  id: string,
  repoPath: string,
  mimeType: string,
  estimatedBytes: number,
): OcrAssetSpec {
  const filename = repoPath.split("/").pop() || id;
  return {
    id,
    filename,
    cacheKey: `https://pwautil.cache/paddleocr/v1/${repoPath}`,
    urls: MODEL_CDN_BASES.map((base) => `${base}/${repoPath}`),
    mimeType,
    estimatedBytes,
  };
}

export const ORT_WASM_ASSET: OcrAssetSpec = {
  id: "ort-wasm",
  filename: ORT_WASM_FILENAME,
  cacheKey: `https://pwautil.cache/paddleocr/v1/ort/${ORT_WASM_VERSION}/${ORT_WASM_FILENAME}`,
  urls: ORT_CDN_BASES.map((base) => `${base}/${ORT_WASM_FILENAME}`),
  mimeType: "application/wasm",
  estimatedBytes: 29_520_971,
};

export const SHARED_DET_ASSET: OcrAssetSpec = makeModelAsset(
  "det-v5-mobile",
  "detection/PP-OCRv5_mobile_det_infer.onnx",
  "application/octet-stream",
  4_748_769,
);

export const SHARED_RUNTIME_ASSETS: OcrAssetSpec[] = [ORT_WASM_ASSET, SHARED_DET_ASSET];

export const OCR_LANGUAGES: OcrLanguageSpec[] = [
  {
    id: "ch",
    nativeName: "中文 / EN / 日本語",
    enName: "Chinese (Simplified / Traditional) + EN + JA",
    zhName: "中英日混合（简体/繁体/英文/日文）",
    coversEn: "Simplified & Traditional Chinese, English, Japanese, numbers",
    coversZh: "简体中文、繁体中文、英文、日文及数字",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-ch-v5",
      "recognition/PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      16_559_278,
    ),
    dictAsset: makeModelAsset(
      "dict-ch-v5",
      "recognition/ppocrv5_dict.txt",
      "text/plain; charset=utf-8",
      74_014,
    ),
  },
  {
    id: "en",
    nativeName: "English",
    enName: "English",
    zhName: "英语",
    coversEn: "English letters, digits, and punctuation (fast & lightweight)",
    coversZh: "英文、数字及标点符号（轻量快速）",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-en-v5",
      "recognition/multi/en/v5/en_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      7_855_803,
    ),
    dictAsset: makeModelAsset(
      "dict-en-v5",
      "recognition/multi/en/v5/ppocrv5_en_dict.txt",
      "text/plain; charset=utf-8",
      1_417,
    ),
  },
  {
    id: "latin",
    nativeName: "Latin / European",
    enName: "Latin (French, German, Spanish, Italian, Portuguese...)",
    zhName: "拉丁语系（法/德/西/意/葡等）",
    coversEn: "French, German, Spanish, Italian, Portuguese, Dutch, Polish, Vietnamese, etc.",
    coversZh: "法语、德语、西班牙语、意大利语、葡萄牙语、荷兰语、波兰语、越南语等",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-latin-v5",
      "recognition/multi/latin/v5/latin_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      8_066_518,
    ),
    dictAsset: makeModelAsset(
      "dict-latin-v5",
      "recognition/multi/latin/v5/ppocrv5_latin_dict.txt",
      "text/plain; charset=utf-8",
      2_617,
    ),
  },
  {
    id: "japan",
    nativeName: "日本語",
    enName: "Japanese (Dedicated)",
    zhName: "日语（专用）",
    coversEn: "Hiragana, Katakana, Kanji, and ASCII",
    coversZh: "平假名、片假名、汉字及英文数字",
    version: "PP-OCRv3",
    recAsset: makeModelAsset(
      "rec-japan-v3",
      "recognition/multi/japan/v3/japan_PP-OCRv3_mobile_rec_infer.onnx",
      "application/octet-stream",
      10_031_937,
    ),
    dictAsset: makeModelAsset(
      "dict-japan-v3",
      "recognition/multi/japan/v3/japan_dict.txt",
      "text/plain; charset=utf-8",
      17_333,
    ),
  },
  {
    id: "korean",
    nativeName: "한국어",
    enName: "Korean",
    zhName: "韩语",
    coversEn: "Korean Hangul and English",
    coversZh: "韩文及英文数字",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-korean-v5",
      "recognition/multi/korean/v5/korean_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      13_443_278,
    ),
    dictAsset: makeModelAsset(
      "dict-korean-v5",
      "recognition/multi/korean/v5/ppocrv5_korean_dict.txt",
      "text/plain; charset=utf-8",
      47_452,
    ),
  },
  {
    id: "cyrillic",
    nativeName: "Кириллица",
    enName: "Cyrillic (Russian, Ukrainian, Bulgarian...)",
    zhName: "西里尔字母（俄/乌/保等）",
    coversEn: "Russian, Ukrainian, Bulgarian, Serbian, Kazakh, Mongolian, etc.",
    coversZh: "俄语、乌克兰语、保加利亚语、塞尔维亚语、哈萨克语等",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-cyrillic-v5",
      "recognition/multi/cyrillic/v5/cyrillic_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      8_073_294,
    ),
    dictAsset: makeModelAsset(
      "dict-cyrillic-v5",
      "recognition/multi/cyrillic/v5/ppocrv5_cyrillic_dict.txt",
      "text/plain; charset=utf-8",
      2_782,
    ),
  },
  {
    id: "eslav",
    nativeName: "Русский / Українська",
    enName: "East Slavic (Russian, Belarusian, Ukrainian)",
    zhName: "东斯拉夫语（俄/白俄/乌）",
    coversEn: "Russian, Belarusian, Ukrainian, and English",
    coversZh: "俄语、白俄罗斯语、乌克兰语及英文",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-eslav-v5",
      "recognition/multi/eslav/v5/eslav_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      7_912_122,
    ),
    dictAsset: makeModelAsset(
      "dict-eslav-v5",
      "recognition/multi/eslav/v5/ppocrv5_eslav_dict.txt",
      "text/plain; charset=utf-8",
      1_664,
    ),
  },
  {
    id: "arabic",
    nativeName: "العربية",
    enName: "Arabic (Arabic, Persian, Urdu)",
    zhName: "阿拉伯语（含波斯语/乌尔都语）",
    coversEn: "Arabic, Persian (Farsi), Urdu, Uyghur, Pashto, etc.",
    coversZh: "阿拉伯语、波斯语、乌尔都语等",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-arabic-v5",
      "recognition/multi/arabic/v5/arabic_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      8_023_442,
    ),
    dictAsset: makeModelAsset(
      "dict-arabic-v5",
      "recognition/multi/arabic/v5/ppocrv5_arabic_dict.txt",
      "text/plain; charset=utf-8",
      2_370,
    ),
  },
  {
    id: "devanagari",
    nativeName: "देवनागरी",
    enName: "Devanagari (Hindi, Marathi, Nepali)",
    zhName: "天城文（印地语/马拉地语/尼泊尔语）",
    coversEn: "Hindi, Marathi, Nepali, Sanskrit, etc.",
    coversZh: "印地语、马拉地语、尼泊尔语、梵语等",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-devanagari-v5",
      "recognition/multi/devanagari/v5/devanagari_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      7_936_806,
    ),
    dictAsset: makeModelAsset(
      "dict-devanagari-v5",
      "recognition/multi/devanagari/v5/ppocrv5_devanagari_dict.txt",
      "text/plain; charset=utf-8",
      1_944,
    ),
  },
  {
    id: "th",
    nativeName: "ไทย",
    enName: "Thai",
    zhName: "泰语",
    coversEn: "Thai script and numbers",
    coversZh: "泰文及数字",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-th-v5",
      "recognition/multi/th/v5/th_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      7_915_510,
    ),
    dictAsset: makeModelAsset(
      "dict-th-v5",
      "recognition/multi/th/v5/ppocrv5_th_dict.txt",
      "text/plain; charset=utf-8",
      1_768,
    ),
  },
  {
    id: "el",
    nativeName: "Ελληνικά",
    enName: "Greek",
    zhName: "希腊语",
    coversEn: "Greek alphabet and numbers",
    coversZh: "希腊字母及数字",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-el-v5",
      "recognition/multi/el/v5/el_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      7_833_230,
    ),
    dictAsset: makeModelAsset(
      "dict-el-v5",
      "recognition/multi/el/v5/ppocrv5_el_dict.txt",
      "text/plain; charset=utf-8",
      1_104,
    ),
  },
  {
    id: "ta",
    nativeName: "தமிழ்",
    enName: "Tamil",
    zhName: "泰米尔语",
    coversEn: "Tamil script and numbers",
    coversZh: "泰米尔文及数字",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-ta-v5",
      "recognition/multi/ta/v5/ta_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      7_910_186,
    ),
    dictAsset: makeModelAsset(
      "dict-ta-v5",
      "recognition/multi/ta/v5/ppocrv5_ta_dict.txt",
      "text/plain; charset=utf-8",
      1_724,
    ),
  },
  {
    id: "te",
    nativeName: "తెలుగు",
    enName: "Telugu",
    zhName: "泰卢固语",
    coversEn: "Telugu script and numbers",
    coversZh: "泰卢固文及数字",
    version: "PP-OCRv5",
    recAsset: makeModelAsset(
      "rec-te-v5",
      "recognition/multi/te/v5/te_PP-OCRv5_mobile_rec_infer.onnx",
      "application/octet-stream",
      7_923_254,
    ),
    dictAsset: makeModelAsset(
      "dict-te-v5",
      "recognition/multi/te/v5/ppocrv5_te_dict.txt",
      "text/plain; charset=utf-8",
      1_832,
    ),
  },
];

export function getOcrLanguage(id: OcrLangId): OcrLanguageSpec {
  return OCR_LANGUAGES.find((l) => l.id === id) ?? OCR_LANGUAGES[0];
}

export function getLanguageEstimatedBytes(lang: OcrLanguageSpec): number {
  return lang.recAsset.estimatedBytes + lang.dictAsset.estimatedBytes;
}

export function getRuntimeEstimatedBytes(): number {
  return ORT_WASM_ASSET.estimatedBytes + SHARED_DET_ASSET.estimatedBytes;
}
