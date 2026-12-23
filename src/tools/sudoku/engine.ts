export type SudokuDifficulty = "easy" | "medium" | "hard" | "expert" | "custom";

export interface SudokuCell {
  given: number; // 0 = empty, 1..9 = fixed initial clue
  value: number; // 0 = empty, 1..9 = user/AI filled
  notes: number[]; // multi-digit temporary notes (0..9)
}

export interface SudokuSnapshot {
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
}

function emptyGrid(): number[][] {
  return Array.from({ length: 9 }, () => Array(9).fill(0));
}

export function cloneCells(cells: SudokuCell[][]): SudokuCell[][] {
  return cells.map((row) =>
    row.map((c) => ({
      given: c.given,
      value: c.value,
      notes: [...c.notes],
    })),
  );
}

export function isValidSudokuState(raw: unknown): raw is SudokuState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<SudokuState>;
  return Array.isArray(s.cells) && s.cells.length === 9 && Array.isArray(s.cells[0]) && s.cells[0].length === 9;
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

const TARGET_CLUES: Record<Exclude<SudokuDifficulty, "custom">, number> = {
  easy: 38,
  medium: 31,
  hard: 26,
  expert: 22,
};

/**
 * Generate a random valid Sudoku puzzle guaranteed to have a unique solution.
 */
export function generateUniqueSudoku(difficulty: Exclude<SudokuDifficulty, "custom"> = "medium"): SudokuState {
  const full = solveSudokuGrid(emptyGrid(), true)!;
  const puzzle = full.map((row) => [...row]);

  const positions: [number, number][] = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) positions.push([r, c]);
  }
  for (let i = positions.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [positions[i], positions[j]] = [positions[j], positions[i]];
  }

  const targetClues = TARGET_CLUES[difficulty];
  let clues = 81;

  for (const [r, c] of positions) {
    if (clues <= targetClues) break;
    const backup = puzzle[r][c];
    puzzle[r][c] = 0;
    if (countSudokuSolutions(puzzle, 2) === 1) {
      clues--;
    } else {
      puzzle[r][c] = backup;
    }
  }

  const cells: SudokuCell[][] = puzzle.map((row) =>
    row.map((v) => ({
      given: v,
      value: v,
      notes: [],
    })),
  );

  return {
    cells,
    solution: full,
    difficulty,
    elapsedSeconds: 0,
    won: false,
    customMode: false,
    history: [],
  };
}

export function createBlankCustomSudoku(): SudokuState {
  const cells: SudokuCell[][] = Array.from({ length: 9 }, () =>
    Array.from({ length: 9 }, () => ({
      given: 0,
      value: 0,
      notes: [],
    })),
  );
  return {
    cells,
    solution: null,
    difficulty: "custom",
    elapsedSeconds: 0,
    won: false,
    customMode: true,
    history: [],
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
    }
  }
  return next;
}
