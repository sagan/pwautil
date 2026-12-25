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

export interface ChessGameMeta {
  event?: string;
  site?: string;
  date?: string;
  round?: string;
  white?: string;
  black?: string;
  result?: string;
  opening?: string;
}

export interface ChessState extends ChessSnapshot {
  mode: ChessMode;
  difficulty: ChessDifficulty;
  playerColor: ChessColor;
  history: ChessSnapshot[];
  initialSnapshot?: ChessSnapshot;
  moveHistory?: ChessMove[];
  futureMoves?: ChessMove[];
  futureMoveLog?: string[];
  meta?: ChessGameMeta;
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

export function createInitialSnapshot(): ChessSnapshot {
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
  };
}

export function createNewChess(
  mode: ChessMode = "ai",
  difficulty: ChessDifficulty = "medium",
  playerColor: ChessColor = "w",
): ChessState {
  const init = createInitialSnapshot();
  return {
    ...cloneChessSnapshot(init),
    mode,
    difficulty,
    playerColor,
    history: [],
    initialSnapshot: init,
    moveHistory: [],
    futureMoves: undefined,
    futureMoveLog: undefined,
    meta: undefined,
  };
}

export function evaluateSnapshotStatus(snap: ChessSnapshot): ChessSnapshot {
  const inCheck = isKingInCheck(snap.board, snap.turn);
  const legal = getLegalMoves(snap, snap.turn);
  let status: ChessSnapshot["status"] = "playing";
  let winner: ChessColor | null = null;
  if (legal.length === 0) {
    if (inCheck) {
      status = "checkmate";
      winner = opp(snap.turn);
    } else {
      status = "stalemate";
    }
  } else if (snap.halfmoveClock >= 100 || isInsufficientMaterial(snap.board)) {
    status = "draw";
  }
  return {
    ...snap,
    inCheck,
    status,
    winner,
  };
}

