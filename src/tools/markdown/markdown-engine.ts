import MarkdownIt from "markdown-it";
import hljs from "highlight.js/lib/common";
import {
  colorChipPlugin,
  definitionListPlugin,
  footnotesPlugin,
  glfmInlinePlugin,
  katexMathPlugin,
  renderKatex,
} from "./glfm-plugins";

type MarkdownItInstance = InstanceType<typeof MarkdownIt>;
type MarkdownToken = ReturnType<MarkdownItInstance["parse"]>[number];

/**
 * Generate a GitHub / VS Code compatible heading slug.
 * Preserves Unicode letters/numbers (including CJK), strips punctuation,
 * replaces whitespace with hyphens, and deduplicates repeated headings with -1, -2, ...
 */
export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\u2000-\u206F\u2E00-\u2E7F\\'!"#$%&()*+,./:;<=>?@[\]^`{|}~]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export class Slugger {
  private counts = new Map<string, number>();

  slug(rawText: string): string {
    const base = slugifyHeading(rawText) || "section";
    const count = this.counts.get(base) ?? 0;
    this.counts.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Extract plain text from an inline token's children (matching VS Code / GitHub heading text).
 */
function extractInlineText(token: MarkdownToken | undefined): string {
  if (!token) return "";
  if (!token.children || token.children.length === 0) return token.content;
  let out = "";
  for (const child of token.children) {
    if (child.type === "text" || child.type === "code_inline") {
      out += child.content;
    } else if (child.type === "image") {
      out += extractInlineText(child);
    } else if (child.type === "softbreak" || child.type === "hardbreak") {
      out += " ";
    }
  }
  return out;
}

const ALERT_META: Record<string, { type: string; label: string; iconSvg: string }> = {
  NOTE: {
    type: "note",
    label: "Note",
    iconSvg:
      '<svg class="alert-icon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>',
  },
  TIP: {
    type: "tip",
    label: "Tip",
    iconSvg:
      '<svg class="alert-icon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z"/></svg>',
  },
  IMPORTANT: {
    type: "important",
    label: "Important",
    iconSvg:
      '<svg class="alert-icon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/></svg>',
  },
  WARNING: {
    type: "warning",
    label: "Warning",
    iconSvg:
      '<svg class="alert-icon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/></svg>',
  },
  CAUTION: {
    type: "caution",
    label: "Caution",
    iconSvg:
      '<svg class="alert-icon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>',
  },
};

/**
 * Custom markdown-it plugin that adds:
 * 1. Heading anchor IDs (GitHub / VS Code compatible)
 * 2. GFM task list checkboxes (- [ ] / - [x]) with data-line for interactive toggling
 * 3. GitHub-style alert blockquotes (> [!NOTE], > [!TIP], etc.)
 * 4. Source line mapping (data-line) on top-level block tokens for scroll sync
 */
function vscodeFeaturesPlugin(md: MarkdownItInstance) {
  md.core.ruler.after("inline", "vscode_features", (state) => {
    const tokens = state.tokens;
    const slugger = new Slugger();
    const collectedHeadings: { level: number; text: string; id: string }[] = [];
    const tocPlaceholderIndices: number[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];

      // 1. Source line mapping for scroll sync
      if (token.map && token.level === 0 && token.nesting >= 0) {
        token.attrSet("data-line", String(token.map[0]));
      }

      // 2. Heading IDs & GitHub-style hover anchor link
      if (token.type === "heading_open" && tokens[i + 1]?.type === "inline") {
        const inlineToken = tokens[i + 1];
        const headingText = extractInlineText(inlineToken);
        const id = slugger.slug(headingText);
        token.attrSet("id", id);

        const level = Number.parseInt(token.tag.slice(1), 10) || 1;
        if (headingText.trim()) {
          collectedHeadings.push({ level, text: headingText.trim(), id });
        }

        if (inlineToken.children) {
          const anchorToken = new state.Token("html_inline", "", 0);
          anchorToken.content = `<a class="header-anchor" href="#${escapeHtml(id)}" aria-hidden="true">#</a>`;
          inlineToken.children.unshift(anchorToken);
        }
      }

      // 2b. Detect GLFM [[_TOC_]] or [TOC] paragraph placeholders
      if (
        token.type === "paragraph_open" &&
        tokens[i + 1]?.type === "inline" &&
        tokens[i + 2]?.type === "paragraph_close"
      ) {
        const raw = tokens[i + 1].content.trim();
        if (raw === "[[_TOC_]]" || raw === "[TOC]") {
          tocPlaceholderIndices.push(i);
        }
      }

      // 3. GFM Task Lists: list_item_open -> paragraph_open -> inline starting with [ ] or [x]
      if (
        token.type === "inline" &&
        i >= 2 &&
        tokens[i - 1].type === "paragraph_open" &&
        tokens[i - 2].type === "list_item_open" &&
        token.children &&
        token.children.length > 0
      ) {
        const firstChild = token.children[0];
        if (firstChild.type === "text") {
          const match = firstChild.content.match(/^\[([ xX])\](\s+|$)/);
          if (match) {
            const checked = match[1].toLowerCase() === "x";
            firstChild.content = firstChild.content.slice(match[0].length);

            const checkbox = new state.Token("html_inline", "", 0);
            const lineAttr = tokens[i - 2].map ? ` data-task-line="${tokens[i - 2].map![0]}"` : "";
            checkbox.content = `<input type="checkbox" class="task-list-item-checkbox"${checked ? " checked" : ""}${lineAttr} /> `;
            token.children.unshift(checkbox);

            tokens[i - 2].attrJoin("class", "task-list-item");
            // Mark parent bullet_list_open / ordered_list_open
            for (let j = i - 3; j >= 0; j--) {
              if (tokens[j].level === tokens[i - 2].level - 1) {
                if (tokens[j].type === "bullet_list_open" || tokens[j].type === "ordered_list_open") {
                  tokens[j].attrJoin("class", "contains-task-list");
                }
                break;
              }
            }
          }
        }
      }

      // 4. GitHub-style alerts (> [!NOTE], > [!TIP], > [!IMPORTANT], > [!WARNING], > [!CAUTION])
      if (
        token.type === "blockquote_open" &&
        tokens[i + 1]?.type === "paragraph_open" &&
        tokens[i + 2]?.type === "inline" &&
        tokens[i + 2].children &&
        tokens[i + 2].children!.length > 0
      ) {
        const inlineToken = tokens[i + 2];
        const first = inlineToken.children![0];
        if (first.type === "text") {
          const match = first.content.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i);
          if (match) {
            const meta = ALERT_META[match[1].toUpperCase()];
            if (meta) {
              token.attrJoin("class", `markdown-alert markdown-alert-${meta.type}`);
              // Replace [!TYPE] and following softbreak with GitHub-style alert title + icon
              const titleToken = new state.Token("html_inline", "", 0);
              titleToken.content = `<span class="markdown-alert-title">${meta.iconSvg}<span>${meta.label}</span></span>`;
              inlineToken.children![0] = titleToken;
              if (inlineToken.children![1]?.type === "softbreak") {
                const br = new state.Token("html_inline", "", 0);
                br.content = "";
                inlineToken.children![1] = br;
              }
            }
          }
        }
      }
    }

    // 5. Render GLFM [[_TOC_]] / [TOC] placeholders with live document headings
    if (tocPlaceholderIndices.length > 0 && collectedHeadings.length > 0) {
      const minLevel = Math.min(...collectedHeadings.map((h) => h.level));
      const itemsHtml = collectedHeadings
        .map((h) => {
          const depth = Math.max(0, h.level - minLevel);
          return `<li class="glfm-toc-item" style="margin-left:${depth * 16}px"><a href="#${escapeHtml(h.id)}">${escapeHtml(h.text)}</a></li>`;
        })
        .join("");
      const navHtml = `<nav class="glfm-toc" aria-label="Table of contents"><ul>${itemsHtml}</ul></nav>`;

      for (let idx = tocPlaceholderIndices.length - 1; idx >= 0; idx--) {
        const pStart = tocPlaceholderIndices[idx];
        const tocToken = new state.Token("html_block", "", 0);
        tocToken.content = navHtml;
        tocToken.map = tokens[pStart].map;
        tokens.splice(pStart, 3, tocToken);
      }
    }
  });
}

