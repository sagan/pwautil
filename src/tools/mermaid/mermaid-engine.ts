import type MermaidAPI from "mermaid";
import type { AsciiRenderOptions, DiagramColors, RenderOptions } from "beautiful-mermaid";

type MermaidModule = typeof MermaidAPI;
type BeautifulMermaidModule = typeof import("beautiful-mermaid");

export type MermaidThemeOption = "auto" | "default" | "neutral" | "dark" | "forest" | "base";
export type MermaidLookOption = "classic" | "handDrawn";
export type RenderEngineMode = "live" | "beautiful-svg" | "beautiful-ascii";
export type AsciiDensity = "compact" | "normal" | "spacious";

export interface BeautifulThemeInfo {
  id: string;
  label: string;
  dark: boolean;
}

export const BEAUTIFUL_THEMES: BeautifulThemeInfo[] = [
  { id: "zinc-light", label: "Zinc Light", dark: false },
  { id: "zinc-dark", label: "Zinc Dark", dark: true },
  { id: "github-light", label: "GitHub Light", dark: false },
  { id: "github-dark", label: "GitHub Dark", dark: true },
  { id: "tokyo-night", label: "Tokyo Night", dark: true },
  { id: "tokyo-night-storm", label: "Tokyo Night Storm", dark: true },
  { id: "tokyo-night-light", label: "Tokyo Night Light", dark: false },
  { id: "catppuccin-latte", label: "Catppuccin Latte", dark: false },
  { id: "catppuccin-mocha", label: "Catppuccin Mocha", dark: true },
  { id: "nord", label: "Nord", dark: true },
  { id: "nord-light", label: "Nord Light", dark: false },
  { id: "dracula", label: "Dracula", dark: true },
  { id: "solarized-light", label: "Solarized Light", dark: false },
  { id: "solarized-dark", label: "Solarized Dark", dark: true },
  { id: "one-dark", label: "One Dark", dark: true },
];

let mermaidPromise: Promise<MermaidModule> | null = null;
let beautifulPromise: Promise<BeautifulMermaidModule> | null = null;
let renderCounter = 0;
let renderQueue: Promise<void> = Promise.resolve();

async function loadMermaid(): Promise<MermaidModule> {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((mod) => mod.default ?? (mod as unknown as MermaidModule));
  }
  return mermaidPromise;
}

async function loadBeautifulMermaid(): Promise<BeautifulMermaidModule> {
  if (!beautifulPromise) {
    beautifulPromise = import("beautiful-mermaid");
  }
  return beautifulPromise;
}

function cleanupMermaidTempNodes(id: string) {
  if (typeof document === "undefined") return;
  document.getElementById(id)?.remove();
  document.getElementById(`d${id}`)?.remove();
}

export interface LiveRenderResult {
  svg: string;
  error?: string;
}

/**
 * Render diagram using official mermaid-js (Mermaid Live Editor engine).
 */
