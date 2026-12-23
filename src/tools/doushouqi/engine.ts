export type DoushouqiSide = "r" | "b"; // r = Red (bottom, moves first), b = Blue (top)
export type AnimalRank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type DoushouqiDifficulty = "easy" | "medium" | "hard" | "master";
export type DoushouqiMode = "ai" | "pvp";
export type DoushouqiWinReason = "den" | "capture" | "stalemate";

export interface DoushouqiPiece {
  side: DoushouqiSide;
  rank: AnimalRank;
}

export interface DoushouqiMove {
  from: [number, number];
  to: [number, number];
  captured?: AnimalRank;
  isJump?: boolean;
}

export interface DoushouqiSnapshot {
  board: (DoushouqiPiece | null)[][]; // 9 rows x 7 cols
  turn: DoushouqiSide;
  lastMove: { from: [number, number]; to: [number, number]; isJump?: boolean } | null;
  moveLog: string[];
  status: "playing" | "win" | "draw";
  winner: DoushouqiSide | null;
  winReason: DoushouqiWinReason | null;
  halfMoveClock: number;
  positionCounts: Record<string, number>;
}

export interface DoushouqiState extends DoushouqiSnapshot {
  mode: DoushouqiMode;
  difficulty: DoushouqiDifficulty;
  playerSide: DoushouqiSide;
  history: DoushouqiSnapshot[];
}

export const ROWS = 9;
export const COLS = 7;

export const ANIMAL_ZH: Record<AnimalRank, string> = {
  8: "象",
  7: "狮",
  6: "虎",
  5: "豹",
  4: "狼",
  3: "狗",
  2: "猫",
  1: "鼠",
};

export const ANIMAL_EN: Record<AnimalRank, string> = {
  8: "Elephant",
  7: "Lion",
  6: "Tiger",
  5: "Leopard",
  4: "Wolf",
  3: "Dog",
  2: "Cat",
  1: "Rat",
};

const COL_LABELS = ["A", "B", "C", "D", "E", "F", "G"];
const DIRS: readonly [number, number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

export function inBounds(r: number, c: number): boolean {
  return r >= 0 && r < ROWS && c >= 0 && c < COLS;
}

export function isRiver(r: number, c: number): boolean {
  return r >= 3 && r <= 5 && ((c >= 1 && c <= 2) || (c >= 4 && c <= 5));
}

export function getDenOwner(r: number, c: number): DoushouqiSide | null {
  if (r === 0 && c === 3) return "b";
  if (r === 8 && c === 3) return "r";
  return null;
}

export function getTrapOwner(r: number, c: number): DoushouqiSide | null {
  if ((r === 0 && (c === 2 || c === 4)) || (r === 1 && c === 3)) return "b";
  if ((r === 8 && (c === 2 || c === 4)) || (r === 7 && c === 3)) return "r";
  return null;
}

export function getAnimalLabel(rank: AnimalRank): string {
  return ANIMAL_ZH[rank];
}

export function oppositeSide(side: DoushouqiSide): DoushouqiSide {
  return side === "r" ? "b" : "r";
}

export function createInitialDoushouqiBoard(): (DoushouqiPiece | null)[][] {
  const b: (DoushouqiPiece | null)[][] = Array.from({ length: ROWS }, () => Array(COLS).fill(null));

  // Blue (top, rows 0..2)
  b[0][0] = { side: "b", rank: 7 }; // 狮
  b[0][6] = { side: "b", rank: 6 }; // 虎
  b[1][1] = { side: "b", rank: 3 }; // 狗
  b[1][5] = { side: "b", rank: 2 }; // 猫
  b[2][0] = { side: "b", rank: 1 }; // 鼠
  b[2][2] = { side: "b", rank: 5 }; // 豹
  b[2][4] = { side: "b", rank: 4 }; // 狼
  b[2][6] = { side: "b", rank: 8 }; // 象

  // Red (bottom, rows 6..8 — 180° rotational symmetry)
  b[8][6] = { side: "r", rank: 7 }; // 狮
  b[8][0] = { side: "r", rank: 6 }; // 虎
  b[7][5] = { side: "r", rank: 3 }; // 狗
  b[7][1] = { side: "r", rank: 2 }; // 猫
  b[6][6] = { side: "r", rank: 1 }; // 鼠
  b[6][4] = { side: "r", rank: 5 }; // 豹
  b[6][2] = { side: "r", rank: 4 }; // 狼
  b[6][0] = { side: "r", rank: 8 }; // 象

  return b;
}

export function serializePosition(board: (DoushouqiPiece | null)[][], turn: DoushouqiSide): string {
  let out = turn + ":";
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const p = board[r][c];
      out += p ? (p.side === "r" ? p.rank : String.fromCharCode(96 + p.rank)) : ".";
    }
  }
  return out;
}

