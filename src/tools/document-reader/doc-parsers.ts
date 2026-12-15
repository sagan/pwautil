import MarkdownIt from "markdown-it";
import { decodeBytes, detectEncoding } from "../text-editor/encoding";
import type { DocumentFormat, TocItem } from "./types";

export interface ParsedReflowDocument {
  html: string;
  toc: TocItem[];
  title: string;
  encoding?: string;
}

export function detectFormat(fileName: string): DocumentFormat | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".epub")) return "epub";
  if (lower.endsWith(".pdf")) return "pdf";
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".txt")) return "txt";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "md";
  return null;
}

export function stripExtension(fileName: string): string {
  return fileName.replace(/\.(epub|pdf|docx|txt|md|markdown)$/i, "").trim() || fileName;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const CHAPTER_PATTERNS: RegExp[] = [
  /^第[零一二三四五六七八九十百千万两0-9]{1,8}[章节回卷部篇集幕话折]\b.*$/i,
  /^卷[零一二三四五六七八九十百千万0-9]{1,6}(?:\s+.*)?$/i,
  /^(?:楔子|序章|序言|前言|引言|导言|引子|后记|尾声|番外|附录)(?:\s+.*|[:：].*)?$/,
  /^(?:chapter|part|section|book|act|volume)\s+[0-9ivxlcdm]+(?:[\s.:：\-—].*)?$/i,
  /^(?:prologue|epilogue|preface|introduction|appendix)(?:[\s.:：\-—].*)?$/i,
];

function isChapterHeading(line: string): boolean {
  if (line.length === 0 || line.length > 68) return false;
  return CHAPTER_PATTERNS.some((re) => re.test(line));
}

export function parseTxtDocument(
  buffer: ArrayBuffer,
  fileName: string,
): ParsedReflowDocument {
  const bytes = new Uint8Array(buffer);
  const detected = detectEncoding(bytes);
  const rawText = decodeBytes(bytes, detected.encoding);
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");

  const toc: TocItem[] = [];
  const parts: string[] = [];
  let chapterIdx = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (isChapterHeading(trimmed)) {
      const anchorId = `ch-${chapterIdx++}`;
      toc.push({
        id: anchorId,
        label: trimmed,
        anchorId,
        level: 0,
      });
      parts.push(`<h2 id="${anchorId}" class="reader-chapter-heading">${escapeHtml(trimmed)}</h2>`);
    } else {
      parts.push(`<p>${escapeHtml(trimmed)}</p>`);
    }
  }

  const html = parts.length > 0 ? parts.join("\n") : `<p></p>`;
  return {
    html,
    toc,
    title: stripExtension(fileName),
    encoding: detected.encoding,
  };
}

function sanitizeAndIndexHtml(rawHtml: string, fallbackTitle: string): {
  html: string;
  toc: TocItem[];
  title: string;
} {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, "text/html");

  // Strip dangerous elements
  for (const selector of ["script", "iframe", "object", "embed", "style", "link", "meta"]) {
    doc.body.querySelectorAll(selector).forEach((el) => el.remove());
  }

  // Strip inline event handlers and javascript: URLs
  doc.body.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
      } else if (
        (name === "href" || name === "src") &&
        attr.value.trim().toLowerCase().startsWith("javascript:")
      ) {
        el.removeAttribute(attr.name);
      }
    }
    if (el.tagName === "A") {
      const href = el.getAttribute("href") || "";
      if (href.startsWith("http://") || href.startsWith("https://")) {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
    }
  });

  const toc: TocItem[] = [];
  let headingIdx = 0;
  let detectedTitle = fallbackTitle;

  doc.body.querySelectorAll("h1, h2, h3, h4").forEach((el) => {
    const text = el.textContent?.replace(/\s+/g, " ").trim() ?? "";
    if (!text) return;
    const anchorId = `hd-${headingIdx++}`;
    el.id = anchorId;
    const tagLevel = Number(el.tagName.slice(1)) - 1;
    if (headingIdx === 1 && tagLevel === 0 && text.length <= 120) {
      detectedTitle = text;
    }
    toc.push({
      id: anchorId,
      label: text,
      anchorId,
      level: Math.max(0, Math.min(3, tagLevel)),
    });
  });

  return {
    html: doc.body.innerHTML,
    toc,
    title: detectedTitle,
  };
}

export async function parseDocxDocument(
  buffer: ArrayBuffer,
  fileName: string,
): Promise<ParsedReflowDocument> {
  const mammothMod = await import("mammoth/mammoth.browser");
  const mammoth = mammothMod.default ?? mammothMod;
  const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
  const cleaned = sanitizeAndIndexHtml(result.value, stripExtension(fileName));
  return {
    html: cleaned.html,
    toc: cleaned.toc,
    title: cleaned.title,
  };
}

export function parseMarkdownDocument(
  buffer: ArrayBuffer,
  fileName: string,
): ParsedReflowDocument {
  const bytes = new Uint8Array(buffer);
  const detected = detectEncoding(bytes);
  const rawText = decodeBytes(bytes, detected.encoding);
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: true,
  });
  const rendered = md.render(rawText);
  const cleaned = sanitizeAndIndexHtml(rendered, stripExtension(fileName));
  return {
    html: cleaned.html,
    toc: cleaned.toc,
    title: cleaned.title,
    encoding: detected.encoding,
  };
}
