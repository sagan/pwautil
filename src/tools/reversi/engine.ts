export type ReversiDisc = 0 | 1 | 2; // 0=empty, 1=black, 2=white
export type ReversiDifficulty = "easy" | "medium" | "hard" | "master";
export type ReversiMode = "ai" | "pvp";

export interface ReversiSnapshot {
  board: ReversiDisc[][];
  turn: 1 | 2;
  lastMove: [number, number] | null;
  passedLast: boolean;
  status: "playing" | "finished";
  winner: 1 | 2 | "draw" | null;
  moves: number;
}

export interface ReversiState extends ReversiSnapshot {
  mode: ReversiMode;
  difficulty: ReversiDifficulty;
  playerDisc: 1 | 2;
  history: ReversiSnapshot[];
}

const DIRS: [number, number][] = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

export function createInitialReversiBoard(): ReversiDisc[][] {
  const b: ReversiDisc[][] = Array.from({ length: 8 }, () => Array<ReversiDisc>(8).fill(0));
  b[3][3] = 2;
  b[3][4] = 1;
  b[4][3] = 1;
  b[4][4] = 2;
  return b;
}

export function cloneReversiSnapshot(s: ReversiSnapshot): ReversiSnapshot {
  return {
    board: s.board.map((row) => [...row]),
    turn: s.turn,
    lastMove: s.lastMove ? [s.lastMove[0], s.lastMove[1]] : null,
    passedLast: s.passedLast,
    status: s.status,
    winner: s.winner,
    moves: s.moves,
  };
}

export function createNewReversi(
  mode: ReversiMode = "ai",
  difficulty: ReversiDifficulty = "medium",
  playerDisc: 1 | 2 = 1,
): ReversiState {
  return {
    board: createInitialReversiBoard(),
    turn: 1,
    lastMove: null,
    passedLast: false,
    status: "playing",
    winner: null,
    moves: 0,
    mode,
    difficulty,
    playerDisc,
    history: [],
  };
}

export function isValidReversiState(raw: unknown): raw is ReversiState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<ReversiState>;
  return Array.isArray(s.board) && s.board.length === 8 && (s.turn === 1 || s.turn === 2);
}

export function getFlips(board: ReversiDisc[][], r: number, c: number, disc: 1 | 2): [number, number][] {
  if (board[r][c] !== 0) return [];
  const opp: 1 | 2 = disc === 1 ? 2 : 1;
  const allFlips: [number, number][] = [];

  for (const [dr, dc] of DIRS) {
    const line: [number, number][] = [];
    let nr = r + dr;
    let nc = c + dc;
    while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && board[nr][nc] === opp) {
      line.push([nr, nc]);
      nr += dr;
      nc += dc;
    }
    if (line.length > 0 && nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && board[nr][nc] === disc) {
      allFlips.push(...line);
    }
  }
  return allFlips;
}

export function getValidReversiMoves(board: ReversiDisc[][], disc: 1 | 2): { r: number; c: number; flips: number }[] {
  const out: { r: number; c: number; flips: number }[] = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const flips = getFlips(board, r, c, disc);
      if (flips.length > 0) out.push({ r, c, flips: flips.length });
    }
  }
  return out;
}

export function countDiscs(board: ReversiDisc[][]): { black: number; white: number; empty: number } {
  let black = 0;
  let white = 0;
  let empty = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] === 1) black++;
      else if (board[r][c] === 2) white++;
      else empty++;
    }
  }
  return { black, white, empty };
}

function applyReversiOnBoard(board: ReversiDisc[][], r: number, c: number, disc: 1 | 2): ReversiDisc[][] | null {
  const flips = getFlips(board, r, c, disc);
  if (flips.length === 0) return null;
  const next = board.map((row) => [...row]);
  next[r][c] = disc;
  for (const [fr, fc] of flips) next[fr][fc] = disc;
  return next;
}

export function makeReversiMove(state: ReversiState, r: number, c: number): ReversiState | null {
  if (state.status !== "playing") return null;
  const nextBoard = applyReversiOnBoard(state.board, r, c, state.turn);
  if (!nextBoard) return null;

  const history = [...state.history, cloneReversiSnapshot(state)];
  if (history.length > 70) history.shift();

  const opp: 1 | 2 = state.turn === 1 ? 2 : 1;
  const oppMoves = getValidReversiMoves(nextBoard, opp);
  const myMoves = getValidReversiMoves(nextBoard, state.turn);

  let nextTurn: 1 | 2 = opp;
  let passedLast = false;
  let status: ReversiSnapshot["status"] = "playing";
  let winner: ReversiSnapshot["winner"] = null;

  if (oppMoves.length === 0) {
    if (myMoves.length === 0) {
      status = "finished";
      const counts = countDiscs(nextBoard);
      winner = counts.black > counts.white ? 1 : counts.white > counts.black ? 2 : "draw";
    } else {
      nextTurn = state.turn;
      passedLast = true;
    }
  }

  return {
    ...state,
    board: nextBoard,
    turn: nextTurn,
    lastMove: [r, c],
    passedLast,
    status,
    winner,
    moves: state.moves + 1,
    history,
  };
}

