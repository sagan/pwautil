export type XiangqiSide = "r" | "b"; // r = Red (moves first), b = Black
export type XiangqiType = "k" | "a" | "e" | "h" | "r" | "c" | "p";
export type XiangqiDifficulty = "easy" | "medium" | "hard" | "master";
export type XiangqiMode = "ai" | "pvp";

export interface XiangqiPiece {
  side: XiangqiSide;
  type: XiangqiType;
}

export interface XiangqiMove {
  from: [number, number];
  to: [number, number];
  captured?: XiangqiType;
}

export interface XiangqiSnapshot {
  board: (XiangqiPiece | null)[][]; // 10 rows x 9 cols
  turn: XiangqiSide;
  halfmoveClock?: number;
  fullmoveNumber?: number;
  lastMove: { from: [number, number]; to: [number, number] } | null;
  moveLog: string[];
  status: "playing" | "win" | "draw";
  winner: XiangqiSide | null;
  inCheck: boolean;
}

export interface XiangqiGameMeta {
  title?: string;
  event?: string;
  site?: string;
  date?: string;
  round?: string;
  red?: string;
  black?: string;
  result?: string;
  opening?: string;
}

export interface XiangqiState extends XiangqiSnapshot {
  mode: XiangqiMode;
  difficulty: XiangqiDifficulty;
  playerSide: XiangqiSide;
  history: XiangqiSnapshot[];
  initialSnapshot?: XiangqiSnapshot;
  moveHistory?: XiangqiMove[];
  futureMoves?: XiangqiMove[];
  futureMoveLog?: string[];
  moveComments?: Record<number, string>;
  meta?: XiangqiGameMeta;
}

const LABELS: Record<XiangqiSide, Record<XiangqiType, string>> = {
  r: { k: "帅", a: "仕", e: "相", h: "马", r: "车", c: "炮", p: "兵" },
  b: { k: "将", a: "士", e: "象", h: "馬", r: "車", c: "砲", p: "卒" },
};

export function getXiangqiLabel(piece: XiangqiPiece): string {
  return LABELS[piece.side][piece.type];
}

export function createInitialXiangqiBoard(): (XiangqiPiece | null)[][] {
  const b: (XiangqiPiece | null)[][] = Array.from({ length: 10 }, () => Array(9).fill(null));
  const back: XiangqiType[] = ["r", "h", "e", "a", "k", "a", "e", "h", "r"];
  for (let c = 0; c < 9; c++) {
    b[0][c] = { side: "b", type: back[c] };
    b[9][c] = { side: "r", type: back[c] };
  }
  b[2][1] = { side: "b", type: "c" };
  b[2][7] = { side: "b", type: "c" };
  b[7][1] = { side: "r", type: "c" };
  b[7][7] = { side: "r", type: "c" };
  for (const c of [0, 2, 4, 6, 8]) {
    b[3][c] = { side: "b", type: "p" };
    b[6][c] = { side: "r", type: "p" };
  }
  return b;
}

export function cloneXiangqiSnapshot(s: XiangqiSnapshot): XiangqiSnapshot {
  return {
    board: s.board.map((row) => row.map((p) => (p ? { ...p } : null))),
    turn: s.turn,
    halfmoveClock: s.halfmoveClock ?? 0,
    fullmoveNumber: s.fullmoveNumber ?? 1,
    lastMove: s.lastMove
      ? { from: [...s.lastMove.from] as [number, number], to: [...s.lastMove.to] as [number, number] }
      : null,
    moveLog: [...s.moveLog],
    status: s.status,
    winner: s.winner,
    inCheck: s.inCheck,
  };
}

export function createInitialXiangqiSnapshot(): XiangqiSnapshot {
  return {
    board: createInitialXiangqiBoard(),
    turn: "r",
    halfmoveClock: 0,
    fullmoveNumber: 1,
    lastMove: null,
    moveLog: [],
    status: "playing",
    winner: null,
    inCheck: false,
  };
}

export function createNewXiangqi(
  mode: XiangqiMode = "ai",
  difficulty: XiangqiDifficulty = "medium",
  playerSide: XiangqiSide = "r",
): XiangqiState {
  const init = createInitialXiangqiSnapshot();
  return {
    ...cloneXiangqiSnapshot(init),
    mode,
    difficulty,
    playerSide,
    history: [],
    initialSnapshot: init,
    moveHistory: [],
    futureMoves: undefined,
    futureMoveLog: undefined,
    moveComments: undefined,
    meta: undefined,
  };
}