export function cloneDoushouqiSnapshot(s: DoushouqiSnapshot): DoushouqiSnapshot {
  return {
    board: s.board.map((row) => row.map((p) => (p ? { ...p } : null))),
    turn: s.turn,
    lastMove: s.lastMove
      ? {
          from: [...s.lastMove.from] as [number, number],
          to: [...s.lastMove.to] as [number, number],
          isJump: s.lastMove.isJump,
        }
      : null,
    moveLog: [...s.moveLog],
    status: s.status,
    winner: s.winner,
    winReason: s.winReason,
    halfMoveClock: s.halfMoveClock,
    positionCounts: { ...s.positionCounts },
  };
}

export function createNewDoushouqi(
  mode: DoushouqiMode = "ai",
  difficulty: DoushouqiDifficulty = "medium",
  playerSide: DoushouqiSide = "r",
): DoushouqiState {
  const board = createInitialDoushouqiBoard();
  const initialKey = serializePosition(board, "r");
  return {
    board,
    turn: "r",
    lastMove: null,
    moveLog: [],
    status: "playing",
    winner: null,
    winReason: null,
    halfMoveClock: 0,
    positionCounts: { [initialKey]: 1 },
    mode,
    difficulty,
    playerSide,
    history: [],
  };
}

export function isValidDoushouqiState(raw: unknown): raw is DoushouqiState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<DoushouqiState>;
  return (
    Array.isArray(s.board) &&
    s.board.length === ROWS &&
    Array.isArray(s.board[0]) &&
    s.board[0].length === COLS &&
    (s.turn === "r" || s.turn === "b") &&
    typeof s.halfMoveClock === "number" &&
    !!s.positionCounts &&
    typeof s.positionCounts === "object"
  );
}

/**
 * Most common Dou Shou Qi capture rules:
 * - Cannot capture own piece.
 * - Water/land restriction: a piece in the river cannot capture a piece on land,
 *   and a piece on land cannot capture a Rat in the river. (Rat vs Rat in river IS allowed.)
 * - Enemy trap rule: if the defender is inside the attacker's trap, defender loses all power (rank 0)
 *   and can be captured by ANY attacker (including Elephant capturing trapped Rat).
 * - Rat (1) captures Elephant (8); Elephant (8) cannot capture Rat (1) (unless Rat is in Elephant's trap).
 * - Otherwise, attacker.rank >= defender.rank (equal rank can capture each other).
 */
export function canCapture(
  attacker: DoushouqiPiece,
  fromR: number,
  fromC: number,
  defender: DoushouqiPiece,
  toR: number,
  toC: number,
): boolean {
  if (attacker.side === defender.side) return false;

  const fromWater = isRiver(fromR, fromC);
  const toWater = isRiver(toR, toC);
  if (fromWater !== toWater) return false;

  // Defender in attacker's trap loses all strength
  if (getTrapOwner(toR, toC) === attacker.side) return true;

  if (attacker.rank === 1 && defender.rank === 8) return true;
  if (attacker.rank === 8 && defender.rank === 1) return false;

  return attacker.rank >= defender.rank;
}

