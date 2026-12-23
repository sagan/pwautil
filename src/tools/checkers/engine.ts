export type CheckersColor = "w" | "b";
export type CheckersMode = "ai" | "pvp";
export type CheckersDifficulty = "easy" | "medium" | "hard" | "master";
export type CheckersVariant =
  | "international"
  | "english"
  | "russian"
  | "brazilian"
  | "italian"
  | "canadian";

export interface CheckersRuleConfig {
  id: CheckersVariant;
  boardSize: 8 | 10 | 12;
  rowsPerSide: 3 | 4 | 5;
  firstTurn: CheckersColor;
  flyingKing: boolean;
  manCapturesBackward: boolean;
  manCanCaptureKing: boolean;
  majorityCapture: boolean;
  kingQualityTiebreak: boolean;
  midJumpPromotion: "none" | "stop" | "continue";
}

export const CHECKERS_RULES: Record<CheckersVariant, CheckersRuleConfig> = {
  international: {
    id: "international",
    boardSize: 10,
    rowsPerSide: 4,
    firstTurn: "w",
    flyingKing: true,
    manCapturesBackward: true,
    manCanCaptureKing: true,
    majorityCapture: true,
    kingQualityTiebreak: false,
    midJumpPromotion: "none",
  },
  english: {
    id: "english",
    boardSize: 8,
    rowsPerSide: 3,
    firstTurn: "b",
    flyingKing: false,
    manCapturesBackward: false,
    manCanCaptureKing: true,
    majorityCapture: false,
    kingQualityTiebreak: false,
    midJumpPromotion: "stop",
  },
  russian: {
    id: "russian",
    boardSize: 8,
    rowsPerSide: 3,
    firstTurn: "w",
    flyingKing: true,
    manCapturesBackward: true,
    manCanCaptureKing: true,
    majorityCapture: false,
    kingQualityTiebreak: false,
    midJumpPromotion: "continue",
  },
  brazilian: {
    id: "brazilian",
    boardSize: 8,
    rowsPerSide: 3,
    firstTurn: "w",
    flyingKing: true,
    manCapturesBackward: true,
    manCanCaptureKing: true,
    majorityCapture: true,
    kingQualityTiebreak: false,
    midJumpPromotion: "none",
  },
  italian: {
    id: "italian",
    boardSize: 8,
    rowsPerSide: 3,
    firstTurn: "w",
    flyingKing: false,
    manCapturesBackward: false,
    manCanCaptureKing: false,
    majorityCapture: true,
    kingQualityTiebreak: true,
    midJumpPromotion: "stop",
  },
  canadian: {
    id: "canadian",
    boardSize: 12,
    rowsPerSide: 5,
    firstTurn: "w",
    flyingKing: true,
    manCapturesBackward: true,
    manCanCaptureKing: true,
    majorityCapture: true,
    kingQualityTiebreak: false,
    midJumpPromotion: "none",
  },
};

export const CHECKERS_VARIANT_ORDER: readonly CheckersVariant[] = [
  "international",
  "english",
  "russian",
  "brazilian",
  "italian",
  "canadian",
];

export interface CheckersPiece {
  color: CheckersColor;
  king: boolean;
}

export type CheckersBoard = (CheckersPiece | null)[][];

export interface CheckersMove {
  from: [number, number];
  to: [number, number];
  /** Full sequence of landing squares including `from` at index 0 and `to` at the end. */
  path: [number, number][];
  /** Captured enemy piece coordinates in jump order. */
  captures: [number, number][];
  /** Whether the piece promoted to king on this move. */
  promoted: boolean;
}

export interface CheckersSnapshot {
  board: CheckersBoard;
  turn: CheckersColor;
  lastMove: CheckersMove | null;
  noProgressPlies: number;
  positionCounts: Record<string, number>;
  moveLog: string[];
  status: "playing" | "finished";
  winner: CheckersColor | "draw" | null;
  winReason: "capture" | "stalemate" | "forty-move" | "repetition" | null;
}