export function evaluateXiangqiSnapshotStatus(snap: XiangqiSnapshot): XiangqiSnapshot {
  const inCheck = isGeneralInCheck(snap.board, snap.turn);
  const legal = getLegalXiangqiMoves(snap.board, snap.turn);
  let status: XiangqiSnapshot["status"] = "playing";
  let winner: XiangqiSide | null = null;
  if (legal.length === 0) {
    status = "win";
    winner = opp(snap.turn);
  } else if ((snap.halfmoveClock ?? 0) >= 120) {
    status = "draw";
  }
  return {
    ...snap,
    inCheck,
    status,
    winner,
  };
}

export function createXiangqiFromSnapshot(
  snapshot: XiangqiSnapshot,
  mode: XiangqiMode = "ai",
  difficulty: XiangqiDifficulty = "medium",
  playerSide: XiangqiSide = "r",
  meta?: XiangqiGameMeta,
): XiangqiState {
  const evaluated = evaluateXiangqiSnapshotStatus({
    ...cloneXiangqiSnapshot(snapshot),
    lastMove: null,
    moveLog: [],
  });
  return {
    ...cloneXiangqiSnapshot(evaluated),
    mode,
    difficulty,
    playerSide,
    history: [],
    initialSnapshot: cloneXiangqiSnapshot(evaluated),
    moveHistory: [],
    futureMoves: undefined,
    futureMoveLog: undefined,
    moveComments: undefined,
    meta,
  };
}

export function isValidXiangqiState(raw: unknown): raw is XiangqiState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<XiangqiState>;
  return Array.isArray(s.board) && s.board.length === 10 && (s.turn === "r" || s.turn === "b");
}

function opp(side: XiangqiSide): XiangqiSide {
  return side === "r" ? "b" : "r";
}

function inBoard(r: number, c: number): boolean {
  return r >= 0 && r < 10 && c >= 0 && c < 9;
}

function inPalace(r: number, c: number, side: XiangqiSide): boolean {
  if (c < 3 || c > 5) return false;
  return side === "r" ? r >= 7 && r <= 9 : r >= 0 && r <= 2;
}

function findGeneral(board: (XiangqiPiece | null)[][], side: XiangqiSide): [number, number] | null {
  const rStart = side === "r" ? 7 : 0;
  const rEnd = side === "r" ? 9 : 2;
  for (let r = rStart; r <= rEnd; r++) {
    for (let c = 3; c <= 5; c++) {
      const p = board[r][c];
      if (p && p.side === side && p.type === "k") return [r, c];
    }
  }
  return null;
}

function kingsFacing(board: (XiangqiPiece | null)[][]): boolean {
  const rk = findGeneral(board, "r");
  const bk = findGeneral(board, "b");
  if (!rk || !bk || rk[1] !== bk[1]) return false;
  const col = rk[1];
  for (let r = bk[0] + 1; r < rk[0]; r++) {
    if (board[r][col]) return false;
  }
  return true;
}

