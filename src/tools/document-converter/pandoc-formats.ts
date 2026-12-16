export type FormatGroup = "common" | "markup" | "ebook" | "academic" | "slides" | "data" | "other";

export interface DocumentFormatSpec {
  /** Internal format identifier (matches pandoc format id, or "pdf" for PDF bridge) */
  id: string;
  /** Human-readable name */
  label: string;
  /** Short badge label */
  shortLabel: string;
  /** Grouping for UI dropdown */
  group: FormatGroup;
  /** File extensions without leading dot */
  extensions: string[];
  /** Default output extension without leading dot */
  defaultExt: string;
  /** Output MIME type */
  mime: string;
  /** Whether input/output is binary (requires output-file in pandoc) */
  binary: boolean;
  /** Whether supported as input */
  canInput: boolean;
  /** Whether supported as output */
  canOutput: boolean;
  /** Whether standalone flag is recommended/required by default */
  defaultStandalone?: boolean;
  /** Whether this format uses the browser PDF bridge (pdf.js for input, HTML print-to-PDF for output) */
  isPdfBridge?: boolean;
  /** Whether output can be rendered in HTML preview iframe */
  htmlPreviewable?: boolean;
}

export const DOCUMENT_FORMATS: DocumentFormatSpec[] = [
  // Common Office & Document Formats
  {
    id: "docx",
    label: "Word Document (.docx)",
    shortLabel: "DOCX",
    group: "common",
    extensions: ["docx"],
    defaultExt: "docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    binary: true,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "pdf",
    label: "PDF Document (.pdf)",
    shortLabel: "PDF",
    group: "common",
    extensions: ["pdf"],
    defaultExt: "pdf",
    mime: "application/pdf",
    binary: true,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
    isPdfBridge: true,
    htmlPreviewable: true,
  },
  {
    id: "epub",
    label: "EPUB eBook (.epub)",
    shortLabel: "EPUB",
    group: "ebook",
    extensions: ["epub"],
    defaultExt: "epub",
    mime: "application/epub+zip",
    binary: true,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "odt",
    label: "OpenDocument Text (.odt)",
    shortLabel: "ODT",
    group: "common",
    extensions: ["odt"],
    defaultExt: "odt",
    mime: "application/vnd.oasis.opendocument.text",
    binary: true,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "rtf",
    label: "Rich Text Format (.rtf)",
    shortLabel: "RTF",
    group: "common",
    extensions: ["rtf"],
    defaultExt: "rtf",
    mime: "application/rtf",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "pptx",
    label: "PowerPoint (.pptx)",
    shortLabel: "PPTX",
    group: "slides",
    extensions: ["pptx"],
    defaultExt: "pptx",
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    binary: true,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "xlsx",
    label: "Excel Spreadsheet (.xlsx)",
    shortLabel: "XLSX",
    group: "data",
    extensions: ["xlsx"],
    defaultExt: "xlsx",
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    binary: true,
    canInput: true,
    canOutput: false,
  },

  // Markup & Web Formats
  {
    id: "markdown",
    label: "Markdown (Pandoc)",
    shortLabel: "MD",
    group: "markup",
    extensions: ["md", "markdown", "mkd", "mdown"],
    defaultExt: "md",
    mime: "text/markdown;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "gfm",
    label: "GitHub-Flavored Markdown (GFM)",
    shortLabel: "GFM",
    group: "markup",
    extensions: ["md"],
    defaultExt: "md",
    mime: "text/markdown;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "commonmark",
    label: "CommonMark",
    shortLabel: "CM",
    group: "markup",
    extensions: ["md"],
    defaultExt: "md",
    mime: "text/markdown;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "html",
    label: "HTML5 (.html)",
    shortLabel: "HTML",
    group: "markup",
    extensions: ["html", "htm", "xhtml"],
    defaultExt: "html",
    mime: "text/html;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
    htmlPreviewable: true,
  },
  {
    id: "plain",
    label: "Plain Text (.txt)",
    shortLabel: "TXT",
    group: "common",
    extensions: ["txt", "text"],
    defaultExt: "txt",
    mime: "text/plain;charset=utf-8",
    binary: false,
    canInput: false,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "rst",
    label: "reStructuredText (.rst)",
    shortLabel: "RST",
    group: "markup",
    extensions: ["rst", "rest"],
    defaultExt: "rst",
    mime: "text/x-rst;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "asciidoc",
    label: "AsciiDoc (.adoc)",
    shortLabel: "ADOC",
    group: "markup",
    extensions: ["adoc", "asciidoc", "asc"],
    defaultExt: "adoc",
    mime: "text/asciidoc;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "org",
    label: "Emacs Org-mode (.org)",
    shortLabel: "ORG",
    group: "markup",
    extensions: ["org"],
    defaultExt: "org",
    mime: "text/org;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "djot",
    label: "Djot (.dj)",
    shortLabel: "DJOT",
    group: "markup",
    extensions: ["dj", "djot"],
    defaultExt: "dj",
    mime: "text/plain;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "mediawiki",
    label: "MediaWiki Markup",
    shortLabel: "WIKI",
    group: "markup",
    extensions: ["wiki", "mediawiki"],
    defaultExt: "wiki",
    mime: "text/plain;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "textile",
    label: "Textile (.textile)",
    shortLabel: "TEXTILE",
    group: "markup",
    extensions: ["textile"],
    defaultExt: "textile",
    mime: "text/plain;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "jira",
    label: "Jira / Confluence Wiki",
    shortLabel: "JIRA",
    group: "markup",
    extensions: ["jira"],
    defaultExt: "jira",
    mime: "text/plain;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "dokuwiki",
    label: "DokuWiki",
    shortLabel: "DOKU",
    group: "markup",
    extensions: ["dokuwiki"],
    defaultExt: "dokuwiki",
    mime: "text/plain;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },

  // eBook & Publishing
  {
    id: "epub2",
    label: "EPUB 2 (.epub)",
    shortLabel: "EPUB2",
    group: "ebook",
    extensions: ["epub"],
    defaultExt: "epub",
    mime: "application/epub+zip",
    binary: true,
    canInput: false,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "fb2",
    label: "FictionBook2 (.fb2)",
    shortLabel: "FB2",
    group: "ebook",
    extensions: ["fb2"],
    defaultExt: "fb2",
    mime: "application/x-fictionbook+xml",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "docbook",
    label: "DocBook XML (.xml)",
    shortLabel: "DOCBOOK",
    group: "ebook",
    extensions: ["dbk", "docbook"],
    defaultExt: "xml",
    mime: "application/docbook+xml",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },

  // Academic & Typesetting
  {
    id: "latex",
    label: "LaTeX (.tex)",
    shortLabel: "TEX",
    group: "academic",
    extensions: ["tex", "latex", "ltx"],
    defaultExt: "tex",
    mime: "application/x-tex;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "typst",
    label: "Typst (.typ)",
    shortLabel: "TYP",
    group: "academic",
    extensions: ["typ", "typst"],
    defaultExt: "typ",
    mime: "text/plain;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "ipynb",
    label: "Jupyter Notebook (.ipynb)",
    shortLabel: "IPYNB",
    group: "academic",
    extensions: ["ipynb"],
    defaultExt: "ipynb",
    mime: "application/x-ipynb+json",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "bibtex",
    label: "BibTeX (.bib)",
    shortLabel: "BIB",
    group: "academic",
    extensions: ["bib"],
    defaultExt: "bib",
    mime: "application/x-bibtex;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "biblatex",
    label: "BibLaTeX (.bib)",
    shortLabel: "BIBLATEX",
    group: "academic",
    extensions: ["biblatex"],
    defaultExt: "bib",
    mime: "application/x-bibtex;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "csljson",
    label: "CSL JSON (.json)",
    shortLabel: "CSL",
    group: "academic",
    extensions: ["csljson"],
    defaultExt: "json",
    mime: "application/json;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "jats",
    label: "JATS XML",
    shortLabel: "JATS",
    group: "academic",
    extensions: ["jats"],
    defaultExt: "xml",
    mime: "application/xml;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "man",
    label: "roff man page (.1)",
    shortLabel: "MAN",
    group: "academic",
    extensions: ["1", "man"],
    defaultExt: "1",
    mime: "text/troff;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "texinfo",
    label: "GNU Texinfo (.texi)",
    shortLabel: "TEXI",
    group: "academic",
    extensions: ["texi", "texinfo"],
    defaultExt: "texi",
    mime: "text/plain;charset=utf-8",
    binary: false,
    canInput: false,
    canOutput: true,
    defaultStandalone: true,
  },

  // Presentations / Slides
  {
    id: "revealjs",
    label: "reveal.js HTML Slides",
    shortLabel: "REVEAL",
    group: "slides",
    extensions: ["html"],
    defaultExt: "html",
    mime: "text/html;charset=utf-8",
    binary: false,
    canInput: false,
    canOutput: true,
    defaultStandalone: true,
    htmlPreviewable: true,
  },
  {
    id: "beamer",
    label: "LaTeX Beamer Slides (.tex)",
    shortLabel: "BEAMER",
    group: "slides",
    extensions: ["tex"],
    defaultExt: "tex",
    mime: "application/x-tex;charset=utf-8",
    binary: false,
    canInput: false,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "slidy",
    label: "W3C Slidy HTML Slides",
    shortLabel: "SLIDY",
    group: "slides",
    extensions: ["html"],
    defaultExt: "html",
    mime: "text/html;charset=utf-8",
    binary: false,
    canInput: false,
    canOutput: true,
    defaultStandalone: true,
    htmlPreviewable: true,
  },

  // Structured Data & AST
  {
    id: "csv",
    label: "CSV Table (.csv)",
    shortLabel: "CSV",
    group: "data",
    extensions: ["csv"],
    defaultExt: "csv",
    mime: "text/csv;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: false,
  },
  {
    id: "tsv",
    label: "TSV Table (.tsv)",
    shortLabel: "TSV",
    group: "data",
    extensions: ["tsv"],
    defaultExt: "tsv",
    mime: "text/tab-separated-values;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: false,
  },
  {
    id: "opml",
    label: "OPML Outline (.opml)",
    shortLabel: "OPML",
    group: "data",
    extensions: ["opml"],
    defaultExt: "opml",
    mime: "text/x-opml;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: true,
  },
  {
    id: "json",
    label: "Pandoc AST JSON (.json)",
    shortLabel: "JSON",
    group: "other",
    extensions: ["json"],
    defaultExt: "json",
    mime: "application/json;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "native",
    label: "Pandoc Native AST",
    shortLabel: "NATIVE",
    group: "other",
    extensions: ["native"],
    defaultExt: "native",
    mime: "text/plain;charset=utf-8",
    binary: false,
    canInput: true,
    canOutput: true,
    defaultStandalone: false,
  },
  {
    id: "bbcode",
    label: "BBCode",
    shortLabel: "BBCODE",
    group: "other",
    extensions: ["bbcode"],
    defaultExt: "bbcode",
    mime: "text/plain;charset=utf-8",
    binary: false,
    canInput: false,
    canOutput: true,
    defaultStandalone: false,
  },
];

export const INPUT_FORMATS = DOCUMENT_FORMATS.filter((f) => f.canInput);
export const OUTPUT_FORMATS = DOCUMENT_FORMATS.filter((f) => f.canOutput);

export const FORMAT_GROUP_ORDER: FormatGroup[] = ["common", "markup", "ebook", "academic", "slides", "data", "other"];

export function getFormatSpec(id: string): DocumentFormatSpec | undefined {
  return DOCUMENT_FORMATS.find((f) => f.id === id);
}

export function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return "";
  return filename.slice(dot + 1).toLowerCase();
}