export function getLegalDoushouqiMoves(
  board: (DoushouqiPiece | null)[][],
  side: DoushouqiSide,
): DoushouqiMove[] {
  const moves: DoushouqiMove[] = [];

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const piece = board[r][c];
      if (!piece || piece.side !== side) continue;

      for (const [dr, dc] of DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (!inBounds(nr, nc)) continue;

        // No piece can enter its own den
        if (getDenOwner(nr, nc) === side) continue;

        if (isRiver(nr, nc)) {
          if (piece.rank === 1) {
            // Rat can swim into river
            const target = board[nr][nc];
            if (!target) {
              moves.push({ from: [r, c], to: [nr, nc] });
            } else if (canCapture(piece, r, c, target, nr, nc)) {
              moves.push({ from: [r, c], to: [nr, nc], captured: target.rank });
            }
          } else if (piece.rank === 6 || piece.rank === 7) {
            // Tiger (6) and Lion (7) can jump across the river if no Rat blocks the path
            let jr = nr;
            let jc = nc;
            let blocked = false;
            while (inBounds(jr, jc) && isRiver(jr, jc)) {
              if (board[jr][jc] !== null) {
                blocked = true;
                break;
              }
              jr += dr;
              jc += dc;
            }
            if (!blocked && inBounds(jr, jc) && getDenOwner(jr, jc) !== side) {
              const target = board[jr][jc];
              if (!target) {
                moves.push({ from: [r, c], to: [jr, jc], isJump: true });
              } else if (canCapture(piece, r, c, target, jr, jc)) {
                moves.push({ from: [r, c], to: [jr, jc], captured: target.rank, isJump: true });
              }
            }
          }
          continue;
        }

        // Normal land / trap / enemy den square
        const target = board[nr][nc];
        if (!target) {
          moves.push({ from: [r, c], to: [nr, nc] });
        } else if (canCapture(piece, r, c, target, nr, nc)) {
          moves.push({ from: [r, c], to: [nr, nc], captured: target.rank });
        }
      }
    }
  }

  return moves;
}

export function countPieces(board: (DoushouqiPiece | null)[][], side: DoushouqiSide): number {
  let count = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (board[r][c]?.side === side) count++;
    }
  }
  return count;
}

export function getCapturedPieces(
  board: (DoushouqiPiece | null)[][],
  side: DoushouqiSide,
): AnimalRank[] {
  const present = new Set<AnimalRank>();
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const p = board[r][c];
      if (p && p.side === side) present.add(p.rank);
    }
  }
  const all: AnimalRank[] = [8, 7, 6, 5, 4, 3, 2, 1];
  return all.filter((rank) => !present.has(rank));
}

function formatCoord(r: number, c: number): string {
  return `${COL_LABELS[c]}${ROWS - r}`;
}

export function formatMoveNotation(
  piece: DoushouqiPiece,
  move: DoushouqiMove,
): string {
  const name = ANIMAL_ZH[piece.rank];
  const fromStr = formatCoord(move.from[0], move.from[1]);
  const toStr = formatCoord(move.to[0], move.to[1]);
  const sep = move.captured ? `×${ANIMAL_ZH[move.captured]}` : move.isJump ? "⇒" : "→";
  return `${name}${fromStr}${sep}${toStr}`;
}

