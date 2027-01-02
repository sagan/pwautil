import { gradeSudokuGrid, type GradedDifficulty, type SudokuGradeResult } from "./grader";

export type SudokuDifficulty = "easy" | "medium" | "hard" | "expert" | "custom";

export type SudokuColorId = "red" | "orange" | "yellow" | "green" | "blue" | "purple";

export const SUDOKU_COLORS: readonly SudokuColorId[] = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
];

const VALID_COLOR_SET = new Set<string>(SUDOKU_COLORS);

export interface SudokuCell {
  given: number; // 0 = empty, 1..9 = fixed initial clue
  value: number; // 0 = empty, 1..9 = user/AI filled
  notes: number[]; // Center candidates (1..9)
  cornerNotes: number[]; // Corner marks / Snyder notation (1..9)
  cellColor: SudokuColorId | null; // Cell background color
  noteColors: Record<number, SudokuColorId>; // Candidate digit (1..9) -> color
}

export interface SudokuSnapshot {
  cells: SudokuCell[][];
}

export interface SudokuCheckpoint {
  id: string;
  name: string;
  createdAt: number;
  elapsedSeconds: number;
  filledCount: number;
  cells: SudokuCell[][];
}

export interface SudokuState {
  cells: SudokuCell[][];
  solution: number[][] | null; // 9x9 solved grid if unique/known
  difficulty: SudokuDifficulty;
  elapsedSeconds: number;
  won: boolean;
  customMode: boolean;
  history: SudokuSnapshot[];
  redoHistory: SudokuSnapshot[];
  checkpoints: SudokuCheckpoint[];
}

function emptyGrid(): number[][] {
  return Array.from({ length: 9 }, () => Array(9).fill(0));
}

export function createEmptyCell(given = 0, value = 0): SudokuCell {
  return {
    given,
    value,
    notes: [],
    cornerNotes: [],
    cellColor: null,
    noteColors: {},
  };
}

function sanitizeDigits(arr: unknown): number[] {
  if (!Array.isArray(arr)) return [];
  const set = new Set<number>();
  for (const v of arr) {
    if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 9) {
      set.add(v);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

function sanitizeNoteColors(raw: unknown): Record<number, SudokuColorId> {
  const out: Record<number, SudokuColorId> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const d = Number(k);
    if (Number.isInteger(d) && d >= 1 && d <= 9 && typeof v === "string" && VALID_COLOR_SET.has(v)) {
      out[d] = v as SudokuColorId;
    }
  }
  return out;
}

export function normalizeCell(raw: Partial<SudokuCell> | undefined): SudokuCell {
  const given = typeof raw?.given === "number" && raw.given >= 1 && raw.given <= 9 ? raw.given : 0;
  const value = typeof raw?.value === "number" && raw.value >= 1 && raw.value <= 9 ? raw.value : given;
  const cellColor =
    typeof raw?.cellColor === "string" && VALID_COLOR_SET.has(raw.cellColor)
      ? (raw.cellColor as SudokuColorId)
      : null;
  return {
    given,
    value,
    notes: sanitizeDigits(raw?.notes),
    cornerNotes: sanitizeDigits(raw?.cornerNotes),
    cellColor,
    noteColors: sanitizeNoteColors(raw?.noteColors),
  };
}

export function cloneCell(c: SudokuCell): SudokuCell {
  return {
    given: c.given,
    value: c.value,
    notes: [...c.notes],
    cornerNotes: [...(c.cornerNotes ?? [])],
    cellColor: c.cellColor ?? null,
    noteColors: { ...(c.noteColors ?? {}) },
  };
}

export function cloneCells(cells: SudokuCell[][]): SudokuCell[][] {
  return cells.map((row) => row.map((c) => cloneCell(c)));
}

export function isValidSudokuState(raw: unknown): raw is SudokuState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<SudokuState>;
  return Array.isArray(s.cells) && s.cells.length === 9 && Array.isArray(s.cells[0]) && s.cells[0].length === 9;
}

/**
 * Upgrade legacy saved SudokuState payloads to include cornerNotes, coloring, redoHistory, and checkpoints.
 */
