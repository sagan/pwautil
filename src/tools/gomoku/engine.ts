export type GomokuStone = 0 | 1 | 2; // 0=empty, 1=black, 2=white
export type GomokuDifficulty = "easy" | "medium" | "hard" | "master";
export type GomokuMode = "ai" | "pvp";

export const GOMOKU_SIZE = 15;
export const GOMOKU_COLS = "ABCDEFGHIJKLMNO";

export interface GomokuMeta {
  title?: string;
  event?: string;
  black?: string;
  white?: string;
  date?: string;
  result?: string;
  rule?: string;
  comment?: string;
}

export interface GomokuSetupStones {
  black: [number, number][];
  white: [number, number][];
}

export interface GomokuState {
  board: GomokuStone[][];
  turn: 1 | 2;
  moves: [number, number][];
  futureMoves?: [number, number][];
  setupStones?: GomokuSetupStones;
  initialTurn?: 1 | 2;
  meta?: GomokuMeta;
  moveComments?: Record<number, string>;
  status: "playing" | "win" | "draw";
  winner: 1 | 2 | null;
  winLine: [number, number][];
  mode: GomokuMode;
  difficulty: GomokuDifficulty;
  playerStone: 1 | 2;
}

export function coordToGomokuNotation(r: number, c: number): string {
  const col = GOMOKU_COLS[c] ?? "?";
  const row = GOMOKU_SIZE - r;
  return `${col}${row}`;
}

export function gomokuNotationToCoord(token: string): [number, number] | null {
  const m = token.trim().match(/^([A-Oa-o])(\d{1,2})$/);
  if (!m) return null;
  const c = m[1].toUpperCase().charCodeAt(0) - 65;
  const rowNum = parseInt(m[2], 10);
  if (c < 0 || c >= GOMOKU_SIZE || rowNum < 1 || rowNum > GOMOKU_SIZE) return null;
  const r = GOMOKU_SIZE - rowNum;
  return [r, c];
}

export function stoneAtMoveIndex(index: number, initialTurn: 1 | 2 = 1): 1 | 2 {
  return index % 2 === 0 ? initialTurn : initialTurn === 1 ? 2 : 1;
}

export function createEmptyGomokuBoard(): GomokuStone[][] {
  return Array.from({ length: GOMOKU_SIZE }, () => Array<GomokuStone>(GOMOKU_SIZE).fill(0));
}

export function createNewGomoku(
  mode: GomokuMode = "ai",
  difficulty: GomokuDifficulty = "medium",
  playerStone: 1 | 2 = 1,
): GomokuState {
  return {
    board: createEmptyGomokuBoard(),
    turn: 1,
    moves: [],
    futureMoves: [],
    initialTurn: 1,
    status: "playing",
    winner: null,
    winLine: [],
    mode,
    difficulty,
    playerStone,
  };
}