export interface CheckersState {
  variant: CheckersVariant;
  board: CheckersBoard;
  turn: CheckersColor;
  mode: CheckersMode;
  difficulty: CheckersDifficulty;
  playerColor: CheckersColor;
  status: "playing" | "finished";
  winner: CheckersColor | "draw" | null;
  winReason: "capture" | "stalemate" | "forty-move" | "repetition" | null;
  lastMove: CheckersMove | null;
  noProgressPlies: number;
  positionCounts: Record<string, number>;
  moveLog: string[];
  history: CheckersSnapshot[];
}

export function getRuleConfig(variant: CheckersVariant): CheckersRuleConfig {
  return CHECKERS_RULES[variant] ?? CHECKERS_RULES.international;
}

export function isDarkSquare(r: number, c: number): boolean {
  return (r + c) % 2 === 1;
}

/** Standard draughts dark-square numbering (1..32, 1..50, or 1..72). Returns 0 for light squares. */
export function getSquareNumber(r: number, c: number, size: number): number {
  if (!isDarkSquare(r, c)) return 0;
  return r * (size / 2) + Math.floor(c / 2) + 1;
}

export function cloneBoard(board: CheckersBoard): CheckersBoard {
  return board.map((row) => row.map((cell) => (cell ? { color: cell.color, king: cell.king } : null)));
}

export function countPieces(board: CheckersBoard): {
  whiteMen: number;
  whiteKings: number;
  blackMen: number;
  blackKings: number;
  whiteTotal: number;
  blackTotal: number;
} {
  let whiteMen = 0;
  let whiteKings = 0;
  let blackMen = 0;
  let blackKings = 0;
  for (const row of board) {
    for (const p of row) {
      if (!p) continue;
      if (p.color === "w") {
        if (p.king) whiteKings++;
        else whiteMen++;
      } else {
        if (p.king) blackKings++;
        else blackMen++;
      }
    }
  }
  return {
    whiteMen,
    whiteKings,
    blackMen,
    blackKings,
    whiteTotal: whiteMen + whiteKings,
    blackTotal: blackMen + blackKings,
  };
}

export function positionKey(board: CheckersBoard, turn: CheckersColor): string {
  let s = turn + ":";
  for (let r = 0; r < board.length; r++) {
    const row = board[r];
    for (let c = 0; c < row.length; c++) {
      if ((r + c) % 2 === 0) continue;
      const p = row[c];
      if (!p) s += ".";
      else if (p.color === "w") s += p.king ? "W" : "w";
      else s += p.king ? "B" : "b";
    }
  }
  return s;
}

export function createInitialBoard(variant: CheckersVariant): CheckersBoard {
  const cfg = getRuleConfig(variant);
  const n = cfg.boardSize;
  const board: CheckersBoard = Array.from({ length: n }, () => Array<CheckersPiece | null>(n).fill(null));
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!isDarkSquare(r, c)) continue;
      if (r < cfg.rowsPerSide) {
        board[r][c] = { color: "b", king: false };
      } else if (r >= n - cfg.rowsPerSide) {
        board[r][c] = { color: "w", king: false };
      }
    }
  }
  return board;
}

export function createNewCheckers(
  variant: CheckersVariant = "international",
  mode: CheckersMode = "ai",
  difficulty: CheckersDifficulty = "medium",
  playerColor?: CheckersColor,
): CheckersState {
  const cfg = getRuleConfig(variant);
  const board = createInitialBoard(variant);
  const turn = cfg.firstTurn;
  const key = positionKey(board, turn);
  return {
    variant,
    board,
    turn,
    mode,
    difficulty,
    playerColor: playerColor ?? cfg.firstTurn,
    status: "playing",
    winner: null,
    winReason: null,
    lastMove: null,
    noProgressPlies: 0,
    positionCounts: { [key]: 1 },
    moveLog: [],
    history: [],
  };
}