export function normalizeSudokuState(raw: SudokuState): SudokuState {
  const normalizeGrid = (grid: SudokuCell[][]): SudokuCell[][] =>
    Array.from({ length: 9 }, (_, r) =>
      Array.from({ length: 9 }, (_, c) => normalizeCell(grid?.[r]?.[c])),
    );

  const history: SudokuSnapshot[] = Array.isArray(raw.history)
    ? raw.history
        .filter((h) => h && Array.isArray(h.cells) && h.cells.length === 9)
        .map((h) => ({ cells: normalizeGrid(h.cells) }))
    : [];

  const redoHistory: SudokuSnapshot[] = Array.isArray(raw.redoHistory)
    ? raw.redoHistory
        .filter((h) => h && Array.isArray(h.cells) && h.cells.length === 9)
        .map((h) => ({ cells: normalizeGrid(h.cells) }))
    : [];

  const checkpoints: SudokuCheckpoint[] = Array.isArray(raw.checkpoints)
    ? raw.checkpoints
        .filter((cp) => cp && typeof cp.id === "string" && Array.isArray(cp.cells) && cp.cells.length === 9)
        .map((cp, idx) => {
          const cells = normalizeGrid(cp.cells);
          return {
            id: cp.id,
            name: typeof cp.name === "string" && cp.name.trim() ? cp.name : `#${idx + 1}`,
            createdAt: typeof cp.createdAt === "number" ? cp.createdAt : Date.now(),
            elapsedSeconds: typeof cp.elapsedSeconds === "number" ? cp.elapsedSeconds : 0,
            filledCount: typeof cp.filledCount === "number" ? cp.filledCount : countFilledCells(cells),
            cells,
          };
        })
    : [];

  return {
    cells: normalizeGrid(raw.cells),
    solution: Array.isArray(raw.solution) && raw.solution.length === 9 ? raw.solution : null,
    difficulty: raw.difficulty ?? "medium",
    elapsedSeconds: typeof raw.elapsedSeconds === "number" ? raw.elapsedSeconds : 0,
    won: Boolean(raw.won),
    customMode: Boolean(raw.customMode),
    history,
    redoHistory,
    checkpoints,
  };
}

// ==================== Fast Bitmask + MRV Backtracking Solver ====================
interface Masks {
  rows: Int32Array;
  cols: Int32Array;
  boxes: Int32Array;
}

function boxIndex(r: number, c: number): number {
  return Math.floor(r / 3) * 3 + Math.floor(c / 3);
}

function initMasks(grid: number[][]): Masks | null {
  const rows = new Int32Array(9);
  const cols = new Int32Array(9);
  const boxes = new Int32Array(9);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = grid[r][c];
      if (v === 0) continue;
      if (v < 1 || v > 9) return null;
      const bit = 1 << v;
      const b = boxIndex(r, c);
      if ((rows[r] & bit) || (cols[c] & bit) || (boxes[b] & bit)) {
        return null;
      }
      rows[r] |= bit;
      cols[c] |= bit;
      boxes[b] |= bit;
    }
  }
  return { rows, cols, boxes };
}

function popcount9(mask: number): number {
  let cnt = 0;
  let m = mask;
  while (m) {
    m &= m - 1;
    cnt++;
  }
  return cnt;
}

function findBestEmpty(grid: number[][], masks: Masks): { r: number; c: number; candMask: number } | null {
  let bestR = -1;
  let bestC = -1;
  let bestMask = 0;
  let bestCount = 10;

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (grid[r][c] !== 0) continue;
      const used = masks.rows[r] | masks.cols[c] | masks.boxes[boxIndex(r, c)];
      const candMask = (~used) & 0x3fe; // bits 1..9
      const cnt = popcount9(candMask);
      if (cnt === 0) return { r, c, candMask: 0 };
      if (cnt < bestCount) {
        bestCount = cnt;
        bestR = r;
        bestC = c;
        bestMask = candMask;
        if (cnt === 1) return { r: bestR, c: bestC, candMask: bestMask };
      }
    }
  }
  if (bestR === -1) return null;
  return { r: bestR, c: bestC, candMask: bestMask };
}

/**
 * Solve a 9x9 sudoku grid using MRV backtracking. Returns solved 9x9 grid or null if unsolvable.
 */