export function createChessFromSnapshot(
  snapshot: ChessSnapshot,
  mode: ChessMode = "ai",
  difficulty: ChessDifficulty = "medium",
  playerColor: ChessColor = "w",
  meta?: ChessGameMeta,
): ChessState {
  const evaluated = evaluateSnapshotStatus({
    ...cloneChessSnapshot(snapshot),
    lastMove: null,
    moveLog: [],
  });
  return {
    ...cloneChessSnapshot(evaluated),
    mode,
    difficulty,
    playerColor,
    history: [],
    initialSnapshot: cloneChessSnapshot(evaluated),
    moveHistory: [],
    futureMoves: undefined,
    futureMoveLog: undefined,
    meta,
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

export function formatMoveNotation(
  snap: ChessSnapshot,
  move: ChessMove,
  nextInCheck: boolean,
  isMate: boolean,
): string {
  const files = "abcdefgh";
  const piece = snap.board[move.from[0]][move.from[1]]!;
  const toSq = `${files[move.to[1]]}${8 - move.to[0]}`;
  let base = "";
  if (move.isCastle === "K") base = "O-O";
  else if (move.isCastle === "Q") base = "O-O-O";
  else if (piece.type === "p") {
    const pLetter = move.captured ? files[move.from[1]] : "";
    const cap = move.captured ? "x" : "";
    const promo = move.promotion ? `=${move.promotion.toUpperCase()}` : "";
    base = `${pLetter}${cap}${toSq}${promo}`;
  } else {
    const pLetter = piece.type.toUpperCase();
    const ambiguous = getLegalMoves(snap, piece.color).filter(
      (m) =>
        m.to[0] === move.to[0] &&
        m.to[1] === move.to[1] &&
        (m.from[0] !== move.from[0] || m.from[1] !== move.from[1]) &&
        snap.board[m.from[0]][m.from[1]]?.type === piece.type,
    );
    let disambig = "";
    if (ambiguous.length > 0) {
      const sameFile = ambiguous.some((m) => m.from[1] === move.from[1]);
      const sameRank = ambiguous.some((m) => m.from[0] === move.from[0]);
      if (!sameFile) {
        disambig = files[move.from[1]];
      } else if (!sameRank) {
        disambig = String(8 - move.from[0]);
      } else {
        disambig = `${files[move.from[1]]}${8 - move.from[0]}`;
      }
    }
    const cap = move.captured ? "x" : "";
    base = `${pLetter}${disambig}${cap}${toSq}`;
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
  const initialSnapshot =
    state.initialSnapshot ??
    (state.history.length > 0 ? cloneChessSnapshot(state.history[0]) : cloneChessSnapshot(state));
  const history = [...state.history, cloneChessSnapshot(state)];
  if (history.length > 500) history.shift();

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
  const moveHistory = [...(state.moveHistory ?? []), { ...move, from: [...move.from] as [number, number], to: [...move.to] as [number, number] }];

  return {
    ...state,
    ...next,
    inCheck,
    status,
    winner,
    moveLog,
    history,
    initialSnapshot,
    moveHistory,
    futureMoves: undefined,
    futureMoveLog: undefined,
  };
}

export function undoChessMove(state: ChessState, steps = 1): ChessState {
  if (state.history.length === 0) return state;
  const count = Math.min(steps, state.history.length);
  const history = state.history.slice(0, state.history.length - count);
  const prev = state.history[state.history.length - count];
  const moveHistory = state.moveHistory
    ? state.moveHistory.slice(0, Math.max(0, state.moveHistory.length - count))
    : undefined;
  return {
    ...state,
    ...cloneChessSnapshot(prev),
    history,
    moveHistory,
    futureMoves: undefined,
    futureMoveLog: undefined,
  };
}

export function getCurrentChessStep(state: ChessState): number {
  return state.moveHistory ? state.moveHistory.length : state.moveLog.length;
}

export function getTotalChessMoves(state: ChessState): number {
  return getCurrentChessStep(state) + (state.futureMoves?.length ?? 0);
}

/**
 * Step backward by `count` plies without discarding future moves (enables replay/review).
 */
export function stepBackChess(state: ChessState, count = 1): ChessState {
  const curStep = getCurrentChessStep(state);
  if (curStep === 0 || count <= 0) return state;
  const steps = Math.min(count, curStep);

  if (
    steps <= state.history.length &&
    state.moveHistory &&
    state.moveHistory.length === curStep
  ) {
    const targetIdx = state.history.length - steps;
    const prev = state.history[targetIdx];
    const poppedMoves = state.moveHistory.slice(curStep - steps);
    const poppedLogs = state.moveLog.slice(state.moveLog.length - steps);
    const futureMoves = [...poppedMoves, ...(state.futureMoves ?? [])];
    const futureMoveLog = [...poppedLogs, ...(state.futureMoveLog ?? [])];
    return {
      ...state,
      ...cloneChessSnapshot(prev),
      history: state.history.slice(0, targetIdx),
      moveHistory: state.moveHistory.slice(0, curStep - steps),
      futureMoves: futureMoves.length > 0 ? futureMoves : undefined,
      futureMoveLog: futureMoveLog.length > 0 ? futureMoveLog : undefined,
    };
  }

  return jumpToChessStep(state, curStep - steps);
}

/**
 * Step forward by `count` plies along `futureMoves`.
 */
export function stepForwardChess(state: ChessState, count = 1): ChessState {
  const future = state.futureMoves;
  if (!future || future.length === 0 || count <= 0) return state;
  const steps = Math.min(count, future.length);
  const futureLogs = state.futureMoveLog;

  let cur: ChessState = state;
  for (let i = 0; i < steps; i++) {
    cur = makeChessMove(cur, future[i]);
  }

  const remainingMoves = future.slice(steps);
  const remainingLogs = futureLogs ? futureLogs.slice(steps) : undefined;
  return {
    ...cur,
    futureMoves: remainingMoves.length > 0 ? remainingMoves : undefined,
    futureMoveLog: remainingLogs && remainingLogs.length > 0 ? remainingLogs : undefined,
  };
}

/**
 * Jump cleanly to any ply index (0 .. totalMoves) while preserving the full timeline.
 */
export function jumpToChessStep(state: ChessState, targetStep: number): ChessState {
  const curStep = getCurrentChessStep(state);
  const total = getTotalChessMoves(state);
  const clamped = Math.max(0, Math.min(total, Math.floor(targetStep)));
  if (clamped === curStep) return state;

  if (
    clamped < curStep &&
    curStep - clamped <= state.history.length &&
    state.moveHistory &&
    state.moveHistory.length === curStep
  ) {
    return stepBackChess(state, curStep - clamped);
  }

  if (clamped > curStep && state.futureMoves && clamped - curStep <= state.futureMoves.length) {
    return stepForwardChess(state, clamped - curStep);
  }

  const allMoves = [...(state.moveHistory ?? []), ...(state.futureMoves ?? [])];
  if (allMoves.length === 0) return state;

  const baseSnap = state.initialSnapshot ?? createInitialSnapshot();
  let cur = createChessFromSnapshot(
    baseSnap,
    state.mode,
    state.difficulty,
    state.playerColor,
    state.meta,
  );

  for (let i = 0; i < clamped && i < allMoves.length; i++) {
    cur = makeChessMove(cur, allMoves[i]);
  }

  // Compute remaining SAN notations if not already known
  const remainingMoves = allMoves.slice(clamped);
  let remainingLogs: string[] | undefined;
  if (remainingMoves.length > 0) {
    const allLogs = [...state.moveLog, ...(state.futureMoveLog ?? [])];
    if (allLogs.length === allMoves.length) {
      remainingLogs = allLogs.slice(clamped);
    } else {
      let temp = cur;
      remainingLogs = [];
      for (const m of remainingMoves) {
        temp = makeChessMove(temp, m);
        remainingLogs.push(temp.moveLog[temp.moveLog.length - 1]);
      }
    }
  }

  return {
    ...cur,
    futureMoves: remainingMoves.length > 0 ? remainingMoves : undefined,
    futureMoveLog: remainingLogs && remainingLogs.length > 0 ? remainingLogs : undefined,
  };
}

/**
 * Discard future moves and continue playing from the current position.
 */
export function truncateChessFuture(state: ChessState): ChessState {
  if (!state.futureMoves || state.futureMoves.length === 0) return state;
  return {
    ...state,
    futureMoves: undefined,
    futureMoveLog: undefined,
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

const PST_K_END = [
  [-50, -30, -30, -30, -30, -30, -30, -50],
  [-30, -10, 0, 0, 0, 0, -10, -30],
  [-30, 0, 20, 30, 30, 20, 0, -30],
  [-30, 0, 30, 40, 40, 30, 0, -30],
  [-30, 0, 30, 40, 40, 30, 0, -30],
  [-30, 0, 20, 30, 30, 20, 0, -30],
  [-30, -20, 0, 0, 0, 0, -20, -30],
  [-50, -30, -30, -30, -30, -30, -30, -50],
];

const PST_MAP: Record<ChessPieceType, number[][]> = {
  p: PST_P,
  n: PST_N,
  b: PST_B,
  r: PST_R,
  q: PST_Q,
  k: PST_K,
};

function serializeChessSnap(snap: ChessSnapshot): string {
  let s = `${snap.turn}|${snap.castling.wK ? 1 : 0}${snap.castling.wQ ? 1 : 0}${snap.castling.bK ? 1 : 0}${snap.castling.bQ ? 1 : 0}|${snap.enPassant ? `${snap.enPassant[0]}${snap.enPassant[1]}` : "-"}|`;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = snap.board[r][c];
      s += p ? (p.color === "w" ? p.type.toUpperCase() : p.type) : ".";
    }
  }
  return s;
}

function chessMoveKey(m: ChessMove): string {
  return `${m.from[0]}${m.from[1]}${m.to[0]}${m.to[1]}${m.promotion ?? ""}`;
}

function evaluateBoard(board: (ChessPiece | null)[][], sideToMove: ChessColor): number {
  let score = 0;
  let nonPawnMaterial = 0;
  let wBishops = 0;
  let bBishops = 0;
  const wPawnFiles = new Uint8Array(8);
  const bPawnFiles = new Uint8Array(8);
  let wKingPos: [number, number] | null = null;
  let bKingPos: [number, number] | null = null;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      if (p.type === "p") {
        if (p.color === "w") wPawnFiles[c]++;
        else bPawnFiles[c]++;
      } else if (p.type === "k") {
        if (p.color === "w") wKingPos = [r, c];
        else bKingPos = [r, c];
      } else {
        nonPawnMaterial += PIECE_VALUE[p.type];
        if (p.type === "b") {
          if (p.color === "w") wBishops++;
          else bBishops++;
        }
      }
      if (p.type !== "k") {
        const pstRow = p.color === "w" ? r : 7 - r;
        const val = PIECE_VALUE[p.type] + PST_MAP[p.type][pstRow][c];
        score += p.color === "w" ? val : -val;
      }
    }
  }

  // Tapered King PST (endgame when total non-pawn material <= 2600)
  const endgameWeight = Math.max(0, Math.min(1, (3600 - nonPawnMaterial) / 2400));
  if (wKingPos) {
    const [r, c] = wKingPos;
    const kVal = PIECE_VALUE.k + PST_K[r][c] * (1 - endgameWeight) + PST_K_END[r][c] * endgameWeight;
    score += kVal;
  }
  if (bKingPos) {
    const [r, c] = bKingPos;
    const rr = 7 - r;
    const kVal = PIECE_VALUE.k + PST_K[rr][c] * (1 - endgameWeight) + PST_K_END[rr][c] * endgameWeight;
    score -= kVal;
  }

  // Bishop pair
  if (wBishops >= 2) score += 35;
  if (bBishops >= 2) score -= 35;

  // Pawn structure (doubled pawns, passed pawns) & Rook open files
  for (let c = 0; c < 8; c++) {
    if (wPawnFiles[c] > 1) score -= (wPawnFiles[c] - 1) * 14;
    if (bPawnFiles[c] > 1) score += (bPawnFiles[c] - 1) * 14;
  }

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      if (p.type === "r") {
        if (p.color === "w") {
          if (wPawnFiles[c] === 0) score += bPawnFiles[c] === 0 ? 22 : 12;
        } else {
          if (bPawnFiles[c] === 0) score -= wPawnFiles[c] === 0 ? 22 : 12;
        }
      } else if (p.type === "p") {
        // Passed pawn check
        let passed = true;
        if (p.color === "w") {
          for (let rr = r - 1; rr >= 1 && passed; rr--) {
            for (let dc = -1; dc <= 1; dc++) {
              const nc = c + dc;
              if (nc >= 0 && nc < 8 && board[rr][nc]?.type === "p" && board[rr][nc]?.color === "b") {
                passed = false;
                break;
              }
            }
          }
          if (passed) score += (7 - r) * 12;
        } else {
          for (let rr = r + 1; rr <= 6 && passed; rr++) {
            for (let dc = -1; dc <= 1; dc++) {
              const nc = c + dc;
              if (nc >= 0 && nc < 8 && board[rr][nc]?.type === "p" && board[rr][nc]?.color === "w") {
                passed = false;
                break;
              }
            }
          }
          if (passed) score -= r * 12;
        }
      }
    }
  }

  return sideToMove === "w" ? score : -score;
}