export function isValidCheckersState(raw: unknown): raw is CheckersState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<CheckersState>;
  if (!s.variant || !(s.variant in CHECKERS_RULES)) return false;
  const cfg = CHECKERS_RULES[s.variant];
  if (!Array.isArray(s.board) || s.board.length !== cfg.boardSize) return false;
  if (!s.board.every((row) => Array.isArray(row) && row.length === cfg.boardSize)) return false;
  if (s.turn !== "w" && s.turn !== "b") return false;
  if (s.mode !== "ai" && s.mode !== "pvp") return false;
  if (s.playerColor !== "w" && s.playerColor !== "b") return false;
  if (s.status !== "playing" && s.status !== "finished") return false;
  if (!Array.isArray(s.moveLog) || !Array.isArray(s.history)) return false;
  return true;
}

const ALL_DIAG_DIRS: readonly [number, number][] = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

function isPromotionRow(r: number, color: CheckersColor, size: number): boolean {
  return color === "w" ? r === 0 : r === size - 1;
}

interface CaptureBranch {
  path: [number, number][];
  captures: [number, number][];
  capturedKingFlags: boolean[];
  promoted: boolean;
}

function generateCapturesForPiece(
  board: CheckersBoard,
  startR: number,
  startC: number,
  piece: CheckersPiece,
  cfg: CheckersRuleConfig,
): { move: CheckersMove; capturedKingFlags: boolean[]; startedAsKing: boolean }[] {
  const n = cfg.boardSize;
  const enemyColor: CheckersColor = piece.color === "w" ? "b" : "w";
  const forwardDr = piece.color === "w" ? -1 : 1;

  // Treat starting square as empty during search without mutating `board`
  const pieceAt = (rr: number, cc: number): CheckersPiece | null =>
    rr === startR && cc === startC ? null : board[rr][cc];
  const capturedSet = new Set<number>();

  function dfs(r: number, c: number, isKing: boolean, alreadyPromoted: boolean): CaptureBranch[] {
    const results: CaptureBranch[] = [];

    if (isKing && cfg.flyingKing) {
      for (const [dr, dc] of ALL_DIAG_DIRS) {
        let nr = r + dr;
        let nc = c + dc;
        // Slide over empty squares until hitting a piece
        while (nr >= 0 && nr < n && nc >= 0 && nc < n && pieceAt(nr, nc) === null) {
          nr += dr;
          nc += dc;
        }
        if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
        const target = pieceAt(nr, nc);
        const targetIdx = nr * n + nc;
        if (!target || target.color !== enemyColor || capturedSet.has(targetIdx)) continue;

        // Scan all empty landing squares beyond (nr, nc)
        const continuations: CaptureBranch[] = [];
        const terminals: CaptureBranch[] = [];
        capturedSet.add(targetIdx);

        let lr = nr + dr;
        let lc = nc + dc;
        while (lr >= 0 && lr < n && lc >= 0 && lc < n && pieceAt(lr, lc) === null) {
          const sub = dfs(lr, lc, true, alreadyPromoted);
          if (sub.length > 0) {
            for (const br of sub) {
              continuations.push({
                path: [[lr, lc], ...br.path],
                captures: [[nr, nc], ...br.captures],
                capturedKingFlags: [target.king, ...br.capturedKingFlags],
                promoted: br.promoted,
              });
            }
          } else {
            terminals.push({
              path: [[lr, lc]],
              captures: [[nr, nc]],
              capturedKingFlags: [target.king],
              promoted: alreadyPromoted,
            });
          }
          lr += dr;
          lc += dc;
        }

        capturedSet.delete(targetIdx);

        // If any landing square beyond this enemy allows a further capture, must continue jumping
        if (continuations.length > 0) {
          for (const b of continuations) results.push(b);
        } else {
          for (const b of terminals) results.push(b);
        }
      }
    } else {
      // Short jump (either a man, or a short king)
      const dirs: readonly [number, number][] =
        isKing || cfg.manCapturesBackward
          ? ALL_DIAG_DIRS
          : [
              [forwardDr, -1],
              [forwardDr, 1],
            ];

      for (const [dr, dc] of dirs) {
        const er = r + dr;
        const ec = c + dc;
        const lr = r + dr * 2;
        const lc = c + dc * 2;
        if (lr < 0 || lr >= n || lc < 0 || lc >= n) continue;
        if (pieceAt(lr, lc) !== null) continue;

        const target = pieceAt(er, ec);
        const targetIdx = er * n + ec;
        if (!target || target.color !== enemyColor || capturedSet.has(targetIdx)) continue;
        if (!isKing && !cfg.manCanCaptureKing && target.king) continue;

        const hitsPromoRow = !isKing && isPromotionRow(lr, piece.color, n);
        capturedSet.add(targetIdx);

        if (hitsPromoRow && cfg.midJumpPromotion === "stop") {
          // Promote immediately and end turn
          results.push({
            path: [[lr, lc]],
            captures: [[er, ec]],
            capturedKingFlags: [target.king],
            promoted: true,
          });
        } else if (hitsPromoRow && cfg.midJumpPromotion === "continue") {
          // Russian draughts: promote immediately and continue jumping as a flying king
          const sub = dfs(lr, lc, true, true);
          if (sub.length > 0) {
            for (const br of sub) {
              results.push({
                path: [[lr, lc], ...br.path],
                captures: [[er, ec], ...br.captures],
                capturedKingFlags: [target.king, ...br.capturedKingFlags],
                promoted: true,
              });
            }
          } else {
            results.push({
              path: [[lr, lc]],
              captures: [[er, ec]],
              capturedKingFlags: [target.king],
              promoted: true,
            });
          }
        } else {
          // International / Brazilian / Canadian: stay a man during multi-jump; promote only if ending on king row
          const sub = dfs(lr, lc, isKing, alreadyPromoted);
          if (sub.length > 0) {
            for (const br of sub) {
              results.push({
                path: [[lr, lc], ...br.path],
                captures: [[er, ec], ...br.captures],
                capturedKingFlags: [target.king, ...br.capturedKingFlags],
                promoted: br.promoted,
              });
            }
          } else {
            results.push({
              path: [[lr, lc]],
              captures: [[er, ec]],
              capturedKingFlags: [target.king],
              promoted: alreadyPromoted || hitsPromoRow,
            });
          }
        }

        capturedSet.delete(targetIdx);
      }
    }

    return results;
  }

  const branches = dfs(startR, startC, piece.king, false);

  return branches.map((br) => {
    const fullPath: [number, number][] = [[startR, startC], ...br.path];
    return {
      move: {
        from: [startR, startC],
        to: fullPath[fullPath.length - 1],
        path: fullPath,
        captures: br.captures,
        promoted: br.promoted,
      },
      capturedKingFlags: br.capturedKingFlags,
      startedAsKing: piece.king,
    };
  });
}