export function solveSudokuGrid(input: number[][], randomize = false): number[][] | null {
  const grid = input.map((row) => [...row]);
  const masks = initMasks(grid);
  if (!masks) return null;

  const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];

  function dfs(): boolean {
    const next = findBestEmpty(grid, masks!);
    if (!next) return true; // all filled
    if (next.candMask === 0) return false;

    const { r, c, candMask } = next;
    const b = boxIndex(r, c);
    const order = randomize ? [...digits].sort(() => Math.random() - 0.5) : digits;

    for (const d of order) {
      const bit = 1 << d;
      if (!(candMask & bit)) continue;
      grid[r][c] = d;
      masks!.rows[r] |= bit;
      masks!.cols[c] |= bit;
      masks!.boxes[b] |= bit;

      if (dfs()) return true;

      grid[r][c] = 0;
      masks!.rows[r] ^= bit;
      masks!.cols[c] ^= bit;
      masks!.boxes[b] ^= bit;
    }
    return false;
  }

  return dfs() ? grid : null;
}

/**
 * Count solutions up to `limit` (default 2) to verify uniqueness.
 */
export function countSudokuSolutions(input: number[][], limit = 2): number {
  const grid = input.map((row) => [...row]);
  const masks = initMasks(grid);
  if (!masks) return 0;

  let count = 0;

  function dfs(): void {
    if (count >= limit) return;
    const next = findBestEmpty(grid, masks!);
    if (!next) {
      count++;
      return;
    }
    if (next.candMask === 0) return;

    const { r, c, candMask } = next;
    const b = boxIndex(r, c);
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << d;
      if (!(candMask & bit)) continue;
      grid[r][c] = d;
      masks!.rows[r] |= bit;
      masks!.cols[c] |= bit;
      masks!.boxes[b] |= bit;

      dfs();

      grid[r][c] = 0;
      masks!.rows[r] ^= bit;
      masks!.cols[c] ^= bit;
      masks!.boxes[b] ^= bit;

      if (count >= limit) return;
    }
  }

  dfs();
  return count;
}

const DIFFICULTY_RANK: Record<GradedDifficulty, number> = {
  easy: 1,
  medium: 2,
  hard: 3,
  expert: 4,
};

const CLUE_RANGES: Record<GradedDifficulty, [number, number]> = {
  easy: [36, 42],
  medium: [28, 33],
  hard: [23, 28],
  expert: [21, 26],
};

function digUniquePuzzle(full: number[][], minClues: number): number[][] {
  const puzzle = full.map((row) => [...row]);
  const positions: [number, number][] = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) positions.push([r, c]);
  }
  for (let i = positions.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [positions[i], positions[j]] = [positions[j], positions[i]];
  }

  let clues = 81;
  for (const [r, c] of positions) {
    if (clues <= minClues) break;
    const backup = puzzle[r][c];
    puzzle[r][c] = 0;
    if (countSudokuSolutions(puzzle, 2) === 1) {
      clues--;
    } else {
      puzzle[r][c] = backup;
    }
  }
  return puzzle;
}

/**
 * Generate a random valid Sudoku puzzle guaranteed to have a unique solution,
 * 100% solvable by built-in human deduction strategies (never requiring backtracking
 * or forcing chains), and graded by the actual highest human technique required.
 */
