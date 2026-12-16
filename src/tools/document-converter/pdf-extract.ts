import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { TextItem } from "pdfjs-dist/types/src/display/api";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfExtractResult {
  markdown: string;
  pageCount: number;
  title?: string;
  author?: string;
}

interface TextLine {
  y: number;
  fontSize: number;
  text: string;
}

function escapeYaml(val: string): string {
  return `"${val.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
}

/**
 * Extract structured text from a PDF ArrayBuffer into Pandoc-compatible Markdown
 * using pdfjs-dist so that PDF files can be converted to DOCX, EPUB, HTML, Markdown,
 * LaTeX, TXT, etc. via Pandoc WASM.
 */
export async function extractPdfToMarkdown(
  buffer: ArrayBuffer,
  options?: { includePageBreaks?: boolean; onPageProgress?: (page: number, total: number) => void },
): Promise<PdfExtractResult> {
  const dataCopy = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({ data: dataCopy });
  const pdfDoc = await loadingTask.promise;

  try {
    let title: string | undefined;
    let author: string | undefined;
    try {
      const meta = await pdfDoc.getMetadata();
      const info = meta?.info as Record<string, unknown> | undefined;
      if (info && typeof info.Title === "string" && info.Title.trim()) {
        title = info.Title.trim();
      }
      if (info && typeof info.Author === "string" && info.Author.trim()) {
        author = info.Author.trim();
      }
    } catch {
      // Ignore metadata extraction failures
    }

    const totalPages = pdfDoc.numPages;
    const allFontSizes: number[] = [];
    const pageLinesList: TextLine[][] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      options?.onPageProgress?.(pageNum, totalPages);
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const rawItems = textContent.items.filter(
        (it): it is TextItem => "str" in it && typeof it.str === "string",
      );

      // Group items into visual lines by baseline Y coordinate
      const lines: TextLine[] = [];
      for (const item of rawItems) {
        const text = item.str;
        if (!text) continue;
        const y = item.transform[5] ?? 0;
        const fontSize = Math.abs(item.transform[0] || item.height || 12);
        if (text.trim().length > 0 && fontSize > 0) {
          allFontSizes.push(Math.round(fontSize * 2) / 2);
        }

        const last = lines[lines.length - 1];
        const tolerance = Math.max(2.5, fontSize * 0.4);
        if (last && Math.abs(last.y - y) <= tolerance) {
          // Join adjacent tokens on the same line
          const needsSpace =
            last.text.length > 0 &&
            !/[\s\-/(\[{]$/.test(last.text) &&
            !/^[\s.,;:!?)}\]]/.test(text) &&
            !/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]$/.test(last.text) &&
            !/^[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(text);
          last.text += (needsSpace ? " " : "") + text;
          last.fontSize = Math.max(last.fontSize, fontSize);
        } else {
          lines.push({ y, fontSize, text });
        }
      }

      pageLinesList.push(lines.filter((l) => l.text.trim().length > 0));
    }

    // Estimate body font size using mode (most frequent rounded font size)
    let bodyFontSize = 12;
    if (allFontSizes.length > 0) {
      const counts = new Map<number, number>();
      for (const s of allFontSizes) {
        counts.set(s, (counts.get(s) ?? 0) + 1);
      }
      let bestSize = 12;
      let bestCount = 0;
      for (const [size, count] of counts.entries()) {
        if (count > bestCount) {
          bestCount = count;
          bestSize = size;
        }
      }
      bodyFontSize = bestSize;
    }

    const mdPages: string[] = [];
    for (let p = 0; p < pageLinesList.length; p++) {
      const lines = pageLinesList[p];
      if (lines.length === 0) continue;

      const blocks: string[] = [];
      let currentParagraph: string[] = [];

      const flushParagraph = () => {
        if (currentParagraph.length > 0) {
          blocks.push(currentParagraph.join(" ").replace(/\s+/g, " ").trim());
          currentParagraph = [];
        }
      };

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.text.trim();
        if (!trimmed) continue;

        const prev = i > 0 ? lines[i - 1] : null;
        const yGap = prev ? Math.abs(prev.y - line.y) : 0;
        const isLargeGap = prev !== null && yGap > Math.max(bodyFontSize * 1.85, line.fontSize * 1.75);

        // Heuristic heading detection for short lines significantly larger than body font
        const ratio = bodyFontSize > 0 ? line.fontSize / bodyFontSize : 1;
        const isHeadingCandidate = trimmed.length <= 120 && ratio >= 1.25;

        if (isHeadingCandidate) {
          flushParagraph();
          const level = ratio >= 1.65 ? "#" : ratio >= 1.4 ? "##" : "###";
          blocks.push(`${level} ${trimmed}`);
          continue;
        }

        // Bullet / list item detection
        if (/^[•·▪▫◦\-*]\s+/.test(trimmed)) {
          flushParagraph();
          blocks.push(`- ${trimmed.replace(/^[•·▪▫◦\-*]\s+/, "")}`);
          continue;
        }

        if (isLargeGap) {
          flushParagraph();
        }

        currentParagraph.push(trimmed);
      }
      flushParagraph();

      mdPages.push(blocks.join("\n\n"));
    }

    const parts: string[] = [];
    if (title || author) {
      const fm: string[] = ["---"];
      if (title) fm.push(`title: ${escapeYaml(title)}`);
      if (author) fm.push(`author: ${escapeYaml(author)}`);
      fm.push("---");
      parts.push(fm.join("\n"));
    }

    const separator = options?.includePageBreaks ? "\n\n---\n\n" : "\n\n";
    parts.push(mdPages.join(separator));

    return {
      markdown: parts.filter(Boolean).join("\n\n").trim(),
      pageCount: totalPages,
      title,
      author,
    };
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore cleanup errors
    }
  }
}
