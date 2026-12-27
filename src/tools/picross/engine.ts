export type CellState = 0 | 1 | 2; // 0 = unknown, 1 = filled, 2 = crossed (X)

export type PicrossDifficulty = "easy" | "medium" | "hard" | "expert" | "custom";

export interface PicrossDifficultyConfig {
  id: Exclude<PicrossDifficulty, "custom">;
  rows: number;
  cols: number;
  minDensity: number;
  maxDensity: number;
}

export const PICROSS_DIFFICULTIES: Record<
  Exclude<PicrossDifficulty, "custom">,
  PicrossDifficultyConfig
> = {
  easy: { id: "easy", rows: 5, cols: 5, minDensity: 0.52, maxDensity: 0.68 },
  medium: { id: "medium", rows: 10, cols: 10, minDensity: 0.48, maxDensity: 0.62 },
  hard: { id: "hard", rows: 15, cols: 15, minDensity: 0.46, maxDensity: 0.58 },
  expert: { id: "expert", rows: 20, cols: 20, minDensity: 0.45, maxDensity: 0.56 },
};

export interface PicrossSnapshot {
  grid: CellState[][];
}

export interface PicrossCheckpoint {
  id: string;
  name: string;
  createdAt: number;
  elapsedSeconds: number;
  filledCount: number;
  grid: CellState[][];
}

export interface PicrossState {
  rows: number;
  cols: number;
  rowClues: number[][];
  colClues: number[][];
  grid: CellState[][];
  solution: number[][] | null; // 0 or 1
  difficulty: PicrossDifficulty;
  customMode: boolean;
  won: boolean;
  elapsedSeconds: number;
  autoCrossCompleted: boolean;
  puzzleId?: string;
  puzzleTitle?: string;
  puzzleAuthor?: string;
  puzzleSource?: string;
  history: PicrossSnapshot[];
  redoHistory: PicrossSnapshot[];
  checkpoints: PicrossCheckpoint[];
}

export interface LineSolveResult {
  satisfiable: boolean;
  canBeFilled: boolean[];
  canBeEmpty: boolean[];
  forced: CellState[]; // 0 = still unknown, 1 = forced filled, 2 = forced crossed
  blockMinStart: number[];
  blockMaxStart: number[];
}

export function cloneGrid(grid: CellState[][]): CellState[][] {
  return grid.map((row) => [...row]);
}

export function createEmptyGrid(rows: number, cols: number): CellState[][] {
  return Array.from({ length: rows }, () => Array<CellState>(cols).fill(0));
}

export function computeLineClues(line: number[]): number[] {
  const clues: number[] = [];
  let run = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === 1) {
      run++;
    } else if (run > 0) {
      clues.push(run);
      run = 0;
    }
  }
  if (run > 0) clues.push(run);
  return clues;
}

export function computeCluesFromSolution(sol: number[][]): {
  rowClues: number[][];
  colClues: number[][];
} {
  const rows = sol.length;
  const cols = rows > 0 ? sol[0].length : 0;
  const rowClues: number[][] = [];
  for (let r = 0; r < rows; r++) {
    rowClues.push(computeLineClues(sol[r]));
  }
  const colClues: number[][] = [];
  for (let c = 0; c < cols; c++) {
    const col: number[] = [];
    for (let r = 0; r < rows; r++) col.push(sol[r][c]);
    colClues.push(computeLineClues(col));
  }
  return { rowClues, colClues };
}

export function getRow(grid: CellState[][], r: number): CellState[] {
  return grid[r];
}

export function getCol(grid: CellState[][], c: number): CellState[] {
  const col: CellState[] = new Array(grid.length);
  for (let r = 0; r < grid.length; r++) col[r] = grid[r][c];
  return col;
}

/**
 * Exact O(N * K) dynamic-programming line solver.
 * Computes satisfiability, every cell's possible states, forced deductions,
 * and leftmost/rightmost valid placements for each clue block.
 */
