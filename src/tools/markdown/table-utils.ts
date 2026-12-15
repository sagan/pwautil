export type ColumnAlign = "default" | "left" | "center" | "right";

export interface MarkdownTableModel {
  headers: string[];
  alignments: ColumnAlign[];
  rows: string[][];
}

export interface TableRangeMatch {
  startOffset: number;
  endOffset: number;
  startLine: number;
  endLine: number;
  model: MarkdownTableModel;
}

const SEPARATOR_CELL_RE = /^:?-{1,}:?$/;

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let current = "";
  let escaped = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) {
      current += ch === "|" ? "|" : `\\${ch}`;
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else if (ch === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (escaped) current += "\\";
  cells.push(current.trim());
  return cells;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-") || !trimmed.includes("|")) return false;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return false;
  return cells.every((cell) => SEPARATOR_CELL_RE.test(cell.replace(/\s+/g, "")));
}

function parseAlignment(cell: string): ColumnAlign {
  const c = cell.replace(/\s+/g, "");
  const left = c.startsWith(":");
  const right = c.endsWith(":");
  if (left && right) return "center";
  if (left) return "left";
  if (right) return "right";
  return "default";
}

function isPotentialTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length > 0 && trimmed.includes("|");
}

export function parseMarkdownTable(lines: string[]): MarkdownTableModel | null {
  if (lines.length < 2) return null;
  if (!isTableSeparatorLine(lines[1])) return null;

  const rawHeaders = splitTableRow(lines[0]);
  const rawSep = splitTableRow(lines[1]);
  const colCount = Math.max(rawHeaders.length, rawSep.length, 1);

  const headers = Array.from({ length: colCount }, (_, i) => rawHeaders[i] ?? "");
  const alignments: ColumnAlign[] = Array.from({ length: colCount }, (_, i) =>
    rawSep[i] ? parseAlignment(rawSep[i]) : "default",
  );

  const rows: string[][] = [];
  for (let r = 2; r < lines.length; r++) {
    const rawCells = splitTableRow(lines[r]);
    rows.push(Array.from({ length: colCount }, (_, i) => rawCells[i] ?? ""));
  }

  return { headers, alignments, rows };
}

/**
 * Find and parse a GFM Markdown table surrounding the given character offset in the document.
 */
export function findTableAtCursor(markdown: string, cursorOffset: number): TableRangeMatch | null {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  // Compute start character offsets of each line in original text
  const lineStarts: number[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    lineStarts.push(offset);
    offset += lines[i].length + 1;
  }

  // Locate line index for cursorOffset
  let cursorLine = 0;
  for (let i = 0; i < lineStarts.length; i++) {
    if (lineStarts[i] <= cursorOffset) {
      cursorLine = i;
    } else {
      break;
    }
  }

  if (!isPotentialTableRow(lines[cursorLine])) {
    return null;
  }

  // Expand upwards and downwards across contiguous table-like lines
  let startLine = cursorLine;
  while (startLine > 0 && isPotentialTableRow(lines[startLine - 1])) {
    startLine--;
  }

  let endLine = cursorLine;
  while (endLine + 1 < lines.length && isPotentialTableRow(lines[endLine + 1])) {
    endLine++;
  }

  const blockLines = lines.slice(startLine, endLine + 1);
  const model = parseMarkdownTable(blockLines);
  if (!model) return null;

  const startOffset = lineStarts[startLine];
  const endOffset = lineStarts[endLine] + lines[endLine].length;

  return {
    startOffset,
    endOffset,
    startLine,
    endLine,
    model,
  };
}

function escapeCell(value: string): string {
  return value.replace(/\r?\n/g, "<br>").replace(/(?<!\\)\|/g, "\\|").trim();
}

function formatSeparator(align: ColumnAlign, width: number): string {
  const w = Math.max(width, 3);
  switch (align) {
    case "left":
      return ":" + "-".repeat(Math.max(w - 1, 2));
    case "right":
      return "-".repeat(Math.max(w - 1, 2)) + ":";
    case "center":
      return ":" + "-".repeat(Math.max(w - 2, 1)) + ":";
    default:
      return "-".repeat(w);
  }
}

export function serializeMarkdownTable(model: MarkdownTableModel): string {
  const colCount = Math.max(model.headers.length, 1);
  const headers = Array.from({ length: colCount }, (_, i) => escapeCell(model.headers[i] ?? ""));
  const alignments = Array.from({ length: colCount }, (_, i) => model.alignments[i] ?? "default");
  const rows = model.rows.map((row) => Array.from({ length: colCount }, (_, i) => escapeCell(row[i] ?? "")));

  const widths = Array.from({ length: colCount }, (_, c) => {
    let maxW = Math.max(headers[c].length, 3);
    for (const row of rows) {
      if (row[c].length > maxW) maxW = row[c].length;
    }
    return maxW;
  });

  const formatRow = (cells: string[]) =>
    `| ${cells.map((cell, i) => cell.padEnd(widths[i], " ")).join(" | ")} |`;

  const sepRow = `| ${alignments.map((a, i) => formatSeparator(a, widths[i])).join(" | ")} |`;

  return [formatRow(headers), sepRow, ...rows.map(formatRow)].join("\n");
}

export function createDefaultTableModel(): MarkdownTableModel {
  return {
    headers: ["Column 1", "Column 2", "Column 3"],
    alignments: ["default", "default", "default"],
    rows: [
      ["", "", ""],
      ["", "", ""],
    ],
  };
}
