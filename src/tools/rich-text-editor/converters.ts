import MarkdownIt from "markdown-it";
import type { EditorImageData, ListItemNode, OutputBlockData, OutputData } from "./types";

const ALLOWED_INLINE_TAGS = new Set([
  "B",
  "STRONG",
  "I",
  "EM",
  "U",
  "S",
  "DEL",
  "CODE",
  "MARK",
  "A",
  "BR",
  "SUB",
  "SUP",
]);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function unescapeHtmlEntities(html: string): string {
  if (typeof document === "undefined") {
    return html
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  }
  const el = document.createElement("textarea");
  el.innerHTML = html;
  return el.value;
}

function stripTagsToPlain(html: string): string {
  if (!html) return "";
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
    return (doc.body.textContent ?? "").replace(/\u00a0/g, " ");
  }
  return unescapeHtmlEntities(html.replace(/<[^>]+>/g, ""));
}

function isSafeHref(href: string): boolean {
  const trimmed = href.trim().toLowerCase();
  if (!trimmed) return false;
  return (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("tel:") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("/")
  );
}

/**
 * Sanitize an element's inline children into clean HTML compatible with Editor.js inline tools.
 */
function sanitizeInlineNodes(parent: Node): string {
  const parts: string[] = [];

  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      parts.push(escapeHtml(child.textContent ?? ""));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;

    const el = child as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") continue;
    if (tag === "BR") {
      parts.push("<br>");
      continue;
    }
    if (tag === "IMG") {
      const alt = el.getAttribute("alt") || "";
      if (alt) parts.push(escapeHtml(alt));
      continue;
    }

    const inner = sanitizeInlineNodes(el);

    if (ALLOWED_INLINE_TAGS.has(tag)) {
      if (tag === "A") {
        const href = el.getAttribute("href") ?? "";
        if (isSafeHref(href)) {
          parts.push(`<a href="${escapeHtml(href)}">${inner}</a>`);
        } else {
          parts.push(inner);
        }
      } else if (tag === "STRONG") {
        parts.push(`<b>${inner}</b>`);
      } else if (tag === "EM") {
        parts.push(`<i>${inner}</i>`);
      } else if (tag === "CODE") {
        parts.push(`<code class="inline-code">${inner}</code>`);
      } else if (tag === "MARK") {
        parts.push(`<mark class="cdx-marker">${inner}</mark>`);
      } else if (tag === "U") {
        parts.push(`<u class="cdx-underline">${inner}</u>`);
      } else {
        const lower = tag.toLowerCase();
        parts.push(`<${lower}>${inner}</${lower}>`);
      }
    } else if (tag === "SPAN") {
      const style = (el.getAttribute("style") || "").toLowerCase();
      let wrapped = inner;
      if (style.includes("font-weight: bold") || style.includes("font-weight:700") || style.includes("font-weight: 700")) {
        wrapped = `<b>${wrapped}</b>`;
      }
      if (style.includes("font-style: italic") || style.includes("font-style:italic")) {
        wrapped = `<i>${wrapped}</i>`;
      }
      if (style.includes("text-decoration: underline") || style.includes("text-decoration:underline")) {
        wrapped = `<u class="cdx-underline">${wrapped}</u>`;
      }
      if (style.includes("line-through")) {
        wrapped = `<s>${wrapped}</s>`;
      }
      parts.push(wrapped);
    } else {
      parts.push(inner);
    }
  }

  return parts.join("");
}

/**
 * Normalize list items from either @editorjs/list v2 nested format, legacy v1 string[], or legacy checklist.
 */
function normalizeListItems(rawItems: unknown, isLegacyChecklist = false): ListItemNode[] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.map((item): ListItemNode => {
    if (typeof item === "string") {
      return { content: item, meta: {}, items: [] };
    }
    if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      if (isLegacyChecklist || ("text" in obj && !("content" in obj))) {
        return {
          content: typeof obj.text === "string" ? obj.text : "",
          meta: { checked: Boolean(obj.checked) },
          items: [],
        };
      }
      const metaObj = obj.meta && typeof obj.meta === "object" ? (obj.meta as Record<string, unknown>) : {};
      return {
        content: typeof obj.content === "string" ? obj.content : "",
        meta: typeof metaObj.checked === "boolean" ? { checked: metaObj.checked } : {},
        items: normalizeListItems(obj.items, false),
      };
    }
    return { content: "", meta: {}, items: [] };
  });
}

// ============================================================================
// JSON Import / Export
// ============================================================================

export function createEmptyEditorData(): OutputData {
  return {
    time: Date.now(),
    blocks: [],
    version: "2.31.0",
  };
}

export function normalizeEditorData(input: unknown): OutputData {
  if (!input || typeof input !== "object") {
    throw new Error("Invalid Editor.js JSON: expected an object");
  }

  let rawBlocks: unknown[];
  let time = Date.now();
  let version = "2.31.0";

  if (Array.isArray(input)) {
    rawBlocks = input;
  } else {
    const obj = input as Record<string, unknown>;
    if (!Array.isArray(obj.blocks)) {
      throw new Error("Invalid Editor.js JSON: missing 'blocks' array");
    }
    rawBlocks = obj.blocks;
    if (typeof obj.time === "number") time = obj.time;
    if (typeof obj.version === "string") version = obj.version;
  }

  const blocks: OutputBlockData[] = [];
  for (const item of rawBlocks) {
    if (!item || typeof item !== "object") continue;
    const b = item as Record<string, unknown>;
    const type = typeof b.type === "string" ? b.type : "paragraph";
    const data = b.data && typeof b.data === "object" ? { ...(b.data as Record<string, unknown>) } : {};

    // Upgrade legacy @editorjs/checklist blocks to @editorjs/list v2 checklist
    if (type === "checklist") {
      blocks.push({
        id: typeof b.id === "string" ? b.id : undefined,
        type: "list",
        data: {
          style: "checklist",
          meta: {},
          items: normalizeListItems(data.items, true),
        },
      });
      continue;
    }

    if (type === "list") {
      const style =
        data.style === "ordered" || data.style === "unordered" || data.style === "checklist"
          ? data.style
          : "unordered";
      blocks.push({
        id: typeof b.id === "string" ? b.id : undefined,
        type: "list",
        data: {
          style,
          meta: data.meta && typeof data.meta === "object" ? data.meta : {},
          items: normalizeListItems(data.items, style === "checklist"),
        },
      });
      continue;
    }

    if (type === "image" || type === "simpleImage") {
      const fileObj = data.file && typeof data.file === "object" ? (data.file as Record<string, unknown>) : null;
      const url = (typeof fileObj?.url === "string" && fileObj.url) || (typeof data.url === "string" ? data.url : "");
      if (url) {
        blocks.push({
          id: typeof b.id === "string" ? b.id : undefined,
          type: "image",
          data: {
            file: { url },
            caption: typeof data.caption === "string" ? data.caption : "",
            withBorder: Boolean(data.withBorder),
            withBackground: Boolean(data.withBackground),
            stretched: Boolean(data.stretched),
          },
        });
      }
      continue;
    }

    blocks.push({
      id: typeof b.id === "string" ? b.id : undefined,
      type,
      data,
    });
  }

  return { time, blocks, version };
}

