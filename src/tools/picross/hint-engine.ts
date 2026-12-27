import {
  getCol,
  isLineComplete,
  solveLine,
  solvePicross,
  type CellState,
} from "./engine";

export type PicrossHintRuleId =
  | "mistake_cell"
  | "zero_line"
  | "full_line"
  | "completed_line"
  | "simple_overlap"
  | "edge_anchor"
  | "unreachable_space"
  | "line_deduction"
  | "backtracking_fallback";

export type PicrossHintDifficulty = "basic" | "medium" | "advanced" | "expert";

export type PicrossHintKind = "fill" | "cross" | "mixed" | "mistake";

export interface PicrossHintAction {
  r: number;
  c: number;
  state: CellState;
}

export interface PicrossHintMeta {
  lineType?: "row" | "col";
  lineIndex?: number; // 0-based
  cluesText?: string;
  count?: number;
  fillCount?: number;
  crossCount?: number;
  clueValue?: number;
  leftRange?: string;
  rightRange?: string;
  overlapRange?: string;
  cell?: string;
  actionType?: "fill" | "cross";
}

export interface PicrossHint {
  ruleId: PicrossHintRuleId;
  difficulty: PicrossHintDifficulty;
  kind: PicrossHintKind;
  actions: PicrossHintAction[];
  primaryCells: [number, number][];
  secondaryCells: [number, number][];
  meta: PicrossHintMeta;
}

export function renderHintTemplate(
  template: string,
  vars: Record<string, string | number | undefined>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const v = vars[key];
    return v === undefined ? "" : String(v);
  });
}

export function formatLineLabel(
  lineType: "row" | "col" | undefined,
  lineIndex: number | undefined,
  translate: (key: string) => string,
): string {
  if (!lineType || lineIndex === undefined) return "";
  const tpl =
    lineType === "row"
      ? translate("game.picross.hint.unit.row")
      : translate("game.picross.hint.unit.col");
  return renderHintTemplate(tpl, { n: lineIndex + 1 });
}

function formatClues(clues: readonly number[]): string {
  return clues.length === 0 ? "0" : clues.join(" ");
}

function lineCellsCoords(
  lineType: "row" | "col",
  lineIndex: number,
  length: number,
): [number, number][] {
  const res: [number, number][] = [];
  for (let i = 0; i < length; i++) {
    res.push(lineType === "row" ? [lineIndex, i] : [i, lineIndex]);
  }
  return res;
}

function toCoord(lineType: "row" | "col", lineIndex: number, pos: number): [number, number] {
  return lineType === "row" ? [lineIndex, pos] : [pos, lineIndex];
}

function getLine(grid: readonly CellState[][], lineType: "row" | "col", idx: number): CellState[] {
  return lineType === "row" ? [...grid[idx]] : getCol(grid as CellState[][], idx);
}

interface LineRef {
  lineType: "row" | "col";
  lineIndex: number;
  clues: number[];
  line: CellState[];
}

function allLines(
  grid: readonly CellState[][],
  rowClues: readonly number[][],
  colClues: readonly number[][],
): LineRef[] {
  const list: LineRef[] = [];
  for (let r = 0; r < rowClues.length; r++) {
    list.push({ lineType: "row", lineIndex: r, clues: rowClues[r], line: [...grid[r]] });
  }
  for (let c = 0; c < colClues.length; c++) {
    list.push({
      lineType: "col",
      lineIndex: c,
      clues: colClues[c],
      line: getCol(grid as CellState[][], c),
    });
  }
  return list;
}

/**
 * Finds all cells on the board that contradict the known solution (if provided).
 */
export function findMistakeCells(
  grid: readonly CellState[][],
  solution: readonly number[][] | null,
): Array<{ r: number; c: number; expected: CellState }> {
  if (!solution) return [];
  const mistakes: Array<{ r: number; c: number; expected: CellState }> = [];
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      const val = grid[r][c];
      if (val === 0) continue;
      const expected: CellState = solution[r][c] === 1 ? 1 : 2;
      if (val !== expected) {
        mistakes.push({ r, c, expected });
      }
    }
  }
  return mistakes;
}