export function makeDoushouqiMove(state: DoushouqiState, move: DoushouqiMove): DoushouqiState {
  if (state.status !== "playing") return state;

  const piece = state.board[move.from[0]][move.from[1]];
  if (!piece || piece.side !== state.turn) return state;

  const snap = cloneDoushouqiSnapshot(state);
  const newBoard = state.board.map((row) => row.map((p) => (p ? { ...p } : null)));
  const target = newBoard[move.to[0]][move.to[1]];

  newBoard[move.to[0]][move.to[1]] = { ...piece };
  newBoard[move.from[0]][move.from[1]] = null;

  const nextTurn = oppositeSide(state.turn);
  const notation = formatMoveNotation(piece, { ...move, captured: target?.rank });
  const moveLog = [...state.moveLog, notation];
  const halfMoveClock = target ? 0 : state.halfMoveClock + 1;
  const posKey = serializePosition(newBoard, nextTurn);
  const positionCounts = {
    ...state.positionCounts,
    [posKey]: (state.positionCounts[posKey] ?? 0) + 1,
  };

  let status: "playing" | "win" | "draw" = "playing";
  let winner: DoushouqiSide | null = null;
  let winReason: DoushouqiWinReason | null = null;

  // 1. Entered opponent's Den
  if (getDenOwner(move.to[0], move.to[1]) === nextTurn) {
    status = "win";
    winner = state.turn;
    winReason = "den";
  }
  // 2. Captured all opponent pieces
  else if (countPieces(newBoard, nextTurn) === 0) {
    status = "win";
    winner = state.turn;
    winReason = "capture";
  }
  // 3. Opponent has no legal moves
  else if (getLegalDoushouqiMoves(newBoard, nextTurn).length === 0) {
    status = "win";
    winner = state.turn;
    winReason = "stalemate";
  }
  // 4. Draw by threefold repetition or 50-move rule (100 half-moves without capture)
  else if (positionCounts[posKey] >= 3 || halfMoveClock >= 100) {
    status = "draw";
  }

  return {
    ...state,
    board: newBoard,
    turn: nextTurn,
    lastMove: { from: [...move.from] as [number, number], to: [...move.to] as [number, number], isJump: move.isJump },
    moveLog,
    status,
    winner,
    winReason,
    halfMoveClock,
    positionCounts,
    history: [...state.history, snap],
  };
}

export function undoDoushouqiMove(state: DoushouqiState, steps = 1): DoushouqiState {
  if (state.history.length === 0) return state;
  const actual = Math.min(steps, state.history.length);
  const targetIdx = state.history.length - actual;
  const restored = cloneDoushouqiSnapshot(state.history[targetIdx]);
  return {
    ...state,
    ...restored,
    history: state.history.slice(0, targetIdx),
  };
}

// =========================
// Alpha-Beta AI Engine
// =========================

const BASE_VALUE: Record<AnimalRank, number> = {
  8: 1000, // 象
  7: 900,  // 狮
  6: 700,  // 虎
  5: 440,  // 豹
  4: 310,  // 狼
  3: 220,  // 狗
  2: 140,  // 猫
  1: 520,  // 鼠 (adjusted dynamically if opponent's Elephant is gone)
};

// Positional advancement bonus (indexed by row for Red moving toward row 0; mirrored for Blue)
const ADVANCE_BONUS = [130, 95, 65, 42, 28, 16, 8, 2, 0];

const WIN_SCORE = 100000;

