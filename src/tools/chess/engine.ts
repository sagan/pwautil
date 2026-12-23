export type ChessColor = "w" | "b";
export type ChessPieceType = "p" | "n" | "b" | "r" | "q" | "k";
export type ChessDifficulty = "easy" | "medium" | "hard" | "master";
export type ChessMode = "ai" | "pvp";

export interface ChessPiece {
  color: ChessColor;
  type: ChessPieceType;
}

export interface CastlingRights {
  wK: boolean;
  wQ: boolean;
  bK: boolean;
  bQ: boolean;
}

export interface ChessMove {
  from: [number, number];
  to: [number, number];
  promotion?: ChessPieceType;
  isEnPassant?: boolean;
  isCastle?: "K" | "Q";
  captured?: ChessPieceType;
}

export interface ChessSnapshot {
  board: (ChessPiece | null)[][];
  turn: ChessColor;
  castling: CastlingRights;
  enPassant: [number, number] | null;
  halfmoveClock: number;
  fullmoveNumber: number;
  lastMove: { from: [number, number]; to: [number, number] } | null;
  moveLog: string[];
  status: "playing" | "checkmate" | "stalemate" | "draw";
  winner: ChessColor | null;
  inCheck: boolean;
}

export interface ChessState extends ChessSnapshot {
  mode: ChessMode;
  difficulty: ChessDifficulty;
  playerColor: ChessColor;
  history: ChessSnapshot[];
}

const PIECE_UNICODE: Record<ChessColor, Record<ChessPieceType, string>> = {
  w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" },
};

export function getChessSymbol(piece: ChessPiece): string {
  return PIECE_UNICODE[piece.color][piece.type];
}

export function createInitialBoard(): (ChessPiece | null)[][] {
  const back: ChessPieceType[] = ["r", "n", "b", "q", "k", "b", "n", "r"];
  const board: (ChessPiece | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let c = 0; c < 8; c++) {
    board[0][c] = { color: "b", type: back[c] };
    board[1][c] = { color: "b", type: "p" };
    board[6][c] = { color: "w", type: "p" };
    board[7][c] = { color: "w", type: back[c] };
  }
  return board;
}

export function cloneChessSnapshot(s: ChessSnapshot): ChessSnapshot {
  return {
    board: s.board.map((row) => row.map((p) => (p ? { ...p } : null))),
    turn: s.turn,
    castling: { ...s.castling },
    enPassant: s.enPassant ? [s.enPassant[0], s.enPassant[1]] : null,
    halfmoveClock: s.halfmoveClock,
    fullmoveNumber: s.fullmoveNumber,
    lastMove: s.lastMove
      ? { from: [...s.lastMove.from] as [number, number], to: [...s.lastMove.to] as [number, number] }
      : null,
    moveLog: [...s.moveLog],
    status: s.status,
    winner: s.winner,
    inCheck: s.inCheck,
  };
}

export function createNewChess(
  mode: ChessMode = "ai",
  difficulty: ChessDifficulty = "medium",
  playerColor: ChessColor = "w",
): ChessState {
  return {
    board: createInitialBoard(),
    turn: "w",
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    enPassant: null,
    halfmoveClock: 0,
    fullmoveNumber: 1,
    lastMove: null,
    moveLog: [],
    status: "playing",
    winner: null,
    inCheck: false,
    mode,
    difficulty,
    playerColor,
    history: [],
  };
}

export function isValidChessState(raw: unknown): raw is ChessState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<ChessState>;
  return Array.isArray(s.board) && s.board.length === 8 && (s.turn === "w" || s.turn === "b");
}

function opp(color: ChessColor): ChessColor {
  return color === "w" ? "b" : "w";
}

function inBounds(r: number, c: number): boolean {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

export function isSquareAttacked(
  board: (ChessPiece | null)[][],
  r: number,
  c: number,
  byColor: ChessColor,
): boolean {
  // Pawn attacks
  const pawnDir = byColor === "w" ? 1 : -1;
  for (const dc of [-1, 1]) {
    const pr = r + pawnDir;
    const pc = c + dc;
    if (inBounds(pr, pc)) {
      const p = board[pr][pc];
      if (p && p.color === byColor && p.type === "p") return true;
    }
  }
  // Knight attacks
  const knightD: [number, number][] = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1],
  ];
  for (const [dr, dc] of knightD) {
    const nr = r + dr;
    const nc = c + dc;
    if (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p && p.color === byColor && p.type === "n") return true;
    }
  }
  // King attacks
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const kr = r + dr;
      const kc = c + dc;
      if (inBounds(kr, kc)) {
        const p = board[kr][kc];
        if (p && p.color === byColor && p.type === "k") return true;
      }
    }
  }
  // Rook / Queen
  const ortho: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dr, dc] of ortho) {
    let nr = r + dr;
    let nc = c + dc;
    while (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p) {
        if (p.color === byColor && (p.type === "r" || p.type === "q")) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }
  // Bishop / Queen
  const diag: [number, number][] = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  for (const [dr, dc] of diag) {
    let nr = r + dr;
    let nc = c + dc;
    while (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p) {
        if (p.color === byColor && (p.type === "b" || p.type === "q")) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }
  return false;
}

export function findKing(board: (ChessPiece | null)[][], color: ChessColor): [number, number] | null {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color && p.type === "k") return [r, c];
    }
  }
  return null;
}

