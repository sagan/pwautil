export type GoStone = 0 | 1 | 2; // 0 = empty, 1 = black, 2 = white
export type GoBoardSize = 9 | 13 | 19;
export type GoMode = "ai" | "pvp";
export type GoDifficulty = "easy" | "medium" | "hard" | "master";
export type GoAiEngineType = "local" | "katago";
export type GoStatus = "playing" | "finished";

export interface GoMoveRecord {
  r: number; // -1 for pass
  c: number; // -1 for pass
  stone: 1 | 2;
  captured: number;
  isPass: boolean;
}

export interface GoScoreResult {
  blackStones: number;
  whiteStones: number;
  blackTerritory: number;
  whiteTerritory: number;
  dame: number;
  komi: number;
  blackTotal: number;
  whiteTotal: number;
  diff: number; // positive => black wins, negative => white wins
  winner: 1 | 2;
  /** Territory ownership map: 1 = black, 2 = white, 0 = neutral/dame */
  territoryMap: number[][];
}

export interface GoSnapshot {
  board: GoStone[][];
  turn: 1 | 2;
  captures: { black: number; white: number };
  koPoint: [number, number] | null;
  lastMove: [number, number] | null;
  consecutivePasses: number;
  boardHashes: string[];
  moveHistory: GoMoveRecord[];
}

export interface GoMeta {
  gameName?: string;
  blackName?: string;
  whiteName?: string;
  comment?: string;
}

export interface GoSetupStones {
  black: [number, number][];
  white: [number, number][];
}

export interface GoState {
  size: GoBoardSize;
  komi: number;
  board: GoStone[][];
  turn: 1 | 2;
  mode: GoMode;
  difficulty: GoDifficulty;
  playerStone: 1 | 2;
  status: GoStatus;
  winner: 1 | 2 | null;
  endReason: "score" | "resign" | null;
  captures: { black: number; white: number };
  koPoint: [number, number] | null;
  lastMove: [number, number] | null;
  consecutivePasses: number;
  boardHashes: string[];
  moveHistory: GoMoveRecord[];
  finalScore: GoScoreResult | null;
  history: GoSnapshot[];
  futureMoves?: GoMoveRecord[];
  setupStones?: GoSetupStones;
  initialTurn?: 1 | 2;
  meta?: GoMeta;
}

