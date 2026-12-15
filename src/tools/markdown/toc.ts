import { Slugger } from "./markdown-engine";

export const TOC_START_MARKER = "<!-- TOC -->";
export const TOC_END_MARKER = "<!-- /TOC -->";

export interface TocHeading {
  level: number;
  text: string;
  slug: string;
  line: number;
}

export interface TocRange {
  startOffset: number;
  endOffset: number;
  hasMarkers: boolean;
}

const OMIT_IN_TOC_RE = /<!--\s*omit\s+(?:in|from)\s+toc\s*-->/i;
const TOC_START_RE = /^\s*<!--\s*toc(?:\b[^>]*)?-->\s*$/i;
const TOC_END_RE = /^\s*<!--\s*(?:\/toc|tocstop)\s*-->\s*$/i;
const TOC_LINK_LINE_RE = /^\s*[-*+]\s+\[.+?\]\(#[^)\s]+\)\s*$/;

/**
 * Strip basic inline Markdown syntax from heading text for cleaner TOC labels
 * while keeping the display text readable.
 */
function cleanHeadingLabel(raw: string): string {
  return raw
    .replace(/\s+#+\s*$/, "") // trailing ATX hashes
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1") // images -> alt text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links -> link text
    .replace(/`([^`]+)`/g, "$1") // inline code
    .replace(/(\*\*|__)(.*?)\1/g, "$2") // bold
    .replace(/(\*|_)(.*?)\1/g, "$2") // italic
    .replace(/~~(.*?)~~/g, "$1") // strikethrough
    .replace(/<[^>]+>/g, "") // inline HTML tags
    .trim();
}

function splitLinesWithOffsets(markdown: string): { text: string; start: number; end: number }[] {
  const result: { text: string; start: number; end: number }[] = [];
  let pos = 0;
  while (pos <= markdown.length) {
    const nl = markdown.indexOf("\n", pos);
    if (nl === -1) {
      result.push({ text: markdown.slice(pos).replace(/\r$/, ""), start: pos, end: markdown.length });
      break;
    }
    const rawLine = markdown.slice(pos, nl);
    const hasCr = rawLine.endsWith("\r");
    result.push({
      text: hasCr ? rawLine.slice(0, -1) : rawLine,
      start: pos,
      end: hasCr ? nl - 1 : nl,
    });
    pos = nl + 1;
  }
  return result;
}

/**
 * Extract headings from Markdown source, ignoring headings inside fenced code blocks
 * and headings annotated with `<!-- omit in toc -->`.
 */
export function extractHeadings(markdown: string): TocHeading[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const headings: TocHeading[] = [];
  const slugger = new Slugger();

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Detect fenced code blocks (``` or ~~~)
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        /^\s*$/.test(line.slice(fenceMatch[0].length))
      ) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }

    if (inFence) continue;

    // ATX headings: # Heading ... ###### Heading
    const atx = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*$/);
    if (atx) {
      const level = atx[1].length;
      const omitted = OMIT_IN_TOC_RE.test(atx[2]);
      const text = cleanHeadingLabel(atx[2]);
      if (text) {
        const slug = slugger.slug(text);
        if (!omitted) {
          headings.push({ level, text, slug, line: i });
        }
      }
      continue;
    }

    // Setext headings (underlined with === or ---)
    if (i > 0 && /^\s{0,3}(=+|-+)\s*$/.test(line)) {
      const prev = lines[i - 1].trim();
      if (prev && !prev.startsWith("#") && !prev.startsWith(">") && !/^[-*+]\s/.test(prev) && !/^\|/.test(prev)) {
        const level = line.trim().startsWith("=") ? 1 : 2;
        const omitted = OMIT_IN_TOC_RE.test(prev);
        const text = cleanHeadingLabel(prev);
        if (text) {
          const slug = slugger.slug(text);
          if (!omitted) {
            headings.push({ level, text, slug, line: i - 1 });
          }
        }
      }
    }
  }

  return headings;
}

/**
 * Generate a Markdown Table of Contents list from the document's headings.
 */
export function generateMarkdownToc(
  markdown: string,
  options?: { minLevel?: number; maxLevel?: number },
): { toc: string; count: number } {
  const minLevel = options?.minLevel ?? 1;
  const maxLevel = options?.maxLevel ?? 6;
  const headings = extractHeadings(markdown).filter((h) => h.level >= minLevel && h.level <= maxLevel);

  if (headings.length === 0) {
    return { toc: "", count: 0 };
  }

  const baseLevel = Math.min(...headings.map((h) => h.level));
  const lines = headings.map((h) => {
    const indent = "  ".repeat(Math.max(0, h.level - baseLevel));
    const safeLabel = h.text.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
    return `${indent}- [${safeLabel}](#${h.slug})`;
  });

  return {
    toc: lines.join("\n"),
    count: headings.length,
  };
}