/**
 * Finds the next human-logical deduction step for the current Picross board.
 */
export function findNextPicrossHint(
  grid: readonly CellState[][],
  rowClues: readonly number[][],
  colClues: readonly number[][],
  solution: readonly number[][] | null,
): PicrossHint | null {
  const rows = rowClues.length;
  const cols = colClues.length;

  // 0. Check for mistakes against solution (or check if current board is unsolvable)
  let effectiveSolution = solution;
  if (!effectiveSolution) {
    const solved = solvePicross(
      rowClues as number[][],
      colClues as number[][],
      undefined,
      { checkUnique: false, maxNodes: 800 },
    );
    effectiveSolution = solved.solution;
  }

  const mistakes = findMistakeCells(grid, effectiveSolution);
  if (mistakes.length > 0) {
    const first = mistakes[0];
    return {
      ruleId: "mistake_cell",
      difficulty: "basic",
      kind: "mistake",
      actions: mistakes.map((m) => ({ r: m.r, c: m.c, state: 0 })),
      primaryCells: mistakes.map((m) => [m.r, m.c]),
      secondaryCells: [],
      meta: {
        cell: `R${first.r + 1}C${first.c + 1}`,
        count: mistakes.length,
      },
    };
  }

  const lines = allLines(grid, rowClues, colClues);

  // 1. Zero line (clue is 0, unknown cells remain)
  for (const item of lines) {
    if (item.clues.length === 0) {
      const actions: PicrossHintAction[] = [];
      for (let i = 0; i < item.line.length; i++) {
        if (item.line[i] === 0) {
          const [r, c] = toCoord(item.lineType, item.lineIndex, i);
          actions.push({ r, c, state: 2 });
        }
      }
      if (actions.length > 0) {
        return {
          ruleId: "zero_line",
          difficulty: "basic",
          kind: "cross",
          actions,
          primaryCells: actions.map((a) => [a.r, a.c]),
          secondaryCells: lineCellsCoords(item.lineType, item.lineIndex, item.line.length),
          meta: {
            lineType: item.lineType,
            lineIndex: item.lineIndex,
            cluesText: "0",
            count: actions.length,
          },
        };
      }
    }
  }

  // 2. Full line (sum of clues + gaps == line length)
  for (const item of lines) {
    if (item.clues.length === 0) continue;
    const minLen = item.clues.reduce((a, b) => a + b, 0) + item.clues.length - 1;
    if (minLen === item.line.length) {
      const dp = solveLine(item.line, item.clues);
      if (!dp.satisfiable) continue;
      const actions: PicrossHintAction[] = [];
      for (let i = 0; i < item.line.length; i++) {
        if (item.line[i] === 0 && dp.forced[i] !== 0) {
          const [r, c] = toCoord(item.lineType, item.lineIndex, i);
          actions.push({ r, c, state: dp.forced[i] });
        }
      }
      if (actions.length > 0) {
        const fillCount = actions.filter((a) => a.state === 1).length;
        const crossCount = actions.filter((a) => a.state === 2).length;
        return {
          ruleId: "full_line",
          difficulty: "basic",
          kind: fillCount > 0 && crossCount > 0 ? "mixed" : fillCount > 0 ? "fill" : "cross",
          actions,
          primaryCells: actions.map((a) => [a.r, a.c]),
          secondaryCells: lineCellsCoords(item.lineType, item.lineIndex, item.line.length),
          meta: {
            lineType: item.lineType,
            lineIndex: item.lineIndex,
            cluesText: formatClues(item.clues),
            count: actions.length,
            fillCount,
            crossCount,
          },
        };
      }
    }
  }

  // 3. Completed line (all filled blocks match clues, remaining unknowns must be crossed)
  for (const item of lines) {
    if (item.clues.length > 0 && isLineComplete(item.line, item.clues)) {
      const actions: PicrossHintAction[] = [];
      for (let i = 0; i < item.line.length; i++) {
        if (item.line[i] === 0) {
          const [r, c] = toCoord(item.lineType, item.lineIndex, i);
          actions.push({ r, c, state: 2 });
        }
      }
      if (actions.length > 0) {
        return {
          ruleId: "completed_line",
          difficulty: "basic",
          kind: "cross",
          actions,
          primaryCells: actions.map((a) => [a.r, a.c]),
          secondaryCells: lineCellsCoords(item.lineType, item.lineIndex, item.line.length),
          meta: {
            lineType: item.lineType,
            lineIndex: item.lineIndex,
            cluesText: formatClues(item.clues),
            count: actions.length,
          },
        };
      }
    }
  }

  // Precompute DP for all lines once
  const solvedLines = lines
    .map((item) => ({ item, dp: solveLine(item.line, item.clues) }))
    .filter(({ dp }) => dp.satisfiable);

  // 4. Simple Overlap (blockMinStart + L > blockMaxStart produces forced fills on unknown cells)
  for (const { item, dp } of solvedLines) {
    for (let b = 0; b < item.clues.length; b++) {
      const L = item.clues[b];
      const minS = dp.blockMinStart[b];
      const maxS = dp.blockMaxStart[b];
      if (minS > maxS) continue;
      const overlapStart = maxS;
      const overlapEnd = minS + L - 1;
      if (overlapStart <= overlapEnd) {
        const actions: PicrossHintAction[] = [];
        for (let i = overlapStart; i <= overlapEnd; i++) {
          if (item.line[i] === 0 && dp.forced[i] === 1) {
            const [r, c] = toCoord(item.lineType, item.lineIndex, i);
            actions.push({ r, c, state: 1 });
          }
        }
        if (actions.length > 0) {
          return {
            ruleId: "simple_overlap",
            difficulty: "basic",
            kind: "fill",
            actions,
            primaryCells: actions.map((a) => [a.r, a.c]),
            secondaryCells: lineCellsCoords(item.lineType, item.lineIndex, item.line.length),
            meta: {
              lineType: item.lineType,
              lineIndex: item.lineIndex,
              cluesText: formatClues(item.clues),
              clueValue: L,
              count: actions.length,
              leftRange: `${minS + 1}~${minS + L}`,
              rightRange: `${maxS + 1}~${maxS + L}`,
              overlapRange:
                overlapStart === overlapEnd
                  ? `${overlapStart + 1}`
                  : `${overlapStart + 1}~${overlapEnd + 1}`,
            },
          };
        }
      }
    }
  }

  // 5. Edge / Boundary Anchor (existing filled cell near start/end forces block extension)
  for (const { item, dp } of solvedLines) {
    if (item.clues.length === 0) continue;
    const hasExistingFill = item.line.some((v) => v === 1);
    if (!hasExistingFill) continue;

    // Check first non-crossed region and last non-crossed region
    let firstOpen = 0;
    while (firstOpen < item.line.length && item.line[firstOpen] === 2) firstOpen++;
    let lastOpen = item.line.length - 1;
    while (lastOpen >= 0 && item.line[lastOpen] === 2) lastOpen--;

    const firstClue = item.clues[0];
    const lastClue = item.clues[item.clues.length - 1];

    const nearLeft =
      firstOpen < item.line.length &&
      item.line.slice(firstOpen, Math.min(item.line.length, firstOpen + firstClue)).includes(1);
    const nearRight =
      lastOpen >= 0 &&
      item.line.slice(Math.max(0, lastOpen - lastClue + 1), lastOpen + 1).includes(1);

    if (nearLeft || nearRight) {
      const actions: PicrossHintAction[] = [];
      for (let i = 0; i < item.line.length; i++) {
        if (item.line[i] === 0 && dp.forced[i] !== 0) {
          const [r, c] = toCoord(item.lineType, item.lineIndex, i);
          actions.push({ r, c, state: dp.forced[i] });
        }
      }
      if (actions.length > 0) {
        const fillCount = actions.filter((a) => a.state === 1).length;
        const crossCount = actions.filter((a) => a.state === 2).length;
        return {
          ruleId: "edge_anchor",
          difficulty: "medium",
          kind: fillCount > 0 && crossCount > 0 ? "mixed" : fillCount > 0 ? "fill" : "cross",
          actions,
          primaryCells: actions.map((a) => [a.r, a.c]),
          secondaryCells: lineCellsCoords(item.lineType, item.lineIndex, item.line.length),
          meta: {
            lineType: item.lineType,
            lineIndex: item.lineIndex,
            cluesText: formatClues(item.clues),
            count: actions.length,
            fillCount,
            crossCount,
          },
        };
      }
    }
  }

  // 6. Unreachable Space (DP forces only crosses on this line)
  for (const { item, dp } of solvedLines) {
    const actions: PicrossHintAction[] = [];
    let hasFill = false;
    for (let i = 0; i < item.line.length; i++) {
      if (item.line[i] === 0 && dp.forced[i] !== 0) {
        if (dp.forced[i] === 1) hasFill = true;
        const [r, c] = toCoord(item.lineType, item.lineIndex, i);
        actions.push({ r, c, state: dp.forced[i] });
      }
    }
    if (actions.length > 0 && !hasFill) {
      return {
        ruleId: "unreachable_space",
        difficulty: "medium",
        kind: "cross",
        actions,
        primaryCells: actions.map((a) => [a.r, a.c]),
        secondaryCells: lineCellsCoords(item.lineType, item.lineIndex, item.line.length),
        meta: {
          lineType: item.lineType,
          lineIndex: item.lineIndex,
          cluesText: formatClues(item.clues),
          count: actions.length,
        },
      };
    }
  }

  // 7. General Line Deduction (multi-block DP inference)
  for (const { item, dp } of solvedLines) {
    const actions: PicrossHintAction[] = [];
    for (let i = 0; i < item.line.length; i++) {
      if (item.line[i] === 0 && dp.forced[i] !== 0) {
        const [r, c] = toCoord(item.lineType, item.lineIndex, i);
        actions.push({ r, c, state: dp.forced[i] });
      }
    }
    if (actions.length > 0) {
      const fillCount = actions.filter((a) => a.state === 1).length;
      const crossCount = actions.filter((a) => a.state === 2).length;
      return {
        ruleId: "line_deduction",
        difficulty: "advanced",
        kind: fillCount > 0 && crossCount > 0 ? "mixed" : fillCount > 0 ? "fill" : "cross",
        actions,
        primaryCells: actions.map((a) => [a.r, a.c]),
        secondaryCells: lineCellsCoords(item.lineType, item.lineIndex, item.line.length),
        meta: {
          lineType: item.lineType,
          lineIndex: item.lineIndex,
          cluesText: formatClues(item.clues),
          count: actions.length,
          fillCount,
          crossCount,
        },
      };
    }
  }

  // 8. Cross-line / Backtracking Fallback
  if (effectiveSolution) {
    // Pick an unknown cell from the row/col with fewest remaining unknowns
    let bestR = -1;
    let bestC = -1;
    let bestScore = Infinity;
    const rowUnk = new Array<number>(rows).fill(0);
    const colUnk = new Array<number>(cols).fill(0);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r][c] === 0) {
          rowUnk[r]++;
          colUnk[c]++;
        }
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r][c] !== 0) continue;
        const score = Math.min(rowUnk[r], colUnk[c]) * 100 + rowUnk[r] + colUnk[c];
        if (score < bestScore) {
          bestScore = score;
          bestR = r;
          bestC = c;
        }
      }
    }
    if (bestR !== -1) {
      const targetState: CellState = effectiveSolution[bestR][bestC] === 1 ? 1 : 2;
      return {
        ruleId: "backtracking_fallback",
        difficulty: "expert",
        kind: targetState === 1 ? "fill" : "cross",
        actions: [{ r: bestR, c: bestC, state: targetState }],
        primaryCells: [[bestR, bestC]],
        secondaryCells: [],
        meta: {
          cell: `R${bestR + 1}C${bestC + 1}`,
          actionType: targetState === 1 ? "fill" : "cross",
        },
      };
    }
  }

  return null;
}

export { getLine };