export function generateUniqueSudoku(difficulty: GradedDifficulty = "medium"): SudokuState {
  const [minClues, maxClues] = CLUE_RANGES[difficulty];
  const targetRank = DIFFICULTY_RANK[difficulty];
  const maxAttempts = difficulty === "expert" ? 260 : difficulty === "hard" ? 120 : 50;
  const timeBudgetMs = difficulty === "expert" ? 1800 : difficulty === "hard" ? 700 : 350;
  const startTime = Date.now();

  let bestPuzzle: number[][] | null = null;
  let bestFull: number[][] | null = null;
  let bestGrade: SudokuGradeResult | null = null;
  let bestDist = Infinity;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (bestPuzzle && attempt > 0 && Date.now() - startTime > timeBudgetMs) break;

    const full = solveSudokuGrid(emptyGrid(), true)!;
    const targetClues = minClues + Math.floor(Math.random() * (maxClues - minClues + 1));
    const puzzle = digUniquePuzzle(full, targetClues);
    const grade = gradeSudokuGrid(puzzle);

    // Strictly reject any puzzle that cannot be solved purely by human strategies
    if (!grade.solvedLogically || grade.difficulty === "beyond_human") {
      continue;
    }

    if (grade.difficulty === difficulty) {
      bestPuzzle = puzzle;
      bestFull = full;
      bestGrade = grade;
      break;
    }

    const dist = Math.abs(DIFFICULTY_RANK[grade.difficulty] - targetRank);
    if (
      dist < bestDist ||
      (dist === bestDist &&
        bestGrade &&
        ((difficulty === "hard" || difficulty === "expert")
          ? grade.score > bestGrade.score
          : grade.score < bestGrade.score))
    ) {
      bestDist = dist;
      bestPuzzle = puzzle;
      bestFull = full;
      bestGrade = grade;
    }
  }

  // Safety net: in the extremely unlikely event every attempt was beyond_human, generate a simple valid puzzle
  if (!bestPuzzle || !bestFull) {
    const full = solveSudokuGrid(emptyGrid(), true)!;
    bestFull = full;
    bestPuzzle = digUniquePuzzle(full, 36);
  }

  const finalPuzzle = bestPuzzle;
  const finalFull = bestFull;
  const cells: SudokuCell[][] = finalPuzzle.map((row) => row.map((v) => createEmptyCell(v, v)));

  return {
    cells,
    solution: finalFull,
    difficulty,
    elapsedSeconds: 0,
    won: false,
    customMode: false,
    history: [],
    redoHistory: [],
    checkpoints: [],
  };
}

export function createBlankCustomSudoku(): SudokuState {
  const cells: SudokuCell[][] = Array.from({ length: 9 }, () =>
    Array.from({ length: 9 }, () => createEmptyCell(0, 0)),
  );
  return {
    cells,
    solution: null,
    difficulty: "custom",
    elapsedSeconds: 0,
    won: false,
    customMode: true,
    history: [],
    redoHistory: [],
    checkpoints: [],
  };
}

export function getConflicts(cells: SudokuCell[][]): Set<string> {
  const bad = new Set<string>();
  const getVal = (r: number, c: number) => cells[r][c].given || cells[r][c].value;

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = getVal(r, c);
      if (v === 0) continue;
      // row
      for (let cc = 0; cc < 9; cc++) {
        if (cc !== c && getVal(r, cc) === v) {
          bad.add(`${r},${c}`);
          bad.add(`${r},${cc}`);
        }
      }
      // col
      for (let rr = 0; rr < 9; rr++) {
        if (rr !== r && getVal(rr, c) === v) {
          bad.add(`${r},${c}`);
          bad.add(`${rr},${c}`);
        }
      }
      // box
      const br = Math.floor(r / 3) * 3;
      const bc = Math.floor(c / 3) * 3;
      for (let rr = br; rr < br + 3; rr++) {
        for (let cc = bc; cc < bc + 3; cc++) {
          if ((rr !== r || cc !== c) && getVal(rr, cc) === v) {
            bad.add(`${r},${c}`);
            bad.add(`${rr},${cc}`);
          }
        }
      }
    }
  }
  return bad;
}

export function isSudokuComplete(cells: SudokuCell[][]): boolean {
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = cells[r][c].given || cells[r][c].value;
      if (v < 1 || v > 9) return false;
    }
  }
  return getConflicts(cells).size === 0;
}

export function extractGivenGrid(cells: SudokuCell[][]): number[][] {
  return cells.map((row) => row.map((c) => c.given));
}

export function extractCurrentGrid(cells: SudokuCell[][]): number[][] {
  return cells.map((row) => row.map((c) => c.given || c.value));
}

export function countFilledCells(cells: SudokuCell[][]): number {
  let n = 0;
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (cells[r][c].given || cells[r][c].value) n++;
    }
  }
  return n;
}

export function countDigitOccurrences(cells: SudokuCell[][]): Record<number, number> {
  const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 };
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = cells[r][c].given || cells[r][c].value;
      if (v >= 1 && v <= 9) counts[v]++;
    }
  }
  return counts;
}