export const GO_DIRS: readonly [number, number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

export function defaultKomiForSize(size: GoBoardSize): number {
  return size === 9 ? 5.5 : 7.5;
}

export function createEmptyGoBoard(size: GoBoardSize): GoStone[][] {
  return Array.from({ length: size }, () => Array<GoStone>(size).fill(0));
}

export function cloneGoBoard(board: GoStone[][]): GoStone[][] {
  return board.map((row) => row.slice());
}

export function opponentOf(stone: 1 | 2): 1 | 2 {
  return stone === 1 ? 2 : 1;
}

export function hashGoBoard(board: GoStone[][]): string {
  const n = board.length;
  let out = "";
  for (let r = 0; r < n; r++) {
    const row = board[r];
    for (let c = 0; c < n; c++) {
      out += row[c];
    }
  }
  return out;
}

export function getStarPoints(size: GoBoardSize): [number, number][] {
  if (size === 9) {
    return [
      [2, 2],
      [2, 6],
      [4, 4],
      [6, 2],
      [6, 6],
    ];
  }
  if (size === 13) {
    return [
      [3, 3],
      [3, 9],
      [6, 6],
      [9, 3],
      [9, 9],
    ];
  }
  return [
    [3, 3],
    [3, 9],
    [3, 15],
    [9, 3],
    [9, 9],
    [9, 15],
    [15, 3],
    [15, 9],
    [15, 15],
  ];
}

const COL_LABELS = "ABCDEFGHJKLMNOPQRST"; // Standard Go skips 'I'

export function formatGoCoord(r: number, c: number, size: number): string {
  if (r < 0 || c < 0) return "PASS";
  const col = COL_LABELS[c] ?? "?";
  const row = size - r;
  return `${col}${row}`;
}

export function getColLabel(c: number): string {
  return COL_LABELS[c] ?? "";
}

export interface GroupInfo {
  color: 1 | 2;
  stones: [number, number][];
  liberties: [number, number][];
  libertySet: Set<number>;
}

export function analyzeGroup(board: GoStone[][], startR: number, startC: number): GroupInfo | null {
  const size = board.length;
  const color = board[startR]?.[startC];
  if (!color) return null;

  const visited = new Uint8Array(size * size);
  const libertySet = new Set<number>();
  const stones: [number, number][] = [];
  const liberties: [number, number][] = [];
  const stack: [number, number][] = [[startR, startC]];
  visited[startR * size + startC] = 1;

  while (stack.length > 0) {
    const [r, c] = stack.pop()!;
    stones.push([r, c]);

    for (const [dr, dc] of GO_DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
      const idx = nr * size + nc;
      const cell = board[nr][nc];
      if (cell === 0) {
        if (!libertySet.has(idx)) {
          libertySet.add(idx);
          liberties.push([nr, nc]);
        }
      } else if (cell === color && !visited[idx]) {
        visited[idx] = 1;
        stack.push([nr, nc]);
      }
    }
  }

  return { color, stones, liberties, libertySet };
}

export interface MoveSimulationResult {
  legal: boolean;
  reason?: "occupied" | "ko" | "suicide" | "superko";
  board?: GoStone[][];
  capturedStones?: [number, number][];
  koPoint?: [number, number] | null;
  hash?: string;
}

export function simulateGoMove(
  board: GoStone[][],
  r: number,
  c: number,
  stone: 1 | 2,
  koPoint: [number, number] | null,
  previousHashes?: Set<string> | string[],
): MoveSimulationResult {
  const size = board.length;
  if (r < 0 || r >= size || c < 0 || c >= size) return { legal: false, reason: "occupied" };
  if (board[r][c] !== 0) return { legal: false, reason: "occupied" };
  if (koPoint && koPoint[0] === r && koPoint[1] === c) return { legal: false, reason: "ko" };

  const next = cloneGoBoard(board);
  next[r][c] = stone;

  const opp = opponentOf(stone);
  const capturedStones: [number, number][] = [];
  const checkedOpp = new Set<number>();

  for (const [dr, dc] of GO_DIRS) {
    const nr = r + dr;
    const nc = c + dc;
    if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
    if (next[nr][nc] !== opp) continue;
    const idx = nr * size + nc;
    if (checkedOpp.has(idx)) continue;

    const grp = analyzeGroup(next, nr, nc);
    if (!grp) continue;
    for (const [sr, sc] of grp.stones) checkedOpp.add(sr * size + sc);

    if (grp.liberties.length === 0) {
      for (const [sr, sc] of grp.stones) {
        next[sr][sc] = 0;
        capturedStones.push([sr, sc]);
      }
    }
  }

  const selfGroup = analyzeGroup(next, r, c);
  if (!selfGroup || selfGroup.liberties.length === 0) {
    return { legal: false, reason: "suicide" };
  }

  const hash = hashGoBoard(next);
  if (previousHashes) {
    const isRepeat = Array.isArray(previousHashes)
      ? previousHashes.includes(hash)
      : previousHashes.has(hash);
    if (isRepeat) {
      return { legal: false, reason: "superko" };
    }
  }

  // Detect simple ko: single stone captured, and placing stone is a 1-stone group with 1 liberty
  let nextKo: [number, number] | null = null;
  if (
    capturedStones.length === 1 &&
    selfGroup.stones.length === 1 &&
    selfGroup.liberties.length === 1
  ) {
    nextKo = [capturedStones[0][0], capturedStones[0][1]];
  }

  return {
    legal: true,
    board: next,
    capturedStones,
    koPoint: nextKo,
    hash,
  };
}

export function isLegalGoMove(
  board: GoStone[][],
  r: number,
  c: number,
  stone: 1 | 2,
  koPoint: [number, number] | null,
  previousHashes?: Set<string> | string[],
): boolean {
  return simulateGoMove(board, r, c, stone, koPoint, previousHashes).legal;
}

export function getLegalGoMoves(
  board: GoStone[][],
  stone: 1 | 2,
  koPoint: [number, number] | null,
  previousHashes?: Set<string> | string[],
): [number, number][] {
  const size = board.length;
  const hashSet = Array.isArray(previousHashes) ? new Set(previousHashes) : previousHashes;
  const moves: [number, number][] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (board[r][c] !== 0) continue;
      if (koPoint && koPoint[0] === r && koPoint[1] === c) continue;
      if (simulateGoMove(board, r, c, stone, koPoint, hashSet).legal) {
        moves.push([r, c]);
      }
    }
  }
  return moves;
}