export function isKingInCheck(board: (ChessPiece | null)[][], color: ChessColor): boolean {
  const k = findKing(board, color);
  if (!k) return false;
  return isSquareAttacked(board, k[0], k[1], opp(color));
}

function generatePseudoMoves(snap: ChessSnapshot, color: ChessColor): ChessMove[] {
  const moves: ChessMove[] = [];
  const board = snap.board;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p.color !== color) continue;

      if (p.type === "p") {
        const dir = color === "w" ? -1 : 1;
        const startRow = color === "w" ? 6 : 1;
        const promoRow = color === "w" ? 0 : 7;
        const nr = r + dir;
        if (inBounds(nr, c) && !board[nr][c]) {
          if (nr === promoRow) {
            for (const promo of ["q", "r", "b", "n"] as ChessPieceType[]) {
              moves.push({ from: [r, c], to: [nr, c], promotion: promo });
            }
          } else {
            moves.push({ from: [r, c], to: [nr, c] });
            const nr2 = r + dir * 2;
            if (r === startRow && !board[nr2][c]) {
              moves.push({ from: [r, c], to: [nr2, c] });
            }
          }
        }
        for (const dc of [-1, 1]) {
          const nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const target = board[nr][nc];
          if (target && target.color !== color) {
            if (nr === promoRow) {
              for (const promo of ["q", "r", "b", "n"] as ChessPieceType[]) {
                moves.push({ from: [r, c], to: [nr, nc], promotion: promo, captured: target.type });
              }
            } else {
              moves.push({ from: [r, c], to: [nr, nc], captured: target.type });
            }
          } else if (snap.enPassant && snap.enPassant[0] === nr && snap.enPassant[1] === nc) {
            moves.push({ from: [r, c], to: [nr, nc], isEnPassant: true, captured: "p" });
          }
        }
      } else if (p.type === "n") {
        const deltas: [number, number][] = [
          [-2, -1], [-2, 1], [-1, -2], [-1, 2],
          [1, -2], [1, 2], [2, -1], [2, 1],
        ];
        for (const [dr, dc] of deltas) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const t = board[nr][nc];
          if (!t || t.color !== color) {
            moves.push({ from: [r, c], to: [nr, nc], captured: t?.type });
          }
        }
      } else if (p.type === "b" || p.type === "r" || p.type === "q") {
        const dirs: [number, number][] = [];
        if (p.type === "b" || p.type === "q") dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
        if (p.type === "r" || p.type === "q") dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
        for (const [dr, dc] of dirs) {
          let nr = r + dr;
          let nc = c + dc;
          while (inBounds(nr, nc)) {
            const t = board[nr][nc];
            if (!t) {
              moves.push({ from: [r, c], to: [nr, nc] });
            } else {
              if (t.color !== color) moves.push({ from: [r, c], to: [nr, nc], captured: t.type });
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
      } else if (p.type === "k") {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nr = r + dr;
            const nc = c + dc;
            if (!inBounds(nr, nc)) continue;
            const t = board[nr][nc];
            if (!t || t.color !== color) {
              moves.push({ from: [r, c], to: [nr, nc], captured: t?.type });
            }
          }
        }
        // Castling
        const homeRow = color === "w" ? 7 : 0;
        if (r === homeRow && c === 4 && !isSquareAttacked(board, homeRow, 4, opp(color))) {
          const canK = color === "w" ? snap.castling.wK : snap.castling.bK;
          const canQ = color === "w" ? snap.castling.wQ : snap.castling.bQ;
          if (
            canK &&
            !board[homeRow][5] &&
            !board[homeRow][6] &&
            board[homeRow][7]?.type === "r" &&
            board[homeRow][7]?.color === color &&
            !isSquareAttacked(board, homeRow, 5, opp(color)) &&
            !isSquareAttacked(board, homeRow, 6, opp(color))
          ) {
            moves.push({ from: [homeRow, 4], to: [homeRow, 6], isCastle: "K" });
          }
          if (
            canQ &&
            !board[homeRow][3] &&
            !board[homeRow][2] &&
            !board[homeRow][1] &&
            board[homeRow][0]?.type === "r" &&
            board[homeRow][0]?.color === color &&
            !isSquareAttacked(board, homeRow, 3, opp(color)) &&
            !isSquareAttacked(board, homeRow, 2, opp(color))
          ) {
            moves.push({ from: [homeRow, 4], to: [homeRow, 2], isCastle: "Q" });
          }
        }
      }
    }
  }

  return moves;
}