function evaluateBoard(board: (DoushouqiPiece | null)[][], perspective: DoushouqiSide): number {
  let redHasElephant = false;
  let blueHasElephant = false;
  let redCount = 0;
  let blueCount = 0;

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const p = board[r][c];
      if (!p) continue;
      if (p.side === "r") {
        redCount++;
        if (p.rank === 8) redHasElephant = true;
      } else {
        blueCount++;
        if (p.rank === 8) blueHasElephant = true;
      }
    }
  }

  if (redCount === 0) return perspective === "r" ? -WIN_SCORE : WIN_SCORE;
  if (blueCount === 0) return perspective === "b" ? -WIN_SCORE : WIN_SCORE;

  let score = 0; // positive = good for Red

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const p = board[r][c];
      if (!p) continue;

      const isRed = p.side === "r";
      let val = BASE_VALUE[p.rank];

      // Rat is much more valuable while the opponent still has an Elephant
      if (p.rank === 1) {
        const oppHasElephant = isRed ? blueHasElephant : redHasElephant;
        val = oppHasElephant ? 520 : 190;
      }

      // Distance to opponent's Den: (0,3) for Red, (8,3) for Blue
      const enemyDenR = isRed ? 0 : 8;
      const distToEnemyDen = Math.abs(r - enemyDenR) + Math.abs(c - 3);
      const advRow = isRed ? r : 8 - r;

      // Progressive reward for approaching opponent's Den
      val += ADVANCE_BONUS[advRow];
      if (distToEnemyDen === 1) {
        // One step from opponent's Den (inside enemy trap)
        // Check if defended or immediately capturable by adjacent enemy
        let adjacentEnemy = false;
        for (const [dr, dc] of DIRS) {
          const ar = r + dr;
          const ac = c + dc;
          if (inBounds(ar, ac) && board[ar][ac]?.side === (isRed ? "b" : "r")) {
            adjacentEnemy = true;
            break;
          }
        }
        val += adjacentEnemy ? -300 : 420;
      } else if (distToEnemyDen === 2) {
        val += 110;
      } else if (distToEnemyDen === 3) {
        val += 55;
      }

      // Center column control bonus (col 3 is the central land bridge between rivers)
      if (c === 3 && r >= 2 && r <= 6) {
        val += 24;
      }

      // Rat in river gets tactical mobility & jump-blocking bonus
      if (p.rank === 1 && isRiver(r, c)) {
        val += 40;
      }

      // Lion/Tiger near river banks get jumping readiness bonus
      if ((p.rank === 6 || p.rank === 7) && (r === 2 || r === 6 || ((r >= 3 && r <= 5) && (c === 0 || c === 3 || c === 6)))) {
        val += 28;
      }

      // Tactical safety: penalize Elephant adjacent to enemy Rat (unless Rat is in river),
      // and reward Rat pressuring Elephant
      if (p.rank === 8) {
        for (const [dr, dc] of DIRS) {
          const ar = r + dr;
          const ac = c + dc;
          if (inBounds(ar, ac)) {
            const adj = board[ar][ac];
            if (adj && adj.side !== p.side && adj.rank === 1 && !isRiver(ar, ac)) {
              val -= 240;
            }
          }
        }
      }

      score += isRed ? val : -val;
    }
  }

  return perspective === "r" ? score : -score;
}

function scoreMoveForOrdering(
  board: (DoushouqiPiece | null)[][],
  move: DoushouqiMove,
  side: DoushouqiSide,
): number {
  const enemyDenR = side === "r" ? 0 : 8;
  if (move.to[0] === enemyDenR && move.to[1] === 3) return 100000;

  let s = 0;
  const attacker = board[move.from[0]][move.from[1]];
  if (move.captured && attacker) {
    // MVV-LVA
    s += 10000 + BASE_VALUE[move.captured] * 10 - BASE_VALUE[attacker.rank];
  }
  if (move.isJump) s += 300;

  const beforeDist = Math.abs(move.from[0] - enemyDenR) + Math.abs(move.from[1] - 3);
  const afterDist = Math.abs(move.to[0] - enemyDenR) + Math.abs(move.to[1] - 3);
  s += (beforeDist - afterDist) * 40;

  return s;
}

interface SearchContext {
  deadline: number;
  aborted: boolean;
  nodes: number;
  tt: Map<string, { depth: number; score: number; flag: "EXACT" | "LOWER" | "UPPER"; bestKey?: string }>;
  killers: (string | undefined)[];
}

function moveKey(m: DoushouqiMove): string {
  return `${m.from[0]}${m.from[1]}${m.to[0]}${m.to[1]}`;
}