/**
 * Chinese Area Scoring (数子法):
 * Score = own stones on board + enclosed empty territory (+ komi for White).
 * If optional ownershipMap (from KataGo, [-1, 1] where >0 is black, <0 is white) is provided,
 * strongly-owned intersections resolve dead stones accurately.
 */
export function scoreGoBoard(
  board: GoStone[][],
  komi: number,
  ownershipBlack?: number[][] | null,
): GoScoreResult {
  const size = board.length;
  const territoryMap: number[][] = Array.from({ length: size }, () => Array<number>(size).fill(0));

  if (ownershipBlack && ownershipBlack.length === size) {
    let blackStones = 0;
    let whiteStones = 0;
    let blackTerritory = 0;
    let whiteTerritory = 0;
    let dame = 0;

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const stone = board[r][c];
        const own = ownershipBlack[r][c];
        if (own > 0.25) {
          territoryMap[r][c] = 1;
          if (stone === 1) blackStones++;
          else blackTerritory++;
        } else if (own < -0.25) {
          territoryMap[r][c] = 2;
          if (stone === 2) whiteStones++;
          else whiteTerritory++;
        } else {
          if (stone === 1) {
            territoryMap[r][c] = 1;
            blackStones++;
          } else if (stone === 2) {
            territoryMap[r][c] = 2;
            whiteStones++;
          } else {
            territoryMap[r][c] = 0;
            dame++;
          }
        }
      }
    }

    const blackTotal = blackStones + blackTerritory;
    const whiteTotal = whiteStones + whiteTerritory + komi;
    const diff = Number((blackTotal - whiteTotal).toFixed(1));
    return {
      blackStones,
      whiteStones,
      blackTerritory,
      whiteTerritory,
      dame,
      komi,
      blackTotal,
      whiteTotal,
      diff,
      winner: diff > 0 ? 1 : 2,
      territoryMap,
    };
  }

  let blackStones = 0;
  let whiteStones = 0;
  let blackTerritory = 0;
  let whiteTerritory = 0;
  let dame = 0;

  const visited = Array.from({ length: size }, () => new Uint8Array(size));

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const cell = board[r][c];
      if (cell === 1) {
        blackStones++;
        territoryMap[r][c] = 1;
      } else if (cell === 2) {
        whiteStones++;
        territoryMap[r][c] = 2;
      } else if (!visited[r][c]) {
        const region: [number, number][] = [];
        const stack: [number, number][] = [[r, c]];
        visited[r][c] = 1;
        let touchesBlack = false;
        let touchesWhite = false;

        while (stack.length > 0) {
          const [cr, cc] = stack.pop()!;
          region.push([cr, cc]);
          for (const [dr, dc] of GO_DIRS) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
            const ncell = board[nr][nc];
            if (ncell === 1) touchesBlack = true;
            else if (ncell === 2) touchesWhite = true;
            else if (!visited[nr][nc]) {
              visited[nr][nc] = 1;
              stack.push([nr, nc]);
            }
          }
        }

        if (touchesBlack && !touchesWhite) {
          blackTerritory += region.length;
          for (const [rr, rc] of region) territoryMap[rr][rc] = 1;
        } else if (touchesWhite && !touchesBlack) {
          whiteTerritory += region.length;
          for (const [rr, rc] of region) territoryMap[rr][rc] = 2;
        } else {
          dame += region.length;
        }
      }
    }
  }

  const blackTotal = blackStones + blackTerritory;
  const whiteTotal = whiteStones + whiteTerritory + komi;
  const diff = Number((blackTotal - whiteTotal).toFixed(1));

  return {
    blackStones,
    whiteStones,
    blackTerritory,
    whiteTerritory,
    dame,
    komi,
    blackTotal,
    whiteTotal,
    diff,
    winner: diff > 0 ? 1 : 2,
    territoryMap,
  };
}