export function getLegalMoves(
  board: CheckersBoard,
  color: CheckersColor,
  variant: CheckersVariant,
): CheckersMove[] {
  const cfg = getRuleConfig(variant);
  const n = cfg.boardSize;

  // 1. Check all possible captures first (mandatory capture)
  const rawCaptures: { move: CheckersMove; capturedKingFlags: boolean[]; startedAsKing: boolean }[] = [];

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const p = board[r][c];
      if (!p || p.color !== color) continue;
      const caps = generateCapturesForPiece(board, r, c, p, cfg);
      for (const cap of caps) rawCaptures.push(cap);
    }
  }

  if (rawCaptures.length > 0) {
    let filtered = rawCaptures;

    if (cfg.majorityCapture) {
      let maxLen = 0;
      for (const c of filtered) {
        if (c.move.captures.length > maxLen) maxLen = c.move.captures.length;
      }
      filtered = filtered.filter((c) => c.move.captures.length === maxLen);
    }

    if (cfg.kingQualityTiebreak && filtered.length > 1) {
      // Italian draughts tiebreakers:
      // 1) King captures over man captures
      if (filtered.some((c) => c.startedAsKing)) {
        filtered = filtered.filter((c) => c.startedAsKing);
      }
      // 2) Maximum number of enemy kings captured
      let maxKings = 0;
      for (const c of filtered) {
        const kc = c.capturedKingFlags.filter(Boolean).length;
        if (kc > maxKings) maxKings = kc;
      }
      filtered = filtered.filter((c) => c.capturedKingFlags.filter(Boolean).length === maxKings);

      // 3) Earliest enemy king captured
      if (maxKings > 0 && filtered.length > 1) {
        let earliest = Infinity;
        for (const c of filtered) {
          const idx = c.capturedKingFlags.indexOf(true);
          if (idx >= 0 && idx < earliest) earliest = idx;
        }
        filtered = filtered.filter((c) => c.capturedKingFlags.indexOf(true) === earliest);
      }
    }

    return filtered.map((c) => c.move);
  }

  // 2. No captures available -> generate quiet moves
  const quietMoves: CheckersMove[] = [];
  const forwardDr = color === "w" ? -1 : 1;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const p = board[r][c];
      if (!p || p.color !== color) continue;

      if (p.king && cfg.flyingKing) {
        for (const [dr, dc] of ALL_DIAG_DIRS) {
          let nr = r + dr;
          let nc = c + dc;
          while (nr >= 0 && nr < n && nc >= 0 && nc < n && board[nr][nc] === null) {
            quietMoves.push({
              from: [r, c],
              to: [nr, nc],
              path: [
                [r, c],
                [nr, nc],
              ],
              captures: [],
              promoted: false,
            });
            nr += dr;
            nc += dc;
          }
        }
      } else {
        const dirs: readonly [number, number][] = p.king
          ? ALL_DIAG_DIRS
          : [
              [forwardDr, -1],
              [forwardDr, 1],
            ];
        for (const [dr, dc] of dirs) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
          if (board[nr][nc] !== null) continue;
          const promoted = !p.king && isPromotionRow(nr, color, n);
          quietMoves.push({
            from: [r, c],
            to: [nr, nc],
            path: [
              [r, c],
              [nr, nc],
            ],
            captures: [],
            promoted,
          });
        }
      }
    }
  }

  return quietMoves;
}