function applyMoveOnSnapshot(snap: ChessSnapshot, move: ChessMove): ChessSnapshot {
  const board = snap.board.map((row) => row.map((p) => (p ? { ...p } : null)));
  const castling = { ...snap.castling };
  const [fr, fc] = move.from;
  const [tr, tc] = move.to;
  const piece = board[fr][fc]!;

  board[fr][fc] = null;
  if (move.isEnPassant) {
    board[fr][tc] = null;
  }
  if (move.isCastle === "K") {
    board[fr][5] = board[fr][7];
    board[fr][7] = null;
  } else if (move.isCastle === "Q") {
    board[fr][3] = board[fr][0];
    board[fr][0] = null;
  }

  board[tr][tc] = {
    color: piece.color,
    type: move.promotion ?? piece.type,
  };

  // Update castling rights
  if (piece.type === "k") {
    if (piece.color === "w") { castling.wK = false; castling.wQ = false; }
    else { castling.bK = false; castling.bQ = false; }
  }
  if (fr === 7 && fc === 0) castling.wQ = false;
  if (fr === 7 && fc === 7) castling.wK = false;
  if (fr === 0 && fc === 0) castling.bQ = false;
  if (fr === 0 && fc === 7) castling.bK = false;
  if (tr === 7 && tc === 0) castling.wQ = false;
  if (tr === 7 && tc === 7) castling.wK = false;
  if (tr === 0 && tc === 0) castling.bQ = false;
  if (tr === 0 && tc === 7) castling.bK = false;

  let enPassant: [number, number] | null = null;
  if (piece.type === "p" && Math.abs(tr - fr) === 2) {
    enPassant = [(fr + tr) / 2, fc];
  }

  const nextTurn = opp(snap.turn);
  const halfmoveClock = piece.type === "p" || move.captured ? 0 : snap.halfmoveClock + 1;
  const fullmoveNumber = snap.turn === "b" ? snap.fullmoveNumber + 1 : snap.fullmoveNumber;

  return {
    board,
    turn: nextTurn,
    castling,
    enPassant,
    halfmoveClock,
    fullmoveNumber,
    lastMove: { from: [fr, fc], to: [tr, tc] },
    moveLog: snap.moveLog,
    status: "playing",
    winner: null,
    inCheck: false,
  };
}

export function getLegalMoves(snap: ChessSnapshot, color: ChessColor = snap.turn): ChessMove[] {
  const pseudo = generatePseudoMoves(snap, color);
  const legal: ChessMove[] = [];
  for (const m of pseudo) {
    const next = applyMoveOnSnapshot(snap, m);
    if (!isKingInCheck(next.board, color)) {
      legal.push(m);
    }
  }
  return legal;
}

function formatMoveNotation(snap: ChessSnapshot, move: ChessMove, nextInCheck: boolean, isMate: boolean): string {
  const files = "abcdefgh";
  const piece = snap.board[move.from[0]][move.from[1]]!;
  const toSq = `${files[move.to[1]]}${8 - move.to[0]}`;
  let base = "";
  if (move.isCastle === "K") base = "O-O";
  else if (move.isCastle === "Q") base = "O-O-O";
  else {
    const pLetter = piece.type === "p" ? (move.captured ? files[move.from[1]] : "") : piece.type.toUpperCase();
    const cap = move.captured ? "x" : "";
    const promo = move.promotion ? `=${move.promotion.toUpperCase()}` : "";
    base = `${pLetter}${cap}${toSq}${promo}`;
  }
  if (isMate) return base + "#";
  if (nextInCheck) return base + "+";
  return base;
}

function isInsufficientMaterial(board: (ChessPiece | null)[][]): boolean {
  const pieces: ChessPiece[] = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.type !== "k") pieces.push(p);
    }
  }
  if (pieces.length === 0) return true;
  if (pieces.length === 1 && (pieces[0].type === "n" || pieces[0].type === "b")) return true;
  return false;
}