export function createNewGoGame(
  size: GoBoardSize = 13,
  mode: GoMode = "ai",
  difficulty: GoDifficulty = "medium",
  playerStone: 1 | 2 = 1,
): GoState {
  const board = createEmptyGoBoard(size);
  return {
    size,
    komi: defaultKomiForSize(size),
    board,
    turn: 1,
    mode,
    difficulty,
    playerStone,
    status: "playing",
    winner: null,
    endReason: null,
    captures: { black: 0, white: 0 },
    koPoint: null,
    lastMove: null,
    consecutivePasses: 0,
    boardHashes: [hashGoBoard(board)],
    moveHistory: [],
    finalScore: null,
    history: [],
  };
}

export function createGoGameFromSetup(options: {
  size: GoBoardSize;
  komi?: number;
  mode: GoMode;
  difficulty: GoDifficulty;
  playerStone: 1 | 2;
  setupStones?: GoSetupStones;
  initialTurn?: 1 | 2;
  meta?: GoMeta;
}): GoState {
  const board = createEmptyGoBoard(options.size);
  const cleanBlack: [number, number][] = [];
  const cleanWhite: [number, number][] = [];

  if (options.setupStones) {
    for (const [r, c] of options.setupStones.black) {
      if (r >= 0 && r < options.size && c >= 0 && c < options.size) {
        board[r][c] = 1;
      }
    }
    for (const [r, c] of options.setupStones.white) {
      if (r >= 0 && r < options.size && c >= 0 && c < options.size) {
        board[r][c] = 2;
      }
    }
    for (let r = 0; r < options.size; r++) {
      for (let c = 0; c < options.size; c++) {
        if (board[r][c] === 1) cleanBlack.push([r, c]);
        else if (board[r][c] === 2) cleanWhite.push([r, c]);
      }
    }
  }

  const initialTurn: 1 | 2 = options.initialTurn ?? 1;
  const hasSetup = cleanBlack.length > 0 || cleanWhite.length > 0;

  return {
    size: options.size,
    komi: options.komi ?? defaultKomiForSize(options.size),
    board,
    turn: initialTurn,
    mode: options.mode,
    difficulty: options.difficulty,
    playerStone: options.playerStone,
    status: "playing",
    winner: null,
    endReason: null,
    captures: { black: 0, white: 0 },
    koPoint: null,
    lastMove: null,
    consecutivePasses: 0,
    boardHashes: [hashGoBoard(board)],
    moveHistory: [],
    finalScore: null,
    history: [],
    setupStones: hasSetup ? { black: cleanBlack, white: cleanWhite } : undefined,
    initialTurn,
    meta: options.meta,
  };
}

function makeSnapshot(state: GoState): GoSnapshot {
  return {
    board: cloneGoBoard(state.board),
    turn: state.turn,
    captures: { ...state.captures },
    koPoint: state.koPoint ? [state.koPoint[0], state.koPoint[1]] : null,
    lastMove: state.lastMove ? [state.lastMove[0], state.lastMove[1]] : null,
    consecutivePasses: state.consecutivePasses,
    boardHashes: state.boardHashes.slice(),
    moveHistory: state.moveHistory.slice(),
  };
}

