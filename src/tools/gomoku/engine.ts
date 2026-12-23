export type GomokuStone = 0 | 1 | 2; // 0=empty, 1=black, 2=white
export type GomokuDifficulty = "easy" | "medium" | "hard" | "master";
export type GomokuMode = "ai" | "pvp";

export const GOMOKU_SIZE = 15;

export interface GomokuState {
  board: GomokuStone[][];
  turn: 1 | 2;
  moves: [number, number][];
  status: "playing" | "win" | "draw";
  winner: 1 | 2 | null;
  winLine: [number, number][];
  mode: GomokuMode;
  difficulty: GomokuDifficulty;
  playerStone: 1 | 2;
}

export function createNewGomoku(
  mode: GomokuMode = "ai",
  difficulty: GomokuDifficulty = "medium",
  playerStone: 1 | 2 = 1,
): GomokuState {
  return {
    board: Array.from({ length: GOMOKU_SIZE }, () => Array<GomokuStone>(GOMOKU_SIZE).fill(0)),
    turn: 1,
    moves: [],
    status: "playing",
    winner: null,
    winLine: [],
    mode,
    difficulty,
    playerStone,
  };
}

export function isValidGomokuState(raw: unknown): raw is GomokuState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<GomokuState>;
  return Array.isArray(s.board) && s.board.length === GOMOKU_SIZE && Array.isArray(s.moves);
}

const DIRS: [number, number][] = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

export function checkWinAt(board: GomokuStone[][], r: number, c: number): [number, number][] | null {
  const stone = board[r][c];
  if (stone === 0) return null;
  for (const [dr, dc] of DIRS) {
    const line: [number, number][] = [[r, c]];
    for (let k = 1; k < 5; k++) {
      const nr = r + dr * k;
      const nc = c + dc * k;
      if (nr < 0 || nr >= GOMOKU_SIZE || nc < 0 || nc >= GOMOKU_SIZE || board[nr][nc] !== stone) break;
      line.push([nr, nc]);
    }
    for (let k = 1; k < 5; k++) {
      const nr = r - dr * k;
      const nc = c - dc * k;
      if (nr < 0 || nr >= GOMOKU_SIZE || nc < 0 || nc >= GOMOKU_SIZE || board[nr][nc] !== stone) break;
      line.unshift([nr, nc]);
    }
    if (line.length >= 5) return line;
  }
  return null;
}

export function placeGomokuStone(state: GomokuState, r: number, c: number): GomokuState | null {
  if (state.status !== "playing") return null;
  if (r < 0 || r >= GOMOKU_SIZE || c < 0 || c >= GOMOKU_SIZE) return null;
  if (state.board[r][c] !== 0) return null;

  const board = state.board.map((row) => [...row]);
  board[r][c] = state.turn;
  const moves: [number, number][] = [...state.moves, [r, c]];
  const winLine = checkWinAt(board, r, c);

  let status: GomokuState["status"] = "playing";
  let winner: 1 | 2 | null = null;
  if (winLine) {
    status = "win";
    winner = state.turn;
  } else if (moves.length >= GOMOKU_SIZE * GOMOKU_SIZE) {
    status = "draw";
  }

  return {
    ...state,
    board,
    moves,
    turn: state.turn === 1 ? 2 : 1,
    status,
    winner,
    winLine: winLine ?? [],
  };
}

export function undoGomokuMove(state: GomokuState, steps = 1): GomokuState {
  if (state.moves.length === 0) return state;
  const count = Math.min(steps, state.moves.length);
  const nextMoves = state.moves.slice(0, state.moves.length - count);
  const board = Array.from({ length: GOMOKU_SIZE }, () => Array<GomokuStone>(GOMOKU_SIZE).fill(0));
  nextMoves.forEach(([r, c], idx) => {
    board[r][c] = idx % 2 === 0 ? 1 : 2;
  });
  return {
    ...state,
    board,
    moves: nextMoves,
    turn: nextMoves.length % 2 === 0 ? 1 : 2,
    status: "playing",
    winner: null,
    winLine: [],
  };
}