export function createGomokuFromSetup(options: {
  mode?: GomokuMode;
  difficulty?: GomokuDifficulty;
  playerStone?: 1 | 2;
  setupStones?: GomokuSetupStones;
  initialTurn?: 1 | 2;
  meta?: GomokuMeta;
  moveComments?: Record<number, string>;
}): GomokuState {
  const initialTurn = options.initialTurn ?? 1;
  const setup = options.setupStones;
  const rebuilt = rebuildGomokuBoard([], setup, initialTurn);
  return {
    board: rebuilt.board,
    turn: rebuilt.turn,
    moves: [],
    futureMoves: [],
    setupStones: setup && (setup.black.length > 0 || setup.white.length > 0) ? setup : undefined,
    initialTurn,
    meta: options.meta,
    moveComments: options.moveComments,
    status: rebuilt.status,
    winner: rebuilt.winner,
    winLine: rebuilt.winLine,
    mode: options.mode ?? "ai",
    difficulty: options.difficulty ?? "medium",
    playerStone: options.playerStone ?? initialTurn,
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

function isBoardFull(board: GomokuStone[][]): boolean {
  for (let r = 0; r < GOMOKU_SIZE; r++) {
    for (let c = 0; c < GOMOKU_SIZE; c++) {
      if (board[r][c] === 0) return false;
    }
  }
  return true;
}

export function rebuildGomokuBoard(
  moves: [number, number][],
  setupStones?: GomokuSetupStones,
  initialTurn: 1 | 2 = 1,
): {
  board: GomokuStone[][];
  turn: 1 | 2;
  status: GomokuState["status"];
  winner: 1 | 2 | null;
  winLine: [number, number][];
} {
  const board = createEmptyGomokuBoard();
  if (setupStones) {
    for (const [r, c] of setupStones.black) {
      if (r >= 0 && r < GOMOKU_SIZE && c >= 0 && c < GOMOKU_SIZE) board[r][c] = 1;
    }
    for (const [r, c] of setupStones.white) {
      if (r >= 0 && r < GOMOKU_SIZE && c >= 0 && c < GOMOKU_SIZE) board[r][c] = 2;
    }
  }

  let status: GomokuState["status"] = "playing";
  let winner: 1 | 2 | null = null;
  let winLine: [number, number][] = [];

  for (let idx = 0; idx < moves.length; idx++) {
    const [r, c] = moves[idx];
    const stone = stoneAtMoveIndex(idx, initialTurn);
    board[r][c] = stone;
    if (status === "playing") {
      const line = checkWinAt(board, r, c);
      if (line) {
        status = "win";
        winner = stone;
        winLine = line;
      }
    }
  }

  if (status === "playing" && isBoardFull(board)) {
    status = "draw";
  }

  const turn = stoneAtMoveIndex(moves.length, initialTurn);
  return { board, turn, status, winner, winLine };
}

function pruneCommentsAfter(
  comments: Record<number, string> | undefined,
  maxStep: number,
): Record<number, string> | undefined {
  if (!comments) return undefined;
  const next: Record<number, string> = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(comments)) {
    const step = Number(k);
    if (step <= maxStep && v) {
      next[step] = v;
      hasAny = true;
    }
  }
  return hasAny ? next : undefined;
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
  } else if (isBoardFull(board)) {
    status = "draw";
  }

  return {
    ...state,
    board,
    moves,
    futureMoves: [],
    moveComments: pruneCommentsAfter(state.moveComments, state.moves.length),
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
  const initialTurn = state.initialTurn ?? 1;
  const rebuilt = rebuildGomokuBoard(nextMoves, state.setupStones, initialTurn);
  return {
    ...state,
    ...rebuilt,
    moves: nextMoves,
    futureMoves: [],
    moveComments: pruneCommentsAfter(state.moveComments, nextMoves.length),
  };
}

export function getCurrentGomokuStep(state: GomokuState): number {
  return state.moves.length;
}

export function getTotalGomokuMoves(state: GomokuState): number {
  return state.moves.length + (state.futureMoves?.length ?? 0);
}

export function getAllGomokuMoves(state: GomokuState): [number, number][] {
  return [...state.moves, ...(state.futureMoves ?? [])];
}

export function jumpToGomokuStep(state: GomokuState, targetStep: number): GomokuState {
  const allMoves = getAllGomokuMoves(state);
  const clamped = Math.max(0, Math.min(allMoves.length, Math.floor(targetStep)));
  if (clamped === state.moves.length) return state;

  const nextMoves = allMoves.slice(0, clamped);
  const nextFuture = allMoves.slice(clamped);
  const initialTurn = state.initialTurn ?? 1;
  const rebuilt = rebuildGomokuBoard(nextMoves, state.setupStones, initialTurn);

  return {
    ...state,
    ...rebuilt,
    moves: nextMoves,
    futureMoves: nextFuture,
  };
}

export function stepBackGomoku(state: GomokuState, steps = 1): GomokuState {
  return jumpToGomokuStep(state, state.moves.length - steps);
}

export function stepForwardGomoku(state: GomokuState, steps = 1): GomokuState {
  return jumpToGomokuStep(state, state.moves.length + steps);
}

export function truncateGomokuFuture(state: GomokuState): GomokuState {
  if (!state.futureMoves || state.futureMoves.length === 0) return state;
  return {
    ...state,
    futureMoves: [],
    moveComments: pruneCommentsAfter(state.moveComments, state.moves.length),
  };
}

// ==================== Upgraded Gomoku Pattern + VCF + Iterative Alpha-Beta AI ====================

const WIN_SCORE = 1_000_000;

// Deterministic Zobrist hashing (two 32-bit halves combined into a safe integer key)
const ZOBRIST_HI = new Uint32Array(GOMOKU_SIZE * GOMOKU_SIZE * 3);
const ZOBRIST_LO = new Uint32Array(GOMOKU_SIZE * GOMOKU_SIZE * 3);
(() => {
  let seed = 0x9e3779b9;
  const nextRand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
  for (let i = 0; i < ZOBRIST_HI.length; i++) {
    ZOBRIST_HI[i] = nextRand() & 0x1fffff; // 21 bits
    ZOBRIST_LO[i] = nextRand(); // 32 bits -> total 53 bits (exact JS Number)
  }
})();

function computeBoardHash(board: GomokuStone[][], side: 1 | 2): { hi: number; lo: number } {
  let hi = side === 1 ? 0x15a5a5 : 0x0a5a5a;
  let lo = side === 1 ? 0x3c6ef372 : 0xbb67ae85;
  for (let r = 0; r < GOMOKU_SIZE; r++) {
    for (let c = 0; c < GOMOKU_SIZE; c++) {
      const st = board[r][c];
      if (st !== 0) {
        const idx = (r * GOMOKU_SIZE + c) * 3 + st;
        hi ^= ZOBRIST_HI[idx];
        lo ^= ZOBRIST_LO[idx];
      }
    }
  }
  return { hi: hi >>> 0, lo: lo >>> 0 };
}

interface PointThreat {
  five: number;
  live4: number;
  rush4: number;
  live3: number;
  sleep3: number;
  live2: number;
  sleep2: number;
  score: number;
}

// Reusable 9-cell line buffer: 0=empty, 1=my stone, 2=blocked/opp/wall
const LINE_BUF = new Uint8Array(9);

/**
 * Analyze the exact patterns created in all 4 directions if `stone` is placed at (r, c).
 * Detects contiguous AND gapped patterns (e.g., X_XXX, XX_XX, _X_XX_, _XX_X_).
 */
function analyzePointThreat(board: GomokuStone[][], r: number, c: number, stone: 1 | 2): PointThreat {
  let five = 0;
  let live4 = 0;
  let rush4 = 0;
  let live3 = 0;
  let sleep3 = 0;
  let live2 = 0;
  let sleep2 = 0;

  for (let d = 0; d < 4; d++) {
    const dr = DIRS[d][0];
    const dc = DIRS[d][1];

    // Fill 9-cell window centered at index 4 (which is our hypothetical stone)
    for (let k = -4; k <= 4; k++) {
      if (k === 0) {
        LINE_BUF[4] = 1;
        continue;
      }
      const nr = r + dr * k;
      const nc = c + dc * k;
      if (nr < 0 || nr >= GOMOKU_SIZE || nc < 0 || nc >= GOMOKU_SIZE) {
        LINE_BUF[k + 4] = 2;
      } else {
        const cell = board[nr][nc];
        LINE_BUF[k + 4] = cell === 0 ? 0 : cell === stone ? 1 : 2;
      }
    }

    // Check 5+ in a row through center (index 4)
    let run = 1;
    for (let i = 5; i < 9 && LINE_BUF[i] === 1; i++) run++;
    for (let i = 3; i >= 0 && LINE_BUF[i] === 1; i--) run++;
    if (run >= 5) {
      five++;
      continue;
    }

    // Count distinct winning-completion empty squares in 5-cell windows containing index 4
    // (if >= 2 distinct empty squares complete a 5, this line is a LIVE FOUR or DOUBLE RUSH FOUR!)
    let winMask = 0;
    let winSpots = 0;
    for (let start = 0; start <= 4; start++) {
      let ones = 0;
      let blocked = false;
      let emptyPos = -1;
      for (let j = 0; j < 5; j++) {
        const v = LINE_BUF[start + j];
        if (v === 2) {
          blocked = true;
          break;
        } else if (v === 1) {
          ones++;
        } else {
          emptyPos = start + j;
        }
      }
      if (!blocked && ones === 4 && emptyPos >= 0) {
        const bit = 1 << emptyPos;
        if ((winMask & bit) === 0) {
          winMask |= bit;
          winSpots++;
        }
      }
    }

    if (winSpots >= 2) {
      live4++;
      continue;
    }
    if (winSpots === 1) {
      rush4++;
      continue;
    }

    // Check LIVE THREE: a 6-cell window [start..start+5] containing index 4
    // with empty ends (LINE_BUF[start]===0 && LINE_BUF[start+5]===0) and inside 4 cells having 3 ones and 1 zero
    let isLive3 = false;
    for (let start = 0; start <= 3; start++) {
      if (start + 5 < 4 || start > 4) continue;
      if (LINE_BUF[start] !== 0 || LINE_BUF[start + 5] !== 0) continue;
      let ones = 0;
      let blocked = false;
      for (let j = 1; j <= 4; j++) {
        const v = LINE_BUF[start + j];
        if (v === 2) {
          blocked = true;
          break;
        }
        if (v === 1) ones++;
      }
      if (!blocked && ones === 3) {
        isLive3 = true;
        break;
      }
    }
    if (isLive3) {
      live3++;
      continue;
    }

    // Check SLEEP THREE: any 5-cell window with 3 ones and 2 zeros
    let isSleep3 = false;
    for (let start = 0; start <= 4; start++) {
      let ones = 0;
      let blocked = false;
      for (let j = 0; j < 5; j++) {
        const v = LINE_BUF[start + j];
        if (v === 2) {
          blocked = true;
          break;
        }
        if (v === 1) ones++;
      }
      if (!blocked && ones === 3) {
        isSleep3 = true;
        break;
      }
    }
    if (isSleep3) {
      sleep3++;
      continue;
    }

    // Check LIVE TWO: 6-cell window with empty ends and 2 ones inside
    let isLive2 = false;
    for (let start = 0; start <= 3; start++) {
      if (LINE_BUF[start] !== 0 || LINE_BUF[start + 5] !== 0) continue;
      let ones = 0;
      let blocked = false;
      for (let j = 1; j <= 4; j++) {
        const v = LINE_BUF[start + j];
        if (v === 2) {
          blocked = true;
          break;
        }
        if (v === 1) ones++;
      }
      if (!blocked && ones === 2) {
        isLive2 = true;
        break;
      }
    }
    if (isLive2) {
      live2++;
      continue;
    }

    // Check SLEEP TWO
    for (let start = 0; start <= 4; start++) {
      let ones = 0;
      let blocked = false;
      for (let j = 0; j < 5; j++) {
        const v = LINE_BUF[start + j];
        if (v === 2) {
          blocked = true;
          break;
        }
        if (v === 1) ones++;
      }
      if (!blocked && ones === 2) {
        sleep2++;
        break;
      }
    }
  }

  let score = 0;
  if (five > 0) score += 1_000_000;
  else if (live4 > 0 || rush4 >= 2) score += 200_000;
  else if (rush4 >= 1 && live3 >= 1) score += 120_000;
  else if (live3 >= 2) score += 60_000;
  else {
    score += rush4 * 8500 + live3 * 7200 + sleep3 * 1100 + live2 * 750 + sleep2 * 120;
    if (live3 >= 1 && sleep3 >= 1) score += 2400;
    if (live2 >= 2) score += 900;
  }

  return { five, live4, rush4, live3, sleep3, live2, sleep2, score };
}

/**
 * Evaluate a single 1D line of length `len` for both stones (1 and 2).
 * Counts exact threats including gapped patterns (X_XXX, XX_XX, _X_XX_, etc.).
 */
const SCAN_LINE = new Uint8Array(GOMOKU_SIZE + 2);

interface SidePatternCounts {
  five: number;
  live4: number;
  rush4: number;
  live3: number;
  sleep3: number;
  live2: number;
  sleep2: number;
}

function scanLinePatterns(
  len: number,
  stone: 1 | 2,
  out: SidePatternCounts,
): void {
  // SCAN_LINE[0] and SCAN_LINE[len+1] are sentinels (3 = wall)
  // 1. Check 5+ in a row
  let run = 0;
  for (let i = 1; i <= len; i++) {
    if (SCAN_LINE[i] === stone) {
      run++;
      if (run >= 5) {
        out.five++;
        return;
      }
    } else {
      run = 0;
    }
  }

  const opp: 1 | 2 = stone === 1 ? 2 : 1;

  // 2. Scan 6-cell windows for LIVE_FOUR (011110) and LIVE_THREE (011100 / 001110 / 010110 / 011010)
  // Track cells already counted in a 4 so we don't double-count sub-patterns
  let fourMask = 0;
  for (let i = 1; i <= len - 5; i++) {
    if (SCAN_LINE[i] === 0 && SCAN_LINE[i + 5] === 0) {
      let s = 0;
      let o = 0;
      for (let j = 1; j <= 4; j++) {
        const v = SCAN_LINE[i + j];
        if (v === stone) s++;
        else if (v === opp) {
          o++;
          break;
        }
      }
      if (o === 0 && s === 4) {
        out.live4++;
        fourMask |= 0b111111 << i;
      }
    }
  }

  // 3. Scan 5-cell windows for RUSH_FOUR (4 stones + 1 empty, not inside live4)
  for (let i = 1; i <= len - 4; i++) {
    if ((fourMask & (0b11111 << i)) === (0b11111 << i)) continue;
    let s = 0;
    let o = 0;
    for (let j = 0; j < 5; j++) {
      const v = SCAN_LINE[i + j];
      if (v === stone) s++;
      else if (v === opp) {
        o++;
        break;
      }
    }
    if (o === 0 && s === 4) {
      out.rush4++;
      fourMask |= 0b11111 << i;
    }
  }

  // 4. Scan 6-cell windows for LIVE_THREE and LIVE_TWO
  let threeMask = fourMask;
  for (let i = 1; i <= len - 5; i++) {
    if (SCAN_LINE[i] !== 0 || SCAN_LINE[i + 5] !== 0) continue;
    if ((threeMask & (0b1111 << (i + 1))) !== 0) continue;
    let s = 0;
    let o = 0;
    for (let j = 1; j <= 4; j++) {
      const v = SCAN_LINE[i + j];
      if (v === stone) s++;
      else if (v === opp) {
        o++;
        break;
      }
    }
    if (o === 0) {
      if (s === 3) {
        out.live3++;
        threeMask |= 0b1111 << (i + 1);
      } else if (s === 2) {
        out.live2++;
      }
    }
  }

  // 5. Scan 5-cell windows for SLEEP_THREE and SLEEP_TWO
  for (let i = 1; i <= len - 4; i++) {
    if ((threeMask & (0b11111 << i)) !== 0) continue;
    let s = 0;
    let o = 0;
    for (let j = 0; j < 5; j++) {
      const v = SCAN_LINE[i + j];
      if (v === stone) s++;
      else if (v === opp) {
        o++;
        break;
      }
    }
    if (o === 0) {
      if (s === 3) {
        out.sleep3++;
        threeMask |= 0b11111 << i;
      } else if (s === 2) {
        out.sleep2++;
      }
    }
  }
}

function evaluateBoard(board: GomokuStone[][], sideToMove: 1 | 2): number {
  const c1: SidePatternCounts = { five: 0, live4: 0, rush4: 0, live3: 0, sleep3: 0, live2: 0, sleep2: 0 };
  const c2: SidePatternCounts = { five: 0, live4: 0, rush4: 0, live3: 0, sleep3: 0, live2: 0, sleep2: 0 };

  const processLine = (r0: number, c0: number, dr: number, dc: number, len: number) => {
    let has1 = false;
    let has2 = false;
    SCAN_LINE[0] = 3;
    for (let i = 0; i < len; i++) {
      const v = board[r0 + dr * i][c0 + dc * i];
      SCAN_LINE[i + 1] = v;
      if (v === 1) has1 = true;
      else if (v === 2) has2 = true;
    }
    SCAN_LINE[len + 1] = 3;
    if (has1) scanLinePatterns(len, 1, c1);
    if (has2) scanLinePatterns(len, 2, c2);
  };

  // Horizontal & Vertical (15 each)
  for (let i = 0; i < GOMOKU_SIZE; i++) {
    processLine(i, 0, 0, 1, GOMOKU_SIZE);
    processLine(0, i, 1, 0, GOMOKU_SIZE);
  }
  // Main diagonals (length >= 5)
  for (let start = 0; start <= GOMOKU_SIZE - 5; start++) {
    const len = GOMOKU_SIZE - start;
    processLine(0, start, 1, 1, len);
    if (start > 0) processLine(start, 0, 1, 1, len);
  }
  // Anti-diagonals (length >= 5)
  for (let start = 4; start < GOMOKU_SIZE; start++) {
    processLine(0, start, 1, -1, start + 1);
  }
  for (let start = 1; start <= GOMOKU_SIZE - 5; start++) {
    processLine(start, GOMOKU_SIZE - 1, 1, -1, GOMOKU_SIZE - start);
  }

  const me = sideToMove === 1 ? c1 : c2;
  const opp = sideToMove === 1 ? c2 : c1;

  // Tempo-aware tactical evaluation
  if (me.five > 0) return WIN_SCORE;
  if (opp.five > 0) return -WIN_SCORE;

  // If I have ANY four (live or rush) on my turn, I win immediately next move!
  if (me.live4 > 0 || me.rush4 > 0) return 500_000;

  // Opponent has unstoppable four and I have no four
  if (opp.live4 > 0 || opp.rush4 >= 2) return -450_000;

  // Opponent has a single rush4: I am forced to block, so my live3 doesn't win immediately
  if (opp.rush4 === 1) {
    if (opp.live3 >= 1) return -280_000; // opponent has 4-3
    return -55_000 + me.live3 * 3000 + me.sleep3 * 600 + me.live2 * 300 - opp.live2 * 350;
  }

  // Neither has a four; if I have a live three on my turn, I can turn it into an unstoppable live four!
  if (me.live3 > 0) return 180_000 + me.live3 * 5000 + me.sleep3 * 500;

  // Opponent has double live three and I have no four or live three
  if (opp.live3 >= 2) return -160_000;

  // Opponent has a single live three: I must block it
  let score = 0;
  if (opp.live3 === 1) {
    score -= 22_000;
  }

  score += me.sleep3 * 950 + me.live2 * 620 + me.sleep2 * 110;
  score -= opp.sleep3 * 1150 + opp.live2 * 760 + opp.sleep2 * 130;

  return score;
}

interface CandidateMove {
  r: number;
  c: number;
  atk: PointThreat;
  def: PointThreat;
  score: number;
}

function getCandidateMoves(
  board: GomokuStone[][],
  side: 1 | 2,
  maxCount: number,
  ttMoveIdx = -1,
): [number, number][] {
  const oppStone: 1 | 2 = side === 1 ? 2 : 1;
  const visited = new Uint8Array(GOMOKU_SIZE * GOMOKU_SIZE);
  const candidates: CandidateMove[] = [];
  let hasStone = false;

  const myWinMoves: [number, number][] = [];
  const oppWinMoves: [number, number][] = [];
  const myLive4Moves: [number, number][] = [];
  const oppLive4ThreatMoves: [number, number][] = [];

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

          const atk = analyzePointThreat(board, nr, nc, side);
          const def = analyzePointThreat(board, nr, nc, oppStone);

          if (atk.five > 0) myWinMoves.push([nr, nc]);
          if (def.five > 0) oppWinMoves.push([nr, nc]);
          if (atk.live4 > 0 || atk.rush4 >= 2) myLive4Moves.push([nr, nc]);
          if (def.live4 > 0 || def.rush4 >= 2) oppLive4ThreatMoves.push([nr, nc]);

          const centerBias = 14 - (Math.abs(nr - 7) + Math.abs(nc - 7));
          const ttBonus = idx === ttMoveIdx ? 500_000 : 0;
          candidates.push({
            r: nr,
            c: nc,
            atk,
            def,
            score: ttBonus + atk.score * 1.15 + def.score + centerBias,
          });
        }
      }
    }
  }

  if (!hasStone) return [[7, 7]];
  // Forced tactical pruning!
  if (myWinMoves.length > 0) return [myWinMoves[0]];
  if (oppWinMoves.length > 0) return oppWinMoves;
  if (myLive4Moves.length > 0) return [myLive4Moves[0]];

  // If opponent threatens an unstoppable live4/double4 next turn, we MUST either block it or make a rush4 counter-threat
  if (oppLive4ThreatMoves.length > 0) {
    const urgent = candidates.filter(
      (m) => m.atk.rush4 > 0 || m.def.live4 > 0 || m.def.rush4 >= 2 || m.def.live3 > 0,
    );
    if (urgent.length > 0) {
      urgent.sort((a, b) => b.score - a.score);
      return urgent.slice(0, Math.min(maxCount, 12)).map((m) => [m.r, m.c]);
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, maxCount).map((x) => [x.r, x.c]);
}