/**
 * Build a complete TOC block, optionally wrapped in `<!-- TOC --> ... <!-- /TOC -->` markers
 * so it can be reliably detected and auto-updated on edits (like VS Code Markdown All in One).
 */
export function buildTocBlock(
  markdown: string,
  options?: { withMarkers?: boolean; minLevel?: number; maxLevel?: number },
): { block: string; count: number } {
  const withMarkers = options?.withMarkers ?? true;
  const { toc, count } = generateMarkdownToc(markdown, options);
  if (!withMarkers) {
    return { block: toc, count };
  }
  const block = toc ? `${TOC_START_MARKER}\n\n${toc}\n\n${TOC_END_MARKER}` : `${TOC_START_MARKER}\n\n${TOC_END_MARKER}`;
  return { block, count };
}

/**
 * Locate an existing TOC section in the Markdown document.
 * 1. First looks for explicit `<!-- TOC --> ... <!-- /TOC -->` (or `<!-- tocstop -->`) markers outside code fences.
 * 2. Falls back to detecting an unmarked TOC list (2+ contiguous bullet items linking solely to `#anchors`).
 */
export function findExistingToc(markdown: string): TocRange | null {
  const lines = splitLinesWithOffsets(markdown);

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  let markerStartLine = -1;
  let fallbackStartLine = -1;
  let fallbackEndLine = -1;

  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].text;

    const fenceMatch = text.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        /^\s*$/.test(text.slice(fenceMatch[0].length))
      ) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }

    if (inFence) continue;

    if (markerStartLine === -1 && TOC_START_RE.test(text)) {
      markerStartLine = i;
      continue;
    }

    if (markerStartLine !== -1 && TOC_END_RE.test(text)) {
      return {
        startOffset: lines[markerStartLine].start,
        endOffset: lines[i].end,
        hasMarkers: true,
      };
    }

    // Track first unmarked TOC list candidate (2+ contiguous `#anchor` bullet items)
    if (fallbackStartLine === -1 && TOC_LINK_LINE_RE.test(text)) {
      let j = i;
      while (j + 1 < lines.length && TOC_LINK_LINE_RE.test(lines[j + 1].text)) {
        j++;
      }
      if (j - i + 1 >= 2) {
        fallbackStartLine = i;
        fallbackEndLine = j;
      }
    }
  }

  if (fallbackStartLine !== -1 && fallbackEndLine !== -1) {
    return {
      startOffset: lines[fallbackStartLine].start,
      endOffset: lines[fallbackEndLine].end,
      hasMarkers: false,
    };
  }

  return null;
}

/**
 * Update an existing TOC section in-place if present, preserving and adjusting cursor offset.
 */
export function updateExistingToc(
  markdown: string,
  cursorOffset = 0,
): {
  updated: string;
  cursorOffset: number;
  changed: boolean;
  found: boolean;
  count: number;
} {
  const existing = findExistingToc(markdown);
  if (!existing) {
    return { updated: markdown, cursorOffset, changed: false, found: false, count: 0 };
  }

  const { block, count } = buildTocBlock(markdown, { withMarkers: existing.hasMarkers });
  // For unmarked TOCs, don't erase the list if all headings were temporarily cleared
  if (!existing.hasMarkers && count === 0) {
    return { updated: markdown, cursorOffset, changed: false, found: true, count: 0 };
  }

  const currentBlock = markdown.slice(existing.startOffset, existing.endOffset);
  if (currentBlock === block) {
    return { updated: markdown, cursorOffset, changed: false, found: true, count };
  }

  const updated = markdown.slice(0, existing.startOffset) + block + markdown.slice(existing.endOffset);
  const delta = block.length - (existing.endOffset - existing.startOffset);

  let nextCursor = cursorOffset;
  if (cursorOffset >= existing.endOffset) {
    nextCursor = cursorOffset + delta;
  } else if (cursorOffset > existing.startOffset) {
    nextCursor = existing.startOffset + block.length;
  }
  nextCursor = Math.max(0, Math.min(nextCursor, updated.length));

  return {
    updated,
    cursorOffset: nextCursor,
    changed: true,
    found: true,
    count,
  };
}
