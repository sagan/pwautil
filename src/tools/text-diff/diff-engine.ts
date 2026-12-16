export interface DiffOptions {
  ignoreWhitespace?: boolean;
  ignoreCase?: boolean;
}

export interface InlineSegment {
  type: "same" | "add" | "del";
  text: string;
}

export interface DiffLine {
  type: "same" | "add" | "del";
  text: string;
  oldLine?: number;
  newLine?: number;
  inlineSegments?: InlineSegment[];
}

export interface SideBySideRow {
  left?: {
    lineNumber: number;
    text: string;
    type: "same" | "del";
    inlineSegments?: InlineSegment[];
  };
  right?: {
    lineNumber: number;
    text: string;
    type: "same" | "add";
    inlineSegments?: InlineSegment[];
  };
}

export interface LineDiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
  unchanged: number;
}

export interface PatchOptions {
  oldFileName?: string;
  newFileName?: string;
  contextLines?: number;
  ignoreWhitespace?: boolean;
  ignoreCase?: boolean;
}

function normalizeLine(line: string, options: DiffOptions): string {
  let out = line;
  if (options.ignoreWhitespace) {
    out = out.trim();
  }
  if (options.ignoreCase) {
    out = out.toLowerCase();
  }
  return out;
}

export function splitLines(text: string): { lines: string[]; hasTrailingNewline: boolean } {
  if (text === "") {
    return { lines: [], hasTrailingNewline: false };
  }
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const hasTrailingNewline = normalized.endsWith("\n");
  const lines = hasTrailingNewline ? normalized.slice(0, -1).split("\n") : normalized.split("\n");
  return { lines, hasTrailingNewline };
}

/**
 * Myers O(ND) diff algorithm on string arrays.
 * Falls back to a simple linear diff if edit distance exceeds maxD to prevent UI stalls on huge unrelated files.
 */
function myersDiff(a: string[], b: string[], maxD = 8000): Array<{ type: "same" | "add" | "del"; aIdx?: number; bIdx?: number }> {
  const n = a.length;
  const m = b.length;

  // Trim common prefix
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) {
    prefix++;
  }

  // Trim common suffix
  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    a[n - 1 - suffix] === b[m - 1 - suffix]
  ) {
    suffix++;
  }

  const aMidLen = n - prefix - suffix;
  const bMidLen = m - prefix - suffix;

  const result: Array<{ type: "same" | "add" | "del"; aIdx?: number; bIdx?: number }> = [];

  for (let i = 0; i < prefix; i++) {
    result.push({ type: "same", aIdx: i, bIdx: i });
  }

  if (aMidLen === 0) {
    for (let j = 0; j < bMidLen; j++) {
      result.push({ type: "add", bIdx: prefix + j });
    }
  } else if (bMidLen === 0) {
    for (let i = 0; i < aMidLen; i++) {
      result.push({ type: "del", aIdx: prefix + i });
    }
  } else {
    const limit = Math.min(aMidLen + bMidLen, maxD);
    const offset = limit;
    let v = new Int32Array(2 * limit + 1);
    const trace: Int32Array[] = [];
    let foundD = -1;

    for (let d = 0; d <= limit; d++) {
      const vNext = new Int32Array(v);
      for (let k = -d; k <= d; k += 2) {
        let x: number;
        if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
          x = v[offset + k + 1];
        } else {
          x = v[offset + k - 1] + 1;
        }
        let y = x - k;
        while (x < aMidLen && y < bMidLen && a[prefix + x] === b[prefix + y]) {
          x++;
          y++;
        }
        vNext[offset + k] = x;
        if (x >= aMidLen && y >= bMidLen) {
          foundD = d;
          break;
        }
      }
      trace.push(v);
      v = vNext;
      if (foundD !== -1) break;
    }

    if (foundD === -1) {
      // Fallback when files are massive and almost completely different
      for (let i = 0; i < aMidLen; i++) {
        result.push({ type: "del", aIdx: prefix + i });
      }
      for (let j = 0; j < bMidLen; j++) {
        result.push({ type: "add", bIdx: prefix + j });
      }
    } else {
      // Backtrack
      const midOps: Array<{ type: "same" | "add" | "del"; aIdx?: number; bIdx?: number }> = [];
      let x = aMidLen;
      let y = bMidLen;

      for (let d = foundD; d > 0; d--) {
        const vPrev = trace[d];
        const k = x - y;
        let prevK: number;
        if (k === -d || (k !== d && vPrev[offset + k - 1] < vPrev[offset + k + 1])) {
          prevK = k + 1;
        } else {
          prevK = k - 1;
        }
        const prevX = vPrev[offset + prevK];
        const prevY = prevX - prevK;

        while (x > prevX && y > prevY) {
          x--;
          y--;
          midOps.push({ type: "same", aIdx: prefix + x, bIdx: prefix + y });
        }

        if (x === prevX) {
          y--;
          midOps.push({ type: "add", bIdx: prefix + y });
        } else {
          x--;
          midOps.push({ type: "del", aIdx: prefix + x });
        }
      }

      while (x > 0 && y > 0) {
        x--;
        y--;
        midOps.push({ type: "same", aIdx: prefix + x, bIdx: prefix + y });
      }

      for (let idx = midOps.length - 1; idx >= 0; idx--) {
        result.push(midOps[idx]);
      }
    }
  }

  for (let i = 0; i < suffix; i++) {
    result.push({ type: "same", aIdx: n - suffix + i, bIdx: m - suffix + i });
  }

  return result;
}