// ==================== VCF (Victory by Continuous Fours) Solver ====================

function findWinningSquareForFour(board: GomokuStone[][], r: number, c: number, stone: 1 | 2): [number, number] | null {
  // After placing `stone` at (r, c), find an empty square within 4 cells that completes a 5
  for (const [dr, dc] of DIRS) {
    for (let k = -4; k <= 4; k++) {
      if (k === 0) continue;
      const nr = r + dr * k;
      const nc = c + dc * k;
      if (nr < 0 || nr >= GOMOKU_SIZE || nc < 0 || nc >= GOMOKU_SIZE) continue;
      if (board[nr][nc] !== 0) continue;
      board[nr][nc] = stone;
      const win = checkWinAt(board, nr, nc) !== null;
      board[nr][nc] = 0;
      if (win) return [nr, nc];
    }
  }
  return null;
}

function hasImmediateFive(board: GomokuStone[][], stone: 1 | 2): [number, number] | null {
  const visited = new Uint8Array(GOMOKU_SIZE * GOMOKU_SIZE);
  for (let r = 0; r < GOMOKU_SIZE; r++) {
    for (let c = 0; c < GOMOKU_SIZE; c++) {
      if (board[r][c] !== stone) continue;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= GOMOKU_SIZE || nc < 0 || nc >= GOMOKU_SIZE) continue;
          if (board[nr][nc] !== 0) continue;
          const idx = nr * GOMOKU_SIZE + nc;
          if (visited[idx]) continue;
          visited[idx] = 1;
          board[nr][nc] = stone;
          const win = checkWinAt(board, nr, nc) !== null;
          board[nr][nc] = 0;
          if (win) return [nr, nc];
        }
      }
    }
  }
  return null;
}

