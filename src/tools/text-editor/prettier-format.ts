import type { LanguageId } from "./languages";

type PrettierParser =
  | "babel"
  | "typescript"
  | "json"
  | "html"
  | "css"
  | "scss"
  | "less"
  | "markdown"
  | "yaml"
  | "graphql";

type FormatWithCursorFn = (
  source: string,
  options: Record<string, unknown>,
) => Promise<{ formatted: string; cursorOffset: number }>;

let standalonePromise: Promise<{ formatWithCursor: FormatWithCursorFn }> | null = null;
const pluginCache = new Map<string, Promise<unknown>>();

function loadStandalone() {
  if (!standalonePromise) {
    standalonePromise = import("prettier/standalone").then((mod) => ({
      formatWithCursor: mod.formatWithCursor as FormatWithCursorFn,
    }));
  }
  return standalonePromise;
}

function loadPlugin(name: string): Promise<unknown> {
  const existing = pluginCache.get(name);
  if (existing) return existing;

  let loader: Promise<{ default?: unknown }>;
  switch (name) {
    case "babel":
      loader = import("prettier/plugins/babel");
      break;
    case "estree":
      loader = import("prettier/plugins/estree");
      break;
    case "typescript":
      loader = import("prettier/plugins/typescript");
      break;
    case "html":
      loader = import("prettier/plugins/html");
      break;
    case "postcss":
      loader = import("prettier/plugins/postcss");
      break;
    case "markdown":
      loader = import("prettier/plugins/markdown");
      break;
    case "yaml":
      loader = import("prettier/plugins/yaml");
      break;
    case "graphql":
      loader = import("prettier/plugins/graphql");
      break;
    default:
      return Promise.reject(new Error(`Unknown Prettier plugin: ${name}`));
  }

  const p = loader.then((m) => m.default ?? m);
  pluginCache.set(name, p);
  return p;
}

function resolveParser(language: LanguageId, filename?: string): PrettierParser | null {
  switch (language) {
    case "javascript":
      return "babel";
    case "typescript":
      return "typescript";
    case "json":
      return "json";
    case "xml": {
      const ext = filename?.split(".").pop()?.toLowerCase() ?? "";
      // Prettier's built-in html plugin handles HTML/SVG/Vue; pure XML is not supported natively without third-party xml plugin
      if (ext === "xml" || ext === "plist") {
        return "html";
      }
      return "html";
    }
    case "css":
      return "css";
    case "scss":
      return "scss";
    case "less":
      return "less";
    case "markdown":
      return "markdown";
    case "yaml":
      return "yaml";
    case "graphql":
      return "graphql";
    default:
      return null;
  }
}

function pluginsForParser(parser: PrettierParser): string[] {
  switch (parser) {
    case "babel":
    case "json":
      return ["babel", "estree"];
    case "typescript":
      return ["typescript", "estree"];
    case "html":
      return ["html"];
    case "css":
    case "scss":
    case "less":
      return ["postcss"];
    case "markdown":
      return ["markdown"];
    case "yaml":
      return ["yaml"];
    case "graphql":
      return ["graphql"];
  }
}

export function isPrettierSupported(language: LanguageId, filename?: string): boolean {
  return resolveParser(language, filename) !== null;
}

export interface FormatResult {
  formatted: string;
  cursorOffset: number;
  changed: boolean;
}

export async function formatCodeWithPrettier(
  source: string,
  language: LanguageId,
  options?: {
    filename?: string;
    cursorOffset?: number;
    tabWidth?: number;
    useTabs?: boolean;
  },
): Promise<FormatResult> {
  const parser = resolveParser(language, options?.filename);
  if (!parser) {
    throw new Error("UNSUPPORTED_LANGUAGE");
  }

  const cursorOffset = options?.cursorOffset ?? 0;
  if (!source.trim()) {
    return { formatted: source, cursorOffset, changed: false };
  }

  const pluginNames = pluginsForParser(parser);
  const [{ formatWithCursor }, ...plugins] = await Promise.all([
    loadStandalone(),
    ...pluginNames.map(loadPlugin),
  ]);

  const safeCursor = Math.max(0, Math.min(cursorOffset, source.length));
  const result = await formatWithCursor(source, {
    parser,
    plugins,
    cursorOffset: safeCursor,
    tabWidth: options?.tabWidth ?? 2,
    useTabs: options?.useTabs ?? false,
    proseWrap: parser === "markdown" ? "preserve" : undefined,
  });

  return {
    formatted: result.formatted,
    cursorOffset: Math.max(0, Math.min(result.cursorOffset, result.formatted.length)),
    changed: result.formatted !== source,
  };
}
