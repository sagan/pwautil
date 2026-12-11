import { pinyin } from "pinyin-pro";
import { Converter as createOpenCCConverter } from "opencc-js";

export const PREVIEW_CHAR_LIMIT = 200;

export interface TransformCard {
  id: string;
  label: string;
  value: string;
  transform: (input: string) => string;
}

export interface TransformGroup {
  id: "case" | "chinese" | "encoding" | "text";
  titleKey: string;
  items: TransformCard[];
}

export interface TextStats {
  chars: number;
  words: number;
  cjk: number;
  lines: number;
  bytes: number;
  tokens: number;
}

interface TransformDef {
  id: string;
  label: string;
  transform: (input: string) => string;
}

const s2t = createOpenCCConverter({ from: "cn", to: "t" });
const s2twp = createOpenCCConverter({ from: "cn", to: "twp" });
const s2hk = createOpenCCConverter({ from: "cn", to: "hk" });
const t2s = createOpenCCConverter({ from: "t", to: "cn" });
const tw2s = createOpenCCConverter({ from: "twp", to: "cn" });

export function computeStats(input: string): TextStats {
  const chars = input.length;
  const cjkMatches = input.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g);
  const cjk = cjkMatches ? cjkMatches.length : 0;
  const latinWords = input
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const words = latinWords + cjk;
  const lines = input ? input.split(/\r?\n/).length : 0;
  const bytes = new TextEncoder().encode(input).length;
  // Rough LLM token estimate: ~1.4 tokens per CJK char + ~1.3 tokens per English word
  const tokens = Math.ceil(cjk * 1.4 + latinWords * 1.3);
  return { chars, words, cjk, lines, bytes, tokens };
}

function splitWords(text: string): string[] {
  return text
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-./]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function toBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64Utf8(input: string): string {
  try {
    const normalized = input.trim().replace(/-/g, "+").replace(/_/g, "/");
    if (!normalized) return "";
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return "";
  }
}

function safeDecodeURIComponent(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return "";
  }
}

function parseJsonStringLiteral(input: string): string {
  const trimmed = input.trim();
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"')) return "";
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return typeof parsed === "string" ? parsed : "";
  } catch {
    return "";
  }
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toFullwidth(input: string): string {
  return input.replace(/[\x20-\x7e]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return code === 0x20 ? "\u3000" : String.fromCharCode(code + 0xfee0);
  });
}

function toHalfwidth(input: string): string {
  return input.replace(/[\uff01-\uff5e\u3000]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return code === 0x3000 ? " " : String.fromCharCode(code - 0xfee0);
  });
}