export function getBaseName(filename: string): string {
  const clean = filename.replace(/[/\\]+$/, "");
  const slash = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  const name = slash >= 0 ? clean.slice(slash + 1) : clean;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name || "document";
}

/**
 * Detect best input format id from filename extension.
 * Returns null if extension is unknown (or legacy binary .doc).
 */
export function detectInputFormatFromFilename(filename: string): string | null {
  const ext = getExtension(filename);
  if (!ext) return null;
  if (ext === "txt" || ext === "text") {
    return "markdown";
  }
  const match = INPUT_FORMATS.find((f) => f.extensions.includes(ext));
  return match ? match.id : null;
}

export function isLegacyDocFile(filename: string): boolean {
  return getExtension(filename) === "doc";
}

export function buildAcceptString(): string {
  const exts = new Set<string>([".txt"]);
  for (const fmt of INPUT_FORMATS) {
    for (const ext of fmt.extensions) {
      exts.add(`.${ext}`);
    }
  }
  return Array.from(exts).join(",");
}

export function buildOutputFilename(sourceName: string, targetFormatId: string): string {
  const base = getBaseName(sourceName);
  const spec = getFormatSpec(targetFormatId);
  const ext = spec?.defaultExt || "txt";
  return `${base}.${ext}`;
}

export function guessMimeFromPath(filePath: string): string {
  const ext = getExtension(filePath);
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    bmp: "image/bmp",
    ico: "image/x-icon",
    avif: "image/avif",
    tif: "image/tiff",
    tiff: "image/tiff",
    pdf: "application/pdf",
    mp3: "audio/mpeg",
    mp4: "video/mp4",
    woff: "font/woff",
    woff2: "font/woff2",
    ttf: "font/ttf",
    otf: "font/otf",
    css: "text/css",
    xml: "application/xml",
    json: "application/json",
    txt: "text/plain",
  };
  return map[ext] || "application/octet-stream";
}