export async function renderWithMermaidLive(
  code: string,
  options: {
    configJson: string;
    theme: MermaidThemeOption;
    look: MermaidLookOption;
    isDark: boolean;
  },
): Promise<LiveRenderResult> {
  const trimmed = code.trim();
  if (!trimmed) return { svg: "" };

  let userConfig: Record<string, unknown> = {};
  const trimmedConfig = options.configJson.trim();
  if (trimmedConfig) {
    try {
      const parsed = JSON.parse(trimmedConfig);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        userConfig = parsed as Record<string, unknown>;
      }
    } catch (err) {
      return {
        svg: "",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  let result: LiveRenderResult = { svg: "" };

  renderQueue = renderQueue
    .catch(() => {})
    .then(async () => {
      const mermaid = await loadMermaid();
      const resolvedTheme =
        options.theme === "auto"
          ? (options.isDark ? "dark" : "default")
          : options.theme;

      // User JSON config overrides defaults, while explicit toolbar theme/look apply cleanly
      const mergedConfig: Record<string, unknown> = {
        ...userConfig,
        startOnLoad: false,
        securityLevel: "strict",
        suppressErrorRendering: true,
        theme: options.theme === "auto" && typeof userConfig.theme === "string" && userConfig.theme !== "default"
          ? userConfig.theme
          : resolvedTheme,
        look: options.look,
      };

      mermaid.initialize(mergedConfig as Parameters<MermaidModule["initialize"]>[0]);

      const renderId = `pwautil-mermaid-live-${++renderCounter}`;
      try {
        const rendered = await mermaid.render(renderId, trimmed);
        result = { svg: rendered.svg };
      } catch (err) {
        cleanupMermaidTempNodes(renderId);
        result = {
          svg: "",
          error: err instanceof Error ? err.message : String(err),
        };
      }
    });

  await renderQueue;
  return result;
}

export interface BeautifulSvgResult {
  svg: string;
  bg?: string;
  error?: string;
}

/**
 * Render diagram to a clean, themed SVG using lukilabs/beautiful-mermaid.
 */
export async function renderWithBeautifulSvg(
  code: string,
  options: {
    themeId: string;
    transparent: boolean;
  },
): Promise<BeautifulSvgResult> {
  const trimmed = code.trim();
  if (!trimmed) return { svg: "" };

  try {
    const bm = await loadBeautifulMermaid();
    const colors: DiagramColors = bm.THEMES[options.themeId] ?? bm.THEMES["zinc-light"] ?? bm.DEFAULTS;
    const renderOpts: RenderOptions = {
      ...colors,
      transparent: options.transparent,
    };
    const svg = await bm.renderMermaidSVGAsync(trimmed, renderOpts);
    return { svg, bg: colors.bg };
  } catch (err) {
    return {
      svg: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface BeautifulAsciiResult {
  plain: string;
  html: string;
  bg: string;
  fg: string;
  error?: string;
}

function getAsciiPadding(density: AsciiDensity): { paddingX: number; paddingY: number; boxBorderPadding: number } {
  switch (density) {
    case "compact":
      return { paddingX: 3, paddingY: 2, boxBorderPadding: 0 };
    case "spacious":
      return { paddingX: 7, paddingY: 6, boxBorderPadding: 2 };
    default:
      return { paddingX: 5, paddingY: 4, boxBorderPadding: 1 };
  }
}

function buildAsciiTheme(colors: DiagramColors): AsciiRenderOptions["theme"] {
  return {
    fg: colors.fg,
    bg: colors.bg,
    border: colors.border ?? colors.fg,
    line: colors.line ?? colors.muted ?? colors.fg,
    arrow: colors.accent ?? colors.fg,
    accent: colors.accent,
  };
}

/**
 * Render diagram to Unicode / pure ASCII art using lukilabs/beautiful-mermaid.
 */
export async function renderWithBeautifulAscii(
  code: string,
  options: {
    useAscii: boolean;
    themeId: string;
    density: AsciiDensity;
  },
): Promise<BeautifulAsciiResult> {
  const trimmed = code.trim();
  if (!trimmed) return { plain: "", html: "", bg: "", fg: "" };

  try {
    const bm = await loadBeautifulMermaid();
    const colors: DiagramColors = bm.THEMES[options.themeId] ?? bm.THEMES["zinc-light"] ?? bm.DEFAULTS;
    const spacing = getAsciiPadding(options.density);
    const asciiTheme = buildAsciiTheme(colors);

    const plain = bm.renderMermaidASCII(trimmed, {
      useAscii: options.useAscii,
      colorMode: "none",
      ...spacing,
    });

    const html = bm.renderMermaidASCII(trimmed, {
      useAscii: options.useAscii,
      colorMode: "html",
      theme: asciiTheme,
      ...spacing,
    });

    return {
      plain,
      html,
      bg: colors.bg,
      fg: colors.fg,
    };
  } catch (err) {
    return {
      plain: "",
      html: "",
      bg: "",
      fg: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Generate ANSI truecolor string for terminal pasting using beautiful-mermaid.
 */
export async function renderWithBeautifulAnsi(
  code: string,
  options: {
    useAscii: boolean;
    themeId: string;
    density: AsciiDensity;
  },
): Promise<string> {
  const trimmed = code.trim();
  if (!trimmed) return "";
  const bm = await loadBeautifulMermaid();
  const colors: DiagramColors = bm.THEMES[options.themeId] ?? bm.THEMES["zinc-light"] ?? bm.DEFAULTS;
  const spacing = getAsciiPadding(options.density);
  return bm.renderMermaidASCII(trimmed, {
    useAscii: options.useAscii,
    colorMode: "truecolor",
    theme: buildAsciiTheme(colors),
    ...spacing,
  });
}

/**
 * Rasterize an SVG string into a high-DPI PNG Blob entirely in the browser.
 */
export async function svgToPngBlob(
  svgMarkup: string,
  options?: { scale?: number; backgroundColor?: string | null },
): Promise<Blob> {
  const scale = options?.scale ?? 2;
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, "image/svg+xml");
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.tagName.toLowerCase() !== "svg") {
    throw new Error("Invalid SVG markup");
  }

  let width = 0;
  let height = 0;

  const viewBox = svgEl.getAttribute("viewBox");
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3])) {
      width = parts[2];
      height = parts[3];
    }
  }

  if (!width || !height) {
    const wAttr = parseFloat(svgEl.getAttribute("width") || "");
    const hAttr = parseFloat(svgEl.getAttribute("height") || "");
    if (Number.isFinite(wAttr) && wAttr > 0 && Number.isFinite(hAttr) && hAttr > 0) {
      width = wAttr;
      height = hAttr;
    }
  }

  if (!width || !height) {
    width = 1024;
    height = 768;
  }

  // Ensure explicit pixel dimensions and xmlns on the serialized SVG
  svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  svgEl.setAttribute("width", String(Math.ceil(width)));
  svgEl.setAttribute("height", String(Math.ceil(height)));

  const serializer = new XMLSerializer();
  const serialized = serializer.serializeToString(svgEl);
  const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;

  const img = new Image();
  img.crossOrigin = "anonymous";

  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to decode SVG for PNG export"));
    img.src = encoded;
  });

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  if (options?.backgroundColor) {
    ctx.fillStyle = options.backgroundColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, width, height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to encode PNG"));
    }, "image/png");
  });
}