/**
 * Tokenize a line into words, whitespace, and punctuation for readable inline diffing.
 */
function tokenizeInline(text: string): string[] {
  if (!text) return [];
  const tokens = text.match(/[\w\u4e00-\u9fff]+|\s+|[^\w\s\u4e00-\u9fff]/g);
  return tokens ?? [text];
}

function mergeSegments(segments: InlineSegment[]): InlineSegment[] {
  const merged: InlineSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.type === seg.type) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

export function computeInlineDiff(
  oldText: string,
  newText: string,
): { oldSegments: InlineSegment[]; newSegments: InlineSegment[] } {
  // Skip expensive inline diff for very long lines
  if (oldText.length > 2000 || newText.length > 2000) {
    return {
      oldSegments: [{ type: "del", text: oldText }],
      newSegments: [{ type: "add", text: newText }],
    };
  }

  const aTokens = tokenizeInline(oldText);
  const bTokens = tokenizeInline(newText);
  const ops = myersDiff(aTokens, bTokens, 400);

  const oldSegments: InlineSegment[] = [];
  const newSegments: InlineSegment[] = [];

  for (const op of ops) {
    if (op.type === "same" && op.aIdx !== undefined && op.bIdx !== undefined) {
      oldSegments.push({ type: "same", text: aTokens[op.aIdx] });
      newSegments.push({ type: "same", text: bTokens[op.bIdx] });
    } else if (op.type === "del" && op.aIdx !== undefined) {
      oldSegments.push({ type: "del", text: aTokens[op.aIdx] });
    } else if (op.type === "add" && op.bIdx !== undefined) {
      newSegments.push({ type: "add", text: bTokens[op.bIdx] });
    }
  }

  return {
    oldSegments: mergeSegments(oldSegments),
    newSegments: mergeSegments(newSegments),
  };
}

/**
 * Attach inline diff segments to adjacent del/add blocks of matching lines.
 */
function attachInlineDiffs(lines: DiffLine[]): void {
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type !== "del") {
      i++;
      continue;
    }
    const delStart = i;
    while (i < lines.length && lines[i].type === "del") i++;
    const delEnd = i;
    const addStart = i;
    while (i < lines.length && lines[i].type === "add") i++;
    const addEnd = i;

    const pairCount = Math.min(delEnd - delStart, addEnd - addStart);
    // Avoid excessive work on giant replacement blocks
    if (pairCount > 0 && pairCount <= 200) {
      for (let p = 0; p < pairCount; p++) {
        const delLine = lines[delStart + p];
        const addLine = lines[addStart + p];
        const { oldSegments, newSegments } = computeInlineDiff(delLine.text, addLine.text);
        delLine.inlineSegments = oldSegments;
        addLine.inlineSegments = newSegments;
      }
    }
  }
}

export function computeLineDiff(aText: string, bText: string, options: DiffOptions = {}): LineDiffResult {
  if (!aText && !bText) {
    return { lines: [], added: 0, removed: 0, unchanged: 0 };
  }

  const aSplit = splitLines(aText);
  const bSplit = splitLines(bText);

  const aNorm = aSplit.lines.map((l) => normalizeLine(l, options));
  const bNorm = bSplit.lines.map((l) => normalizeLine(l, options));

  const ops = myersDiff(aNorm, bNorm);
  const lines: DiffLine[] = [];
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  for (const op of ops) {
    if (op.type === "same" && op.aIdx !== undefined && op.bIdx !== undefined) {
      lines.push({
        type: "same",
        text: bSplit.lines[op.bIdx],
        oldLine: op.aIdx + 1,
        newLine: op.bIdx + 1,
      });
      unchanged++;
    } else if (op.type === "del" && op.aIdx !== undefined) {
      lines.push({
        type: "del",
        text: aSplit.lines[op.aIdx],
        oldLine: op.aIdx + 1,
      });
      removed++;
    } else if (op.type === "add" && op.bIdx !== undefined) {
      lines.push({
        type: "add",
        text: bSplit.lines[op.bIdx],
        newLine: op.bIdx + 1,
      });
      added++;
    }
  }

  attachInlineDiffs(lines);

  return { lines, added, removed, unchanged };
}