/**
 * Wrap standalone HTML output with clean print-friendly CSS for Save-as-PDF.
 */
export function injectPrintStyles(html: string): string {
  const printCss = `<style data-pwautil-print>
  @page { margin: 18mm 16mm; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", Roboto, Helvetica, Arial, sans-serif;
    line-height: 1.65;
    color: #111827;
    max-width: 820px;
    margin: 0 auto;
    padding: 24px 28px;
    word-wrap: break-word;
  }
  h1, h2, h3, h4, h5, h6 {
    color: #0f172a;
    margin-top: 1.4em;
    margin-bottom: 0.55em;
    line-height: 1.3;
    page-break-after: avoid;
  }
  h1 { font-size: 1.85em; border-bottom: 1px solid #e5e7eb; padding-bottom: 0.3em; }
  h2 { font-size: 1.4em; border-bottom: 1px solid #f1f5f9; padding-bottom: 0.2em; }
  p { margin: 0.7em 0; }
  pre, code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.9em;
  }
  pre {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    padding: 12px 14px;
    overflow-x: auto;
    white-space: pre-wrap;
    page-break-inside: avoid;
  }
  code {
    background: #f1f5f9;
    padding: 0.15em 0.35em;
    border-radius: 4px;
  }
  pre code { background: transparent; padding: 0; }
  blockquote {
    margin: 1em 0;
    padding: 0.5em 1em;
    border-left: 3px solid #94a3b8;
    color: #475569;
    background: #f8fafc;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    margin: 1em 0;
    font-size: 0.92em;
  }
  th, td {
    border: 1px solid #cbd5e1;
    padding: 6px 10px;
    text-align: left;
  }
  th { background: #f1f5f9; font-weight: 600; }
  img { max-width: 100%; height: auto; page-break-inside: avoid; }
  hr { border: 0; border-top: 1px solid #e2e8f0; margin: 1.5em 0; }
  @media print {
    body { max-width: none; padding: 0; }
  }
</style>`;

  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${printCss}\n</head>`);
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${printCss}</head><body>${html}</body></html>`;
}