function generatePseudoMoves(board: (XiangqiPiece | null)[][], side: XiangqiSide): XiangqiMove[] {
  const moves: XiangqiMove[] = [];

  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      if (!p || p.side !== side) continue;

      if (p.type === "k") {
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inPalace(nr, nc, side)) continue;
          const t = board[nr][nc];
          if (!t || t.side !== side) moves.push({ from: [r, c], to: [nr, nc], captured: t?.type });
        }
      } else if (p.type === "a") {
        for (const [dr, dc] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inPalace(nr, nc, side)) continue;
          const t = board[nr][nc];
          if (!t || t.side !== side) moves.push({ from: [r, c], to: [nr, nc], captured: t?.type });
        }
      } else if (p.type === "e") {
        for (const [dr, dc] of [[-2, -2], [-2, 2], [2, -2], [2, 2]]) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBoard(nr, nc)) continue;
          if (side === "r" && nr < 5) continue;
          if (side === "b" && nr > 4) continue;
          if (board[r + dr / 2][c + dc / 2]) continue; // elephant eye blocked
          const t = board[nr][nc];
          if (!t || t.side !== side) moves.push({ from: [r, c], to: [nr, nc], captured: t?.type });
        }
      } else if (p.type === "h") {
        const jumps: [number, number, number, number][] = [
          [-2, -1, -1, 0], [-2, 1, -1, 0],
          [2, -1, 1, 0], [2, 1, 1, 0],
          [-1, -2, 0, -1], [1, -2, 0, -1],
          [-1, 2, 0, 1], [1, 2, 0, 1],
        ];
        for (const [dr, dc, lr, lc] of jumps) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBoard(nr, nc)) continue;
          if (board[r + lr][c + lc]) continue; // horse leg blocked
          const t = board[nr][nc];
          if (!t || t.side !== side) moves.push({ from: [r, c], to: [nr, nc], captured: t?.type });
        }
      } else if (p.type === "r") {
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          let nr = r + dr;
          let nc = c + dc;
          while (inBoard(nr, nc)) {
            const t = board[nr][nc];
            if (!t) {
              moves.push({ from: [r, c], to: [nr, nc] });
            } else {
              if (t.side !== side) moves.push({ from: [r, c], to: [nr, nc], captured: t.type });
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
      } else if (p.type === "c") {
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          let nr = r + dr;
          let nc = c + dc;
          let jumped = false;
          while (inBoard(nr, nc)) {
            const t = board[nr][nc];
            if (!jumped) {
              if (!t) {
                moves.push({ from: [r, c], to: [nr, nc] });
              } else {
                jumped = true;
              }
            } else if (t) {
              if (t.side !== side) moves.push({ from: [r, c], to: [nr, nc], captured: t.type });
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
      } else if (p.type === "p") {
        const fwd = side === "r" ? -1 : 1;
        const crossed = side === "r" ? r <= 4 : r >= 5;
        const dirs: [number, number][] = [[fwd, 0]];
        if (crossed) dirs.push([0, -1], [0, 1]);
        for (const [dr, dc] of dirs) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBoard(nr, nc)) continue;
          const t = board[nr][nc];
          if (!t || t.side !== side) moves.push({ from: [r, c], to: [nr, nc], captured: t?.type });
        }
      }
    }
  }
  return moves;
}

export function isGeneralInCheck(board: (XiangqiPiece | null)[][], side: XiangqiSide): boolean {
  if (kingsFacing(board)) return true;
  const k = findGeneral(board, side);
  if (!k) return true;
  const enemy = opp(side);
  const enemyMoves = generatePseudoMoves(board, enemy);
  return enemyMoves.some((m) => m.to[0] === k[0] && m.to[1] === k[1]);
}

function applyOnBoard(board: (XiangqiPiece | null)[][], move: XiangqiMove): (XiangqiPiece | null)[][] {
  const next = board.map((row) => row.map((p) => (p ? { ...p } : null)));
  next[move.to[0]][move.to[1]] = next[move.from[0]][move.from[1]];
  next[move.from[0]][move.from[1]] = null;
  return next;
}

export function getLegalXiangqiMoves(board: (XiangqiPiece | null)[][], side: XiangqiSide): XiangqiMove[] {
  const pseudo = generatePseudoMoves(board, side);
  const legal: XiangqiMove[] = [];
  for (const m of pseudo) {
    const next = applyOnBoard(board, m);
    if (!isGeneralInCheck(next, side)) {
      legal.push(m);
    }
  }
  return legal;
}

const RED_NUMS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

function numStr(side: XiangqiSide, n: number): string {
  return side === "r" ? (RED_NUMS[n] ?? String(n)) : String(n);
}

export function formatXiangqiMove(board: (XiangqiPiece | null)[][], move: XiangqiMove): string {
  const p = board[move.from[0]][move.from[1]]!;
  const name = getXiangqiLabel(p);
  const colFrom = p.side === "r" ? 9 - move.from[1] : move.from[1] + 1;
  const colTo = p.side === "r" ? 9 - move.to[1] : move.to[1] + 1;

  // Disambiguate when multiple identical pieces (r, h, c, p) of same side share the same file
  let prefix = `${name}${numStr(p.side, colFrom)}`;
  if (p.type !== "a" && p.type !== "e" && p.type !== "k") {
    const sameColRows: number[] = [];
    for (let r = 0; r < 10; r++) {
      const q = board[r][move.from[1]];
      if (q && q.side === p.side && q.type === p.type) {
        sameColRows.push(r);
      }
    }
    if (sameColRows.length >= 2) {
      // Order front-to-back: for Red, smaller row is further front; for Black, larger row is further front
      sameColRows.sort((a, b) => (p.side === "r" ? a - b : b - a));
      const idx = sameColRows.indexOf(move.from[0]);
      if (sameColRows.length === 2) {
        prefix = `${idx === 0 ? "前" : "后"}${name}`;
      } else if (sameColRows.length === 3) {
        const pos = idx === 0 ? "前" : idx === 1 ? "中" : "后";
        prefix = `${pos}${name}`;
      } else {
        const pos = idx === 0 ? "前" : idx === sameColRows.length - 1 ? "后" : numStr(p.side, idx + 1);
        prefix = `${pos}${name}`;
      }
    }
  }

  if (move.from[0] === move.to[0]) {
    return `${prefix}平${numStr(p.side, colTo)}`;
  }
  const advancing = p.side === "r" ? move.to[0] < move.from[0] : move.to[0] > move.from[0];
  const dir = advancing ? "进" : "退";
  const linear = p.type === "r" || p.type === "c" || p.type === "p" || p.type === "k";
  const step = linear ? Math.abs(move.to[0] - move.from[0]) : colTo;
  return `${prefix}${dir}${numStr(p.side, step)}`;
}