interface ChessTTEntry {
  depth: number;
  score: number;
  flag: 0 | 1 | 2; // 0=EXACT, 1=LOWER, 2=UPPER
  bestKey?: string;
}

interface ChessSearchCtx {
  deadline: number;
  aborted: boolean;
  nodes: number;
  tt: Map<string, ChessTTEntry>;
  killers: (string | undefined)[];
  history: Int32Array;
}

function scoreMoveOrder(
  snap: ChessSnapshot,
  move: ChessMove,
  ttBest?: string,
  killer?: string,
  history?: Int32Array,
): number {
  const mk = chessMoveKey(move);
  if (ttBest && mk === ttBest) return 1_000_000;

  let s = 0;
  if (move.captured) {
    const attacker = snap.board[move.from[0]][move.from[1]]?.type ?? "p";
    s += 100_000 + 10 * PIECE_VALUE[move.captured] - PIECE_VALUE[attacker];
  }
  if (move.promotion) s += 80_000 + PIECE_VALUE[move.promotion];
  if (killer && mk === killer) s += 50_000;
  if (move.isCastle) s += 600;
  if (history && !move.captured) {
    const hIdx = (move.from[0] * 8 + move.from[1]) * 64 + (move.to[0] * 8 + move.to[1]);
    s += Math.min(40_000, history[hIdx]);
  }
  return s;
}