interface VcfCtx {
  deadline: number;
  nodes: number;
  maxNodes: number;
}

function vcfSearch(
  board: GomokuStone[][],
  attacker: 1 | 2,
  depth: number,
  ctx: VcfCtx,
): [number, number] | null {
  if (depth <= 0 || ctx.nodes >= ctx.maxNodes) return null;
  ctx.nodes++;
  if ((ctx.nodes & 63) === 0 && Date.now() > ctx.deadline) return null;

  const defender: 1 | 2 = attacker === 1 ? 2 : 1;

  // Collect all four-making moves for attacker
  const visited = new Uint8Array(GOMOKU_SIZE * GOMOKU_SIZE);
  const fourMoves: { r: number; c: number; live4: boolean; priority: number }[] = [];
  let defCanWinNow = false;

  for (let r = 0; r < GOMOKU_SIZE; r++) {
    for (let c = 0; c < GOMOKU_SIZE; c++) {
      if (board[r][c] === 0) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= GOMOKU_SIZE || nc < 0 || nc >= GOMOKU_SIZE) continue;
          if (board[nr][nc] !== 0) continue;
          const idx = nr * GOMOKU_SIZE + nc;
          if (visited[idx]) continue;
          visited[idx] = 1;

          const atk = analyzePointThreat(board, nr, nc, attacker);
          if (atk.five > 0) return [nr, nc];
          if (atk.live4 > 0 || atk.rush4 >= 2) {
            fourMoves.push({ r: nr, c: nc, live4: true, priority: 100000 + atk.score });
          } else if (atk.rush4 > 0) {
            fourMoves.push({ r: nr, c: nc, live4: false, priority: atk.score });
          }

          if (!defCanWinNow) {
            const def = analyzePointThreat(board, nr, nc, defender);
            if (def.five > 0) defCanWinNow = true;
          }
        }
      }
    }
  }

  // If defender already has a winning 5-in-a-row threat and we didn't have an immediate 5, VCF fails
  if (defCanWinNow) return null;
  if (fourMoves.length === 0) return null;

  fourMoves.sort((a, b) => b.priority - a.priority);

  for (const fm of fourMoves) {
    if (fm.live4) {
      // Unstoppable live4 / double4 when defender has no immediate 5 -> forced win!
      return [fm.r, fm.c];
    }
    if (depth <= 2) continue;

    board[fm.r][fm.c] = attacker;
    const block = findWinningSquareForFour(board, fm.r, fm.c, attacker);
    if (!block) {
      board[fm.r][fm.c] = 0;
      continue;
    }

    // Defender MUST play `block`
    board[block[0]][block[1]] = defender;
    let won = false;
    if (!checkWinAt(board, block[0], block[1])) {
      won = vcfSearch(board, attacker, depth - 2, ctx) !== null;
    }
    board[block[0]][block[1]] = 0;
    board[fm.r][fm.c] = 0;

    if (won) return [fm.r, fm.c];
    if (ctx.nodes >= ctx.maxNodes) break;
  }

  return null;
}