let mdInstance: MarkdownItInstance | null = null;

function createMarkdownIt(): MarkdownItInstance {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    typographer: false,
    breaks: false,
    highlight(str: string, lang: string): string {
      const normalizedLang = (lang || "").trim().split(/\s+/)[0].toLowerCase();
      if (normalizedLang && hljs.getLanguage(normalizedLang)) {
        try {
          const highlighted = hljs.highlight(str, {
            language: normalizedLang,
            ignoreIllegals: true,
          }).value;
          return `<pre class="hljs" data-lang="${escapeHtml(normalizedLang)}"><code class="language-${escapeHtml(normalizedLang)}">${highlighted}</code></pre>`;
        } catch {
          // Fall through to escaped plain block
        }
      }
      const langAttr = normalizedLang ? ` data-lang="${escapeHtml(normalizedLang)}"` : "";
      const codeClass = normalizedLang ? ` class="language-${escapeHtml(normalizedLang)}"` : "";
      return `<pre class="hljs"${langAttr}><code${codeClass}>${escapeHtml(str)}</code></pre>`;
    },
  });

  md.use(katexMathPlugin);
  md.use(footnotesPlugin);
  md.use(definitionListPlugin);
  md.use(glfmInlinePlugin);
  md.use(colorChipPlugin);
  md.use(vscodeFeaturesPlugin);

  // Render ```mermaid and ```math fenced blocks specially (GitHub / GitLab parity)
  const defaultFence =
    md.renderer.rules.fence ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const info = token.info ? token.info.trim().split(/\s+/)[0].toLowerCase() : "";
    const lineAttr = token.map ? ` data-line="${token.map[0]}"` : "";
    if (info === "mermaid") {
      const encoded = encodeURIComponent(token.content);
      return `<div class="mermaid-block" data-mermaid-source="${encoded}"${lineAttr}><div class="mermaid-loading">Rendering Mermaid diagram…</div></div>\n`;
    }
    if (info === "math") {
      const rendered = renderKatex(token.content, true);
      return (lineAttr ? rendered.replace('<div class="math-block"', `<div class="math-block"${lineAttr}`) : rendered) + "\n";
    }
    return defaultFence(tokens, idx, options, env, self);
  };

  // Add target="_blank" and rel="noopener noreferrer" to external links while keeping #anchors local
  const defaultLinkOpen =
    md.renderer.rules.link_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const href = String(tokens[idx].attrGet("href") ?? "");
    if (href && !href.startsWith("#")) {
      tokens[idx].attrSet("target", "_blank");
      tokens[idx].attrSet("rel", "noopener noreferrer");
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  return md;
}

