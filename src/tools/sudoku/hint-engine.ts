import {
  countSudokuSolutions,
  extractCurrentGrid,
  extractGivenGrid,
  getConflicts,
  solveSudokuGrid,
  type SudokuCell,
} from "./engine";
import {
  ALL_DIGITS_MASK,
  CELL_PEERS,
  findNextStrategyStep,
  HUMAN_RULE_META,
  popcount9,
  type HumanRuleId,
  type StrategyStepMeta,
  type UnitKind,
} from "./strategies";

export type { UnitKind };
export type SudokuHintDifficulty = "easy" | "medium" | "hard" | "fallback";

export type SudokuHintRuleId = "mistake_conflict" | HumanRuleId | "backtracking_fallback";

export interface HintPlacement {
  r: number;
  c: number;
  digit: number;
}

export interface HintElimination {
  r: number;
  c: number;
  digits: number[];
}

export interface SudokuHint {
  ruleId: SudokuHintRuleId;
  difficulty: SudokuHintDifficulty;
  kind: "placement" | "elimination" | "mistake";
  placement?: HintPlacement;
  eliminations?: HintElimination[];
  /** Main target cell(s) or pattern cells */
  primaryCells: [number, number][];
  /** Supporting unit / affected cells */
  secondaryCells: [number, number][];
  /** Highlighted digit(s) involved in the deduction */
  digits: number[];
  /** Structured metadata for template rendering */
  meta: StrategyStepMeta & {
    wrongValue?: number;
    expectedValue?: number;
  };
}

export function formatCoord(r: number, c: number): string {
  return `R${r + 1}C${c + 1}`;
}

/**
 * Build bitmask state (vals + cands) for the current board.
 * Intersects base legal candidates with user's existing center notes ONLY when those notes
 * are non-empty and still contain the true solution digit (if known), so previous manual
 * or hint eliminations are respected without being broken by typos.
 */
function buildBitmaskState(
  cells: SudokuCell[][],
  grid: number[][],
  solution: number[][] | null,
): { vals: Int8Array; cands: Int32Array } {
  const vals = new Int8Array(81);
  const cands = new Int32Array(81);

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const idx = r * 9 + c;
      const v = grid[r][c];
      vals[idx] = v;
      if (v === 0) cands[idx] = ALL_DIGITS_MASK;
    }
  }

  for (let idx = 0; idx < 81; idx++) {
    const v = vals[idx];
    if (v !== 0) {
      const clearBit = ~(1 << v);
      for (const p of CELL_PEERS[idx]) {
        cands[p] &= clearBit;
      }
    }
  }

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const idx = r * 9 + c;
      if (vals[idx] !== 0) continue;
      const notes = cells[r][c].notes;
      if (notes.length === 0) continue;
      let noteMask = 0;
      for (const n of notes) {
        if (n >= 1 && n <= 9) noteMask |= 1 << n;
      }
      const intersected = cands[idx] & noteMask;
      if (intersected === 0) continue;
      if (solution && !(intersected & (1 << solution[r][c]))) continue;
      cands[idx] = intersected;
    }
  }

  return { vals, cands };
}

// ==================== Rule 0: Conflict / Mistake Check ====================
function findMistake(cells: SudokuCell[][], solution: number[][] | null): SudokuHint | null {
  const conflicts = getConflicts(cells);
  if (conflicts.size > 0) {
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if (cells[r][c].given === 0 && cells[r][c].value !== 0 && conflicts.has(`${r},${c}`)) {
          const val = cells[r][c].value;
          const expected = solution ? solution[r][c] : undefined;
          return {
            ruleId: "mistake_conflict",
            difficulty: "easy",
            kind: "mistake",
            placement: expected ? { r, c, digit: expected } : undefined,
            primaryCells: [[r, c]],
            secondaryCells: Array.from(conflicts)
              .map((k) => k.split(",").map(Number) as [number, number])
              .filter(([rr, cc]) => rr !== r || cc !== c),
            digits: expected ? [val, expected] : [val],
            meta: {
              cell: formatCoord(r, c),
              wrongValue: val,
              expectedValue: expected,
            },
          };
        }
      }
    }
  }

  if (solution) {
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const cell = cells[r][c];
        if (cell.given === 0 && cell.value !== 0 && cell.value !== solution[r][c]) {
          return {
            ruleId: "mistake_conflict",
            difficulty: "easy",
            kind: "mistake",
            placement: { r, c, digit: solution[r][c] },
            primaryCells: [[r, c]],
            secondaryCells: [],
            digits: [cell.value, solution[r][c]],
            meta: {
              cell: formatCoord(r, c),
              wrongValue: cell.value,
              expectedValue: solution[r][c],
            },
          };
        }
      }
    }
  }

  return null;
}