export function buildSideBySideRows(lines: DiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let i = 0;

  while (i < lines.length) {
    const cur = lines[i];
    if (cur.type === "same") {
      rows.push({
        left: { lineNumber: cur.oldLine ?? 0, text: cur.text, type: "same" },
        right: { lineNumber: cur.newLine ?? 0, text: cur.text, type: "same" },
      });
      i++;
      continue;
    }

    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].type === "del") {
      dels.push(lines[i]);
      i++;
    }
    while (i < lines.length && lines[i].type === "add") {
      adds.push(lines[i]);
      i++;
    }

    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      const d = dels[k];
      const a = adds[k];
      rows.push({
        left: d
          ? {
              lineNumber: d.oldLine ?? 0,
              text: d.text,
              type: "del",
              inlineSegments: d.inlineSegments,
            }
          : undefined,
        right: a
          ? {
              lineNumber: a.newLine ?? 0,
              text: a.text,
              type: "add",
              inlineSegments: a.inlineSegments,
            }
          : undefined,
      });
    }
  }

  return rows;
}

/**
 * Generate a standard GNU/Git Unified Diff patch string.
 */
export function generateUnifiedPatch(aText: string, bText: string, options: PatchOptions = {}): string {
  const oldName = options.oldFileName?.trim() || "original";
  const newName = options.newFileName?.trim() || "modified";
  const contextLines = options.contextLines ?? 3;

  const aSplit = splitLines(aText);
  const bSplit = splitLines(bText);

  const diffRes = computeLineDiff(aText, bText, {
    ignoreWhitespace: options.ignoreWhitespace,
    ignoreCase: options.ignoreCase,
  });

  if (diffRes.added === 0 && diffRes.removed === 0) {
    return "";
  }

  const lines = diffRes.lines;
  const total = lines.length;

  // Find indices of changed lines
  const changedIndices: number[] = [];
  for (let i = 0; i < total; i++) {
    if (lines[i].type !== "same") {
      changedIndices.push(i);
    }
  }
  if (changedIndices.length === 0) return "";

  // Group into hunks with contextLines before & after, merging overlapping/adjacent hunks
  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(total - 1, idx + contextLines);
    const prev = hunks[hunks.length - 1];
    if (prev && start <= prev.end + 1) {
      prev.end = Math.max(prev.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  const out: string[] = [];
  out.push(`--- a/${oldName}`);
  out.push(`+++ b/${newName}`);

  for (const hunk of hunks) {
    const slice = lines.slice(hunk.start, hunk.end + 1);
    let oldCount = 0;
    let newCount = 0;
    let oldStart = 0;
    let newStart = 0;

    for (const l of slice) {
      if (l.type === "same" || l.type === "del") {
        if (oldStart === 0 && l.oldLine !== undefined) oldStart = l.oldLine;
        oldCount++;
      }
      if (l.type === "same" || l.type === "add") {
        if (newStart === 0 && l.newLine !== undefined) newStart = l.newLine;
        newCount++;
      }
    }

    // Standard unified diff convention when one side has 0 lines in the hunk
    if (oldCount === 0) {
      // Find the line number right before this hunk on the old side
      let prevOld = 0;
      for (let k = hunk.start - 1; k >= 0; k--) {
        if (lines[k].oldLine !== undefined) {
          prevOld = lines[k].oldLine!;
          break;
        }
      }
      oldStart = prevOld;
    }
    if (newCount === 0) {
      let prevNew = 0;
      for (let k = hunk.start - 1; k >= 0; k--) {
        if (lines[k].newLine !== undefined) {
          prevNew = lines[k].newLine!;
          break;
        }
      }
      newStart = prevNew;
    }

    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);

    for (const l of slice) {
      const prefix = l.type === "add" ? "+" : l.type === "del" ? "-" : " ";
      out.push(`${prefix}${l.text}`);

      // Emit "\ No newline at end of file" when the last line of a file lacks a trailing newline
      if (
        (l.type === "del" || l.type === "same") &&
        l.oldLine === aSplit.lines.length &&
        aSplit.lines.length > 0 &&
        !aSplit.hasTrailingNewline &&
        l.type === "del"
      ) {
        out.push("\\ No newline at end of file");
      } else if (
        l.type === "add" &&
        l.newLine === bSplit.lines.length &&
        bSplit.lines.length > 0 &&
        !bSplit.hasTrailingNewline
      ) {
        out.push("\\ No newline at end of file");
      }
    }
  }

  return out.join("\n") + "\n";
}