export function makeXiangqiMove(state: XiangqiState, move: XiangqiMove): XiangqiState {
  const initialSnapshot =
    state.initialSnapshot ??
    (state.history.length > 0 ? cloneXiangqiSnapshot(state.history[0]) : cloneXiangqiSnapshot(state));
  const history = [...state.history, cloneXiangqiSnapshot(state)];
  if (history.length > 500) history.shift();

  const targetPiece = state.board[move.to[0]][move.to[1]];
  const moveWithCapture: XiangqiMove = {
    from: [...move.from] as [number, number],
    to: [...move.to] as [number, number],
    ...(targetPiece ? { captured: targetPiece.type } : move.captured ? { captured: move.captured } : {}),
  };

  const notation = formatXiangqiMove(state.board, moveWithCapture);
  const nextBoard = applyOnBoard(state.board, moveWithCapture);
  const nextTurn = opp(state.turn);
  const inCheck = isGeneralInCheck(nextBoard, nextTurn);
  const nextMoves = getLegalXiangqiMoves(nextBoard, nextTurn);
  const halfmoveClock = moveWithCapture.captured ? 0 : (state.halfmoveClock ?? 0) + 1;
  const fullmoveNumber = (state.fullmoveNumber ?? 1) + (state.turn === "b" ? 1 : 0);

  let status: XiangqiSnapshot["status"] = "playing";
  let winner: XiangqiSide | null = null;
  if (nextMoves.length === 0) {
    status = "win";
    winner = state.turn;
  } else if (halfmoveClock >= 120 || state.moveLog.length >= 400) {
    status = "draw";
  }

  const moveHistory = [...(state.moveHistory ?? []), moveWithCapture];

  let moveComments = state.moveComments;
  if (moveComments && state.futureMoves && state.futureMoves.length > 0) {
    const nextStep = moveHistory.length;
    const trimmed: Record<number, string> = {};
    for (const [k, v] of Object.entries(moveComments)) {
      const n = Number(k);
      if (n < nextStep) trimmed[n] = v;
    }
    moveComments = Object.keys(trimmed).length > 0 ? trimmed : undefined;
  }

  return {
    ...state,
    board: nextBoard,
    turn: nextTurn,
    halfmoveClock,
    fullmoveNumber,
    lastMove: {
      from: [...moveWithCapture.from] as [number, number],
      to: [...moveWithCapture.to] as [number, number],
    },
    moveLog: [...state.moveLog, notation],
    status,
    winner,
    inCheck,
    history,
    initialSnapshot,
    moveHistory,
    futureMoves: undefined,
    futureMoveLog: undefined,
    moveComments,
  };
}

export function undoXiangqiMove(state: XiangqiState, steps = 1): XiangqiState {
  if (state.history.length === 0) return state;
  const count = Math.min(steps, state.history.length);
  const history = state.history.slice(0, state.history.length - count);
  const prev = state.history[state.history.length - count];
  const moveHistory = state.moveHistory
    ? state.moveHistory.slice(0, Math.max(0, state.moveHistory.length - count))
    : undefined;
  return {
    ...state,
    ...cloneXiangqiSnapshot(prev),
    history,
    moveHistory,
    futureMoves: undefined,
    futureMoveLog: undefined,
  };
}

export function getCurrentXiangqiStep(state: XiangqiState): number {
  return state.moveHistory ? state.moveHistory.length : state.moveLog.length;
}