export function placeGoStone(state: GoState, r: number, c: number): GoState | null {
  if (state.status !== "playing") return null;
  const sim = simulateGoMove(state.board, r, c, state.turn, state.koPoint, state.boardHashes);
  if (!sim.legal || !sim.board || !sim.hash) return null;

  const capturedCount = sim.capturedStones?.length ?? 0;
  const captures = { ...state.captures };
  if (state.turn === 1) captures.black += capturedCount;
  else captures.white += capturedCount;

  const history = [...state.history.slice(-120), makeSnapshot(state)];
  const moveRecord: GoMoveRecord = {
    r,
    c,
    stone: state.turn,
    captured: capturedCount,
    isPass: false,
  };

  return {
    ...state,
    board: sim.board,
    turn: opponentOf(state.turn),
    captures,
    koPoint: sim.koPoint ?? null,
    lastMove: [r, c],
    consecutivePasses: 0,
    boardHashes: [...state.boardHashes, sim.hash],
    moveHistory: [...state.moveHistory, moveRecord],
    history,
    futureMoves: undefined,
  };
}

export function passGoTurn(
  state: GoState,
  ownershipBlack?: number[][] | null,
): GoState {
  if (state.status !== "playing") return state;

  const history = [...state.history.slice(-120), makeSnapshot(state)];
  const consecutivePasses = state.consecutivePasses + 1;
  const moveRecord: GoMoveRecord = {
    r: -1,
    c: -1,
    stone: state.turn,
    captured: 0,
    isPass: true,
  };

  if (consecutivePasses >= 2) {
    const finalScore = scoreGoBoard(state.board, state.komi, ownershipBlack);
    return {
      ...state,
      turn: opponentOf(state.turn),
      koPoint: null,
      lastMove: null,
      consecutivePasses,
      status: "finished",
      winner: finalScore.winner,
      endReason: "score",
      finalScore,
      moveHistory: [...state.moveHistory, moveRecord],
      history,
      futureMoves: undefined,
    };
  }

  return {
    ...state,
    turn: opponentOf(state.turn),
    koPoint: null,
    lastMove: null,
    consecutivePasses,
    moveHistory: [...state.moveHistory, moveRecord],
    history,
    futureMoves: undefined,
  };
}

export function resignGoGame(state: GoState, resigningSide: 1 | 2 = state.turn): GoState {
  if (state.status !== "playing") return state;
  const history = [...state.history.slice(-120), makeSnapshot(state)];
  return {
    ...state,
    status: "finished",
    winner: opponentOf(resigningSide),
    endReason: "resign",
    finalScore: scoreGoBoard(state.board, state.komi),
    history,
  };
}

export function undoGoMove(state: GoState, steps = 1): GoState {
  if (state.history.length === 0) return state;
  const count = Math.min(steps, state.history.length);
  const targetIdx = state.history.length - count;
  const snap = state.history[targetIdx];
  return {
    ...state,
    board: cloneGoBoard(snap.board),
    turn: snap.turn,
    captures: { ...snap.captures },
    koPoint: snap.koPoint ? [snap.koPoint[0], snap.koPoint[1]] : null,
    lastMove: snap.lastMove ? [snap.lastMove[0], snap.lastMove[1]] : null,
    consecutivePasses: snap.consecutivePasses,
    boardHashes: snap.boardHashes.slice(),
    moveHistory: snap.moveHistory.slice(),
    status: "playing",
    winner: null,
    endReason: null,
    finalScore: null,
    history: state.history.slice(0, targetIdx),
    futureMoves: undefined,
  };
}

export function getTotalGoMoves(state: GoState): number {
  return state.moveHistory.length + (state.futureMoves?.length ?? 0);
}

/**
 * Jump cleanly to any move index (0 .. totalMoves) while preserving the full
 * timeline in `futureMoves` so the user can step forward/back or branch from here.
 */
export function jumpToGoStep(state: GoState, targetStep: number): GoState {
  const allMoves = [...state.moveHistory, ...(state.futureMoves ?? [])];
  const clamped = Math.max(0, Math.min(allMoves.length, Math.floor(targetStep)));
  if (clamped === state.moveHistory.length) return state;

  let cur = createGoGameFromSetup({
    size: state.size,
    komi: state.komi,
    mode: state.mode,
    difficulty: state.difficulty,
    playerStone: state.playerStone,
    setupStones: state.setupStones,
    initialTurn: state.initialTurn ?? allMoves[0]?.stone ?? 1,
    meta: state.meta,
  });

  for (let i = 0; i < clamped; i++) {
    const m = allMoves[i];
    if (cur.status !== "playing") {
      cur = { ...cur, status: "playing", winner: null, endReason: null, finalScore: null };
    }
    if (cur.turn !== m.stone) {
      cur = { ...cur, turn: m.stone };
    }
    if (m.isPass) {
      cur = passGoTurn(cur);
    } else {
      const next = placeGoStone(cur, m.r, m.c);
      if (next) cur = next;
    }
  }

  const remaining = allMoves.slice(clamped);
  return {
    ...cur,
    futureMoves: remaining.length > 0 ? remaining : undefined,
  };
}