export const SAMPLE_DOCUMENTS: Record<string, string> = {
  mediawiki: `== Getting Started ==
This is a '''bold''' word, this is ''italic'', and this is '''''both'''''.
To escape markup like '''this''', use nowiki tags.

=== Lists and Links ===
* First bullet point
* Second bullet point
** Nested bullet point

# Step one
# Step two

Check out [[Main Page|our home page]] or visit [https://www.mediawiki.org MediaWiki].

=== Table and Image ===
{| class="wikitable"
! Item !! Status
|-

| Documentation || Ready
|-

| Testing || In progress
|}

[[File:Example.jpg|thumb|Sample caption]]
`,
  markdown: `---
title: Pandoc WASM Document Converter
author: PWAUtil
---

# Introduction

Welcome to **PWAUtil Document Converter**, powered by *Pandoc WebAssembly* running 100% locally in your browser.

## Key Features

- Convert between **DOCX, EPUB, ODT, RTF, HTML, Markdown, LaTeX, Typst, RST, Org, AsciiDoc, PPTX** and more
- **Zero data upload** — all documents stay on your device
- Extract embedded media and generate tables of contents automatically

## Comparison Table

| Format | Extension | Use Case |
| --- | --- | --- |
| Word | \`.docx\` | Office editing & collaboration |
| EPUB | \`.epub\` | eBook readers |
| LaTeX | \`.tex\` | Academic publishing |
| HTML5 | \`.html\` | Web & printable PDF |

## Code Example

\`\`\`typescript
const greeting = "Hello from Pandoc WASM!";
console.log(greeting);
\`\`\`

> Tip: Switch to **File Upload** mode to convert \`.docx\`, \`.epub\`, \`.pdf\`, \`.odt\`, \`.pptx\`, or batch-convert multiple files at once.
`,
  html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Sample HTML Document</title>
</head>
<body>
  <h1>Quarterly Report</h1>
  <p>This is a sample <strong>HTML5</strong> document ready to be converted into <em>Markdown, DOCX, EPUB, or LaTeX</em>.</p>
  <h2>Highlights</h2>
  <ul>
    <li>100% client-side conversion</li>
    <li>Supports tables, lists, headings, and metadata</li>
  </ul>
</body>
</html>`,
  latex: `\\documentclass{article}
\\title{Sample LaTeX Document}
\\author{PWAUtil}
\\begin{document}
\\maketitle

\\section{Overview}
This is a \\textbf{LaTeX} document with inline math $E = mc^2$ and a display equation:
\\[
  \\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
\\]

\\section{Items}
\\begin{itemize}
  \\item Convert to Markdown, HTML, DOCX, or EPUB
  \\item Runs completely offline once cached
\\end{itemize}

\\end{document}`,
  rst: `=======================
reStructuredText Sample
=======================

Introduction
------------

This is a **reStructuredText** document converted via *Pandoc WASM*.

* Bullet item one
* Bullet item two

.. code-block:: python

   def hello():
       print("Hello, Pandoc!")
`,
};
