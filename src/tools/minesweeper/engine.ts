export type MinesweeperPreset = "beginner" | "intermediate" | "expert" | "custom";
export type CellMark = "none" | "flag" | "question";
export type MinesweeperStatus = "ready" | "playing" | "won" | "lost";

export interface MineCell {
  mine: boolean;
  revealed: boolean;
  mark: CellMark;
  adjacent: number;
  exploded?: boolean;
}

export interface MinesweeperState {
  preset: MinesweeperPreset;
  rows: number;
  cols: number;
  mines: number;
  board: MineCell[][];
  generated: boolean;
  status: MinesweeperStatus;
  elapsedSeconds: number;
  revealedCount: number;
  flaggedCount: number;
}

export const MINESWEEPER_PRESETS: Record<Exclude<MinesweeperPreset, "custom">, { rows: number; cols: number; mines: number }> = {
  beginner: { rows: 9, cols: 9, mines: 10 },
  intermediate: { rows: 16, cols: 16, mines: 40 },
  expert: { rows: 16, cols: 30, mines: 99 },
};

export function createEmptyMinesweeper(
  preset: MinesweeperPreset = "beginner",
  customRows = 12,
  customCols = 16,
  customMines = 30,
): MinesweeperState {
  const cfg =
    preset === "custom"
      ? {
          rows: Math.max(9, Math.min(24, Math.floor(customRows))),
          cols: Math.max(9, Math.min(30, Math.floor(customCols))),
          mines: customMines,
        }
      : MINESWEEPER_PRESETS[preset];

  const maxMines = Math.max(1, cfg.rows * cfg.cols - 9);
  const mines = Math.max(1, Math.min(maxMines, Math.floor(cfg.mines)));

  const board: MineCell[][] = Array.from({ length: cfg.rows }, () =>
    Array.from({ length: cfg.cols }, () => ({
      mine: false,
      revealed: false,
      mark: "none",
      adjacent: 0,
    })),
  );

  return {
    preset,
    rows: cfg.rows,
    cols: cfg.cols,
    mines,
    board,
    generated: false,
    status: "ready",
    elapsedSeconds: 0,
    revealedCount: 0,
    flaggedCount: 0,
  };
}

export function isValidMinesweeperState(raw: unknown): raw is MinesweeperState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<MinesweeperState>;
  return (
    typeof s.rows === "number" &&
    typeof s.cols === "number" &&
    typeof s.mines === "number" &&
    Array.isArray(s.board) &&
    s.board.length === s.rows
  );
}

function getNeighbors(rows: number, cols: number, r: number, c: number): [number, number][] {
  const out: [number, number][] = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) out.push([nr, nc]);
    }
  }
  return out;
}

function cloneBoard(board: MineCell[][]): MineCell[][] {
  return board.map((row) => row.map((cell) => ({ ...cell })));
}

function placeMines(board: MineCell[][], rows: number, cols: number, mines: number, safeR: number, safeC: number): void {
  const safeSet = new Set<string>();
  safeSet.add(`${safeR},${safeC}`);
  const preferExcludeNeighbors = rows * cols - 9 >= mines;
  if (preferExcludeNeighbors) {
    for (const [nr, nc] of getNeighbors(rows, cols, safeR, safeC)) {
      safeSet.add(`${nr},${nc}`);
    }
  }

  const candidates: [number, number][] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!safeSet.has(`${r},${c}`)) candidates.push([r, c]);
    }
  }

  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }

  for (let i = 0; i < Math.min(mines, candidates.length); i++) {
    const [r, c] = candidates[i];
    board[r][c].mine = true;
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (board[r][c].mine) continue;
      let count = 0;
      for (const [nr, nc] of getNeighbors(rows, cols, r, c)) {
        if (board[nr][nc].mine) count++;
      }
      board[r][c].adjacent = count;
    }
  }
}

function floodReveal(board: MineCell[][], rows: number, cols: number, startR: number, startC: number): number {
  let newlyRevealed = 0;
  const queue: [number, number][] = [[startR, startC]];
  while (queue.length > 0) {
    const [r, c] = queue.shift()!;
    const cell = board[r][c];
    if (cell.revealed || cell.mark === "flag") continue;
    cell.revealed = true;
    cell.mark = "none";
    newlyRevealed++;
    if (cell.adjacent === 0 && !cell.mine) {
      for (const [nr, nc] of getNeighbors(rows, cols, r, c)) {
        const n = board[nr][nc];
        if (!n.revealed && n.mark !== "flag" && !n.mine) {
          queue.push([nr, nc]);
        }
      }
    }
  }
  return newlyRevealed;
}

function finalizeResult(state: MinesweeperState): MinesweeperState {
  const safeTotal = state.rows * state.cols - state.mines;
  if (state.status === "playing" && state.revealedCount >= safeTotal) {
    state.status = "won";
    let flags = 0;
    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        if (state.board[r][c].mine) {
          state.board[r][c].mark = "flag";
          flags++;
        }
      }
    }
    state.flaggedCount = flags;
  }
  return state;
}

export function revealCell(state: MinesweeperState, r: number, c: number): MinesweeperState {
  if (state.status === "won" || state.status === "lost") return state;
  const origCell = state.board[r]?.[c];
  if (!origCell || origCell.revealed || origCell.mark === "flag") return state;

  const board = cloneBoard(state.board);
  let generated = state.generated;
  if (!generated) {
    placeMines(board, state.rows, state.cols, state.mines, r, c);
    generated = true;
  }

  const target = board[r][c];
  if (target.mine) {
    target.revealed = true;
    target.exploded = true;
    for (let row = 0; row < state.rows; row++) {
      for (let col = 0; col < state.cols; col++) {
        if (board[row][col].mine && board[row][col].mark !== "flag") {
          board[row][col].revealed = true;
        }
      }
    }
    return {
      ...state,
      board,
      generated,
      status: "lost",
    };
  }

  const added = floodReveal(board, state.rows, state.cols, r, c);
  return finalizeResult({
    ...state,
    board,
    generated,
    status: "playing",
    revealedCount: state.revealedCount + added,
  });
}

export function toggleMark(state: MinesweeperState, r: number, c: number): MinesweeperState {
  if (state.status === "won" || state.status === "lost") return state;
  const orig = state.board[r]?.[c];
  if (!orig || orig.revealed) return state;

  const board = cloneBoard(state.board);
  const cell = board[r][c];
  let flaggedCount = state.flaggedCount;

  if (cell.mark === "none") {
    cell.mark = "flag";
    flaggedCount += 1;
  } else if (cell.mark === "flag") {
    cell.mark = "question";
    flaggedCount -= 1;
  } else {
    cell.mark = "none";
  }

  return {
    ...state,
    board,
    flaggedCount,
  };
}

export function chordReveal(state: MinesweeperState, r: number, c: number): MinesweeperState {
  if (state.status !== "playing") return state;
  const cell = state.board[r]?.[c];
  if (!cell || !cell.revealed || cell.adjacent <= 0) return state;

  const neighbors = getNeighbors(state.rows, state.cols, r, c);
  const adjFlags = neighbors.filter(([nr, nc]) => state.board[nr][nc].mark === "flag").length;
  if (adjFlags !== cell.adjacent) return state;

  let next = state;
  for (const [nr, nc] of neighbors) {
    if (!next.board[nr][nc].revealed && next.board[nr][nc].mark !== "flag") {
      next = revealCell(next, nr, nc);
      if (next.status === "lost") break;
    }
  }
  return next;
}
