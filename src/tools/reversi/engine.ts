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

// ==================== Upgraded Reversi PVS + TT + Stability + Endgame Solver ====================
const WEIGHTS = [
  [120, -25, 20, 6, 6, 20, -25, 120],
  [-25, -45, -5, -4, -4, -5, -45, -25],
  [20, -5, 15, 3, 3, 15, -5, 20],
  [6, -4, 3, 3, 3, 3, -4, 6],
  [6, -4, 3, 3, 3, 3, -4, 6],
  [20, -5, 15, 3, 3, 15, -5, 20],
  [-25, -45, -5, -4, -4, -5, -45, -25],
  [120, -25, 20, 6, 6, 20, -25, 120],
];

const CORNERS: [number, number, number, number][] = [
  // [cornerR, cornerC, stepR, stepC]
  [0, 0, 1, 1],
  [0, 7, 1, -1],
  [7, 0, -1, 1],
  [7, 7, -1, -1],
];

function serializeReversi(board: ReversiDisc[][], side: 1 | 2): string {
  let s = side === 1 ? "1:" : "2:";
  for (let r = 0; r < 8; r++) {
    const row = board[r];
    s += `${row[0]}${row[1]}${row[2]}${row[3]}${row[4]}${row[5]}${row[6]}${row[7]}`;
  }
  return s;
}

function countCornerAnchoredStable(board: ReversiDisc[][], side: 1 | 2): number {
  let stable = 0;
  for (const [cr, cc, sr, sc] of CORNERS) {
    if (board[cr][cc] !== side) continue;
    // Count unbroken edge run horizontally & vertically from owned corner
    for (let k = 1; k < 7; k++) {
      if (board[cr][cc + sc * k] === side) stable++;
      else break;
    }
    for (let k = 1; k < 7; k++) {
      if (board[cr + sr * k][cc] === side) stable++;
      else break;
    }
  }
  return stable;
}

function evaluateReversi(board: ReversiDisc[][], side: 1 | 2): number {
  const opp: 1 | 2 = side === 1 ? 2 : 1;
  let posScore = 0;
  let myCount = 0;
  let oppCount = 0;
  let emptyCount = 0;
  let myFrontier = 0;
  let oppFrontier = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const v = board[r][c];
      if (v === 0) {
        emptyCount++;
        continue;
      }
      if (v === side) {
        posScore += WEIGHTS[r][c];
        myCount++;
      } else {
        posScore -= WEIGHTS[r][c];
        oppCount++;
      }
      // Frontier disc check (adjacent to at least one empty square)
      let isFrontier = false;
      for (let d = 0; d < 8; d++) {
        const nr = r + DIRS[d][0];
        const nc = c + DIRS[d][1];
        if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && board[nr][nc] === 0) {
          isFrontier = true;
          break;
        }
      }
      if (isFrontier) {
        if (v === side) myFrontier++;
        else oppFrontier++;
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

  // Dynamic corner correction: once a corner is occupied, cancel the static penalty on its C/X squares
  for (const [cr, cc, sr, sc] of CORNERS) {
    const cornerOwner = board[cr][cc];
    if (cornerOwner === 0) continue;
    const adj: [number, number, number][] = [
      [cr, cc + sc, 45], // C-square: undo -25 and make it +20
      [cr + sr, cc, 45],
      [cr + sr, cc + sc, 60], // X-square: undo -45 and make it +15
    ];
    for (const [ar, ac, delta] of adj) {
      const av = board[ar][ac];
      if (av === side) posScore += delta;
      else if (av === opp) posScore -= delta;
    }
  }

  const myStable = countCornerAnchoredStable(board, side);
  const oppStable = countCornerAnchoredStable(board, opp);
  const stableScore = (myStable - oppStable) * 24;

  const mobWeight = emptyCount > 20 ? 18 : 14;
  const mobScore = (myMob - oppMob) * mobWeight;
  const frontierScore = (oppFrontier - myFrontier) * (emptyCount > 16 ? 7 : 3);
  const discScore = emptyCount < 16 ? (myCount - oppCount) * 8 : emptyCount > 40 ? (oppCount - myCount) * 2 : 0;
  const parityScore = emptyCount <= 18 ? (emptyCount % 2 === 1 ? 14 : -14) : 0;

  return posScore + stableScore + mobScore + frontierScore + discScore + parityScore;
}

interface ReversiTTEntry {
  depth: number;
  score: number;
  flag: 0 | 1 | 2; // 0=EXACT, 1=LOWER, 2=UPPER
  bestIdx: number;
}

interface ReversiSearchCtx {
  deadline: number;
  aborted: boolean;
  nodes: number;
  tt: Map<string, ReversiTTEntry>;
}