function quiesce(
  board: (DoushouqiPiece | null)[][],
  side: DoushouqiSide,
  alpha: number,
  beta: number,
  qDepth: number,
  ply: number,
  ctx: SearchContext,
): number {
  ctx.nodes++;
  if ((ctx.nodes & 1023) === 0 && Date.now() >= ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const standPat = evaluateBoard(board, side);
  if (standPat >= beta) return beta;
  if (standPat > alpha) alpha = standPat;
  if (qDepth <= 0) return alpha;

  const enemy = oppositeSide(side);
  const enemyDenR = side === "r" ? 0 : 8;
  const tactical = getLegalDoushouqiMoves(board, side).filter(
    (m) => m.captured !== undefined || (m.to[0] === enemyDenR && m.to[1] === 3),
  );
  if (tactical.length === 0) return alpha;

  tactical.sort((a, b) => scoreMoveForOrdering(board, b, side) - scoreMoveForOrdering(board, a, side));

  for (const m of tactical) {
    if (m.to[0] === enemyDenR && m.to[1] === 3) {
      return WIN_SCORE - ply;
    }
    const movingPiece = board[m.from[0]][m.from[1]];
    const capturedPiece = board[m.to[0]][m.to[1]];
    board[m.to[0]][m.to[1]] = movingPiece;
    board[m.from[0]][m.from[1]] = null;

    const score = -quiesce(board, enemy, -beta, -alpha, qDepth - 1, ply + 1, ctx);

    board[m.from[0]][m.from[1]] = movingPiece;
    board[m.to[0]][m.to[1]] = capturedPiece;

    if (ctx.aborted) return 0;
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }

  return alpha;
}

function negamax(
  board: (DoushouqiPiece | null)[][],
  side: DoushouqiSide,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  ctx: SearchContext,
): number {
  ctx.nodes++;
  if ((ctx.nodes & 1023) === 0 && Date.now() >= ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const posKey = serializePosition(board, side);
  const alphaOrig = alpha;
  const ttEntry = ctx.tt.get(posKey);
  if (ttEntry && ttEntry.depth >= depth) {
    if (ttEntry.flag === "EXACT") return ttEntry.score;
    if (ttEntry.flag === "LOWER") alpha = Math.max(alpha, ttEntry.score);
    else if (ttEntry.flag === "UPPER") beta = Math.min(beta, ttEntry.score);
    if (alpha >= beta) return ttEntry.score;
  }

  if (depth <= 0) {
    return quiesce(board, side, alpha, beta, 3, ply, ctx);
  }

  const moves = getLegalDoushouqiMoves(board, side);
  if (moves.length === 0) {
    return -WIN_SCORE + ply;
  }

  const enemy = oppositeSide(side);
  const enemyDenR = side === "r" ? 0 : 8;

  // Order moves: TT best move -> killer move -> heuristic
  const ttBest = ttEntry?.bestKey;
  const killer = ctx.killers[ply];
  moves.sort((a, b) => {
    const ka = moveKey(a);
    const kb = moveKey(b);
    if (ttBest) {
      if (ka === ttBest) return -1;
      if (kb === ttBest) return 1;
    }
    const aScore = scoreMoveForOrdering(board, a, side) + (ka === killer ? 5000 : 0);
    const bScore = scoreMoveForOrdering(board, b, side) + (kb === killer ? 5000 : 0);
    return bScore - aScore;
  });

  let bestScore = -Infinity;
  let bestMoveKey: string | undefined;

  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    // Immediate win by entering opponent's Den
    if (m.to[0] === enemyDenR && m.to[1] === 3) {
      return WIN_SCORE - ply;
    }

    const movingPiece = board[m.from[0]][m.from[1]];
    const capturedPiece = board[m.to[0]][m.to[1]];

    board[m.to[0]][m.to[1]] = movingPiece;
    board[m.from[0]][m.from[1]] = null;

    let score: number;
    if (i === 0) {
      score = -negamax(board, enemy, depth - 1, -beta, -alpha, ply + 1, ctx);
    } else {
      score = -negamax(board, enemy, depth - 1, -alpha - 1, -alpha, ply + 1, ctx);
      if (!ctx.aborted && score > alpha && score < beta) {
        score = -negamax(board, enemy, depth - 1, -beta, -alpha, ply + 1, ctx);
      }
    }

    board[m.from[0]][m.from[1]] = movingPiece;
    board[m.to[0]][m.to[1]] = capturedPiece;

    if (ctx.aborted) return 0;

    if (score > bestScore) {
      bestScore = score;
      bestMoveKey = moveKey(m);
    }
    if (score > alpha) {
      alpha = score;
    }
    if (alpha >= beta) {
      if (!m.captured) ctx.killers[ply] = moveKey(m);
      break;
    }
  }

  if (ctx.tt.size < 100000) {
    let flag: "EXACT" | "LOWER" | "UPPER" = "EXACT";
    if (bestScore <= alphaOrig) flag = "UPPER";
    else if (bestScore >= beta) flag = "LOWER";
    ctx.tt.set(posKey, { depth, score: bestScore, flag, bestKey: bestMoveKey });
  }

  return bestScore;
}

export function findBestDoushouqiMove(
  board: (DoushouqiPiece | null)[][],
  side: DoushouqiSide,
  difficulty: DoushouqiDifficulty,
  positionCounts?: Record<string, number>,
): DoushouqiMove | null {
  const moves = getLegalDoushouqiMoves(board, side);
  if (moves.length === 0) return null;
  if (moves.length === 1) return moves[0];

  const enemy = oppositeSide(side);
  const enemyDenR = side === "r" ? 0 : 8;

  // Immediate winning move into opponent's Den
  for (const m of moves) {
    if (m.to[0] === enemyDenR && m.to[1] === 3) return m;
  }

  const config: Record<DoushouqiDifficulty, { maxDepth: number; timeMs: number; noise: number }> = {
    easy: { maxDepth: 2, timeMs: 80, noise: 160 },
    medium: { maxDepth: 4, timeMs: 220, noise: 30 },
    hard: { maxDepth: 6, timeMs: 550, noise: 0 },
    master: { maxDepth: 9, timeMs: 1150, noise: 0 },
  };
  const { maxDepth, timeMs, noise } = config[difficulty];

  const workBoard = board.map((row) => row.map((p) => (p ? { ...p } : null)));
  const ctx: SearchContext = {
    deadline: Date.now() + timeMs,
    aborted: false,
    nodes: 0,
    tt: new Map(),
    killers: new Array(32).fill(undefined),
  };

  moves.sort((a, b) => scoreMoveForOrdering(workBoard, b, side) - scoreMoveForOrdering(workBoard, a, side));

  let bestMove = moves[0];

  for (let depth = 1; depth <= maxDepth; depth++) {
    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    let alpha = -Infinity;
    const beta = Infinity;

    // Put previous iteration's best move first
    const ordered = [bestMove, ...moves.filter((m) => m !== bestMove)];

    for (const m of ordered) {
      const movingPiece = workBoard[m.from[0]][m.from[1]];
      const capturedPiece = workBoard[m.to[0]][m.to[1]];

      workBoard[m.to[0]][m.to[1]] = movingPiece;
      workBoard[m.from[0]][m.from[1]] = null;

      let score: number;
      const nextKey = serializePosition(workBoard, enemy);
      const repCount = positionCounts?.[nextKey] ?? 0;

      if (repCount >= 2) {
        // Third repetition = draw (score 0)
        score = 0;
      } else {
        score = -negamax(workBoard, enemy, depth - 1, -beta, -alpha, 1, ctx);
        if (repCount === 1 && score > 0) {
          // Slight discouragement from repeating when winning
          score -= 40;
        }
      }

      workBoard[m.from[0]][m.from[1]] = movingPiece;
      workBoard[m.to[0]][m.to[1]] = capturedPiece;

      if (ctx.aborted) break;

      const noisyScore = noise > 0 ? score + (Math.random() - 0.5) * noise : score;
      if (noisyScore > iterBestScore) {
        iterBestScore = noisyScore;
        iterBestMove = m;
      }
      if (score > alpha) {
        alpha = score;
      }
    }

    if (ctx.aborted) break;
    bestMove = iterBestMove;
    if (iterBestScore >= WIN_SCORE - 50) break;
  }

  return bestMove;
}