function quiescence(
  snap: ChessSnapshot,
  alpha: number,
  beta: number,
  qDepth: number,
  ctx: ChessSearchCtx,
): number {
  ctx.nodes++;
  if ((ctx.nodes & 511) === 0 && Date.now() > ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const standPat = evaluateBoard(snap.board, snap.turn);
  if (standPat >= beta) return beta;
  if (alpha < standPat) alpha = standPat;
  if (qDepth <= 0) return alpha;

  const captures = getLegalMoves(snap, snap.turn)
    .filter((m) => m.captured || m.promotion)
    .sort((a, b) => scoreMoveOrder(snap, b) - scoreMoveOrder(snap, a));

  for (const m of captures) {
    const next = applyMoveOnSnapshot(snap, m);
    const score = -quiescence(next, -beta, -alpha, qDepth - 1, ctx);
    if (ctx.aborted) return 0;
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
  ply: number,
  ctx: ChessSearchCtx,
): number {
  ctx.nodes++;
  if ((ctx.nodes & 511) === 0 && Date.now() > ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const key = serializeChessSnap(snap);
  const alphaOrig = alpha;
  const ttEntry = ctx.tt.get(key);
  if (ttEntry && ttEntry.depth >= depth) {
    if (ttEntry.flag === 0) return ttEntry.score;
    if (ttEntry.flag === 1 && ttEntry.score > alpha) alpha = ttEntry.score;
    else if (ttEntry.flag === 2 && ttEntry.score < beta) beta = ttEntry.score;
    if (alpha >= beta) return ttEntry.score;
  }

  const inCheck = isKingInCheck(snap.board, snap.turn);
  const effDepth = inCheck && depth === 0 && ply < 10 ? 1 : depth;

  if (effDepth <= 0) {
    return useQ ? quiescence(snap, alpha, beta, 5, ctx) : evaluateBoard(snap.board, snap.turn);
  }

  const moves = getLegalMoves(snap, snap.turn);
  if (moves.length === 0) {
    if (inCheck) {
      return -100000 + ply * 100;
    }
    return 0; // stalemate
  }

  const ttBest = ttEntry?.bestKey;
  const killer = ctx.killers[ply];
  moves.sort(
    (a, b) =>
      scoreMoveOrder(snap, b, ttBest, killer, ctx.history) -
      scoreMoveOrder(snap, a, ttBest, killer, ctx.history),
  );

  let best = -Infinity;
  let bestKey: string | undefined;

  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const next = applyMoveOnSnapshot(snap, m);
    let score: number;

    if (i === 0) {
      score = -negamax(next, effDepth - 1, -beta, -alpha, useQ, ply + 1, ctx);
    } else {
      // Late Move Reduction for quiet late moves
      const canReduce = effDepth >= 3 && i >= 4 && !inCheck && !m.captured && !m.promotion;
      const red = canReduce ? 1 : 0;
      score = -negamax(next, effDepth - 1 - red, -alpha - 1, -alpha, useQ, ply + 1, ctx);
      if (!ctx.aborted && score > alpha && red > 0) {
        score = -negamax(next, effDepth - 1, -alpha - 1, -alpha, useQ, ply + 1, ctx);
      }
      if (!ctx.aborted && score > alpha && score < beta) {
        score = -negamax(next, effDepth - 1, -beta, -alpha, useQ, ply + 1, ctx);
      }
    }

    if (ctx.aborted) return 0;

    if (score > best) {
      best = score;
      bestKey = chessMoveKey(m);
    }
    if (score > alpha) alpha = score;
    if (alpha >= beta) {
      if (!m.captured && !m.promotion) {
        ctx.killers[ply] = chessMoveKey(m);
        const hIdx = (m.from[0] * 8 + m.from[1]) * 64 + (m.to[0] * 8 + m.to[1]);
        ctx.history[hIdx] += effDepth * effDepth;
      }
      break;
    }
  }

  if (ctx.tt.size < 90_000) {
    const flag: 0 | 1 | 2 = best <= alphaOrig ? 2 : best >= beta ? 1 : 0;
    ctx.tt.set(key, { depth: effDepth, score: best, flag, bestKey });
  }

  return best;
}

export function findBestChessMove(snap: ChessSnapshot, difficulty: ChessDifficulty): ChessMove | null {
  const moves = getLegalMoves(snap, snap.turn);
  if (moves.length === 0) return null;
  if (moves.length === 1) return moves[0];

  const cfg = {
    easy: { maxDepth: 1, useQ: false, timeMs: 250, noise: 90 },
    medium: { maxDepth: 2, useQ: true, timeMs: 650, noise: 20 },
    hard: { maxDepth: 4, useQ: true, timeMs: 1300, noise: 0 },
    master: { maxDepth: 6, useQ: true, timeMs: 2200, noise: 0 },
  }[difficulty];

  const deadline = Date.now() + cfg.timeMs;
  const ctx: ChessSearchCtx = {
    deadline,
    aborted: false,
    nodes: 0,
    tt: new Map(),
    killers: new Array(32).fill(undefined),
    history: new Int32Array(64 * 64),
  };

  moves.sort((a, b) => scoreMoveOrder(snap, b) - scoreMoveOrder(snap, a));

  let bestMove = moves[0];
  let scoredMoves: { move: ChessMove; score: number }[] = [];

  for (let depth = 1; depth <= cfg.maxDepth; depth++) {
    if (depth > 1 && Date.now() > deadline) break;
    ctx.aborted = false;

    let alpha = -Infinity;
    const beta = Infinity;
    const currentScored: { move: ChessMove; score: number }[] = [];

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (depth > 1 && Date.now() > deadline) {
        ctx.aborted = true;
        break;
      }
      const next = applyMoveOnSnapshot(snap, m);
      let score: number;
      if (i === 0) {
        score = -negamax(next, depth - 1, -beta, -alpha, cfg.useQ, 1, ctx);
      } else {
        score = -negamax(next, depth - 1, -alpha - 1, -alpha, cfg.useQ, 1, ctx);
        if (!ctx.aborted && score > alpha && score < beta) {
          score = -negamax(next, depth - 1, -beta, -alpha, cfg.useQ, 1, ctx);
        }
      }
      if (ctx.aborted) break;
      currentScored.push({ move: m, score });
      if (score > alpha) alpha = score;
    }

    if (!ctx.aborted && currentScored.length > 0) {
      currentScored.sort((a, b) => b.score - a.score);
      scoredMoves = currentScored;
      bestMove = currentScored[0].move;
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