function negamax(
  board: ReversiDisc[][],
  side: 1 | 2,
  depth: number,
  alpha: number,
  beta: number,
  ctx: ReversiSearchCtx,
): number {
  ctx.nodes++;
  if ((ctx.nodes & 511) === 0 && Date.now() > ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const key = serializeReversi(board, side);
  const alphaOrig = alpha;
  const ttEntry = ctx.tt.get(key);
  if (ttEntry && ttEntry.depth >= depth) {
    if (ttEntry.flag === 0) return ttEntry.score;
    if (ttEntry.flag === 1 && ttEntry.score > alpha) alpha = ttEntry.score;
    else if (ttEntry.flag === 2 && ttEntry.score < beta) beta = ttEntry.score;
    if (alpha >= beta) return ttEntry.score;
  }

  const moves = getValidReversiMoves(board, side);
  const opp: 1 | 2 = side === 1 ? 2 : 1;

  if (moves.length === 0) {
    const oppMoves = getValidReversiMoves(board, opp);
    if (oppMoves.length === 0) {
      const c = countDiscs(board);
      const diff = side === 1 ? c.black - c.white : c.white - c.black;
      return diff * 1000;
    }
    if (depth <= 0) return evaluateReversi(board, side);
    return -negamax(board, opp, depth - 1, -beta, -alpha, ctx);
  }

  if (depth <= 0) {
    return evaluateReversi(board, side);
  }

  const ttBest = ttEntry?.bestIdx ?? -1;
  moves.sort((a, b) => {
    const aIsTt = a.r * 8 + a.c === ttBest ? 10000 : 0;
    const bIsTt = b.r * 8 + b.c === ttBest ? 10000 : 0;
    return bIsTt + WEIGHTS[b.r][b.c] - (aIsTt + WEIGHTS[a.r][a.c]);
  });

  let best = -Infinity;
  let bestIdx = -1;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const next = applyReversiOnBoard(board, m.r, m.c, side)!;
    let score: number;
    if (i === 0) {
      score = -negamax(next, opp, depth - 1, -beta, -alpha, ctx);
    } else {
      score = -negamax(next, opp, depth - 1, -alpha - 1, -alpha, ctx);
      if (!ctx.aborted && score > alpha && score < beta) {
        score = -negamax(next, opp, depth - 1, -beta, -alpha, ctx);
      }
    }
    if (ctx.aborted) return 0;

    if (score > best) {
      best = score;
      bestIdx = m.r * 8 + m.c;
    }
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }

  if (ctx.tt.size < 100_000) {
    const flag: 0 | 1 | 2 = best <= alphaOrig ? 2 : best >= beta ? 1 : 0;
    ctx.tt.set(key, { depth, score: best, flag, bestIdx });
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
    easy: { maxDepth: 1, timeMs: 200, noise: 65 },
    medium: { maxDepth: 3, timeMs: 500, noise: 15 },
    hard: { maxDepth: empty <= 10 ? 10 : 6, timeMs: 1000, noise: 0 },
    master: { maxDepth: empty <= 12 ? 12 : 8, timeMs: 1600, noise: 0 },
  }[difficulty];

  const deadline = Date.now() + cfg.timeMs;
  const opp: 1 | 2 = side === 1 ? 2 : 1;
  moves.sort((a, b) => WEIGHTS[b.r][b.c] - WEIGHTS[a.r][a.c]);

  const ctx: ReversiSearchCtx = {
    deadline,
    aborted: false,
    nodes: 0,
    tt: new Map(),
  };

  let orderedMoves = [...moves];
  let bestMove: [number, number] = [moves[0].r, moves[0].c];
  let lastCompleted: { r: number; c: number; score: number }[] = [];

  for (let depth = 1; depth <= cfg.maxDepth; depth++) {
    if (depth > 1 && Date.now() > deadline) break;
    ctx.aborted = false;

    let alpha = -Infinity;
    const beta = Infinity;
    const iterScored: { r: number; c: number; score: number }[] = [];

    for (let i = 0; i < orderedMoves.length; i++) {
      const m = orderedMoves[i];
      if (depth > 1 && Date.now() > deadline) {
        ctx.aborted = true;
        break;
      }
      const next = applyReversiOnBoard(board, m.r, m.c, side)!;
      let score: number;
      if (i === 0) {
        score = -negamax(next, opp, depth - 1, -beta, -alpha, ctx);
      } else {
        score = -negamax(next, opp, depth - 1, -alpha - 1, -alpha, ctx);
        if (!ctx.aborted && score > alpha && score < beta) {
          score = -negamax(next, opp, depth - 1, -beta, -alpha, ctx);
        }
      }
      if (ctx.aborted) break;
      iterScored.push({ r: m.r, c: m.c, score });
      if (score > alpha) alpha = score;
    }

    if (!ctx.aborted && iterScored.length > 0) {
      iterScored.sort((a, b) => b.score - a.score);
      lastCompleted = iterScored;
      bestMove = [iterScored[0].r, iterScored[0].c];
      orderedMoves = iterScored.map((x) => ({ r: x.r, c: x.c, flips: 0 }));
    }
  }

  if (cfg.noise > 0 && lastCompleted.length > 1) {
    const top = lastCompleted[0].score;
    const near = lastCompleted.filter((s) => s.score >= top - cfg.noise);
    const pick = near[Math.floor(Math.random() * near.length)];
    return [pick.r, pick.c];
  }
  return bestMove;
}