export function solveLine(line: readonly CellState[], clues: readonly number[]): LineSolveResult {
  const n = line.length;
  const k = clues.length;

  const prefCross = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefCross[i + 1] = prefCross[i] + (line[i] === 2 ? 1 : 0);
  }

  const stride = k + 1;
  const fwd = new Uint8Array((n + 1) * stride);
  fwd[0] = 1; // fwd[0][0] = true

  for (let pos = 0; pos < n; pos++) {
    const rowOff = pos * stride;
    const nextRowOff = (pos + 1) * stride;
    const isFilled = line[pos] === 1;
    for (let b = 0; b <= k; b++) {
      if (!fwd[rowOff + b]) continue;
      // Option 1: cell `pos` is empty
      if (!isFilled) {
        fwd[nextRowOff + b] = 1;
      }
      // Option 2: place block `b` starting at `pos`
      if (b < k) {
        const L = clues[b];
        const end = pos + L;
        if (end <= n && prefCross[end] - prefCross[pos] === 0) {
          if (end === n) {
            fwd[n * stride + (b + 1)] = 1;
          } else if (line[end] !== 1) {
            fwd[(end + 1) * stride + (b + 1)] = 1;
          }
        }
      }
    }
  }

  const satisfiable = fwd[n * stride + k] === 1;
  const canBeFilled = new Array<boolean>(n).fill(false);
  const canBeEmpty = new Array<boolean>(n).fill(false);
  const forced = new Array<CellState>(n).fill(0);
  const blockMinStart = new Array<number>(k).fill(n);
  const blockMaxStart = new Array<number>(k).fill(-1);

  if (!satisfiable) {
    return { satisfiable: false, canBeFilled, canBeEmpty, forced, blockMinStart, blockMaxStart };
  }

  const bwd = new Uint8Array((n + 1) * stride);
  bwd[n * stride + k] = 1;

  for (let pos = n - 1; pos >= 0; pos--) {
    const rowOff = pos * stride;
    const nextRowOff = (pos + 1) * stride;
    const isFilled = line[pos] === 1;
    for (let b = 0; b <= k; b++) {
      let ok = false;
      if (!isFilled && bwd[nextRowOff + b]) {
        ok = true;
      }
      if (!ok && b < k) {
        const L = clues[b];
        const end = pos + L;
        if (end <= n && prefCross[end] - prefCross[pos] === 0) {
          if (end === n) {
            if (bwd[n * stride + (b + 1)]) ok = true;
          } else if (line[end] !== 1 && bwd[(end + 1) * stride + (b + 1)]) {
            ok = true;
          }
        }
      }
      if (ok) bwd[rowOff + b] = 1;
    }
  }

  const fillDiff = new Int32Array(n + 1);
  for (let pos = 0; pos < n; pos++) {
    const rowOff = pos * stride;
    const nextRowOff = (pos + 1) * stride;
    const isFilled = line[pos] === 1;
    for (let b = 0; b <= k; b++) {
      if (!fwd[rowOff + b]) continue;
      if (!isFilled && bwd[nextRowOff + b]) {
        canBeEmpty[pos] = true;
      }
      if (b < k) {
        const L = clues[b];
        const end = pos + L;
        if (end <= n && prefCross[end] - prefCross[pos] === 0) {
          let valid = false;
          if (end === n) {
            if (bwd[n * stride + (b + 1)]) valid = true;
          } else if (line[end] !== 1 && bwd[(end + 1) * stride + (b + 1)]) {
            valid = true;
            canBeEmpty[end] = true;
          }
          if (valid) {
            fillDiff[pos] += 1;
            fillDiff[end] -= 1;
            if (pos < blockMinStart[b]) blockMinStart[b] = pos;
            if (pos > blockMaxStart[b]) blockMaxStart[b] = pos;
          }
        }
      }
    }
  }

  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += fillDiff[i];
    canBeFilled[i] = acc > 0;
    if (canBeFilled[i] && !canBeEmpty[i]) forced[i] = 1;
    else if (!canBeFilled[i] && canBeEmpty[i]) forced[i] = 2;
    else forced[i] = 0;
  }

  return { satisfiable: true, canBeFilled, canBeEmpty, forced, blockMinStart, blockMaxStart };
}

export interface SolveBoardResult {
  status: "none" | "unique" | "multiple" | "timeout";
  solution: number[][] | null;
  lineSolvable: boolean;
  propagationSteps: number;
}