export function getTotalXiangqiMoves(state: XiangqiState): number {
  return getCurrentXiangqiStep(state) + (state.futureMoves?.length ?? 0);
}

/**
 * Step backward by `count` plies without discarding future moves (enables replay/review).
 */
export function stepBackXiangqi(state: XiangqiState, count = 1): XiangqiState {
  const curStep = getCurrentXiangqiStep(state);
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
      ...cloneXiangqiSnapshot(prev),
      history: state.history.slice(0, targetIdx),
      moveHistory: state.moveHistory.slice(0, curStep - steps),
      futureMoves: futureMoves.length > 0 ? futureMoves : undefined,
      futureMoveLog: futureMoveLog.length > 0 ? futureMoveLog : undefined,
    };
  }

  return jumpToXiangqiStep(state, curStep - steps);
}

/**
 * Step forward by `count` plies along `futureMoves`.
 */
export function stepForwardXiangqi(state: XiangqiState, count = 1): XiangqiState {
  const future = state.futureMoves;
  if (!future || future.length === 0 || count <= 0) return state;
  const steps = Math.min(count, future.length);
  const futureLogs = state.futureMoveLog;
  const savedComments = state.moveComments;

  let cur: XiangqiState = state;
  for (let i = 0; i < steps; i++) {
    cur = makeXiangqiMove(cur, future[i]);
  }

  const remainingMoves = future.slice(steps);
  const remainingLogs = futureLogs ? futureLogs.slice(steps) : undefined;
  return {
    ...cur,
    futureMoves: remainingMoves.length > 0 ? remainingMoves : undefined,
    futureMoveLog: remainingLogs && remainingLogs.length > 0 ? remainingLogs : undefined,
    moveComments: savedComments,
  };
}

/**
 * Jump cleanly to any ply index (0 .. totalMoves) while preserving the full timeline.
 */
export function jumpToXiangqiStep(state: XiangqiState, targetStep: number): XiangqiState {
  const curStep = getCurrentXiangqiStep(state);
  const total = getTotalXiangqiMoves(state);
  const clamped = Math.max(0, Math.min(total, Math.floor(targetStep)));
  if (clamped === curStep) return state;

  if (
    clamped < curStep &&
    curStep - clamped <= state.history.length &&
    state.moveHistory &&
    state.moveHistory.length === curStep
  ) {
    return stepBackXiangqi(state, curStep - clamped);
  }

  if (clamped > curStep && state.futureMoves && clamped - curStep <= state.futureMoves.length) {
    return stepForwardXiangqi(state, clamped - curStep);
  }

  const allMoves = [...(state.moveHistory ?? []), ...(state.futureMoves ?? [])];
  if (allMoves.length === 0) return state;

  const baseSnap = state.initialSnapshot ?? createInitialXiangqiSnapshot();
  const savedComments = state.moveComments;
  let cur = createXiangqiFromSnapshot(
    baseSnap,
    state.mode,
    state.difficulty,
    state.playerSide,
    state.meta,
  );

  for (let i = 0; i < clamped && i < allMoves.length; i++) {
    cur = makeXiangqiMove(cur, allMoves[i]);
  }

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
        temp = makeXiangqiMove(temp, m);
        remainingLogs.push(temp.moveLog[temp.moveLog.length - 1]);
      }
    }
  }

  return {
    ...cur,
    futureMoves: remainingMoves.length > 0 ? remainingMoves : undefined,
    futureMoveLog: remainingLogs && remainingLogs.length > 0 ? remainingLogs : undefined,
    moveComments: savedComments,
  };
}

/**
 * Discard future moves and continue playing from the current position.
 */
export function truncateXiangqiFuture(state: XiangqiState): XiangqiState {
  if (!state.futureMoves || state.futureMoves.length === 0) return state;
  const curStep = getCurrentXiangqiStep(state);
  let moveComments = state.moveComments;
  if (moveComments) {
    const trimmed: Record<number, string> = {};
    for (const [k, v] of Object.entries(moveComments)) {
      if (Number(k) <= curStep) trimmed[Number(k)] = v;
    }
    moveComments = Object.keys(trimmed).length > 0 ? trimmed : undefined;
  }
  return {
    ...state,
    futureMoves: undefined,
    futureMoveLog: undefined,
    moveComments,
  };
}