// ==================== Backtracking Fallback (Custom Extreme Puzzles Only) ====================
function findBacktrackingFallback(
  vals: Int8Array,
  cands: Int32Array,
  solution: number[][],
): SudokuHint | null {
  let bestIdx = -1;
  let bestSize = 10;
  for (let idx = 0; idx < 81; idx++) {
    if (vals[idx] !== 0) continue;
    const sz = popcount9(cands[idx]) || 9;
    if (sz < bestSize) {
      bestSize = sz;
      bestIdx = idx;
    }
  }
  if (bestIdx === -1) return null;
  const r = Math.floor(bestIdx / 9);
  const c = bestIdx % 9;
  const digit = solution[r][c];
  return {
    ruleId: "backtracking_fallback",
    difficulty: "fallback",
    kind: "placement",
    placement: { r, c, digit },
    primaryCells: [[r, c]],
    secondaryCells: [],
    digits: [digit],
    meta: {
      cell: formatCoord(r, c),
      digit,
    },
  };
}

/**
 * Find the next valid deduction using the built-in 30-rule human strategy library
 * ordered from easy to expert. Falls back to MRV backtracking only if no built-in
 * logical rule matches (e.g. extreme user-imported custom puzzles).
 */
export function findNextHumanHint(
  cells: SudokuCell[][],
  knownSolution: number[][] | null,
  customMode = false,
): { hint: SudokuHint | null; solution: number[][] | null } {
  const curGrid = extractCurrentGrid(cells);
  const baseGrid = customMode ? curGrid : extractGivenGrid(cells);
  const solution = knownSolution ?? solveSudokuGrid(baseGrid, false);

  if (!solution) {
    return { hint: null, solution: null };
  }

  // 0. Check conflicts or wrong user entries first
  const mistake = findMistake(cells, solution);
  if (mistake) return { hint: mistake, solution };

  const { vals, cands } = buildBitmaskState(cells, curGrid, solution);

  // Only allow uniqueness rules (Unique Rectangle / BUG+1) when puzzle has a unique solution
  const allowUniqueness = !customMode || countSudokuSolutions(baseGrid, 2) === 1;

  const step = findNextStrategyStep(vals, cands, allowUniqueness);
  if (step) {
    const meta = HUMAN_RULE_META[step.ruleId];
    return {
      hint: {
        ruleId: step.ruleId,
        difficulty: meta.hintDifficulty,
        kind: step.kind,
        placement: step.placement
          ? { r: step.placement.r, c: step.placement.c, digit: step.placement.digit }
          : undefined,
        eliminations: step.eliminations
          ? step.eliminations.map((e) => ({ r: e.r, c: e.c, digits: e.digits }))
          : undefined,
        primaryCells: step.primaryCells,
        secondaryCells: step.secondaryCells,
        digits: step.digits,
        meta: step.meta,
      },
      solution,
    };
  }

  return {
    hint: findBacktrackingFallback(vals, cands, solution),
    solution,
  };
}

/**
 * Template interpolation helper: replaces `{key}` with values from `vars`.
 */
export function renderHintTemplate(
  template: string,
  vars: Record<string, string | number | undefined>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const val = vars[key];
    return val === undefined ? "" : String(val);
  });
}

export function formatUnitLabel(
  kind: UnitKind | undefined,
  index: number | undefined,
  t: (key: string) => string,
): string {
  if (!kind || !index) return "";
  return renderHintTemplate(t(`game.sudoku.hint.unit.${kind}`), { index });
}