export function formatMoveNotation(move: CheckersMove, size: number): string {
  const sep = move.captures.length > 0 ? "x" : "-";
  if (move.captures.length <= 1) {
    const a = getSquareNumber(move.from[0], move.from[1], size);
    const b = getSquareNumber(move.to[0], move.to[1], size);
    return `${a}${sep}${b}`;
  }
  return move.path.map(([r, c]) => getSquareNumber(r, c, size)).join(sep);
}

export function applyMoveToBoard(board: CheckersBoard, move: CheckersMove): CheckersBoard {
  const next = cloneBoard(board);
  const piece = next[move.from[0]][move.from[1]];
  if (!piece) return next;
  next[move.from[0]][move.from[1]] = null;
  for (const [cr, cc] of move.captures) {
    next[cr][cc] = null;
  }
  next[move.to[0]][move.to[1]] = {
    color: piece.color,
    king: piece.king || move.promoted,
  };
  return next;
}

export function makeCheckersMove(state: CheckersState, move: CheckersMove): CheckersState {
  if (state.status !== "playing") return state;
  const cfg = getRuleConfig(state.variant);
  const piece = state.board[move.from[0]][move.from[1]];
  if (!piece || piece.color !== state.turn) return state;

  const snapshot: CheckersSnapshot = {
    board: cloneBoard(state.board),
    turn: state.turn,
    lastMove: state.lastMove,
    noProgressPlies: state.noProgressPlies,
    positionCounts: { ...state.positionCounts },
    moveLog: [...state.moveLog],
    status: state.status,
    winner: state.winner,
    winReason: state.winReason,
  };

  const nextBoard = applyMoveToBoard(state.board, move);
  const nextTurn: CheckersColor = state.turn === "w" ? "b" : "w";
  const isProgress = !piece.king || move.captures.length > 0;
  const nextNoProgress = isProgress ? 0 : state.noProgressPlies + 1;

  const notation = formatMoveNotation(move, cfg.boardSize);
  const nextMoveLog = [...state.moveLog, notation];

  const key = positionKey(nextBoard, nextTurn);
  const nextCounts = { ...state.positionCounts, [key]: (state.positionCounts[key] ?? 0) + 1 };

  let status: "playing" | "finished" = "playing";
  let winner: CheckersColor | "draw" | null = null;
  let winReason: CheckersState["winReason"] = null;

  const counts = countPieces(nextBoard);
  const oppTotal = nextTurn === "w" ? counts.whiteTotal : counts.blackTotal;

  if (oppTotal === 0) {
    status = "finished";
    winner = state.turn;
    winReason = "capture";
  } else {
    const oppMoves = getLegalMoves(nextBoard, nextTurn, state.variant);
    if (oppMoves.length === 0) {
      status = "finished";
      winner = state.turn;
      winReason = "stalemate";
    } else if (nextNoProgress >= 80) {
      status = "finished";
      winner = "draw";
      winReason = "forty-move";
    } else if (nextCounts[key] >= 3) {
      status = "finished";
      winner = "draw";
      winReason = "repetition";
    }
  }

  return {
    ...state,
    board: nextBoard,
    turn: nextTurn,
    status,
    winner,
    winReason,
    lastMove: move,
    noProgressPlies: nextNoProgress,
    positionCounts: nextCounts,
    moveLog: nextMoveLog,
    history: [...state.history.slice(-150), snapshot],
  };
}