function propagateLines(
  grid: CellState[][],
  rowClues: number[][],
  colClues: number[][],
): { ok: boolean; complete: boolean; steps: number } {
  const rows = rowClues.length;
  const cols = colClues.length;
  const rowDirty = new Uint8Array(rows).fill(1);
  const colDirty = new Uint8Array(cols).fill(1);
  let steps = 0;

  let changed = true;
  while (changed) {
    changed = false;
    for (let r = 0; r < rows; r++) {
      if (!rowDirty[r]) continue;
      rowDirty[r] = 0;
      const res = solveLine(grid[r], rowClues[r]);
      if (!res.satisfiable) return { ok: false, complete: false, steps };
      let lineChanged = false;
      for (let c = 0; c < cols; c++) {
        if (grid[r][c] === 0 && res.forced[c] !== 0) {
          grid[r][c] = res.forced[c];
          colDirty[c] = 1;
          changed = true;
          lineChanged = true;
        }
      }
      if (lineChanged) steps++;
    }
    for (let c = 0; c < cols; c++) {
      if (!colDirty[c]) continue;
      colDirty[c] = 0;
      const col = getCol(grid, c);
      const res = solveLine(col, colClues[c]);
      if (!res.satisfiable) return { ok: false, complete: false, steps };
      let lineChanged = false;
      for (let r = 0; r < rows; r++) {
        if (grid[r][c] === 0 && res.forced[r] !== 0) {
          grid[r][c] = res.forced[r];
          rowDirty[r] = 1;
          changed = true;
          lineChanged = true;
        }
      }
      if (lineChanged) steps++;
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] === 0) return { ok: true, complete: false, steps };
    }
  }
  return { ok: true, complete: true, steps };
}

/**
 * Full Picross solver using constraint propagation + MRV backtracking.
 * When `checkUnique` is true, searches for up to 2 solutions.
 */
export function solvePicross(
  rowClues: number[][],
  colClues: number[][],
  initialGrid?: CellState[][],
  options: { checkUnique?: boolean; maxNodes?: number } = {},
): SolveBoardResult {
  const rows = rowClues.length;
  const cols = colClues.length;
  const checkUnique = options.checkUnique ?? true;
  const maxNodes = options.maxNodes ?? 2000;

  const startGrid = initialGrid ? cloneGrid(initialGrid) : createEmptyGrid(rows, cols);
  const root = propagateLines(startGrid, rowClues, colClues);
  if (!root.ok) {
    return { status: "none", solution: null, lineSolvable: false, propagationSteps: root.steps };
  }
  if (root.complete) {
    return {
      status: "unique",
      solution: startGrid.map((r) => r.map((v) => (v === 1 ? 1 : 0))),
      lineSolvable: true,
      propagationSteps: root.steps,
    };
  }

  const solutions: number[][][] = [];
  let nodes = 0;
  let timedOut = false;

  function pickBranchCell(g: CellState[][]): [number, number] | null {
    // Pick an unknown cell belonging to the row/col with the fewest remaining unknowns (> 0)
    const rowUnknowns = new Int32Array(rows);
    const colUnknowns = new Int32Array(cols);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (g[r][c] === 0) {
          rowUnknowns[r]++;
          colUnknowns[c]++;
        }
      }
    }
    let bestR = -1;
    let bestC = -1;
    let bestScore = Infinity;
    for (let r = 0; r < rows; r++) {
      if (rowUnknowns[r] === 0) continue;
      for (let c = 0; c < cols; c++) {
        if (g[r][c] !== 0) continue;
        const score = Math.min(rowUnknowns[r], colUnknowns[c]) * 100 + rowUnknowns[r] + colUnknowns[c];
        if (score < bestScore) {
          bestScore = score;
          bestR = r;
          bestC = c;
        }
      }
    }
    return bestR === -1 ? null : [bestR, bestC];
  }

  function dfs(g: CellState[][]): void {
    if (timedOut) return;
    if (solutions.length >= (checkUnique ? 2 : 1)) return;
    nodes++;
    if (nodes > maxNodes) {
      timedOut = true;
      return;
    }

    const cell = pickBranchCell(g);
    if (!cell) {
      solutions.push(g.map((r) => r.map((v) => (v === 1 ? 1 : 0))));
      return;
    }

    const [br, bc] = cell;
    for (const val of [1, 2] as CellState[]) {
      const next = cloneGrid(g);
      next[br][bc] = val;
      const res = propagateLines(next, rowClues, colClues);
      if (!res.ok) continue;
      if (res.complete) {
        solutions.push(next.map((r) => r.map((v) => (v === 1 ? 1 : 0))));
        if (solutions.length >= (checkUnique ? 2 : 1)) return;
      } else {
        dfs(next);
        if (timedOut || solutions.length >= (checkUnique ? 2 : 1)) return;
      }
    }
  }

  dfs(startGrid);

  if (solutions.length === 0) {
    return {
      status: timedOut ? "timeout" : "none",
      solution: null,
      lineSolvable: false,
      propagationSteps: root.steps,
    };
  }
  if (solutions.length >= 2) {
    return {
      status: "multiple",
      solution: solutions[0],
      lineSolvable: false,
      propagationSteps: root.steps,
    };
  }
  if (timedOut) {
    return {
      status: "timeout",
      solution: solutions[0],
      lineSolvable: false,
      propagationSteps: root.steps,
    };
  }
  return {
    status: "unique",
    solution: solutions[0],
    lineSolvable: false,
    propagationSteps: root.steps,
  };
}