// ==================== Iterative Deepening Alpha-Beta with TT ====================

interface TTEntry {
  depth: number;
  score: number;
  flag: 0 | 1 | 2; // 0=EXACT, 1=LOWER, 2=UPPER
  bestIdx: number;
}

interface SearchCtx {
  deadline: number;
  aborted: boolean;
  nodes: number;
  tt: Map<number, TTEntry>;
}

function negamax(
  board: GomokuStone[][],
  side: 1 | 2,
  depth: number,
  alpha: number,
  beta: number,
  branchLimit: number,
  hashHi: number,
  hashLo: number,
  ply: number,
  ctx: SearchCtx,
): number {
  ctx.nodes++;
  if ((ctx.nodes & 511) === 0 && Date.now() > ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const hashKey = hashHi * 4294967296 + hashLo;
  const alphaOrig = alpha;
  const ttEntry = ctx.tt.get(hashKey);
  if (ttEntry && ttEntry.depth >= depth) {
    if (ttEntry.flag === 0) return ttEntry.score;
    if (ttEntry.flag === 1 && ttEntry.score > alpha) alpha = ttEntry.score;
    else if (ttEntry.flag === 2 && ttEntry.score < beta) beta = ttEntry.score;
    if (alpha >= beta) return ttEntry.score;
  }

  if (depth <= 0) {
    return evaluateBoard(board, side);
  }

  const candidates = getCandidateMoves(board, side, branchLimit, ttEntry?.bestIdx ?? -1);
  if (candidates.length === 0) return 0;

  let best = -Infinity;
  let bestIdx = -1;
  const oppStone: 1 | 2 = side === 1 ? 2 : 1;
  const sideFlipHi = 0x15a5a5 ^ 0x0a5a5a;
  const sideFlipLo = (0x3c6ef372 ^ 0xbb67ae85) >>> 0;

  for (let i = 0; i < candidates.length; i++) {
    const [r, c] = candidates[i];
    board[r][c] = side;
    let score: number;
    if (checkWinAt(board, r, c)) {
      score = WIN_SCORE - ply * 100;
    } else {
      const zIdx = (r * GOMOKU_SIZE + c) * 3 + side;
      const nHi = (hashHi ^ ZOBRIST_HI[zIdx] ^ sideFlipHi) >>> 0;
      const nLo = (hashLo ^ ZOBRIST_LO[zIdx] ^ sideFlipLo) >>> 0;
      if (i === 0) {
        score = -negamax(board, oppStone, depth - 1, -beta, -alpha, branchLimit, nHi, nLo, ply + 1, ctx);
      } else {
        // Principal Variation Search (zero-window)
        score = -negamax(board, oppStone, depth - 1, -alpha - 1, -alpha, branchLimit, nHi, nLo, ply + 1, ctx);
        if (!ctx.aborted && score > alpha && score < beta) {
          score = -negamax(board, oppStone, depth - 1, -beta, -alpha, branchLimit, nHi, nLo, ply + 1, ctx);
        }
      }
    }
    board[r][c] = 0;

    if (ctx.aborted) return 0;

    if (score > best) {
      best = score;
      bestIdx = r * GOMOKU_SIZE + c;
    }
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }

  if (ctx.tt.size < 120_000) {
    const flag: 0 | 1 | 2 = best <= alphaOrig ? 2 : best >= beta ? 1 : 0;
    ctx.tt.set(hashKey, { depth, score: best, flag, bestIdx });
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
    easy: { maxDepth: 1, branch: 10, vcfDepth: 0, timeMs: 220, noise: 3200 },
    medium: { maxDepth: 2, branch: 12, vcfDepth: 0, timeMs: 550, noise: 350 },
    hard: { maxDepth: 4, branch: 14, vcfDepth: 8, timeMs: 1100, noise: 0 },
    master: { maxDepth: 6, branch: 16, vcfDepth: 14, timeMs: 1800, noise: 0 },
  }[difficulty];

  const candidates = getCandidateMoves(work, side, cfg.branch);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const oppStone: 1 | 2 = side === 1 ? 2 : 1;

  // 1. Immediate win check
  const myWin = hasImmediateFive(work, side);
  if (myWin) return myWin;

  // 2. Immediate block check
  const oppWin = hasImmediateFive(work, oppStone);
  if (oppWin) return oppWin;

  const startTime = Date.now();

  // 3. Offensive VCF check (forced win by continuous fours!)
  if (cfg.vcfDepth > 0) {
    const vcfWin = vcfSearch(work, side, cfg.vcfDepth, {
      deadline: startTime + Math.min(450, cfg.timeMs * 0.3),
      nodes: 0,
      maxNodes: difficulty === "master" ? 3500 : 1200,
    });
    if (vcfWin) return vcfWin;
  }

  // 4. Defensive VCF awareness (for hard & master): if opponent has a forced VCF, prefer moves that refute it!
  let filteredCandidates = candidates;
  if (cfg.vcfDepth >= 8) {
    const oppVcf = vcfSearch(work, oppStone, Math.min(8, cfg.vcfDepth), {
      deadline: startTime + 160,
      nodes: 0,
      maxNodes: 800,
    });
    if (oppVcf) {
      const refutations: [number, number][] = [];
      for (const [r, c] of candidates) {
        if (Date.now() > startTime + 450) break;
        work[r][c] = side;
        const stillHasVcf = vcfSearch(work, oppStone, Math.min(6, cfg.vcfDepth), {
          deadline: startTime + 460,
          nodes: 0,
          maxNodes: 300,
        });
        work[r][c] = 0;
        if (!stillHasVcf) refutations.push([r, c]);
      }
      if (refutations.length > 0) {
        filteredCandidates = refutations;
        if (filteredCandidates.length === 1) return filteredCandidates[0];
      }
    }
  }

  // 5. Iterative Deepening PVS Alpha-Beta with Transposition Table
  const deadline = startTime + cfg.timeMs;
  const ctx: SearchCtx = {
    deadline,
    aborted: false,
    nodes: 0,
    tt: new Map(),
  };

  const baseHash = computeBoardHash(work, side);
  const sideFlipHi = 0x15a5a5 ^ 0x0a5a5a;
  const sideFlipLo = (0x3c6ef372 ^ 0xbb67ae85) >>> 0;

  let orderedMoves = [...filteredCandidates];
  let bestMove = orderedMoves[0];
  let lastCompletedScored: { move: [number, number]; score: number }[] = [];

  for (let depth = 1; depth <= cfg.maxDepth; depth++) {
    if (depth > 1 && Date.now() > deadline) break;
    ctx.aborted = false;

    let alpha = -Infinity;
    const beta = Infinity;
    const iterScored: { move: [number, number]; score: number }[] = [];

    for (let i = 0; i < orderedMoves.length; i++) {
      const [r, c] = orderedMoves[i];
      if (depth > 1 && Date.now() > deadline) {
        ctx.aborted = true;
        break;
      }
      work[r][c] = side;
      let score: number;
      if (checkWinAt(work, r, c)) {
        score = WIN_SCORE;
      } else {
        const zIdx = (r * GOMOKU_SIZE + c) * 3 + side;
        const nHi = (baseHash.hi ^ ZOBRIST_HI[zIdx] ^ sideFlipHi) >>> 0;
        const nLo = (baseHash.lo ^ ZOBRIST_LO[zIdx] ^ sideFlipLo) >>> 0;
        if (i === 0) {
          score = -negamax(work, oppStone, depth - 1, -beta, -alpha, cfg.branch, nHi, nLo, 1, ctx);
        } else {
          score = -negamax(work, oppStone, depth - 1, -alpha - 1, -alpha, cfg.branch, nHi, nLo, 1, ctx);
          if (!ctx.aborted && score > alpha && score < beta) {
            score = -negamax(work, oppStone, depth - 1, -beta, -alpha, cfg.branch, nHi, nLo, 1, ctx);
          }
        }
      }
      work[r][c] = 0;

      if (ctx.aborted) break;
      iterScored.push({ move: [r, c], score });
      if (score > alpha) alpha = score;
    }

    if (!ctx.aborted && iterScored.length > 0) {
      iterScored.sort((a, b) => b.score - a.score);
      lastCompletedScored = iterScored;
      bestMove = iterScored[0].move;
      orderedMoves = iterScored.map((x) => x.move);
      if (iterScored[0].score >= WIN_SCORE - 5000) break;
    }
  }

  if (cfg.noise > 0 && lastCompletedScored.length > 1) {
    const top = lastCompletedScored[0].score;
    const near = lastCompletedScored.filter((s) => s.score >= top - cfg.noise);
    return near[Math.floor(Math.random() * near.length)].move;
  }

  return bestMove;
}