export function makeChessMove(state: ChessState, move: ChessMove): ChessState {
  const history = [...state.history, cloneChessSnapshot(state)];
  if (history.length > 120) history.shift();

  const next = applyMoveOnSnapshot(state, move);
  const inCheck = isKingInCheck(next.board, next.turn);
  const oppMoves = getLegalMoves(next, next.turn);

  let status: ChessSnapshot["status"] = "playing";
  let winner: ChessColor | null = null;
  if (oppMoves.length === 0) {
    if (inCheck) {
      status = "checkmate";
      winner = state.turn;
    } else {
      status = "stalemate";
    }
  } else if (next.halfmoveClock >= 100 || isInsufficientMaterial(next.board)) {
    status = "draw";
  }

  const notation = formatMoveNotation(state, move, inCheck, status === "checkmate");
  const moveLog = [...state.moveLog, notation];

  return {
    ...state,
    ...next,
    inCheck,
    status,
    winner,
    moveLog,
    history,
  };
}

export function undoChessMove(state: ChessState, steps = 1): ChessState {
  if (state.history.length === 0) return state;
  const count = Math.min(steps, state.history.length);
  const history = state.history.slice(0, state.history.length - count);
  const prev = state.history[state.history.length - count];
  return {
    ...state,
    ...cloneChessSnapshot(prev),
    history,
  };
}

// ==================== Open-Source Simplified Evaluation + Alpha-Beta AI ====================
const PIECE_VALUE: Record<ChessPieceType, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

// Piece-Square Tables from White's perspective (row 0 = rank 8, row 7 = rank 1)
const PST_P = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [50, 50, 50, 50, 50, 50, 50, 50],
  [10, 10, 20, 30, 30, 20, 10, 10],
  [5, 5, 10, 25, 25, 10, 5, 5],
  [0, 0, 0, 20, 20, 0, 0, 0],
  [5, -5, -10, 0, 0, -10, -5, 5],
  [5, 10, 10, -20, -20, 10, 10, 5],
  [0, 0, 0, 0, 0, 0, 0, 0],
];

const PST_N = [
  [-50, -40, -30, -30, -30, -30, -40, -50],
  [-40, -20, 0, 0, 0, 0, -20, -40],
  [-30, 0, 10, 15, 15, 10, 0, -30],
  [-30, 5, 15, 20, 20, 15, 5, -30],
  [-30, 0, 15, 20, 20, 15, 0, -30],
  [-30, 5, 10, 15, 15, 10, 5, -30],
  [-40, -20, 0, 5, 5, 0, -20, -40],
  [-50, -40, -30, -30, -30, -30, -40, -50],
];

const PST_B = [
  [-20, -10, -10, -10, -10, -10, -10, -20],
  [-10, 0, 0, 0, 0, 0, 0, -10],
  [-10, 0, 5, 10, 10, 5, 0, -10],
  [-10, 5, 5, 10, 10, 5, 5, -10],
  [-10, 0, 10, 10, 10, 10, 0, -10],
  [-10, 10, 10, 10, 10, 10, 10, -10],
  [-10, 5, 0, 0, 0, 0, 5, -10],
  [-20, -10, -10, -10, -10, -10, -10, -20],
];

const PST_R = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [5, 10, 10, 10, 10, 10, 10, 5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [0, 0, 0, 5, 5, 0, 0, 0],
];

const PST_Q = [
  [-20, -10, -10, -5, -5, -10, -10, -20],
  [-10, 0, 0, 0, 0, 0, 0, -10],
  [-10, 0, 5, 5, 5, 5, 0, -10],
  [-5, 0, 5, 5, 5, 5, 0, -5],
  [0, 0, 5, 5, 5, 5, 0, -5],
  [-10, 5, 5, 5, 5, 5, 0, -10],
  [-10, 0, 5, 0, 0, 0, 0, -10],
  [-20, -10, -10, -5, -5, -10, -10, -20],
];

const PST_K = [
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-20, -30, -30, -40, -40, -30, -30, -20],
  [-10, -20, -20, -20, -20, -20, -20, -10],
  [20, 20, 0, 0, 0, 0, 20, 20],
  [20, 30, 10, 0, 0, 10, 30, 20],
];

const PST_MAP: Record<ChessPieceType, number[][]> = {
  p: PST_P,
  n: PST_N,
  b: PST_B,
  r: PST_R,
  q: PST_Q,
  k: PST_K,
};

