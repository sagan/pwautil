import type MermaidAPI from "mermaid";

type MermaidModule = typeof MermaidAPI;
type MermaidTheme = "default" | "dark";

let mermaidPromise: Promise<MermaidModule> | null = null;
let initializedTheme: MermaidTheme | null = null;
let renderCounter = 0;

const MAX_CACHE_ENTRIES = 120;
const svgCache = new Map<string, string>();

// Serialize Mermaid render calls because mermaid.initialize() mutates global theme config
let renderQueue: Promise<void> = Promise.resolve();

async function loadMermaid(): Promise<MermaidModule> {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((mod) => mod.default ?? (mod as unknown as MermaidModule));
  }
  return mermaidPromise;
}

function setCachedSvg(key: string, svg: string) {
  if (svgCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = svgCache.keys().next().value;
    if (oldestKey !== undefined) svgCache.delete(oldestKey);
  }
  svgCache.set(key, svg);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cleanupMermaidTempNodes(id: string) {
  if (typeof document === "undefined") return;
  document.getElementById(id)?.remove();
  document.getElementById(`d${id}`)?.remove();
}

async function renderSingleDiagram(
  source: string,
  theme: MermaidTheme,
): Promise<{ svg?: string; error?: string }> {
  const trimmed = source.trim();
  if (!trimmed) return { svg: "" };

  const cacheKey = `${theme}\0${trimmed}`;
  const cached = svgCache.get(cacheKey);
  if (cached !== undefined) {
    return { svg: cached };
  }

  let result: { svg?: string; error?: string } = {};

  renderQueue = renderQueue
    .catch(() => {})
    .then(async () => {
      // Re-check cache in case an earlier queued render produced the same diagram
      const again = svgCache.get(cacheKey);
      if (again !== undefined) {
        result = { svg: again };
        return;
      }

      const mermaid = await loadMermaid();
      if (initializedTheme !== theme) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme,
          suppressErrorRendering: true,
        });
        initializedTheme = theme;
      }

      const renderId = `pwautil-mermaid-${++renderCounter}`;
      try {
        const rendered = await mermaid.render(renderId, trimmed);
        setCachedSvg(cacheKey, rendered.svg);
        result = { svg: rendered.svg };
      } catch (err) {
        cleanupMermaidTempNodes(renderId);
        const msg = err instanceof Error ? err.message : String(err);
        result = { error: msg };
      }
    });

  await renderQueue;
  return result;
}

/**
 * Find all `.mermaid-block[data-mermaid-source]` elements inside `container`
 * and render them into SVGs using lazy-loaded Mermaid.
 */
export async function renderMermaidBlocksInContainer(
  container: HTMLElement,
  isDark: boolean,
  isCancelled: () => boolean,
): Promise<void> {
  const blocks = Array.from(container.querySelectorAll<HTMLElement>(".mermaid-block[data-mermaid-source]"));
  if (blocks.length === 0) return;

  const theme: MermaidTheme = isDark ? "dark" : "default";

  for (const block of blocks) {
    if (isCancelled()) return;
    const encoded = block.dataset.mermaidSource;
    if (!encoded) continue;

    let source = "";
    try {
      source = decodeURIComponent(encoded);
    } catch {
      continue;
    }

    // Skip if already rendered with the same theme & source
    if (block.dataset.mermaidRenderedTheme === theme && block.dataset.mermaidRendered === "true") {
      continue;
    }

    const { svg, error } = await renderSingleDiagram(source, theme);
    if (isCancelled() || !block.isConnected) return;

    if (svg !== undefined) {
      block.innerHTML = svg;
      block.classList.remove("mermaid-error-state");
      block.dataset.mermaidRendered = "true";
      block.dataset.mermaidRenderedTheme = theme;
    } else if (error) {
      block.classList.add("mermaid-error-state");
      block.dataset.mermaidRendered = "error";
      block.dataset.mermaidRenderedTheme = theme;
      block.innerHTML = `<div class="mermaid-error-header">Mermaid syntax error</div><pre class="mermaid-error-msg">${escapeHtml(error)}</pre><pre class="mermaid-error-src"><code>${escapeHtml(source)}</code></pre>`;
    }
  }
}