export function undoCheckersMove(state: CheckersState, steps = 1): CheckersState {
  if (state.history.length === 0) return state;
  const count = Math.min(steps, state.history.length);
  const target = state.history[state.history.length - count];
  return {
    ...state,
    board: cloneBoard(target.board),
    turn: target.turn,
    lastMove: target.lastMove,
    noProgressPlies: target.noProgressPlies,
    positionCounts: { ...target.positionCounts },
    moveLog: [...target.moveLog],
    status: target.status,
    winner: target.winner,
    winReason: target.winReason,
    history: state.history.slice(0, state.history.length - count),
  };
}

// ============================================================================
// Alpha-Beta AI Engine with Iterative Deepening
// ============================================================================

function evaluateBoard(
  board: CheckersBoard,
  perspective: CheckersColor,
  cfg: CheckersRuleConfig,
): number {
  const n = cfg.boardSize;
  const kingValue = cfg.flyingKing ? 360 : 275;
  const manValue = 100;
  const half = (n - 1) / 2;

  let score = 0;
  let myCount = 0;
  let oppCount = 0;
  const myKings: [number, number][] = [];
  const oppPieces: [number, number][] = [];

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const p = board[r][c];
      if (!p) continue;

      const isMine = p.color === perspective;
      const sign = isMine ? 1 : -1;
      if (isMine) myCount++;
      else oppCount++;

      const centerDist = Math.abs(c - half) + Math.abs(r - half);
      const centerBonus = Math.round((n - centerDist) * 2.2);

      if (p.king) {
        score += sign * (kingValue + centerBonus * 1.4);
        if (isMine) myKings.push([r, c]);
        else oppPieces.push([r, c]);
      } else {
        // Advancement toward promotion
        const advance = p.color === "w" ? n - 1 - r : r;
        const advanceBonus = advance * 4;
        // Back-row defense bonus (keeps opponent from crowning easily)
        const isBackRow = (p.color === "w" && r === n - 1) || (p.color === "b" && r === 0);
        const backBonus = isBackRow ? 14 : 0;
        // Edge columns are slightly safer for men early on, center is strong
        const edgeControl = c === 0 || c === n - 1 ? 3 : centerBonus;
        score += sign * (manValue + advanceBonus + backBonus + edgeControl);
        if (!isMine) oppPieces.push([r, c]);
      }
    }
  }

  if (oppCount === 0) return 100000;
  if (myCount === 0) return -100000;

  // Endgame mop-up: if winning in material with kings, reward closing distance to enemy pieces
  if (myCount + oppCount <= 10 && score > 150 && myKings.length > 0 && oppPieces.length > 0) {
    let distSum = 0;
    for (const [kr, kc] of myKings) {
      let minDist = 99;
      for (const [er, ec] of oppPieces) {
        const d = Math.abs(kr - er) + Math.abs(kc - ec);
        if (d < minDist) minDist = d;
      }
      distSum += minDist;
    }
    score -= distSum * 4;
  }

  return score;
}