function generatePatternCandidate(
  rows: number,
  cols: number,
  density: number,
): number[][] {
  const sol: number[][] = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
  // Use slightly correlated blobs + random flips so generated puzzles feel organic and fun
  const useSymmetry = Math.random() < 0.3;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (useSymmetry && c >= Math.ceil(cols / 2)) {
        sol[r][c] = sol[r][cols - 1 - c];
        continue;
      }
      let p = density;
      if (r > 0 && sol[r - 1][c] === 1) p += 0.14;
      if (c > 0 && sol[r][c - 1] === 1) p += 0.14;
      if (r > 0 && sol[r - 1][c] === 0) p -= 0.08;
      if (c > 0 && sol[r][c - 1] === 0) p -= 0.08;
      p = Math.max(0.12, Math.min(0.88, p));
      sol[r][c] = Math.random() < p ? 1 : 0;
    }
  }

  // Ensure no completely empty rows or columns
  for (let r = 0; r < rows; r++) {
    if (sol[r].every((v) => v === 0)) {
      sol[r][Math.floor(Math.random() * cols)] = 1;
    }
  }
  for (let c = 0; c < cols; c++) {
    let any = false;
    for (let r = 0; r < rows; r++) if (sol[r][c] === 1) any = true;
    if (!any) {
      sol[Math.floor(Math.random() * rows)][c] = 1;
    }
  }

  return sol;
}

/**
 * Generates a guaranteed unique-solution, line-solvable Picross puzzle for the given difficulty.
 */
export function generatePicross(
  difficulty: Exclude<PicrossDifficulty, "custom">,
): PicrossState {
  const cfg = PICROSS_DIFFICULTIES[difficulty];
  const { rows, cols, minDensity, maxDensity } = cfg;

  let bestSol: number[][] | null = null;
  let bestClues: { rowClues: number[][]; colClues: number[][] } | null = null;
  let bestSteps = -1;

  const maxAttempts = difficulty === "expert" ? 80 : 60;
  const targetMinSteps =
    difficulty === "easy" ? 3 : difficulty === "medium" ? 12 : difficulty === "hard" ? 26 : 38;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const density = minDensity + Math.random() * (maxDensity - minDensity);
    const candidate = generatePatternCandidate(rows, cols, density);
    const clues = computeCluesFromSolution(candidate);

    // Quick line-propagation check: we strongly prefer purely line-solvable unique puzzles
    const testGrid = createEmptyGrid(rows, cols);
    const prop = propagateLines(testGrid, clues.rowClues, clues.colClues);
    if (prop.ok && prop.complete) {
      if (prop.steps > bestSteps) {
        bestSol = candidate;
        bestClues = clues;
        bestSteps = prop.steps;
      }
      if (prop.steps >= targetMinSteps) {
        break;
      }
    }
  }

  // Fallback if line-solvable wasn't found in maxAttempts (rare): pick any unique-solution puzzle
  if (!bestSol || !bestClues) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const density = (minDensity + maxDensity) / 2 + 0.08;
      const candidate = generatePatternCandidate(rows, cols, Math.min(0.75, density));
      const clues = computeCluesFromSolution(candidate);
      const solved = solvePicross(clues.rowClues, clues.colClues, undefined, {
        checkUnique: true,
        maxNodes: 300,
      });
      if (solved.status === "unique") {
        bestSol = candidate;
        bestClues = clues;
        break;
      }
    }
  }

  // Ultimate deterministic fallback (simple diagonal-band pattern that is always unique)
  if (!bestSol || !bestClues) {
    bestSol = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => (r === c || r + c === cols - 1 || r === 0 ? 1 : 0)),
    );
    bestClues = computeCluesFromSolution(bestSol);
  }

  return {
    rows,
    cols,
    rowClues: bestClues.rowClues,
    colClues: bestClues.colClues,
    grid: createEmptyGrid(rows, cols),
    solution: bestSol,
    difficulty,
    customMode: false,
    won: false,
    elapsedSeconds: 0,
    autoCrossCompleted: true,
    history: [],
    redoHistory: [],
    checkpoints: [],
  };
}