function evaluateBoard(board: (ChessPiece | null)[][], sideToMove: ChessColor): number {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const pstRow = p.color === "w" ? r : 7 - r;
      const val = PIECE_VALUE[p.type] + PST_MAP[p.type][pstRow][c];
      score += p.color === "w" ? val : -val;
    }
  }
  return sideToMove === "w" ? score : -score;
}

function scoreMoveOrder(snap: ChessSnapshot, move: ChessMove): number {
  let s = 0;
  if (move.captured) {
    const attacker = snap.board[move.from[0]][move.from[1]]?.type ?? "p";
    s += 10 * PIECE_VALUE[move.captured] - PIECE_VALUE[attacker];
  }
  if (move.promotion) s += PIECE_VALUE[move.promotion];
  if (move.isCastle) s += 60;
  return s;
}

function quiescence(
  snap: ChessSnapshot,
  alpha: number,
  beta: number,
  qDepth: number,
  deadline: number,
): number {
  const standPat = evaluateBoard(snap.board, snap.turn);
  if (standPat >= beta) return beta;
  if (alpha < standPat) alpha = standPat;
  if (qDepth <= 0 || Date.now() > deadline) return alpha;

  const captures = getLegalMoves(snap, snap.turn)
    .filter((m) => m.captured || m.promotion)
    .sort((a, b) => scoreMoveOrder(snap, b) - scoreMoveOrder(snap, a));

  for (const m of captures) {
    const next = applyMoveOnSnapshot(snap, m);
    const score = -quiescence(next, -beta, -alpha, qDepth - 1, deadline);
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function negamax(
  snap: ChessSnapshot,
  depth: number,
  alpha: number,
  beta: number,
  useQ: boolean,
  deadline: number,
): number {
  const moves = getLegalMoves(snap, snap.turn);
  if (moves.length === 0) {
    if (isKingInCheck(snap.board, snap.turn)) {
      return -100000 - depth * 100;
    }
    return 0; // stalemate
  }
  if (depth <= 0 || Date.now() > deadline) {
    return useQ ? quiescence(snap, alpha, beta, 3, deadline) : evaluateBoard(snap.board, snap.turn);
  }

  moves.sort((a, b) => scoreMoveOrder(snap, b) - scoreMoveOrder(snap, a));

  let best = -Infinity;
  for (const m of moves) {
    const next = applyMoveOnSnapshot(snap, m);
    const score = -negamax(next, depth - 1, -beta, -alpha, useQ, deadline);
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return best;
}

export function findBestChessMove(snap: ChessSnapshot, difficulty: ChessDifficulty): ChessMove | null {
  const moves = getLegalMoves(snap, snap.turn);
  if (moves.length === 0) return null;
  if (moves.length === 1) return moves[0];

  const cfg = {
    easy: { maxDepth: 1, useQ: false, timeMs: 300, noise: 90 },
    medium: { maxDepth: 2, useQ: true, timeMs: 700, noise: 20 },
    hard: { maxDepth: 3, useQ: true, timeMs: 1200, noise: 0 },
    master: { maxDepth: 4, useQ: true, timeMs: 2200, noise: 0 },
  }[difficulty];

  const deadline = Date.now() + cfg.timeMs;
  moves.sort((a, b) => scoreMoveOrder(snap, b) - scoreMoveOrder(snap, a));

  let bestMove = moves[0];
  let scoredMoves: { move: ChessMove; score: number }[] = [];

  for (let depth = 1; depth <= cfg.maxDepth; depth++) {
    if (depth > 1 && Date.now() > deadline) break;
    let alpha = -Infinity;
    const beta = Infinity;
    const currentScored: { move: ChessMove; score: number }[] = [];
    let completed = true;

    for (const m of moves) {
      if (depth > 1 && Date.now() > deadline) {
        completed = false;
        break;
      }
      const next = applyMoveOnSnapshot(snap, m);
      const score = -negamax(next, depth - 1, -beta, -alpha, cfg.useQ, deadline);
      currentScored.push({ move: m, score });
      if (score > alpha) alpha = score;
    }

    if (completed && currentScored.length > 0) {
      currentScored.sort((a, b) => b.score - a.score);
      scoredMoves = currentScored;
      bestMove = currentScored[0].move;
      // Reorder root moves for next iteration
      moves.splice(0, moves.length, ...currentScored.map((x) => x.move));
      if (currentScored[0].score > 90000) break; // forced mate found
    }
  }

  if (cfg.noise > 0 && scoredMoves.length > 1) {
    const topScore = scoredMoves[0].score;
    const nearBest = scoredMoves.filter((s) => s.score >= topScore - cfg.noise);
    return nearBest[Math.floor(Math.random() * nearBest.length)].move;
  }

  return bestMove;
}