const FORBIDDEN_TAGS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "form",
  "style",
  "link",
  "meta",
  "base",
  "applet",
]);

/**
 * Sanitize rendered HTML using the browser's native DOMParser so safe inline HTML
 * (details, summary, kbd, sub, sup, align, etc.) works just like VS Code while
 * stripping script execution vectors.
 */
function sanitizeHtml(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");
    const walk = (node: Element) => {
      const children = Array.from(node.children);
      for (const child of children) {
        const tag = child.tagName.toLowerCase();
        if (FORBIDDEN_TAGS.has(tag)) {
          child.remove();
          continue;
        }
        for (const attr of Array.from(child.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value.trim().toLowerCase();
          if (name.startsWith("on")) {
            child.removeAttribute(attr.name);
          } else if (
            (name === "href" || name === "src" || name === "xlink:href" || name === "formaction") &&
            (val.startsWith("javascript:") || val.startsWith("vbscript:") || val.startsWith("data:text/html"))
          ) {
            child.removeAttribute(attr.name);
          }
        }
        walk(child);
      }
    };
    walk(doc.body);
    return doc.body.innerHTML;
  } catch {
    return html;
  }
}

export function renderMarkdown(source: string): string {
  if (!mdInstance) {
    mdInstance = createMarkdownIt();
  }
  const rawHtml = mdInstance.render(source || "");
  return sanitizeHtml(rawHtml);
}
