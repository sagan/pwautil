export type DataFormat = "json" | "yaml" | "toml" | "xml" | "csv";
export type InputFormatOption = "auto" | DataFormat;
export type FormatMode = "format" | "minify";
export type IndentOption = "2" | "4" | "tab";

export interface ParseResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  line?: number;
  column?: number;
  warnings?: string[];
}

export interface StringifyOptions {
  mode: FormatMode;
  indent: IndentOption;
  sortKeys?: boolean;
  csvDelimiter?: "," | ";" | "\t";
  xmlRootName?: string;
}

export interface StringifyResult {
  output: string;
  warnings: string[];
}

export function getIndentString(indent: IndentOption): string {
  if (indent === "tab") return "\t";
  if (indent === "4") return "    ";
  return "  ";
}

export function sortObjectDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObjectDeep);
  }
  if (value !== null && typeof value === "object" && !(value instanceof Date)) {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort((a, b) => a.localeCompare(b))) {
      sorted[key] = sortObjectDeep(obj[key]);
    }
    return sorted;
  }
  return value;
}

export function getLineColFromOffset(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return { line, column: clamped - lastNewline };
}