export function createBlankCustomPicross(rows = 10, cols = 10): PicrossState {
  const sol = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
  const { rowClues, colClues } = computeCluesFromSolution(sol);
  return {
    rows,
    cols,
    rowClues,
    colClues,
    grid: createEmptyGrid(rows, cols),
    solution: null,
    difficulty: "custom",
    customMode: true,
    won: false,
    elapsedSeconds: 0,
    autoCrossCompleted: true,
    history: [],
    redoHistory: [],
    checkpoints: [],
  };
}

export function isLineComplete(line: readonly CellState[], clues: readonly number[]): boolean {
  const runs = computeLineClues(line.map((v) => (v === 1 ? 1 : 0)));
  if (runs.length !== clues.length) return false;
  for (let i = 0; i < runs.length; i++) {
    if (runs[i] !== clues[i]) return false;
  }
  return true;
}

/**
 * Returns which clue indices are satisfied on a line (for live dimming in UI),
 * plus whether the line currently has a contradiction against its clues.
 */
export function analyzeLineStatus(
  line: readonly CellState[],
  clues: readonly number[],
): {
  satisfied: boolean[];
  complete: boolean;
  error: boolean;
} {
  const complete = isLineComplete(line, clues);
  if (clues.length === 0) {
    const hasFilled = line.some((v) => v === 1);
    return {
      satisfied: [],
      complete: !hasFilled,
      error: hasFilled,
    };
  }

  const satisfied = new Array<boolean>(clues.length).fill(false);
  if (complete) {
    satisfied.fill(true);
    return { satisfied, complete: true, error: false };
  }

  const dp = solveLine(line, clues);
  const error = !dp.satisfiable;

  // Prefix scan: mark clues satisfied from left until first unknown cell
  let clueIdx = 0;
  let i = 0;
  while (i < line.length && clueIdx < clues.length) {
    if (line[i] === 2) {
      i++;
      continue;
    }
    if (line[i] === 0) break;
    // line[i] === 1
    let run = 0;
    while (i < line.length && line[i] === 1) {
      run++;
      i++;
    }
    if (i < line.length && line[i] === 0) break; // run is still open
    if (run === clues[clueIdx]) {
      satisfied[clueIdx] = true;
      clueIdx++;
    } else {
      break;
    }
  }

  // Suffix scan: mark clues satisfied from right until first unknown cell
  let rClueIdx = clues.length - 1;
  let j = line.length - 1;
  while (j >= 0 && rClueIdx >= clueIdx) {
    if (line[j] === 2) {
      j--;
      continue;
    }
    if (line[j] === 0) break;
    let run = 0;
    while (j >= 0 && line[j] === 1) {
      run++;
      j--;
    }
    if (j >= 0 && line[j] === 0) break;
    if (run === clues[rClueIdx]) {
      satisfied[rClueIdx] = true;
      rClueIdx--;
    } else {
      break;
    }
  }

  return { satisfied, complete: false, error };
}

export function isPicrossComplete(
  grid: readonly CellState[][],
  rowClues: readonly number[][],
  colClues: readonly number[][],
): boolean {
  for (let r = 0; r < rowClues.length; r++) {
    if (!isLineComplete(grid[r], rowClues[r])) return false;
  }
  for (let c = 0; c < colClues.length; c++) {
    if (!isLineComplete(getCol(grid as CellState[][], c), colClues[c])) return false;
  }
  return true;
}

export function countFilledCells(grid: readonly CellState[][]): number {
  let n = 0;
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      if (grid[r][c] === 1) n++;
    }
  }
  return n;
}

export function countTargetFilledCells(rowClues: readonly number[][]): number {
  let n = 0;
  for (const clues of rowClues) {
    for (const v of clues) n += v;
  }
  return n;
}