export function undoReversiMove(state: ReversiState, steps = 1): ReversiState {
  if (state.history.length === 0) return state;
  const count = Math.min(steps, state.history.length);
  const history = state.history.slice(0, state.history.length - count);
  const prev = state.history[state.history.length - count];
  return {
    ...state,
    ...cloneReversiSnapshot(prev),
    history,
  };
}

// ==================== Reversi Alpha-Beta + Positional/Mobility + Endgame Solver ====================
const WEIGHTS = [
  [120, -25, 20, 5, 5, 20, -25, 120],
  [-25, -45, -5, -5, -5, -5, -45, -25],
  [20, -5, 15, 3, 3, 15, -5, 20],
  [5, -5, 3, 3, 3, 3, -5, 5],
  [5, -5, 3, 3, 3, 3, -5, 5],
  [20, -5, 15, 3, 3, 15, -5, 20],
  [-25, -45, -5, -5, -5, -5, -45, -25],
  [120, -25, 20, 5, 5, 20, -25, 120],
];

function evaluateReversi(board: ReversiDisc[][], side: 1 | 2): number {
  const opp: 1 | 2 = side === 1 ? 2 : 1;
  let posScore = 0;
  let myCount = 0;
  let oppCount = 0;
  let emptyCount = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] === side) {
        posScore += WEIGHTS[r][c];
        myCount++;
      } else if (board[r][c] === opp) {
        posScore -= WEIGHTS[r][c];
        oppCount++;
      } else {
        emptyCount++;
      }
    }
  }

  if (emptyCount === 0) {
    return (myCount - oppCount) * 1000;
  }

  const myMob = getValidReversiMoves(board, side).length;
  const oppMob = getValidReversiMoves(board, opp).length;
  if (myMob === 0 && oppMob === 0) {
    return (myCount - oppCount) * 1000;
  }

  const mobScore = (myMob - oppMob) * 12;
  const discWeight = emptyCount < 14 ? (myCount - oppCount) * 6 : 0;
  return posScore + mobScore + discWeight;
}

function negamax(
  board: ReversiDisc[][],
  side: 1 | 2,
  depth: number,
  alpha: number,
  beta: number,
  deadline: number,
): number {
  const moves = getValidReversiMoves(board, side);
  const opp: 1 | 2 = side === 1 ? 2 : 1;

  if (moves.length === 0) {
    const oppMoves = getValidReversiMoves(board, opp);
    if (oppMoves.length === 0) {
      const c = countDiscs(board);
      const diff = side === 1 ? c.black - c.white : c.white - c.black;
      return diff * 1000;
    }
    if (depth <= 0 || Date.now() > deadline) return evaluateReversi(board, side);
    return -negamax(board, opp, depth - 1, -beta, -alpha, deadline);
  }

  if (depth <= 0 || Date.now() > deadline) {
    return evaluateReversi(board, side);
  }

  moves.sort((a, b) => WEIGHTS[b.r][b.c] - WEIGHTS[a.r][a.c]);

  let best = -Infinity;
  for (const m of moves) {
    const next = applyReversiOnBoard(board, m.r, m.c, side)!;
    const score = -negamax(next, opp, depth - 1, -beta, -alpha, deadline);
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return best;
}

export function findBestReversiMove(
  board: ReversiDisc[][],
  side: 1 | 2,
  difficulty: ReversiDifficulty,
): [number, number] | null {
  const moves = getValidReversiMoves(board, side);
  if (moves.length === 0) return null;
  if (moves.length === 1) return [moves[0].r, moves[0].c];

  const { empty } = countDiscs(board);
  const cfg = {
    easy: { depth: 1, timeMs: 250, noise: 60 },
    medium: { depth: 3, timeMs: 600, noise: 15 },
    hard: { depth: 5, timeMs: 1200, noise: 0 },
    master: { depth: empty <= 10 ? 10 : 6, timeMs: 2000, noise: 0 },
  }[difficulty];

  const deadline = Date.now() + cfg.timeMs;
  const opp: 1 | 2 = side === 1 ? 2 : 1;
  moves.sort((a, b) => WEIGHTS[b.r][b.c] - WEIGHTS[a.r][a.c]);

  const scored: { r: number; c: number; score: number }[] = [];
  let alpha = -Infinity;

  for (const m of moves) {
    if (Date.now() > deadline && scored.length > 0) break;
    const next = applyReversiOnBoard(board, m.r, m.c, side)!;
    const score = -negamax(next, opp, cfg.depth - 1, -Infinity, -alpha, deadline);
    scored.push({ r: m.r, c: m.c, score });
    if (score > alpha) alpha = score;
  }

  scored.sort((a, b) => b.score - a.score);
  if (cfg.noise > 0 && scored.length > 1) {
    const top = scored[0].score;
    const near = scored.filter((s) => s.score >= top - cfg.noise);
    const pick = near[Math.floor(Math.random() * near.length)];
    return [pick.r, pick.c];
  }
  return [scored[0].r, scored[0].c];
}