export function parseEditorJson(raw: string): OutputData {
  const parsed: unknown = JSON.parse(raw);
  return normalizeEditorData(parsed);
}

export function editorDataToJson(data: OutputData): string {
  return JSON.stringify(data, null, 2);
}

// ============================================================================
// HTML -> Editor.js
// ============================================================================

function parseListElement(listEl: HTMLElement): { style: "ordered" | "unordered" | "checklist"; items: ListItemNode[] } {
  const isOrdered = listEl.tagName.toUpperCase() === "OL";
  let isChecklist = false;
  const items: ListItemNode[] = [];

  for (const child of Array.from(listEl.children)) {
    if (child.tagName.toUpperCase() !== "LI") continue;
    const li = child as HTMLElement;

    // Detect checkbox input inside li
    let checked: boolean | undefined;
    const clone = li.cloneNode(true) as HTMLElement;

    const firstInput = clone.querySelector("input[type='checkbox']");
    if (firstInput) {
      isChecklist = true;
      checked = (firstInput as HTMLInputElement).checked || firstInput.hasAttribute("checked");
      firstInput.remove();
    }

    // Extract nested lists from clone
    const subItems: ListItemNode[] = [];
    for (const nested of Array.from(clone.children)) {
      const nt = nested.tagName.toUpperCase();
      if (nt === "UL" || nt === "OL") {
        const parsedSub = parseListElement(nested as HTMLElement);
        subItems.push(...parsedSub.items);
        nested.remove();
      }
    }

    let content = sanitizeInlineNodes(clone).trim();
    // Also detect literal "[ ] " / "[x] " prefix when markdown-it didn't turn it into checkbox
    if (checked === undefined && !isOrdered) {
      const taskMatch = content.match(/^\[([ xX])\]\s+([\s\S]*)$/);
      if (taskMatch) {
        isChecklist = true;
        checked = taskMatch[1].toLowerCase() === "x";
        content = taskMatch[2];
      }
    }

    items.push({
      content,
      meta: checked !== undefined ? { checked } : {},
      items: subItems,
    });
  }

  return {
    style: isChecklist ? "checklist" : isOrdered ? "ordered" : "unordered",
    items,
  };
}