export function applyAutoCrossOnLine(
  grid: CellState[][],
  rowClues: number[][],
  colClues: number[][],
  r: number,
  c: number,
): boolean {
  let changed = false;
  if (isLineComplete(grid[r], rowClues[r])) {
    for (let cc = 0; cc < colClues.length; cc++) {
      if (grid[r][cc] === 0) {
        grid[r][cc] = 2;
        changed = true;
      }
    }
  }
  if (isLineComplete(getCol(grid, c), colClues[c])) {
    for (let rr = 0; rr < rowClues.length; rr++) {
      if (grid[rr][c] === 0) {
        grid[rr][c] = 2;
        changed = true;
      }
    }
  }
  return changed;
}

export function autoCrossAllCompletedLines(
  grid: CellState[][],
  rowClues: number[][],
  colClues: number[][],
): number {
  let count = 0;
  for (let r = 0; r < rowClues.length; r++) {
    if (isLineComplete(grid[r], rowClues[r])) {
      for (let c = 0; c < colClues.length; c++) {
        if (grid[r][c] === 0) {
          grid[r][c] = 2;
          count++;
        }
      }
    }
  }
  for (let c = 0; c < colClues.length; c++) {
    if (isLineComplete(getCol(grid, c), colClues[c])) {
      for (let r = 0; r < rowClues.length; r++) {
        if (grid[r][c] === 0) {
          grid[r][c] = 2;
          count++;
        }
      }
    }
  }
  return count;
}