// ==================== Gomoku Threat Heuristic + Alpha-Beta AI ====================
function evaluatePointForStone(board: GomokuStone[][], r: number, c: number, stone: 1 | 2): number {
  let total = 0;
  for (const [dr, dc] of DIRS) {
    let count = 1;
    let openEnds = 0;

    // Forward
    let nr = r + dr;
    let nc = c + dc;
    while (nr >= 0 && nr < GOMOKU_SIZE && nc >= 0 && nc < GOMOKU_SIZE && board[nr][nc] === stone) {
      count++;
      nr += dr;
      nc += dc;
    }
    if (nr >= 0 && nr < GOMOKU_SIZE && nc >= 0 && nc < GOMOKU_SIZE && board[nr][nc] === 0) {
      openEnds++;
    }

    // Backward
    nr = r - dr;
    nc = c - dc;
    while (nr >= 0 && nr < GOMOKU_SIZE && nc >= 0 && nc < GOMOKU_SIZE && board[nr][nc] === stone) {
      count++;
      nr -= dr;
      nc -= dc;
    }
    if (nr >= 0 && nr < GOMOKU_SIZE && nc >= 0 && nc < GOMOKU_SIZE && board[nr][nc] === 0) {
      openEnds++;
    }

    if (count >= 5) total += 1000000;
    else if (count === 4) total += openEnds === 2 ? 120000 : openEnds === 1 ? 14000 : 0;
    else if (count === 3) total += openEnds === 2 ? 10000 : openEnds === 1 ? 1200 : 0;
    else if (count === 2) total += openEnds === 2 ? 800 : openEnds === 1 ? 120 : 0;
    else if (count === 1 && openEnds === 2) total += 20;
  }
  return total;
}

function getCandidateMoves(board: GomokuStone[][], aiStone: 1 | 2, maxCount: number): [number, number][] {
  const oppStone: 1 | 2 = aiStone === 1 ? 2 : 1;
  const visited = new Uint8Array(GOMOKU_SIZE * GOMOKU_SIZE);
  const candidates: { r: number; c: number; score: number }[] = [];
  let hasStone = false;

  for (let r = 0; r < GOMOKU_SIZE; r++) {
    for (let c = 0; c < GOMOKU_SIZE; c++) {
      if (board[r][c] === 0) continue;
      hasStone = true;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= GOMOKU_SIZE || nc < 0 || nc >= GOMOKU_SIZE) continue;
          if (board[nr][nc] !== 0) continue;
          const idx = nr * GOMOKU_SIZE + nc;
          if (visited[idx]) continue;
          visited[idx] = 1;
          const atk = evaluatePointForStone(board, nr, nc, aiStone);
          const def = evaluatePointForStone(board, nr, nc, oppStone);
          const centerBias = 14 - (Math.abs(nr - 7) + Math.abs(nc - 7));
          candidates.push({ r: nr, c: nc, score: atk * 1.1 + def + centerBias });
        }
      }
    }
  }

  if (!hasStone) return [[7, 7]];
  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, maxCount).map((x) => [x.r, x.c]);
}

function evaluateLineScore(count: number, openEnds: number): number {
  if (count >= 5) return 1000000;
  if (count === 4) return openEnds === 2 ? 100000 : openEnds === 1 ? 12000 : 0;
  if (count === 3) return openEnds === 2 ? 8000 : openEnds === 1 ? 1000 : 0;
  if (count === 2) return openEnds === 2 ? 600 : openEnds === 1 ? 80 : 0;
  return 0;
}