// ==================== Xiangqi Open-Source PST + Alpha-Beta AI ====================
const XQ_VAL: Record<XiangqiType, number> = {
  k: 10000,
  r: 900,
  c: 450,
  h: 400,
  e: 200,
  a: 200,
  p: 100,
};

// Positional bonuses from Red's perspective (row 0 = enemy back rank, row 9 = Red back rank)
const PST_PAWN = [
  [9, 9, 9, 11, 13, 11, 9, 9, 9],
  [19, 24, 34, 42, 44, 42, 34, 24, 19],
  [19, 24, 32, 37, 37, 37, 32, 24, 19],
  [19, 23, 27, 29, 30, 29, 27, 23, 19],
  [14, 18, 20, 27, 29, 27, 20, 18, 14],
  [7, 0, 13, 0, 16, 0, 13, 0, 7],
  [7, 0, 7, 0, 15, 0, 7, 0, 7],
  [0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0],
];

const PST_HORSE = [
  [4, 8, 16, 12, 4, 12, 16, 8, 4],
  [4, 10, 28, 16, 8, 16, 28, 10, 4],
  [12, 14, 16, 20, 18, 20, 16, 14, 12],
  [8, 24, 18, 24, 20, 24, 18, 24, 8],
  [6, 16, 14, 18, 16, 18, 14, 16, 6],
  [4, 12, 16, 14, 12, 14, 16, 12, 4],
  [2, 6, 8, 6, 10, 6, 8, 6, 2],
  [4, 2, 8, 8, 4, 8, 8, 2, 4],
  [0, 2, 4, 4, -2, 4, 4, 2, 0],
  [0, -4, 0, 0, 0, 0, 0, -4, 0],
];

const PST_ROOK = [
  [14, 14, 12, 18, 16, 18, 12, 14, 14],
  [16, 20, 18, 24, 26, 24, 18, 20, 16],
  [12, 12, 12, 18, 18, 18, 12, 12, 12],
  [12, 18, 16, 22, 22, 22, 16, 18, 12],
  [12, 14, 12, 18, 18, 18, 12, 14, 12],
  [12, 16, 14, 20, 20, 20, 14, 16, 12],
  [6, 10, 8, 14, 14, 14, 8, 10, 6],
  [4, 8, 6, 14, 12, 14, 6, 8, 4],
  [8, 4, 8, 16, 8, 16, 8, 4, 8],
  [-2, 10, 6, 14, 12, 14, 6, 10, -2],
];

const PST_CANNON = [
  [6, 4, 0, -10, -12, -10, 0, 4, 6],
  [2, 2, 0, -4, -14, -4, 0, 2, 2],
  [2, 2, 0, -10, -8, -10, 0, 2, 2],
  [0, 0, -2, 4, 10, 4, -2, 0, 0],
  [0, 0, 0, 2, 8, 2, 0, 0, 0],
  [-2, 0, 4, 2, 6, 2, 4, 0, -2],
  [0, 0, 0, 2, 4, 2, 0, 0, 0],
  [4, 0, 8, 6, 10, 6, 8, 0, 4],
  [0, 2, 4, 6, 6, 6, 4, 2, 0],
  [0, 0, 2, 6, 6, 6, 2, 0, 0],
];

function pieceBonus(type: XiangqiType, r: number, c: number, side: XiangqiSide): number {
  const row = side === "r" ? r : 9 - r;
  if (type === "p") return PST_PAWN[row][c] * 2;
  if (type === "h") return PST_HORSE[row][c] * 2;
  if (type === "r") return PST_ROOK[row][c] * 2;
  if (type === "c") return PST_CANNON[row][c] * 2;
  return 0;
}

function serializeXiangqi(board: (XiangqiPiece | null)[][], side: XiangqiSide): string {
  let s = side;
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      s += p ? (p.side === "r" ? p.type.toUpperCase() : p.type) : ".";
    }
  }
  return s;
}

function xqMoveKey(m: XiangqiMove): string {
  return `${m.from[0]}${m.from[1]}${m.to[0]}${m.to[1]}`;
}