/**
 * Step backward by `count` moves without discarding future moves (allows Redo / Replay).
 */
export function stepBackGo(state: GoState, count = 1): GoState {
  const curStep = state.moveHistory.length;
  if (curStep === 0 || count <= 0) return state;
  const steps = Math.min(count, curStep);

  // Fast O(1) path when snapshots are available in history
  if (steps <= state.history.length) {
    const targetIdx = state.history.length - steps;
    const snap = state.history[targetIdx];
    const popped = state.moveHistory.slice(curStep - steps);
    const futureMoves = [...popped, ...(state.futureMoves ?? [])];
    return {
      ...state,
      board: cloneGoBoard(snap.board),
      turn: snap.turn,
      captures: { ...snap.captures },
      koPoint: snap.koPoint ? [snap.koPoint[0], snap.koPoint[1]] : null,
      lastMove: snap.lastMove ? [snap.lastMove[0], snap.lastMove[1]] : null,
      consecutivePasses: snap.consecutivePasses,
      boardHashes: snap.boardHashes.slice(),
      moveHistory: snap.moveHistory.slice(),
      status: "playing",
      winner: null,
      endReason: null,
      finalScore: null,
      history: state.history.slice(0, targetIdx),
      futureMoves: futureMoves.length > 0 ? futureMoves : undefined,
    };
  }

  return jumpToGoStep(state, curStep - steps);
}

/**
 * Step forward by `count` moves along `futureMoves`.
 */
export function stepForwardGo(state: GoState, count = 1): GoState {
  const future = state.futureMoves;
  if (!future || future.length === 0 || count <= 0) return state;
  const steps = Math.min(count, future.length);

  let cur = state;
  for (let i = 0; i < steps; i++) {
    const m = future[i];
    if (cur.status !== "playing") {
      cur = { ...cur, status: "playing", winner: null, endReason: null, finalScore: null };
    }
    if (cur.turn !== m.stone) {
      cur = { ...cur, turn: m.stone };
    }
    if (m.isPass) {
      cur = passGoTurn(cur);
    } else {
      const next = placeGoStone(cur, m.r, m.c);
      if (next) cur = next;
    }
  }

  const remaining = future.slice(steps);
  return {
    ...cur,
    futureMoves: remaining.length > 0 ? remaining : undefined,
  };
}

/**
 * Discard future redo moves and commit current board position to continue playing from here.
 */
export function truncateGoFuture(state: GoState): GoState {
  if (!state.futureMoves || state.futureMoves.length === 0) return state;
  return {
    ...state,
    status: "playing",
    winner: null,
    endReason: null,
    finalScore: null,
    futureMoves: undefined,
  };
}

export function isValidGoState(raw: unknown): raw is GoState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<GoState>;
  if (s.size !== 9 && s.size !== 13 && s.size !== 19) return false;
  if (!Array.isArray(s.board) || s.board.length !== s.size) return false;
  if (s.turn !== 1 && s.turn !== 2) return false;
  if (s.mode !== "ai" && s.mode !== "pvp") return false;
  if (!Array.isArray(s.moveHistory) || !Array.isArray(s.boardHashes)) return false;
  return true;
}