function toSlug(input: string): string {
  if (!input.trim()) return "";
  const romanized = pinyin(input, { toneType: "none", nonZh: "consecutive", v: true });
  return romanized
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const CASE_DEFS: TransformDef[] = [
  {
    id: "camelCase",
    label: "camelCase",
    transform: (input) =>
      splitWords(input)
        .map((w) => w.toLowerCase())
        .map((w, i) => (i === 0 ? w : capitalize(w)))
        .join(""),
  },
  {
    id: "PascalCase",
    label: "PascalCase",
    transform: (input) => splitWords(input).map(capitalize).join(""),
  },
  {
    id: "snake_case",
    label: "snake_case",
    transform: (input) =>
      splitWords(input)
        .map((w) => w.toLowerCase())
        .join("_"),
  },
  {
    id: "kebab-case",
    label: "kebab-case",
    transform: (input) =>
      splitWords(input)
        .map((w) => w.toLowerCase())
        .join("-"),
  },
  {
    id: "CONSTANT_CASE",
    label: "CONSTANT_CASE",
    transform: (input) =>
      splitWords(input)
        .map((w) => w.toUpperCase())
        .join("_"),
  },
  {
    id: "Title Case",
    label: "Title Case",
    transform: (input) => splitWords(input).map(capitalize).join(" "),
  },
  {
    id: "dot.case",
    label: "dot.case",
    transform: (input) =>
      splitWords(input)
        .map((w) => w.toLowerCase())
        .join("."),
  },
  {
    id: "path/case",
    label: "path/case",
    transform: (input) =>
      splitWords(input)
        .map((w) => w.toLowerCase())
        .join("/"),
  },
  {
    id: "UPPERCASE",
    label: "UPPERCASE",
    transform: (input) => input.trim().toUpperCase(),
  },
  {
    id: "lowercase",
    label: "lowercase",
    transform: (input) => input.trim().toLowerCase(),
  },
];

const CHINESE_DEFS: TransformDef[] = [
  {
    id: "pinyin-tone",
    label: "Pinyin (Tone)",
    transform: (input) => (input ? pinyin(input, { toneType: "symbol", nonZh: "consecutive" }) : ""),
  },
  {
    id: "pinyin-plain",
    label: "Pinyin (Plain)",
    transform: (input) => (input ? pinyin(input, { toneType: "none", nonZh: "consecutive", v: true }) : ""),
  },
  {
    id: "pinyin-num",
    label: "Pinyin (Number)",
    transform: (input) => (input ? pinyin(input, { toneType: "num", nonZh: "consecutive" }) : ""),
  },
  {
    id: "pinyin-initials",
    label: "Pinyin Initials",
    transform: (input) => (input ? pinyin(input, { pattern: "first", toneType: "none", nonZh: "consecutive" }) : ""),
  },
  {
    id: "pinyin-slug",
    label: "Pinyin Slug",
    transform: toSlug,
  },
  {
    id: "opencc-s2t",
    label: "简 → 繁 (通用)",
    transform: (input) => (input ? s2t(input) : ""),
  },
  {
    id: "opencc-s2twp",
    label: "简 → 繁 (台灣正體)",
    transform: (input) => (input ? s2twp(input) : ""),
  },
  {
    id: "opencc-s2hk",
    label: "简 → 繁 (香港繁體)",
    transform: (input) => (input ? s2hk(input) : ""),
  },
  {
    id: "opencc-t2s",
    label: "繁 → 简 (通用)",
    transform: (input) => (input ? t2s(input) : ""),
  },
  {
    id: "opencc-tw2s",
    label: "台灣正體 → 简",
    transform: (input) => (input ? tw2s(input) : ""),
  },
];

const ENCODING_DEFS: TransformDef[] = [
  {
    id: "json-literal",
    label: "JSON Literal",
    transform: (input) => (input ? JSON.stringify(input) : ""),
  },
  {
    id: "json-escaped-body",
    label: "JSON Escaped Body",
    transform: (input) => (input ? JSON.stringify(input).slice(1, -1) : ""),
  },
  {
    id: "json-unquote",
    label: "JSON Unquote",
    transform: (input) => (input ? parseJsonStringLiteral(input) : ""),
  },
  {
    id: "url-encode",
    label: "URL Encode",
    transform: (input) => (input ? encodeURIComponent(input) : ""),
  },
  {
    id: "url-decode",
    label: "URL Decode",
    transform: (input) => (input ? safeDecodeURIComponent(input) : ""),
  },
  {
    id: "base64-encode",
    label: "Base64 Encode",
    transform: (input) => (input ? toBase64Utf8(input) : ""),
  },
  {
    id: "base64-decode",
    label: "Base64 Decode",
    transform: (input) => (input ? fromBase64Utf8(input) : ""),
  },
  {
    id: "html-escape",
    label: "HTML Escape",
    transform: (input) => (input ? escapeHtml(input) : ""),
  },
  {
    id: "regex-escape",
    label: "RegExp Escape",
    transform: (input) => (input ? escapeRegex(input) : ""),
  },
];

const TEXT_DEFS: TransformDef[] = [
  {
    id: "reverse",
    label: "Reverse",
    transform: (input) => (input ? [...input].reverse().join("") : ""),
  },
  {
    id: "single-line",
    label: "Single Line",
    transform: (input) => (input ? input.replace(/\s+/g, " ").trim() : ""),
  },
  {
    id: "strip-whitespace",
    label: "Strip Whitespace",
    transform: (input) => (input ? input.replace(/\s+/g, "") : ""),
  },
  {
    id: "full-to-half",
    label: "Fullwidth → Halfwidth",
    transform: (input) => (input ? toHalfwidth(input) : ""),
  },
  {
    id: "half-to-full",
    label: "Halfwidth → Fullwidth",
    transform: (input) => (input ? toFullwidth(input) : ""),
  },
];

function evaluateGroup(defs: TransformDef[], previewInput: string): TransformCard[] {
  return defs.map((def) => ({
    id: def.id,
    label: def.label,
    value: def.transform(previewInput),
    transform: def.transform,
  }));
}

export function buildTransformGroups(input: string): TransformGroup[] {
  const previewInput = input.slice(0, PREVIEW_CHAR_LIMIT);
  return [
    { id: "case", titleKey: "text.caseVariants", items: evaluateGroup(CASE_DEFS, previewInput) },
    { id: "chinese", titleKey: "text.chineseVariants", items: evaluateGroup(CHINESE_DEFS, previewInput) },
    { id: "encoding", titleKey: "text.encodingVariants", items: evaluateGroup(ENCODING_DEFS, previewInput) },
    { id: "text", titleKey: "text.miscVariants", items: evaluateGroup(TEXT_DEFS, previewInput) },
  ];
}