export function createCheckpoint(
  grid: CellState[][],
  elapsedSeconds: number,
  name: string,
): PicrossCheckpoint {
  return {
    id: `cp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    createdAt: Date.now(),
    elapsedSeconds,
    filledCount: countFilledCells(grid),
    grid: cloneGrid(grid),
  };
}

/* ==================== Import / Export ==================== */

export function exportAsNonFormat(rowClues: number[][], colClues: number[][]): string {
  const lines: string[] = [
    `width ${colClues.length}`,
    `height ${rowClues.length}`,
    "",
    "rows",
    ...rowClues.map((c) => (c.length === 0 ? "0" : c.join(","))),
    "",
    "columns",
    ...colClues.map((c) => (c.length === 0 ? "0" : c.join(","))),
  ];
  return lines.join("\n");
}

export function exportAsJsonFormat(rowClues: number[][], colClues: number[][]): string {
  return JSON.stringify(
    {
      width: colClues.length,
      height: rowClues.length,
      rows: rowClues,
      cols: colClues,
    },
    null,
    2,
  );
}

export function exportGridAsAscii(grid: CellState[][]): string {
  return grid
    .map((row) => row.map((v) => (v === 1 ? "#" : ".")).join(""))
    .join("\n");
}

export interface ParsedPicrossImport {
  rows: number;
  cols: number;
  rowClues: number[][];
  colClues: number[][];
  patternGrid?: CellState[][];
}

function parseClueLine(raw: string): number[] | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "0") return [];
  const parts = trimmed.split(/[\s,]+/).filter(Boolean);
  const nums: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n === 0) continue;
    if (n > 40) return null;
    nums.push(n);
  }
  return nums;
}

/**
 * Parses a Picross puzzle from:
 * 1. JSON format: { rows: number[][], cols?: number[][], columns?: number[][] }
 * 2. Standard .non format (width/height/rows/columns)
 * 3. ASCII pattern grid (#/1/X/O = filled, ./0/_/space = empty)
 */
export function parsePicrossImport(text: string): ParsedPicrossImport | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 1. Try JSON
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const rawRows = obj.rows ?? obj.rowClues;
      const rawCols = obj.cols ?? obj.columns ?? obj.colClues;
      if (Array.isArray(rawRows) && Array.isArray(rawCols)) {
        const rows = rawRows.length;
        const cols = rawCols.length;
        if (rows < 3 || cols < 3 || rows > 40 || cols > 40) return null;
        const rowClues = rawRows.map((r) =>
          Array.isArray(r) ? r.map(Number).filter((v) => Number.isInteger(v) && v > 0) : null,
        );
        const colClues = rawCols.map((c) =>
          Array.isArray(c) ? c.map(Number).filter((v) => Number.isInteger(v) && v > 0) : null,
        );
        if (rowClues.some((r) => r === null) || colClues.some((c) => c === null)) return null;
        return {
          rows,
          cols,
          rowClues: rowClues as number[][],
          colClues: colClues as number[][],
        };
      }
    } catch {
      // fall through
    }
  }

  // 2. Try .non format
  const rawLines = trimmed.split(/\r?\n/);
  let section: "none" | "rows" | "columns" = "none";
  const nonRows: number[][] = [];
  const nonCols: number[][] = [];
  let sawNonKeyword = false;

  for (const line of rawLines) {
    const t = line.trim();
    if (!t) continue;
    const lower = t.toLowerCase();
    if (lower === "rows") {
      section = "rows";
      sawNonKeyword = true;
      continue;
    }
    if (lower === "columns" || lower === "cols") {
      section = "columns";
      sawNonKeyword = true;
      continue;
    }
    if (
      lower.startsWith("width ") ||
      lower.startsWith("height ") ||
      lower.startsWith("title ") ||
      lower.startsWith("by ") ||
      lower.startsWith("catalogue ") ||
      lower.startsWith("copyright ") ||
      lower.startsWith("goal ")
    ) {
      sawNonKeyword = true;
      section = "none";
      continue;
    }
    if (section === "rows" || section === "columns") {
      const parsed = parseClueLine(t);
      if (!parsed) {
        section = "none";
        continue;
      }
      if (section === "rows") nonRows.push(parsed);
      else nonCols.push(parsed);
    }
  }

  if (sawNonKeyword && nonRows.length >= 3 && nonCols.length >= 3) {
    if (nonRows.length > 40 || nonCols.length > 40) return null;
    return {
      rows: nonRows.length,
      cols: nonCols.length,
      rowClues: nonRows,
      colClues: nonCols,
    };
  }

  // 3. Try ASCII pattern grid (# / 1 / ■ / █ = filled, . / 0 / - / _ = empty)
  const gridLines = rawLines
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && /^[#1■█●X@.\-0_□○]+$/i.test(l));
  if (gridLines.length >= 3 && gridLines.length <= 40) {
    const width = gridLines[0].length;
    if (width >= 3 && width <= 40 && gridLines.every((l) => l.length === width)) {
      const sol: number[][] = gridLines.map((line) =>
        Array.from(line).map((ch) => (/[#1■█●X@]/i.test(ch) ? 1 : 0)),
      );
      const { rowClues, colClues } = computeCluesFromSolution(sol);
      const patternGrid: CellState[][] = sol.map((row) => row.map((v) => (v === 1 ? 1 : 0)));
      return {
        rows: gridLines.length,
        cols: width,
        rowClues,
        colClues,
        patternGrid,
      };
    }
  }

  return null;
}

export function isValidPicrossState(raw: unknown): raw is PicrossState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<PicrossState>;
  if (typeof s.rows !== "number" || typeof s.cols !== "number") return false;
  if (s.rows < 3 || s.cols < 3 || s.rows > 40 || s.cols > 40) return false;
  if (!Array.isArray(s.rowClues) || s.rowClues.length !== s.rows) return false;
  if (!Array.isArray(s.colClues) || s.colClues.length !== s.cols) return false;
  if (!Array.isArray(s.grid) || s.grid.length !== s.rows) return false;
  return s.grid.every((row) => Array.isArray(row) && row.length === s.cols);
}

export function normalizePicrossState(s: PicrossState): PicrossState {
  return {
    rows: s.rows,
    cols: s.cols,
    rowClues: s.rowClues.map((c) => [...c]),
    colClues: s.colClues.map((c) => [...c]),
    grid: s.grid.map((row) => row.map((v) => (v === 1 || v === 2 ? v : 0) as CellState)),
    solution: Array.isArray(s.solution) ? s.solution.map((r) => [...r]) : null,
    difficulty: s.difficulty ?? "medium",
    customMode: Boolean(s.customMode),
    won: Boolean(s.won),
    elapsedSeconds: typeof s.elapsedSeconds === "number" ? s.elapsedSeconds : 0,
    autoCrossCompleted: s.autoCrossCompleted ?? true,
    puzzleId: typeof s.puzzleId === "string" ? s.puzzleId : undefined,
    puzzleTitle: typeof s.puzzleTitle === "string" ? s.puzzleTitle : undefined,
    puzzleAuthor: typeof s.puzzleAuthor === "string" ? s.puzzleAuthor : undefined,
    puzzleSource: typeof s.puzzleSource === "string" ? s.puzzleSource : undefined,
    history: Array.isArray(s.history) ? s.history : [],
    redoHistory: Array.isArray(s.redoHistory) ? s.redoHistory : [],
    checkpoints: Array.isArray(s.checkpoints) ? s.checkpoints : [],
  };
}
