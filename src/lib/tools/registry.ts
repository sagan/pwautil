import type { Component } from "svelte";

export type CategoryId = "format" | "encoding" | "text" | "generator" | "media";

export interface CategoryMeta {
  id: CategoryId;
  icon: string;
  nameKey: string;
  descKey: string;
}

export interface ToolMeta {
  id: string;
  category: CategoryId;
  icon: string;
  nameKey: string;
  descKey: string;
  keywords: string[];
  loader: () => Promise<{ default: Component<Record<string, never>> }>;
}

export const CATEGORIES: CategoryMeta[] = [
  {
    id: "format",
    icon: "braces",
    nameKey: "cat.format.name",
    descKey: "cat.format.desc",
  },
  {
    id: "encoding",
    icon: "lock",
    nameKey: "cat.encoding.name",
    descKey: "cat.encoding.desc",
  },
  {
    id: "text",
    icon: "file-text",
    nameKey: "cat.text.name",
    descKey: "cat.text.desc",
  },
  {
    id: "generator",
    icon: "sparkles",
    nameKey: "cat.generator.name",
    descKey: "cat.generator.desc",
  },
  {
    id: "media",
    icon: "image",
    nameKey: "cat.media.name",
    descKey: "cat.media.desc",
  },
];

export const TOOLS: ToolMeta[] = [
  {
    id: "json-formatter",
    category: "format",
    icon: "braces",
    nameKey: "tool.json-formatter.name",
    descKey: "tool.json-formatter.desc",
    keywords: [
      "json",
      "yaml",
      "yml",
      "toml",
      "xml",
      "csv",
      "format",
      "convert",
      "pretty",
      "minify",
      "validate",
      "beautify",
      "格式化",
      "转换",
      "互转",
      "压缩",
      "校验",
    ],
    loader: () => import("../../tools/json-formatter/Tool.svelte"),
  },
  {
    id: "base64",
    category: "encoding",
    icon: "binary",
    nameKey: "tool.base64.name",
    descKey: "tool.base64.desc",
    keywords: ["base64", "encode", "decode", "utf8", "dataurl", "file", "编码", "解码"],
    loader: () => import("../../tools/base64/Tool.svelte"),
  },
  {
    id: "url-codec",
    category: "encoding",
    icon: "link",
    nameKey: "tool.url-codec.name",
    descKey: "tool.url-codec.desc",
    keywords: ["url", "uri", "encode", "decode", "query", "params", "parse", "链接", "参数"],
    loader: () => import("../../tools/url-codec/Tool.svelte"),
  },
  {
    id: "jwt-decoder",
    category: "encoding",
    icon: "key",
    nameKey: "tool.jwt-decoder.name",
    descKey: "tool.jwt-decoder.desc",
    keywords: ["jwt", "token", "json web token", "auth", "decode", "payload", "exp", "解析"],
    loader: () => import("../../tools/jwt-decoder/Tool.svelte"),
  },
  {
    id: "hash-generator",
    category: "encoding",
    icon: "shield",
    nameKey: "tool.hash-generator.name",
    descKey: "tool.hash-generator.desc",
    keywords: ["hash", "sha256", "sha512", "sha1", "hmac", "digest", "crypto", "哈希", "摘要"],
    loader: () => import("../../tools/hash-generator/Tool.svelte"),
  },
  {
    id: "regex-tester",
    category: "text",
    icon: "regex",
    nameKey: "tool.regex-tester.name",
    descKey: "tool.regex-tester.desc",
    keywords: ["regex", "regexp", "regular expression", "match", "replace", "正则", "匹配"],
    loader: () => import("../../tools/regex-tester/Tool.svelte"),
  },
  {
    id: "text-diff",
    category: "text",
    icon: "diff",
    nameKey: "tool.text-diff.name",
    descKey: "tool.text-diff.desc",
    keywords: ["diff", "compare", "text", "patch", "对比", "差异", "比较"],
    loader: () => import("../../tools/text-diff/Tool.svelte"),
  },
  {
    id: "text-case",
    category: "text",
    icon: "type",
    nameKey: "tool.text-case.name",
    descKey: "tool.text-case.desc",
    keywords: [
      "case",
      "camel",
      "snake",
      "kebab",
      "word",
      "count",
      "token",
      "cjk",
      "pinyin",
      "chinese",
      "traditional",
      "simplified",
      "opencc",
      "json",
      "stringify",
      "escape",
      "base64",
      "url",
      "slug",
      "字数",
      "命名",
      "去重",
      "拼音",
      "繁简",
      "繁体",
      "简体",
    ],
    loader: () => import("../../tools/text-case/Tool.svelte"),
  },
  {
    id: "translate",
    category: "text",
    icon: "languages",
    nameKey: "tool.translate.name",
    descKey: "tool.translate.desc",
    keywords: [
      "translate",
      "translator",
      "language",
      "detect",
      "languagedetector",
      "ai",
      "offline",
      "bcp47",
      "tts",
      "speech",
      "翻译",
      "文本翻译",
      "语种",
      "语言检测",
      "离线",
      "语音",
      "朗读",
    ],
    loader: () => import("../../tools/translate/Tool.svelte"),
  },
  {
    id: "ip-cidr",
    category: "text",
    icon: "network",
    nameKey: "tool.ip-cidr.name",
    descKey: "tool.ip-cidr.desc",
    keywords: [
      "ip",
      "cidr",
      "ipv4",
      "ipv6",
      "subnet",
      "netmask",
      "mask",
      "wildcard",
      "network",
      "broadcast",
      "split",
      "overlap",
      "binary",
      "子网",
      "掩码",
      "网段",
      "网络",
      "二进制",
      "拆分",
      "重合",
    ],
    loader: () => import("../../tools/ip-cidr/Tool.svelte"),
  },
  {
    id: "timestamp",
    category: "generator",
    icon: "clock",
    nameKey: "tool.timestamp.name",
    descKey: "tool.timestamp.desc",
    keywords: ["timestamp", "unix", "epoch", "date", "time", "iso", "utc", "时间戳", "日期"],
    loader: () => import("../../tools/timestamp/Tool.svelte"),
  },
  {
    id: "uuid-password",
    category: "generator",
    icon: "sparkles",
    nameKey: "tool.uuid-password.name",
    descKey: "tool.uuid-password.desc",
    keywords: [
      "uuid",
      "guid",
      "password",
      "secret",
      "key",
      "base64",
      "hex",
      "random",
      "keygen",
      "密码",
      "密钥",
      "随机",
    ],
    loader: () => import("../../tools/uuid-password/Tool.svelte"),
  },
  {
    id: "color-converter",
    category: "generator",
    icon: "palette",
    nameKey: "tool.color-converter.name",
    descKey: "tool.color-converter.desc",
    keywords: ["color", "hex", "rgb", "hsl", "wcag", "contrast", "palette", "颜色", "对比度", "色阶"],
    loader: () => import("../../tools/color-converter/Tool.svelte"),
  },
  {
    id: "image-tools",
    category: "media",
    icon: "image",
    nameKey: "tool.image-tools.name",
    descKey: "tool.image-tools.desc",
    keywords: ["image", "compress", "resize", "webp", "jpeg", "png", "convert", "图片", "压缩", "缩放", "格式"],
    loader: () => import("../../tools/image-tools/Tool.svelte"),
  },
  {
    id: "qr-code",
    category: "media",
    icon: "qr-code",
    nameKey: "tool.qr-code.name",
    descKey: "tool.qr-code.desc",
    keywords: [
      "qr",
      "qrcode",
      "qr code",
      "scan",
      "camera",
      "generate",
      "barcode",
      "二维码",
      "扫码",
      "扫描",
      "生成",
      "摄像头",
    ],
    loader: () => import("../../tools/qr-code/Tool.svelte"),
  },
];

export function getToolById(id: string): ToolMeta | undefined {
  return TOOLS.find((t) => t.id === id);
}

export function getCategoryById(id: string): CategoryMeta | undefined {
  return CATEGORIES.find((c) => c.id === id);
}

export function getToolsByCategory(categoryId: string): ToolMeta[] {
  return TOOLS.filter((t) => t.category === categoryId);
}