function evaluateXiangqi(board: (XiangqiPiece | null)[][], side: XiangqiSide): number {
  let score = 0;
  let rAdvisors = 0;
  let bAdvisors = 0;
  let rElephants = 0;
  let bElephants = 0;
  let rRooks = 0;
  let bRooks = 0;

  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      if (!p) continue;
      let val = XQ_VAL[p.type] + pieceBonus(p.type, r, c, p.side);

      if (p.type === "a") {
        if (p.side === "r") rAdvisors++;
        else bAdvisors++;
      } else if (p.type === "e") {
        if (p.side === "r") rElephants++;
        else bElephants++;
      } else if (p.type === "r") {
        if (p.side === "r") rRooks++;
        else bRooks++;
        // Bonus for rook vertical mobility / open file
        let openSteps = 0;
        for (let rr = r - 1; rr >= 0; rr--) {
          openSteps++;
          if (board[rr][c]) break;
        }
        for (let rr = r + 1; rr < 10; rr++) {
          openSteps++;
          if (board[rr][c]) break;
        }
        val += openSteps * 4;
      } else if (p.type === "h") {
        // Penalize blocked horse legs
        const fwdR = p.side === "r" ? r - 1 : r + 1;
        if (fwdR >= 0 && fwdR < 10 && board[fwdR][c]) val -= 12;
      }

      score += p.side === "r" ? val : -val;
    }
  }

  // Defensive synergy: full advisors + elephants protect against rooks & cannons
  if (rAdvisors === 2 && rElephants === 2) score += 28;
  else if (rAdvisors === 0 && bRooks > 0) score -= 45;
  if (bAdvisors === 2 && bElephants === 2) score -= 28;
  else if (bAdvisors === 0 && rRooks > 0) score += 45;

  return side === "r" ? score : -score;
}

interface XqTTEntry {
  depth: number;
  score: number;
  flag: 0 | 1 | 2;
  bestKey?: string;
}

interface XqSearchCtx {
  deadline: number;
  aborted: boolean;
  nodes: number;
  tt: Map<string, XqTTEntry>;
  killers: (string | undefined)[];
}

function orderScore(
  board: (XiangqiPiece | null)[][],
  m: XiangqiMove,
  ttBest?: string,
  killer?: string,
): number {
  const mk = xqMoveKey(m);
  if (ttBest && mk === ttBest) return 1_000_000;
  let s = 0;
  if (m.captured) {
    const att = board[m.from[0]][m.from[1]]?.type ?? "p";
    s += 100_000 + 10 * XQ_VAL[m.captured] - XQ_VAL[att];
  } else if (killer && mk === killer) {
    s += 50_000;
  }
  return s;
}