export function exportGoSgf(state: GoState): string {
  const letters = "abcdefghijklmnopqrs";
  const result =
    state.status === "finished"
      ? state.endReason === "resign"
        ? `${state.winner === 1 ? "B" : "W"}+R`
        : state.finalScore
          ? `${state.finalScore.diff > 0 ? "B" : "W"}+${Math.abs(state.finalScore.diff).toFixed(1)}`
          : "?"
      : "?";

  let sgf = `(;GM[1]FF[4]SZ[${state.size}]KM[${state.komi}]RU[Chinese]RE[${result}]`;
  for (const m of state.moveHistory) {
    const color = m.stone === 1 ? "B" : "W";
    const coord = m.isPass ? "" : `${letters[m.c] ?? ""}${letters[m.r] ?? ""}`;
    sgf += `;${color}[${coord}]`;
  }
  sgf += ")";
  return sgf;
}

// ---------------------------------------------------------------------------
// Built-in Fast Local Heuristic Go AI (works offline with zero downloads)
// ---------------------------------------------------------------------------

function isTrueEye(board: GoStone[][], r: number, c: number, color: 1 | 2): boolean {
  const size = board.length;
  // All orthogonal neighbors must be friendly
  for (const [dr, dc] of GO_DIRS) {
    const nr = r + dr;
    const nc = c + dc;
    if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
    if (board[nr][nc] !== color) return false;
  }

  // Diagonal check: at most 1 enemy diagonal in center, 0 on edge/corner
  const onEdge = r === 0 || r === size - 1 || c === 0 || c === size - 1;
  let oppDiag = 0;
  const opp = opponentOf(color);
  for (const dr of [-1, 1]) {
    for (const dc of [-1, 1]) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
      if (board[nr][nc] === opp) oppDiag++;
    }
  }
  return onEdge ? oppDiag === 0 : oppDiag <= 1;
}

export interface LocalAiMoveResult {
  move: [number, number] | "pass";
  score: number;
}