function orderMoves(moves: CheckersMove[], size: number): CheckersMove[] {
  if (moves.length <= 1) return moves;
  const mid = (size - 1) / 2;
  return [...moves].sort((a, b) => {
    const scoreA =
      a.captures.length * 100 +
      (a.promoted ? 60 : 0) -
      (Math.abs(a.to[0] - mid) + Math.abs(a.to[1] - mid));
    const scoreB =
      b.captures.length * 100 +
      (b.promoted ? 60 : 0) -
      (Math.abs(b.to[0] - mid) + Math.abs(b.to[1] - mid));
    return scoreB - scoreA;
  });
}

export function findBestCheckersMove(
  state: CheckersState,
  difficulty: CheckersDifficulty,
): CheckersMove | null {
  const moves = getLegalMoves(state.board, state.turn, state.variant);
  if (moves.length === 0) return null;
  if (moves.length === 1) return moves[0];

  const cfg = getRuleConfig(state.variant);

  // Easy mode: occasional random choice among top moves
  if (difficulty === "easy" && Math.random() < 0.38) {
    return moves[Math.floor(Math.random() * moves.length)];
  }

  const maxDepthByDiff: Record<CheckersDifficulty, number> = {
    easy: 2,
    medium: 4,
    hard: 6,
    master: 8,
  };
  const timeBudgetByDiff: Record<CheckersDifficulty, number> = {
    easy: 60,
    medium: 180,
    hard: 420,
    master: 850,
  };

  const maxDepth = maxDepthByDiff[difficulty];
  const deadline = performance.now() + timeBudgetByDiff[difficulty];
  let aborted = false;
  let nodes = 0;

  function negamax(
    board: CheckersBoard,
    turn: CheckersColor,
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
  ): number {
    nodes++;
    if ((nodes & 255) === 0 && performance.now() > deadline) {
      aborted = true;
      return 0;
    }

    const legal = getLegalMoves(board, turn, state.variant);
    if (legal.length === 0) {
      return -90000 + ply;
    }

    const isCaptureNode = legal[0].captures.length > 0;
    if (depth <= 0 && (!isCaptureNode || ply >= maxDepth + 4)) {
      return evaluateBoard(board, turn, cfg);
    }

    const ordered = orderMoves(legal, cfg.boardSize);
    const nextTurn: CheckersColor = turn === "w" ? "b" : "w";
    let best = -Infinity;

    for (const m of ordered) {
      const nextBoard = applyMoveToBoard(board, m);
      const nextDepth = depth <= 0 ? 0 : depth - 1;
      const val = -negamax(nextBoard, nextTurn, nextDepth, -beta, -alpha, ply + 1);
      if (aborted) return 0;
      if (val > best) best = val;
      if (val > alpha) alpha = val;
      if (alpha >= beta) break;
    }

    return best;
  }

  let bestMove = orderMoves(moves, cfg.boardSize)[0];
  const nextTurn: CheckersColor = state.turn === "w" ? "b" : "w";

  for (let depth = 1; depth <= maxDepth; depth++) {
    aborted = false;
    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    let alpha = -Infinity;
    const beta = Infinity;

    // Put previous iteration's best move first
    const ordered = orderMoves(moves, cfg.boardSize);
    const prevIdx = ordered.indexOf(bestMove);
    if (prevIdx > 0) {
      ordered.splice(prevIdx, 1);
      ordered.unshift(bestMove);
    }

    for (const m of ordered) {
      const nextBoard = applyMoveToBoard(state.board, m);
      const val = -negamax(nextBoard, nextTurn, depth - 1, -beta, -alpha, 1);
      if (aborted) break;
      // Add tiny jitter on easy/medium so games have variety
      const jitter = difficulty === "easy" ? (Math.random() - 0.5) * 18 : difficulty === "medium" ? (Math.random() - 0.5) * 4 : 0;
      if (val + jitter > iterBestScore) {
        iterBestScore = val + jitter;
        iterBestMove = m;
      }
      if (val > alpha) alpha = val;
    }

    if (!aborted) {
      bestMove = iterBestMove;
      // Found forced win
      if (iterBestScore > 80000) break;
    } else {
      break;
    }
  }

  return bestMove;
}