function evaluateBoard(board: GomokuStone[][], side: 1 | 2): number {
  let myScore = 0;
  let oppScore = 0;
  const oppStone: 1 | 2 = side === 1 ? 2 : 1;

  for (let r = 0; r < GOMOKU_SIZE; r++) {
    for (let c = 0; c < GOMOKU_SIZE; c++) {
      const st = board[r][c];
      if (st === 0) continue;
      for (const [dr, dc] of DIRS) {
        // Only count starting from beginning of a contiguous run
        const pr = r - dr;
        const pc = c - dc;
        if (pr >= 0 && pr < GOMOKU_SIZE && pc >= 0 && pc < GOMOKU_SIZE && board[pr][pc] === st) {
          continue;
        }
        let len = 1;
        let nr = r + dr;
        let nc = c + dc;
        while (nr >= 0 && nr < GOMOKU_SIZE && nc >= 0 && nc < GOMOKU_SIZE && board[nr][nc] === st) {
          len++;
          nr += dr;
          nc += dc;
        }
        let openEnds = 0;
        if (pr >= 0 && pr < GOMOKU_SIZE && pc >= 0 && pc < GOMOKU_SIZE && board[pr][pc] === 0) openEnds++;
        if (nr >= 0 && nr < GOMOKU_SIZE && nc >= 0 && nc < GOMOKU_SIZE && board[nr][nc] === 0) openEnds++;
        const pts = evaluateLineScore(len, openEnds);
        if (st === side) myScore += pts;
        else if (st === oppStone) oppScore += pts * 1.05;
      }
    }
  }
  return myScore - oppScore;
}

function negamax(
  board: GomokuStone[][],
  side: 1 | 2,
  depth: number,
  alpha: number,
  beta: number,
  branchLimit: number,
  deadline: number,
): number {
  if (depth <= 0 || Date.now() > deadline) {
    return evaluateBoard(board, side);
  }
  const candidates = getCandidateMoves(board, side, branchLimit);
  if (candidates.length === 0) return 0;

  let best = -Infinity;
  const oppStone: 1 | 2 = side === 1 ? 2 : 1;
  for (const [r, c] of candidates) {
    board[r][c] = side;
    let score: number;
    if (checkWinAt(board, r, c)) {
      score = 900000 + depth * 1000;
    } else {
      score = -negamax(board, oppStone, depth - 1, -beta, -alpha, branchLimit, deadline);
    }
    board[r][c] = 0;

    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return best;
}

export function findBestGomokuMove(
  board: GomokuStone[][],
  side: 1 | 2,
  difficulty: GomokuDifficulty,
): [number, number] | null {
  const work = board.map((row) => [...row]);
  const cfg = {
    easy: { depth: 1, branch: 12, timeMs: 250, noise: 2500 },
    medium: { depth: 2, branch: 12, timeMs: 600, noise: 300 },
    hard: { depth: 3, branch: 12, timeMs: 1200, noise: 0 },
    master: { depth: 4, branch: 10, timeMs: 2000, noise: 0 },
  }[difficulty];

  const candidates = getCandidateMoves(work, side, cfg.branch);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const oppStone: 1 | 2 = side === 1 ? 2 : 1;

  // Immediate win check
  for (const [r, c] of candidates) {
    work[r][c] = side;
    const win = checkWinAt(work, r, c);
    work[r][c] = 0;
    if (win) return [r, c];
  }
  // Immediate block check
  for (const [r, c] of candidates) {
    work[r][c] = oppStone;
    const oppWin = checkWinAt(work, r, c);
    work[r][c] = 0;
    if (oppWin) return [r, c];
  }

  const deadline = Date.now() + cfg.timeMs;
  const scored: { move: [number, number]; score: number }[] = [];
  let alpha = -Infinity;

  for (const [r, c] of candidates) {
    if (Date.now() > deadline && scored.length > 0) break;
    work[r][c] = side;
    const score = -negamax(work, oppStone, cfg.depth - 1, -Infinity, -alpha, cfg.branch, deadline);
    work[r][c] = 0;
    scored.push({ move: [r, c], score });
    if (score > alpha) alpha = score;
  }

  scored.sort((a, b) => b.score - a.score);
  if (cfg.noise > 0 && scored.length > 1) {
    const top = scored[0].score;
    const near = scored.filter((s) => s.score >= top - cfg.noise);
    return near[Math.floor(Math.random() * near.length)].move;
  }
  return scored[0]?.move ?? candidates[0];
}