function quiesce(
  board: (XiangqiPiece | null)[][],
  side: XiangqiSide,
  alpha: number,
  beta: number,
  qDepth: number,
  ctx: XqSearchCtx,
): number {
  ctx.nodes++;
  if ((ctx.nodes & 511) === 0 && Date.now() > ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const standPat = evaluateXiangqi(board, side);
  if (standPat >= beta) return beta;
  if (standPat > alpha) alpha = standPat;
  if (qDepth <= 0) return alpha;

  const caps = getLegalXiangqiMoves(board, side)
    .filter((m) => m.captured)
    .sort((a, b) => orderScore(board, b) - orderScore(board, a));

  for (const m of caps) {
    const next = applyOnBoard(board, m);
    const score = -quiesce(next, opp(side), -beta, -alpha, qDepth - 1, ctx);
    if (ctx.aborted) return 0;
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function negamax(
  board: (XiangqiPiece | null)[][],
  side: XiangqiSide,
  depth: number,
  alpha: number,
  beta: number,
  useQ: boolean,
  ply: number,
  ctx: XqSearchCtx,
): number {
  ctx.nodes++;
  if ((ctx.nodes & 511) === 0 && Date.now() > ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const key = serializeXiangqi(board, side);
  const alphaOrig = alpha;
  const ttEntry = ctx.tt.get(key);
  if (ttEntry && ttEntry.depth >= depth) {
    if (ttEntry.flag === 0) return ttEntry.score;
    if (ttEntry.flag === 1 && ttEntry.score > alpha) alpha = ttEntry.score;
    else if (ttEntry.flag === 2 && ttEntry.score < beta) beta = ttEntry.score;
    if (alpha >= beta) return ttEntry.score;
  }

  const inCheck = isGeneralInCheck(board, side);
  const effDepth = inCheck && depth === 0 && ply < 10 ? 1 : depth;

  if (effDepth <= 0) {
    return useQ ? quiesce(board, side, alpha, beta, 4, ctx) : evaluateXiangqi(board, side);
  }

  const moves = getLegalXiangqiMoves(board, side);
  if (moves.length === 0) return -50000 + ply * 100;

  const ttBest = ttEntry?.bestKey;
  const killer = ctx.killers[ply];
  moves.sort((a, b) => orderScore(board, b, ttBest, killer) - orderScore(board, a, ttBest, killer));

  let best = -Infinity;
  let bestKey: string | undefined;

  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const next = applyOnBoard(board, m);
    let score: number;

    if (i === 0) {
      score = -negamax(next, opp(side), effDepth - 1, -beta, -alpha, useQ, ply + 1, ctx);
    } else {
      const canReduce = effDepth >= 3 && i >= 5 && !inCheck && !m.captured;
      const red = canReduce ? 1 : 0;
      score = -negamax(next, opp(side), effDepth - 1 - red, -alpha - 1, -alpha, useQ, ply + 1, ctx);
      if (!ctx.aborted && score > alpha && red > 0) {
        score = -negamax(next, opp(side), effDepth - 1, -alpha - 1, -alpha, useQ, ply + 1, ctx);
      }
      if (!ctx.aborted && score > alpha && score < beta) {
        score = -negamax(next, opp(side), effDepth - 1, -beta, -alpha, useQ, ply + 1, ctx);
      }
    }

    if (ctx.aborted) return 0;

    if (score > best) {
      best = score;
      bestKey = xqMoveKey(m);
    }
    if (score > alpha) alpha = score;
    if (alpha >= beta) {
      if (!m.captured) ctx.killers[ply] = xqMoveKey(m);
      break;
    }
  }

  if (ctx.tt.size < 80_000) {
    const flag: 0 | 1 | 2 = best <= alphaOrig ? 2 : best >= beta ? 1 : 0;
    ctx.tt.set(key, { depth: effDepth, score: best, flag, bestKey });
  }

  return best;
}

export function findBestXiangqiMove(
  board: (XiangqiPiece | null)[][],
  side: XiangqiSide,
  difficulty: XiangqiDifficulty,
): XiangqiMove | null {
  const moves = getLegalXiangqiMoves(board, side);
  if (moves.length === 0) return null;
  if (moves.length === 1) return moves[0];

  const cfg = {
    easy: { maxDepth: 1, useQ: false, timeMs: 250, noise: 80 },
    medium: { maxDepth: 2, useQ: true, timeMs: 700, noise: 20 },
    hard: { maxDepth: 4, useQ: true, timeMs: 1400, noise: 0 },
    master: { maxDepth: 6, useQ: true, timeMs: 2400, noise: 0 },
  }[difficulty];

  const deadline = Date.now() + cfg.timeMs;
  const ctx: XqSearchCtx = {
    deadline,
    aborted: false,
    nodes: 0,
    tt: new Map(),
    killers: new Array(32).fill(undefined),
  };

  moves.sort((a, b) => orderScore(board, b) - orderScore(board, a));

  let bestMove = moves[0];
  let scored: { move: XiangqiMove; score: number }[] = [];

  for (let d = 1; d <= cfg.maxDepth; d++) {
    if (d > 1 && Date.now() > deadline) break;
    ctx.aborted = false;

    let alpha = -Infinity;
    const beta = Infinity;
    const curr: { move: XiangqiMove; score: number }[] = [];

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (d > 1 && Date.now() > deadline) {
        ctx.aborted = true;
        break;
      }
      const next = applyOnBoard(board, m);
      let score: number;
      if (i === 0) {
        score = -negamax(next, opp(side), d - 1, -beta, -alpha, cfg.useQ, 1, ctx);
      } else {
        score = -negamax(next, opp(side), d - 1, -alpha - 1, -alpha, cfg.useQ, 1, ctx);
        if (!ctx.aborted && score > alpha && score < beta) {
          score = -negamax(next, opp(side), d - 1, -beta, -alpha, cfg.useQ, 1, ctx);
        }
      }
      if (ctx.aborted) break;
      curr.push({ move: m, score });
      if (score > alpha) alpha = score;
    }

    if (!ctx.aborted && curr.length > 0) {
      curr.sort((a, b) => b.score - a.score);
      scored = curr;
      bestMove = curr[0].move;
      moves.splice(0, moves.length, ...curr.map((x) => x.move));
      if (curr[0].score > 40000) break;
    }
  }

  if (cfg.noise > 0 && scored.length > 1) {
    const top = scored[0].score;
    const near = scored.filter((s) => s.score >= top - cfg.noise);
    return near[Math.floor(Math.random() * near.length)].move;
  }

  return bestMove;
}