export function findLocalGoMove(
  board: GoStone[][],
  stone: 1 | 2,
  koPoint: [number, number] | null,
  previousHashes: string[],
  difficulty: GoDifficulty,
  moveCount: number,
): LocalAiMoveResult {
  const size = board.length;
  const opp = opponentOf(stone);
  const hashSet = new Set(previousHashes);

  // Opening: if board is empty, play a classic star point or 3-4 point
  if (moveCount === 0) {
    const stars = getStarPoints(size as GoBoardSize);
    const pick = stars[Math.floor(Math.random() * stars.length)];
    return { move: pick, score: 100 };
  }

  // Precompute neighbor group info for fast tactical scoring
  const groupIdMap = Array.from({ length: size }, () => new Int16Array(size).fill(-1));
  const groups: GroupInfo[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (board[r][c] !== 0 && groupIdMap[r][c] === -1) {
        const g = analyzeGroup(board, r, c);
        if (g) {
          const gid = groups.length;
          groups.push(g);
          for (const [sr, sc] of g.stones) groupIdMap[sr][sc] = gid;
        }
      }
    }
  }

  const stars = new Set(getStarPoints(size as GoBoardSize).map(([r, c]) => `${r},${c}`));
  const candidates: { r: number; c: number; score: number }[] = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (board[r][c] !== 0) continue;
      if (koPoint && koPoint[0] === r && koPoint[1] === c) continue;

      // Never fill our own true eye
      if (isTrueEye(board, r, c, stone)) continue;

      const sim = simulateGoMove(board, r, c, stone, koPoint, hashSet);
      if (!sim.legal || !sim.board) continue;

      let score = 0;
      const captured = sim.capturedStones?.length ?? 0;

      // 1. Capturing opponent stones
      if (captured > 0) {
        score += 120 + captured * 45;
      }

      // 2. Analyze resulting group liberties (avoid self-atari!)
      const newGroup = analyzeGroup(sim.board, r, c);
      const newLibs = newGroup ? newGroup.liberties.length : 0;
      if (newLibs === 1) {
        score -= captured > 0 ? 15 : 160;
      } else if (newLibs === 2) {
        score += 6;
      } else if (newLibs >= 3) {
        score += 14;
      }

      // 3. Tactical interactions with adjacent groups (save atari, put opp in atari, connect/cut)
      const adjOwn = new Set<number>();
      const adjOpp = new Set<number>();
      for (const [dr, dc] of GO_DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
        const gid = groupIdMap[nr][nc];
        if (gid === -1) continue;
        const g = groups[gid];
        if (g.color === stone) adjOwn.add(gid);
        else adjOpp.add(gid);
      }

      // Saving our own group in atari
      for (const gid of adjOwn) {
        const g = groups[gid];
        if (g.liberties.length === 1 && newLibs >= 2) {
          score += 95 + g.stones.length * 32;
        } else if (g.liberties.length === 2 && newLibs >= 3) {
          score += 22 + g.stones.length * 5;
        }
      }

      // Putting opponent in atari or reducing liberties
      for (const gid of adjOpp) {
        const g = groups[gid];
        if (g.liberties.length === 2) {
          score += 55 + g.stones.length * 18; // Atari!
        } else if (g.liberties.length === 3) {
          score += 18 + g.stones.length * 4;
        }
      }

      // Connecting two separate own groups
      if (adjOwn.size >= 2) {
        score += 26;
      }

      // Cutting two opponent groups
      if (adjOpp.size >= 2 && newLibs >= 2) {
        score += 30;
      }

      // 4. Positional heuristics: 3rd & 4th lines in opening/midgame, star points
      const distEdge = Math.min(r, c, size - 1 - r, size - 1 - c);
      const isOpening = moveCount < size * 2;
      if (isOpening) {
        if (stars.has(`${r},${c}`)) score += 28;
        if (distEdge === 2 || distEdge === 3) score += 22;
        else if (distEdge === 1) score -= 8;
        else if (distEdge === 0) score -= 24;
      } else {
        if (distEdge === 0 && adjOpp.size === 0 && adjOwn.size === 0) score -= 18;
      }

      // 5. Local neighborhood presence (prefer fighting near stones, or empty corners)
      let nearOwn = 0;
      let nearOpp = 0;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
          const cell = board[nr][nc];
          if (cell === stone) nearOwn++;
          else if (cell === opp) nearOpp++;
        }
      }
      if (nearOwn > 0 && nearOpp > 0) score += 16; // Active contact/fighting zone
      else if (nearOpp > 0) score += 10;
      else if (nearOwn === 0 && nearOpp === 0 && (distEdge === 2 || distEdge === 3)) score += 14;

      // Avoid playing inside completely settled own territory
      if (nearOwn >= 6 && nearOpp === 0 && adjOpp.size === 0) {
        score -= 45;
      }

      // Small controlled noise for variety (larger for easy)
      const noiseScale =
        difficulty === "easy" ? 45 : difficulty === "medium" ? 10 : 3;
      score += (Math.random() - 0.5) * noiseScale;

      candidates.push({ r, c, score });
    }
  }

  if (candidates.length === 0) {
    return { move: "pass", score: 0 };
  }

  candidates.sort((a, b) => b.score - a.score);

  // If best move has strongly negative score late in the game, pass
  if (candidates[0].score < -15 && moveCount > size * size * 0.35) {
    return { move: "pass", score: candidates[0].score };
  }

  // For hard/master local fallback, do a 1-ply opponent reply check on top 8 moves
  if ((difficulty === "hard" || difficulty === "master") && candidates.length > 1) {
    const topK = candidates.slice(0, Math.min(8, candidates.length));
    let bestCandidate = topK[0];
    let bestNet = -Infinity;

    for (const cand of topK) {
      const sim = simulateGoMove(board, cand.r, cand.c, stone, koPoint, hashSet);
      if (!sim.legal || !sim.board) continue;
      // Check if our placed stone can be immediately captured next turn
      const placedGrp = analyzeGroup(sim.board, cand.r, cand.c);
      let penalty = 0;
      if (placedGrp && placedGrp.liberties.length === 1) {
        penalty = 140;
      }
      const net = cand.score - penalty;
      if (net > bestNet) {
        bestNet = net;
        bestCandidate = cand;
      }
    }
    return { move: [bestCandidate.r, bestCandidate.c], score: bestNet };
  }

  const pick =
    difficulty === "easy"
      ? candidates[Math.floor(Math.random() * Math.min(5, candidates.length))]
      : candidates[0];

  return { move: [pick.r, pick.c], score: pick.score };
}