function collectBlocksFromElement(container: HTMLElement, blocks: OutputBlockData[]) {
  for (const node of Array.from(container.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").trim();
      if (text) {
        blocks.push({ type: "paragraph", data: { text: escapeHtml(text) } });
      }
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;

    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (
      tag === "SCRIPT" ||
      tag === "STYLE" ||
      tag === "META" ||
      tag === "LINK" ||
      tag === "HEAD" ||
      tag === "NOSCRIPT" ||
      tag === "IFRAME" ||
      tag === "OBJECT" ||
      tag === "EMBED"
    ) {
      continue;
    }

    // Headings H1-H6
    if (/^H[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const text = sanitizeInlineNodes(el).trim();
      if (text) {
        blocks.push({ type: "header", data: { text, level } });
      }
      continue;
    }

    // Horizontal rule -> delimiter
    if (tag === "HR") {
      blocks.push({ type: "delimiter", data: {} });
      continue;
    }

    // Pre / Code block
    if (tag === "PRE") {
      const codeEl = el.querySelector("code");
      const code = (codeEl ? codeEl.textContent : el.textContent) ?? "";
      blocks.push({ type: "code", data: { code: code.replace(/\n$/, "") } });
      continue;
    }

    // Lists
    if (tag === "UL" || tag === "OL") {
      const parsed = parseListElement(el);
      if (parsed.items.length > 0) {
        blocks.push({
          type: "list",
          data: {
            style: parsed.style,
            meta: {},
            items: parsed.items,
          },
        });
      }
      continue;
    }

    // Blockquote
    if (tag === "BLOCKQUOTE") {
      const clone = el.cloneNode(true) as HTMLElement;
      let caption = "";
      const citeEl = clone.querySelector("cite, footer");
      if (citeEl) {
        caption = sanitizeInlineNodes(citeEl).trim();
        citeEl.remove();
      }
      const paragraphs = Array.from(clone.querySelectorAll("p"));
      const text =
        paragraphs.length > 0
          ? paragraphs.map((p) => sanitizeInlineNodes(p).trim()).filter(Boolean).join("<br>")
          : sanitizeInlineNodes(clone).trim();
      if (text || caption) {
        blocks.push({
          type: "quote",
          data: {
            text,
            caption,
            alignment: "left",
          },
        });
      }
      continue;
    }

    // Table
    if (tag === "TABLE") {
      const rows: string[][] = [];
      let withHeadings = false;
      const thead = el.querySelector("thead");
      if (thead && thead.querySelectorAll("tr").length > 0) {
        withHeadings = true;
      }
      const trList = Array.from(el.querySelectorAll("tr"));
      trList.forEach((tr, rowIdx) => {
        const cells = Array.from(tr.children).filter((c) => {
          const ct = c.tagName.toUpperCase();
          return ct === "TD" || ct === "TH";
        });
        if (rowIdx === 0 && cells.length > 0 && cells.every((c) => c.tagName.toUpperCase() === "TH")) {
          withHeadings = true;
        }
        if (cells.length > 0) {
          rows.push(cells.map((c) => sanitizeInlineNodes(c).trim()));
        }
      });
      if (rows.length > 0) {
        const maxCols = Math.max(...rows.map((r) => r.length));
        const normalizedRows = rows.map((r) => {
          while (r.length < maxCols) r.push("");
          return r;
        });
        blocks.push({
          type: "table",
          data: {
            withHeadings,
            content: normalizedRows,
          },
        });
      }
      continue;
    }

    // Figure / Image
    if (tag === "FIGURE") {
      const img = el.querySelector("img");
      if (img && img.getAttribute("src")) {
        const figcaption = el.querySelector("figcaption");
        blocks.push({
          type: "image",
          data: {
            file: { url: img.getAttribute("src") || "" },
            caption: figcaption ? sanitizeInlineNodes(figcaption).trim() : img.getAttribute("alt") || "",
            withBorder: false,
            withBackground: false,
            stretched: false,
          },
        });
        continue;
      }
    }

    if (tag === "IMG") {
      const src = el.getAttribute("src") || "";
      if (src) {
        blocks.push({
          type: "image",
          data: {
            file: { url: src },
            caption: el.getAttribute("alt") || "",
            withBorder: false,
            withBackground: false,
            stretched: false,
          },
        });
      }
      continue;
    }

    // Callout / Warning div
    if (el.hasAttribute("data-callout") || el.classList.contains("rte-callout")) {
      const titleEl = el.querySelector("[data-callout-title], .rte-callout-title, strong, b");
      const msgEl = el.querySelector("[data-callout-message], .rte-callout-message");
      const title = titleEl ? sanitizeInlineNodes(titleEl).trim() : "";
      let message = "";
      if (msgEl) {
        message = sanitizeInlineNodes(msgEl).trim();
      } else {
        const clone = el.cloneNode(true) as HTMLElement;
        const t = clone.querySelector("[data-callout-title], .rte-callout-title, strong, b");
        t?.remove();
        message = sanitizeInlineNodes(clone).trim();
      }
      blocks.push({ type: "warning", data: { title, message } });
      continue;
    }

    // Paragraph
    if (tag === "P") {
      const imgs = Array.from(el.querySelectorAll("img"));
      const plainText = (el.textContent ?? "").trim();
      if (imgs.length === 1 && !plainText) {
        const src = imgs[0].getAttribute("src") || "";
        if (src) {
          blocks.push({
            type: "image",
            data: {
              file: { url: src },
              caption: imgs[0].getAttribute("alt") || "",
              withBorder: false,
              withBackground: false,
              stretched: false,
            },
          });
          continue;
        }
      }
      const text = sanitizeInlineNodes(el).trim();
      if (text) {
        blocks.push({ type: "paragraph", data: { text } });
      }
      continue;
    }

    // Generic containers: if they have block children, recurse; otherwise treat as paragraph
    const hasBlockChildren = Array.from(el.children).some((c) =>
      /^(H[1-6]|P|DIV|SECTION|ARTICLE|MAIN|UL|OL|BLOCKQUOTE|PRE|TABLE|HR|FIGURE|HEADER|FOOTER|NAV|ASIDE)$/.test(
        c.tagName.toUpperCase(),
      ),
    );
    if (hasBlockChildren) {
      collectBlocksFromElement(el, blocks);
    } else {
      const text = sanitizeInlineNodes(el).trim();
      if (text) {
        blocks.push({ type: "paragraph", data: { text } });
      }
    }
  }
}

export function htmlToEditorData(rawHtml: string): OutputData {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, "text/html");
  const blocks: OutputBlockData[] = [];
  collectBlocksFromElement(doc.body, blocks);
  return {
    time: Date.now(),
    blocks,
    version: "2.31.0",
  };
}

// ============================================================================
// Markdown -> Editor.js
// ============================================================================

const mdParser = new MarkdownIt({
  html: true,
  linkify: true,
  typographer: false,
});

export function markdownToEditorData(markdown: string): OutputData {
  const renderedHtml = mdParser.render(markdown);
  return htmlToEditorData(renderedHtml);
}

// ============================================================================
// DOCX -> Editor.js
// ============================================================================

export async function docxToEditorData(buffer: ArrayBuffer): Promise<OutputData> {
  const mammothMod = await import("mammoth/mammoth.browser");
  const mammoth = mammothMod.default ?? mammothMod;
  const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
  return htmlToEditorData(result.value || "");
}

// ============================================================================
// Editor.js -> HTML
// ============================================================================

function renderListItemsHtml(items: ListItemNode[], style: "ordered" | "unordered" | "checklist"): string {
  const tag = style === "ordered" ? "ol" : "ul";
  const cls = style === "checklist" ? ' class="rte-checklist" style="list-style:none;padding-left:0;"' : "";
  const inner = items
    .map((item) => {
      const checkbox =
        style === "checklist"
          ? `<input type="checkbox"${item.meta?.checked ? " checked" : ""} disabled style="margin-right:8px;" />`
          : "";
      const nested =
        item.items && item.items.length > 0 ? "\n" + renderListItemsHtml(item.items, style) : "";
      return `<li>${checkbox}${item.content}${nested}</li>`;
    })
    .join("\n");
  return `<${tag}${cls}>\n${inner}\n</${tag}>`;
}

export function editorDataToHtml(
  data: OutputData,
  options?: { fullDocument?: boolean; title?: string },
): string {
  const parts: string[] = [];

  for (const block of data.blocks ?? []) {
    const d = (block.data ?? {}) as Record<string, unknown>;
    switch (block.type) {
      case "header": {
        const level = Math.min(6, Math.max(1, Number(d.level) || 2));
        parts.push(`<h${level}>${String(d.text ?? "")}</h${level}>`);
        break;
      }
      case "paragraph": {
        parts.push(`<p>${String(d.text ?? "")}</p>`);
        break;
      }
      case "list": {
        const style =
          d.style === "ordered" || d.style === "checklist" ? d.style : "unordered";
        const items = normalizeListItems(d.items, style === "checklist");
        if (items.length > 0) {
          parts.push(renderListItemsHtml(items, style));
        }
        break;
      }
      case "checklist": {
        const items = normalizeListItems(d.items, true);
        if (items.length > 0) {
          parts.push(renderListItemsHtml(items, "checklist"));
        }
        break;
      }
      case "quote": {
        const text = String(d.text ?? "");
        const caption = String(d.caption ?? "");
        const citeHtml = caption ? `\n<footer><cite>${caption}</cite></footer>` : "";
        parts.push(`<blockquote><p>${text}</p>${citeHtml}</blockquote>`);
        break;
      }
      case "code": {
        const code = escapeHtml(String(d.code ?? ""));
        parts.push(`<pre><code>${code}</code></pre>`);
        break;
      }
      case "delimiter": {
        parts.push("<hr />");
        break;
      }
      case "table": {
        const content = Array.isArray(d.content) ? (d.content as string[][]) : [];
        const withHeadings = Boolean(d.withHeadings);
        if (content.length > 0) {
          const rowsHtml: string[] = [];
          content.forEach((row, idx) => {
            const cellTag = withHeadings && idx === 0 ? "th" : "td";
            const cells = row.map((cell) => `<${cellTag}>${cell}</${cellTag}>`).join("");
            if (withHeadings && idx === 0) {
              rowsHtml.push(`<thead><tr>${cells}</tr></thead><tbody>`);
            } else {
              rowsHtml.push(`<tr>${cells}</tr>`);
            }
          });
          if (withHeadings) rowsHtml.push("</tbody>");
          parts.push(`<table>\n${rowsHtml.join("\n")}\n</table>`);
        }
        break;
      }
      case "warning": {
        const title = String(d.title ?? "");
        const message = String(d.message ?? "");
        parts.push(
          `<div data-callout="warning" class="rte-callout" style="border-left:4px solid #d97706;background:#fffbeb;padding:12px 16px;border-radius:6px;margin:12px 0;">` +
            (title ? `<div data-callout-title class="rte-callout-title" style="font-weight:600;margin-bottom:4px;">${title}</div>` : "") +
            `<div data-callout-message class="rte-callout-message">${message}</div>` +
            `</div>`,
        );
        break;
      }
      case "image":
      case "simpleImage": {
        const imgData = d as unknown as EditorImageData;
        const url = imgData.file?.url || imgData.url || "";
        const caption = imgData.caption || "";
        if (url) {
          const alt = escapeHtml(stripTagsToPlain(caption));
          const figcaption = caption ? `<figcaption>${caption}</figcaption>` : "";
          parts.push(`<figure><img src="${escapeHtml(url)}" alt="${alt}" style="max-width:100%;height:auto;" />${figcaption}</figure>`);
        }
        break;
      }
      case "raw": {
        parts.push(String(d.html ?? ""));
        break;
      }
      default: {
        if (typeof d.text === "string" && d.text) {
          parts.push(`<p>${d.text}</p>`);
        }
        break;
      }
    }
  }

  const bodyHtml = parts.join("\n");
  if (!options?.fullDocument) {
    return bodyHtml;
  }

  const docTitle = escapeHtml(options.title || "Document");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${docTitle}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif; max-width: 820px; margin: 40px auto; padding: 0 24px; color: #0f172a; line-height: 1.7; }
    h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin-top: 1.5em; margin-bottom: 0.5em; }
    p { margin: 0.75em 0; }
    blockquote { margin: 1em 0; padding: 8px 16px; border-left: 3px solid #cbd5e1; color: #475569; }
    blockquote footer { margin-top: 6px; font-size: 0.9em; color: #64748b; }
    pre { background: #f1f5f9; padding: 14px 16px; border-radius: 8px; overflow-x: auto; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
    code { background: #f1f5f9; padding: 2px 5px; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
    pre code { background: none; padding: 0; }
    table { border-collapse: collapse; width: 100%; margin: 1em 0; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; }
    th { background: #f8fafc; font-weight: 600; }
    hr { border: none; border-top: 1px solid #e2e8f0; margin: 1.8em 0; }
    figure { margin: 1.2em 0; text-align: center; }
    figcaption { font-size: 0.9em; color: #64748b; margin-top: 6px; }
    mark { background: #fef08a; padding: 0 2px; border-radius: 2px; }
  </style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

// ============================================================================
// Editor.js -> Markdown
// ============================================================================

function inlineHtmlToMarkdown(html: string): string {
  if (!html) return "";
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return stripTagsToPlain(html);

  function walk(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent ?? "").replace(/\u00a0/g, " ");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    const inner = Array.from(el.childNodes).map(walk).join("");

    switch (tag) {
      case "B":
      case "STRONG":
        return inner ? `**${inner}**` : "";
      case "I":
      case "EM":
        return inner ? `*${inner}*` : "";
      case "S":
      case "DEL":
        return inner ? `~~${inner}~~` : "";
      case "CODE":
        if (inner.includes("`")) return `\`\` ${inner} \`\``;
        return inner ? `\`${inner}\`` : "";
      case "U":
        return inner ? `<u>${inner}</u>` : "";
      case "MARK":
        return inner ? `<mark>${inner}</mark>` : "";
      case "A": {
        const href = el.getAttribute("href") ?? "";
        return href ? `[${inner || href}](${href})` : inner;
      }
      case "BR":
        return "  \n";
      default:
        return inner;
    }
  }

  return walk(root).trim();
}

function renderListItemsMarkdown(
  items: ListItemNode[],
  style: "ordered" | "unordered" | "checklist",
  depth = 0,
): string {
  const indent = "  ".repeat(depth);
  const lines: string[] = [];

  items.forEach((item, idx) => {
    const text = inlineHtmlToMarkdown(item.content);
    let prefix = "- ";
    if (style === "ordered") {
      prefix = `${idx + 1}. `;
    } else if (style === "checklist") {
      prefix = item.meta?.checked ? "- [x] " : "- [ ] ";
    }
    lines.push(`${indent}${prefix}${text}`);
    if (item.items && item.items.length > 0) {
      lines.push(renderListItemsMarkdown(item.items, style, depth + 1));
    }
  });

  return lines.join("\n");
}

function escapeMdTableCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

export function editorDataToMarkdown(data: OutputData): string {
  const sections: string[] = [];

  for (const block of data.blocks ?? []) {
    const d = (block.data ?? {}) as Record<string, unknown>;
    switch (block.type) {
      case "header": {
        const level = Math.min(6, Math.max(1, Number(d.level) || 2));
        const text = inlineHtmlToMarkdown(String(d.text ?? ""));
        sections.push(`${"#".repeat(level)} ${text}`);
        break;
      }
      case "paragraph": {
        const text = inlineHtmlToMarkdown(String(d.text ?? ""));
        if (text) sections.push(text);
        break;
      }
      case "list": {
        const style =
          d.style === "ordered" || d.style === "checklist" ? d.style : "unordered";
        const items = normalizeListItems(d.items, style === "checklist");
        if (items.length > 0) {
          sections.push(renderListItemsMarkdown(items, style));
        }
        break;
      }
      case "checklist": {
        const items = normalizeListItems(d.items, true);
        if (items.length > 0) {
          sections.push(renderListItemsMarkdown(items, "checklist"));
        }
        break;
      }
      case "quote": {
        const text = inlineHtmlToMarkdown(String(d.text ?? ""));
        const caption = inlineHtmlToMarkdown(String(d.caption ?? ""));
        const quotedLines = text.split("\n").map((l) => `> ${l}`);
        if (caption) {
          quotedLines.push(`>`);
          quotedLines.push(`> — *${caption}*`);
        }
        sections.push(quotedLines.join("\n"));
        break;
      }
      case "code": {
        const code = String(d.code ?? "");
        const fence = code.includes("```") ? "````" : "```";
        sections.push(`${fence}\n${code}\n${fence}`);
        break;
      }
      case "delimiter": {
        sections.push("---");
        break;
      }
      case "table": {
        const content = Array.isArray(d.content) ? (d.content as string[][]) : [];
        if (content.length > 0) {
          const cols = Math.max(...content.map((r) => r.length));
          const toRow = (row: string[]) => {
            const cells: string[] = [];
            for (let i = 0; i < cols; i++) {
              cells.push(escapeMdTableCell(inlineHtmlToMarkdown(row[i] ?? "")));
            }
            return `| ${cells.join(" | ")} |`;
          };
          const headerRow = toRow(content[0]);
          const sepRow = `| ${Array(cols).fill("---").join(" | ")} |`;
          const bodyRows = content.slice(1).map(toRow);
          sections.push([headerRow, sepRow, ...bodyRows].join("\n"));
        }
        break;
      }
      case "warning": {
        const title = inlineHtmlToMarkdown(String(d.title ?? ""));
        const message = inlineHtmlToMarkdown(String(d.message ?? ""));
        const lines: string[] = [];
        if (title) lines.push(`> **${title}**`);
        if (message) {
          for (const line of message.split("\n")) {
            lines.push(`> ${line}`);
          }
        }
        if (lines.length > 0) sections.push(lines.join("\n"));
        break;
      }
      case "image":
      case "simpleImage": {
        const imgData = d as unknown as EditorImageData;
        const url = imgData.file?.url || imgData.url || "";
        const caption = stripTagsToPlain(imgData.caption || "").trim();
        if (url) {
          sections.push(`![${caption}](${url})`);
        }
        break;
      }
      case "raw": {
        const rawHtml = String(d.html ?? "").trim();
        if (rawHtml) sections.push(rawHtml);
        break;
      }
      default: {
        if (typeof d.text === "string" && d.text) {
          sections.push(inlineHtmlToMarkdown(d.text));
        }
        break;
      }
    }
  }

  return sections.join("\n\n");
}

// ============================================================================
// Editor.js -> DOCX
// ============================================================================

interface InlineStyle {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  mark?: boolean;
  href?: string;
}

function decodeDataUrlToBytes(dataUrl: string): { bytes: Uint8Array; type: "png" | "jpg" | "gif" | "bmp" } | null {
  const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const base64 = match[2];
  let type: "png" | "jpg" | "gif" | "bmp" = "png";
  if (rawMime === "jpeg" || rawMime === "jpg") type = "jpg";
  else if (rawMime === "gif") type = "gif";
  else if (rawMime === "bmp") type = "bmp";
  else if (rawMime !== "png") return null;

  try {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return { bytes, type };
  } catch {
    return null;
  }
}

function measureImageDimensions(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined") {
      resolve({ width: 480, height: 300 });
      return;
    }
    const img = new Image();
    img.onload = () => {
      const maxW = 540;
      const w = img.naturalWidth || 480;
      const h = img.naturalHeight || 300;
      if (w > maxW) {
        resolve({ width: maxW, height: Math.round((h * maxW) / w) });
      } else {
        resolve({ width: w, height: h });
      }
    };
    img.onerror = () => resolve({ width: 480, height: 300 });
    img.src = src;
  });
}

export async function editorDataToDocxBlob(data: OutputData, title = "Document"): Promise<Blob> {
  const docx = await import("docx");
  const {
    AlignmentType,
    BorderStyle,
    Document,
    ExternalHyperlink,
    HeadingLevel,
    ImageRun,
    LevelFormat,
    Packer,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    UnderlineType,
    WidthType,
  } = docx;

  type DocxParagraphChild = InstanceType<typeof TextRun> | InstanceType<typeof ExternalHyperlink> | InstanceType<typeof ImageRun>;
  type DocxChild = InstanceType<typeof Paragraph> | InstanceType<typeof Table>;

  function htmlToDocxRuns(html: string): DocxParagraphChild[] {
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${html}</div>`, "text/html");
    const root = doc.body.firstElementChild;
    const runs: DocxParagraphChild[] = [];
    if (!root) return runs;

    function pushText(text: string, style: InlineStyle) {
      if (!text) return;
      const run = new TextRun({
        text: text.replace(/\u00a0/g, " "),
        bold: style.bold,
        italics: style.italics,
        strike: style.strike,
        underline: style.underline ? { type: UnderlineType.SINGLE } : undefined,
        font: style.code ? "Courier New" : undefined,
        shading: style.code
          ? { type: ShadingType.CLEAR, fill: "F1F5F9" }
          : style.mark
            ? { type: ShadingType.CLEAR, fill: "FEF08A" }
            : undefined,
        style: style.href ? "Hyperlink" : undefined,
      });
      if (style.href) {
        runs.push(
          new ExternalHyperlink({
            link: style.href,
            children: [run],
          }),
        );
      } else {
        runs.push(run);
      }
    }

    function walk(node: Node, style: InlineStyle) {
      if (node.nodeType === Node.TEXT_NODE) {
        pushText(node.textContent ?? "", style);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as HTMLElement;
      const tag = el.tagName.toUpperCase();
      if (tag === "BR") {
        runs.push(new TextRun({ break: 1 }));
        return;
      }
      const next: InlineStyle = { ...style };
      if (tag === "B" || tag === "STRONG") next.bold = true;
      if (tag === "I" || tag === "EM") next.italics = true;
      if (tag === "U") next.underline = true;
      if (tag === "S" || tag === "DEL") next.strike = true;
      if (tag === "CODE") next.code = true;
      if (tag === "MARK") next.mark = true;
      if (tag === "A") {
        const href = el.getAttribute("href") ?? "";
        if (isSafeHref(href)) next.href = href;
      }
      for (const child of Array.from(el.childNodes)) {
        walk(child, next);
      }
    }

    walk(root, {});
    return runs.length > 0 ? runs : [new TextRun("")];
  }

  const headingMap: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
    1: HeadingLevel.HEADING_1,
    2: HeadingLevel.HEADING_2,
    3: HeadingLevel.HEADING_3,
    4: HeadingLevel.HEADING_4,
    5: HeadingLevel.HEADING_5,
    6: HeadingLevel.HEADING_6,
  };

  const children: DocxChild[] = [];

  function pushListItems(
    items: ListItemNode[],
    style: "ordered" | "unordered" | "checklist",
    level = 0,
  ) {
    const clampedLevel = Math.min(level, 4);
    for (const item of items) {
      if (style === "checklist") {
        const prefix = item.meta?.checked ? "☑ " : "☐ ";
        children.push(
          new Paragraph({
            indent: { left: 360 * (clampedLevel + 1) },
            spacing: { after: 80 },
            children: [new TextRun({ text: prefix }), ...htmlToDocxRuns(item.content)],
          }),
        );
      } else if (style === "ordered") {
        children.push(
          new Paragraph({
            numbering: { reference: "rte-ordered", level: clampedLevel },
            spacing: { after: 80 },
            children: htmlToDocxRuns(item.content),
          }),
        );
      } else {
        children.push(
          new Paragraph({
            bullet: { level: clampedLevel },
            spacing: { after: 80 },
            children: htmlToDocxRuns(item.content),
          }),
        );
      }
      if (item.items && item.items.length > 0) {
        pushListItems(item.items, style, level + 1);
      }
    }
  }

  for (const block of data.blocks ?? []) {
    const d = (block.data ?? {}) as Record<string, unknown>;
    switch (block.type) {
      case "header": {
        const lvl = Math.min(6, Math.max(1, Number(d.level) || 2));
        children.push(
          new Paragraph({
            heading: headingMap[lvl],
            spacing: { before: 240, after: 120 },
            children: htmlToDocxRuns(String(d.text ?? "")),
          }),
        );
        break;
      }
      case "paragraph": {
        children.push(
          new Paragraph({
            spacing: { after: 140 },
            children: htmlToDocxRuns(String(d.text ?? "")),
          }),
        );
        break;
      }
      case "list": {
        const style =
          d.style === "ordered" || d.style === "checklist" ? d.style : "unordered";
        const items = normalizeListItems(d.items, style === "checklist");
        pushListItems(items, style, 0);
        break;
      }
      case "checklist": {
        const items = normalizeListItems(d.items, true);
        pushListItems(items, "checklist", 0);
        break;
      }
      case "quote": {
        const text = String(d.text ?? "");
        const caption = String(d.caption ?? "");
        children.push(
          new Paragraph({
            indent: { left: 480 },
            border: {
              left: { color: "94A3B8", space: 12, style: BorderStyle.SINGLE, size: 18 },
            },
            spacing: { before: 120, after: caption ? 40 : 140 },
            children: htmlToDocxRuns(text),
          }),
        );
        if (caption) {
          children.push(
            new Paragraph({
              indent: { left: 480 },
              spacing: { after: 140 },
              children: [new TextRun({ text: `— ${stripTagsToPlain(caption)}`, italics: true, color: "64748B" })],
            }),
          );
        }
        break;
      }
      case "code": {
        const lines = String(d.code ?? "").split(/\r?\n/);
        lines.forEach((line, idx) => {
          children.push(
            new Paragraph({
              shading: { type: ShadingType.CLEAR, fill: "F1F5F9" },
              indent: { left: 240, right: 240 },
              spacing: {
                before: idx === 0 ? 120 : 0,
                after: idx === lines.length - 1 ? 140 : 20,
              },
              children: [
                new TextRun({
                  text: line || " ",
                  font: "Courier New",
                  size: 20,
                }),
              ],
            }),
          );
        });
        break;
      }
      case "delimiter": {
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            border: {
              bottom: { color: "CBD5E1", space: 1, style: BorderStyle.SINGLE, size: 6 },
            },
            spacing: { before: 180, after: 180 },
            children: [new TextRun("")],
          }),
        );
        break;
      }
      case "table": {
        const content = Array.isArray(d.content) ? (d.content as string[][]) : [];
        const withHeadings = Boolean(d.withHeadings);
        if (content.length > 0) {
          const tableRows = content.map(
            (row, rowIdx) =>
              new TableRow({
                tableHeader: withHeadings && rowIdx === 0,
                children: row.map(
                  (cell) =>
                    new TableCell({
                      shading:
                        withHeadings && rowIdx === 0
                          ? { type: ShadingType.CLEAR, fill: "F1F5F9" }
                          : undefined,
                      children: [
                        new Paragraph({
                          children: htmlToDocxRuns(cell),
                        }),
                      ],
                    }),
                ),
              }),
          );
          children.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: tableRows,
            }),
          );
          children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
        }
        break;
      }
      case "warning": {
        const wTitle = String(d.title ?? "");
        const wMsg = String(d.message ?? "");
        if (wTitle) {
          children.push(
            new Paragraph({
              shading: { type: ShadingType.CLEAR, fill: "FFFBEB" },
              border: {
                left: { color: "D97706", space: 12, style: BorderStyle.SINGLE, size: 24 },
              },
              indent: { left: 240 },
              spacing: { before: 120, after: 40 },
              children: [new TextRun({ text: stripTagsToPlain(wTitle), bold: true })],
            }),
          );
        }
        children.push(
          new Paragraph({
            shading: { type: ShadingType.CLEAR, fill: "FFFBEB" },
            border: {
              left: { color: "D97706", space: 12, style: BorderStyle.SINGLE, size: 24 },
            },
            indent: { left: 240 },
            spacing: { before: wTitle ? 0 : 120, after: 140 },
            children: htmlToDocxRuns(wMsg),
          }),
        );
        break;
      }
      case "image":
      case "simpleImage": {
        const imgData = d as unknown as EditorImageData;
        const url = imgData.file?.url || imgData.url || "";
        const caption = stripTagsToPlain(imgData.caption || "").trim();
        if (url) {
          const decoded = decodeDataUrlToBytes(url);
          if (decoded) {
            const dims = await measureImageDimensions(url);
            children.push(
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 120, after: caption ? 40 : 140 },
                children: [
                  new ImageRun({
                    data: decoded.bytes,
                    type: decoded.type,
                    transformation: { width: dims.width, height: dims.height },
                  }),
                ],
              }),
            );
          } else {
            children.push(
              new Paragraph({
                spacing: { before: 120, after: caption ? 40 : 140 },
                children: [
                  new ExternalHyperlink({
                    link: url,
                    children: [new TextRun({ text: caption || url, style: "Hyperlink" })],
                  }),
                ],
              }),
            );
          }
          if (caption) {
            children.push(
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 140 },
                children: [new TextRun({ text: caption, italics: true, color: "64748B", size: 18 })],
              }),
            );
          }
        }
        break;
      }
      case "raw": {
        const rawText = String(d.html ?? "");
        if (rawText) {
          children.push(
            new Paragraph({
              spacing: { after: 120 },
              children: [new TextRun({ text: rawText, font: "Courier New", size: 20 })],
            }),
          );
        }
        break;
      }
      default: {
        if (typeof d.text === "string" && d.text) {
          children.push(
            new Paragraph({
              spacing: { after: 140 },
              children: htmlToDocxRuns(d.text),
            }),
          );
        }
        break;
      }
    }
  }

  if (children.length === 0) {
    children.push(new Paragraph({ children: [new TextRun("")] }));
  }

  const document = new Document({
    title,
    numbering: {
      config: [
        {
          reference: "rte-ordered",
          levels: [0, 1, 2, 3, 4].map((level) => ({
            level,
            format: LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: {
              paragraph: {
                indent: { left: 720 * (level + 1), hanging: 360 },
              },
            },
          })),
        },
      ],
    },
    sections: [
      {
        children,
      },
    ],
  });

  return Packer.toBlob(document);
}

// ============================================================================
// Plain Text & Stats
// ============================================================================

function flattenListText(items: ListItemNode[], acc: string[]) {
  for (const item of items) {
    const plain = stripTagsToPlain(item.content).trim();
    if (plain) acc.push(plain);
    if (item.items && item.items.length > 0) {
      flattenListText(item.items, acc);
    }
  }
}

export function extractPlainText(data: OutputData): string {
  const parts: string[] = [];
  for (const block of data.blocks ?? []) {
    const d = (block.data ?? {}) as Record<string, unknown>;
    switch (block.type) {
      case "header":
      case "paragraph": {
        const t = stripTagsToPlain(String(d.text ?? "")).trim();
        if (t) parts.push(t);
        break;
      }
      case "list":
      case "checklist": {
        flattenListText(normalizeListItems(d.items, block.type === "checklist"), parts);
        break;
      }
      case "quote": {
        const t = stripTagsToPlain(String(d.text ?? "")).trim();
        const c = stripTagsToPlain(String(d.caption ?? "")).trim();
        if (t) parts.push(t);
        if (c) parts.push(c);
        break;
      }
      case "code": {
        const c = String(d.code ?? "").trim();
        if (c) parts.push(c);
        break;
      }
      case "table": {
        const content = Array.isArray(d.content) ? (d.content as string[][]) : [];
        for (const row of content) {
          const line = row.map((cell) => stripTagsToPlain(cell).trim()).filter(Boolean).join(" | ");
          if (line) parts.push(line);
        }
        break;
      }
      case "warning": {
        const t = stripTagsToPlain(String(d.title ?? "")).trim();
        const m = stripTagsToPlain(String(d.message ?? "")).trim();
        if (t) parts.push(t);
        if (m) parts.push(m);
        break;
      }
      case "image":
      case "simpleImage": {
        const c = stripTagsToPlain(String(d.caption ?? "")).trim();
        if (c) parts.push(c);
        break;
      }
      case "raw": {
        const r = stripTagsToPlain(String(d.html ?? "")).trim();
        if (r) parts.push(r);
        break;
      }
    }
  }
  return parts.join("\n");
}

export function computeEditorStats(data: OutputData): {
  blocks: number;
  words: number;
  chars: number;
  bytes: number;
} {
  const blocks = data.blocks?.length ?? 0;
  const plain = extractPlainText(data);
  const chars = plain.length;
  // Count CJK characters individually + whitespace-separated Latin words
  const cjkCount = (plain.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  const nonCjk = plain.replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ").trim();
  const latinWords = nonCjk ? nonCjk.split(/\s+/).length : 0;
  const words = cjkCount + latinWords;
  const bytes = new TextEncoder().encode(JSON.stringify(data)).byteLength;
  return { blocks, words, chars, bytes };
}

export function createSampleEditorData(locale: string): OutputData {
  if (locale === "zh-CN") {
    return {
      time: Date.now(),
      version: "2.31.0",
      blocks: [
        {
          type: "header",
          data: { text: "欢迎使用富文本编辑器", level: 1 },
        },
        {
          type: "paragraph",
          data: {
            text: "这是一个类似 Notion 的可视化块级富文本编辑器，基于 <b>Editor.js</b> 构建。点击左侧的 <b>+</b> 按钮或按下 <code class=\"inline-code\">Tab</code> 键即可插入新的内容块，选中文字可快速设置<b>加粗</b>、<i>斜体</i>、<u class=\"cdx-underline\">下划线</u>、<mark class=\"cdx-marker\">高亮</mark>与链接。",
          },
        },
        {
          type: "warning",
          data: {
            title: "本地自动保存",
            message: "所有新建或导入的文档都会自动保存在浏览器本地存储中，并出现在右上角的「历史记录」里，支持随时切换与恢复。",
          },
        },
        {
          type: "header",
          data: { text: "支持的导入与导出格式", level: 2 },
        },
        {
          type: "list",
          data: {
            style: "checklist",
            meta: {},
            items: [
              { content: "<b>Markdown (.md)</b> — 支持标题、列表、任务清单、表格与代码块", meta: { checked: true }, items: [] },
              { content: "<b>HTML (.html)</b> — 支持语义化网页导入与独立样式文档导出", meta: { checked: true }, items: [] },
              { content: "<b>Word (.docx)</b> — 原生解析与生成 Word 文档", meta: { checked: true }, items: [] },
              { content: "<b>Editor.js JSON (.json)</b> — 无损导入与导出原始块级数据", meta: { checked: true }, items: [] },
            ],
          },
        },
        {
          type: "quote",
          data: {
            text: "简洁的块级结构，让内容创作与多格式流转同样轻松。",
            caption: "PWAUtil 富文本编辑器",
            alignment: "left",
          },
        },
        {
          type: "table",
          data: {
            withHeadings: true,
            content: [
              ["功能", "说明", "状态"],
              ["块级编辑", "标题、列表、待办、引用、表格、代码、提示框、图片", "已支持"],
              ["自动保存", "所有编辑操作自动保存到 IndexedDB 与历史记录", "已支持"],
              ["多格式互转", "导入 / 复制 / 导出 Markdown、HTML、DOCX、JSON", "已支持"],
            ],
          },
        },
        {
          type: "code",
          data: {
            code: "// 所有文档均保存在本地浏览器中\nconst status = \"Offline-first & Auto-saved\";\nconsole.log(status);",
          },
        },
      ],
    };
  }

  return {
    time: Date.now(),
    version: "2.31.0",
    blocks: [
      {
        type: "header",
        data: { text: "Welcome to Rich Text Editor", level: 1 },
      },
      {
        type: "paragraph",
        data: {
          text: "A Notion-like visual block editor powered by <b>Editor.js</b>. Click the <b>+</b> button on the left or press <code class=\"inline-code\">Tab</code> to add blocks. Select text for <b>bold</b>, <i>italic</i>, <u class=\"cdx-underline\">underline</u>, <mark class=\"cdx-marker\">highlight</mark>, inline code, and links.",
        },
      },
      {
        type: "warning",
        data: {
          title: "Local Auto-Save",
          message: "Every new or imported document is automatically saved to browser local storage and listed in the tool History drawer for instant switching.",
        },
      },
      {
        type: "header",
        data: { text: "Import & Export Formats", level: 2 },
      },
      {
        type: "list",
        data: {
          style: "checklist",
          meta: {},
          items: [
            { content: "<b>Markdown (.md)</b> — Headings, lists, checklists, tables, and code blocks", meta: { checked: true }, items: [] },
            { content: "<b>HTML (.html)</b> — Semantic HTML import and styled standalone export", meta: { checked: true }, items: [] },
            { content: "<b>Word (.docx)</b> — Native Word document import and export", meta: { checked: true }, items: [] },
            { content: "<b>Editor.js JSON (.json)</b> — Lossless raw block data import and export", meta: { checked: true }, items: [] },
          ],
        },
      },
      {
        type: "quote",
        data: {
          text: "Clean block-structured editing makes writing and format conversion effortless.",
          caption: "PWAUtil Rich Text Editor",
          alignment: "left",
        },
      },
      {
        type: "table",
        data: {
          withHeadings: true,
          content: [
            ["Feature", "Description", "Status"],
            ["Block Editing", "Headings, lists, checklists, quotes, tables, code, callouts, images", "Ready"],
            ["Auto-Save", "Automatically persisted to IndexedDB & History", "Ready"],
            ["Multi-Format", "Import / Copy / Export Markdown, HTML, DOCX, JSON", "Ready"],
          ],
        },
      },
      {
        type: "code",
        data: {
          code: "// Everything stays local in your browser\nconst status = \"Offline-first & Auto-saved\";\nconsole.log(status);",
        },
      },
    ],
  };
}