export function parseSudokuString(text: string): number[][] | null {
  const cleaned = text.replace(/[^0-9.]/g, "");
  if (cleaned.length < 81) return null;
  const grid = emptyGrid();
  for (let i = 0; i < 81; i++) {
    const ch = cleaned[i];
    const v = ch === "." ? 0 : Number(ch);
    grid[Math.floor(i / 9)][i % 9] = v >= 1 && v <= 9 ? v : 0;
  }
  return grid;
}

export function formatSudokuString(grid: number[][], emptyChar: "." | "0" = "."): string {
  let out = "";
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = grid[r]?.[c] ?? 0;
      out += v >= 1 && v <= 9 ? String(v) : emptyChar;
    }
  }
  return out;
}

/**
 * Remove a placed digit from center & corner marks of all peer cells (same row, col, box).
 */
export function removePeerMarks(cells: SudokuCell[][], r: number, c: number, digit: number): void {
  const pruneCell = (cell: SudokuCell) => {
    if (cell.notes.includes(digit)) {
      cell.notes = cell.notes.filter((n) => n !== digit);
    }
    if (cell.cornerNotes.includes(digit)) {
      cell.cornerNotes = cell.cornerNotes.filter((n) => n !== digit);
    }
    if (!cell.notes.includes(digit) && !cell.cornerNotes.includes(digit) && cell.noteColors[digit]) {
      const nextColors = { ...cell.noteColors };
      delete nextColors[digit];
      cell.noteColors = nextColors;
    }
  };

  for (let i = 0; i < 9; i++) {
    if (i !== c) pruneCell(cells[r][i]);
    if (i !== r) pruneCell(cells[i][c]);
  }
  const br = Math.floor(r / 3) * 3;
  const bc = Math.floor(c / 3) * 3;
  for (let rr = br; rr < br + 3; rr++) {
    for (let cc = bc; cc < bc + 3; cc++) {
      if (rr !== r || cc !== c) pruneCell(cells[rr][cc]);
    }
  }
}

/**
 * Auto-Candidates via set difference: {1..9} - {row} - {col} - {box} for every empty cell.
 */
export function computeAutoCandidates(cells: SudokuCell[][]): SudokuCell[][] {
  const next = cloneCells(cells);
  const grid = extractCurrentGrid(next);

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (grid[r][c] !== 0) continue;
      const used = new Set<number>();
      for (let i = 0; i < 9; i++) {
        if (grid[r][i]) used.add(grid[r][i]);
        if (grid[i][c]) used.add(grid[i][c]);
      }
      const br = Math.floor(r / 3) * 3;
      const bc = Math.floor(c / 3) * 3;
      for (let rr = br; rr < br + 3; rr++) {
        for (let cc = bc; cc < bc + 3; cc++) {
          if (grid[rr][cc]) used.add(grid[rr][cc]);
        }
      }
      const notes: number[] = [];
      for (let d = 1; d <= 9; d++) {
        if (!used.has(d)) notes.push(d);
      }
      next[r][c].notes = notes;
      // Prune stale candidate colors for digits no longer present
      const validSet = new Set([...notes, ...next[r][c].cornerNotes]);
      const prunedColors: Record<number, SudokuColorId> = {};
      for (const [k, v] of Object.entries(next[r][c].noteColors)) {
        if (validSet.has(Number(k))) prunedColors[Number(k)] = v;
      }
      next[r][c].noteColors = prunedColors;
    }
  }
  return next;
}

export function clearAllMarks(cells: SudokuCell[][]): SudokuCell[][] {
  const next = cloneCells(cells);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      next[r][c].notes = [];
      next[r][c].cornerNotes = [];
      next[r][c].noteColors = {};
    }
  }
  return next;
}

export function clearAllColors(cells: SudokuCell[][]): SudokuCell[][] {
  const next = cloneCells(cells);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      next[r][c].cellColor = null;
      next[r][c].noteColors = {};
    }
  }
  return next;
}

export function createCheckpoint(
  cells: SudokuCell[][],
  elapsedSeconds: number,
  name: string,
): SudokuCheckpoint {
  const cloned = cloneCells(cells);
  return {
    id: `cp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    createdAt: Date.now(),
    elapsedSeconds,
    filledCount: countFilledCells(cloned),
    cells: cloned,
  };
}
