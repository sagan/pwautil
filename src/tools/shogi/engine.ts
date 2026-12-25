export type ShogiSide = "s" | "g"; // s = Sente (先手 ▲, bottom, moves first), g = Gote (後手 △, top)
export type ShogiBaseType = "K" | "R" | "B" | "G" | "S" | "N" | "L" | "P";
export type ShogiHandType = "R" | "B" | "G" | "S" | "N" | "L" | "P";
export type ShogiDifficulty = "easy" | "medium" | "hard" | "master";
export type ShogiMode = "ai" | "pvp";

export const HAND_ORDER: readonly ShogiHandType[] = ["R", "B", "G", "S", "N", "L", "P"];

export interface ShogiPiece {
  side: ShogiSide;
  type: ShogiBaseType;
  promoted: boolean;
}

export type ShogiHand = Record<ShogiHandType, number>;

export interface ShogiMove {
  from: [number, number] | null; // null means drop from hand
  to: [number, number];
  dropType?: ShogiHandType;
  promote?: boolean;
  captured?: ShogiBaseType;
  capturedPromoted?: boolean;
}

export interface ShogiSnapshot {
  board: (ShogiPiece | null)[][]; // 9x9: row 0 = rank 1 (一), col 0 = file 9
  hands: Record<ShogiSide, ShogiHand>;
  turn: ShogiSide;
  lastMove: { from: [number, number] | null; to: [number, number]; dropType?: ShogiHandType } | null;
  moveLog: string[];
  status: "playing" | "win" | "draw";
  winner: ShogiSide | null;
  inCheck: boolean;
  positionCounts: Record<string, number>;
}

export interface ShogiGameMeta {
  sente?: string;
  gote?: string;
  event?: string;
  site?: string;
  date?: string;
  handicap?: string;
  result?: string;
}

export interface ShogiState extends ShogiSnapshot {
  mode: ShogiMode;
  difficulty: ShogiDifficulty;
  playerSide: ShogiSide;
  history: ShogiSnapshot[];
  initialSnapshot?: ShogiSnapshot;
  moveHistory?: ShogiMove[];
  futureMoves?: ShogiMove[];
  futureMoveLog?: string[];
  meta?: ShogiGameMeta;
}

const UNPROMOTED_LABELS: Record<ShogiBaseType, string> = {
  K: "玉",
  R: "飛",
  B: "角",
  G: "金",
  S: "銀",
  N: "桂",
  L: "香",
  P: "歩",
};

const PROMOTED_LABELS: Partial<Record<ShogiBaseType, string>> = {
  R: "龍",
  B: "馬",
  S: "全",
  N: "圭",
  L: "杏",
  P: "と",
};

const RANK_KANJI = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];

export function getShogiLabel(piece: ShogiPiece): string {
  if (piece.type === "K") return piece.side === "s" ? "玉" : "王";
  if (piece.promoted) return PROMOTED_LABELS[piece.type] ?? UNPROMOTED_LABELS[piece.type];
  return UNPROMOTED_LABELS[piece.type];
}

export function getShogiHandLabel(type: ShogiHandType): string {
  return UNPROMOTED_LABELS[type];
}

export function getShogiPromotedLabel(type: ShogiBaseType): string {
  return PROMOTED_LABELS[type] ?? UNPROMOTED_LABELS[type];
}

export function createEmptyHand(): ShogiHand {
  return { R: 0, B: 0, G: 0, S: 0, N: 0, L: 0, P: 0 };
}

export function createInitialShogiBoard(): (ShogiPiece | null)[][] {
  const b: (ShogiPiece | null)[][] = Array.from({ length: 9 }, () => Array(9).fill(null));
  const back: ShogiBaseType[] = ["L", "N", "S", "G", "K", "G", "S", "N", "L"];

  for (let c = 0; c < 9; c++) {
    b[0][c] = { side: "g", type: back[c], promoted: false };
    b[8][c] = { side: "s", type: back[c], promoted: false };
    b[2][c] = { side: "g", type: "P", promoted: false };
    b[6][c] = { side: "s", type: "P", promoted: false };
  }

  // Row 1 (Gote): 8二 = Rook (col 1), 2二 = Bishop (col 7)
  b[1][1] = { side: "g", type: "R", promoted: false };
  b[1][7] = { side: "g", type: "B", promoted: false };

  // Row 7 (Sente): 8八 = Bishop (col 1), 2八 = Rook (col 7)
  b[7][1] = { side: "s", type: "B", promoted: false };
  b[7][7] = { side: "s", type: "R", promoted: false };

  return b;
}

export function positionKey(
  board: (ShogiPiece | null)[][],
  hands: Record<ShogiSide, ShogiHand>,
  turn: ShogiSide,
): string {
  let out = turn + "|";
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      if (!p) out += ".";
      else out += `${p.side}${p.promoted ? "+" : ""}${p.type}`;
    }
  }
  out += "|";
  for (const side of ["s", "g"] as const) {
    for (const t of HAND_ORDER) {
      out += hands[side][t];
    }
  }
  return out;
}

export function cloneShogiSnapshot(s: ShogiSnapshot): ShogiSnapshot {
  return {
    board: s.board.map((row) => row.map((p) => (p ? { ...p } : null))),
    hands: {
      s: { ...s.hands.s },
      g: { ...s.hands.g },
    },
    turn: s.turn,
    lastMove: s.lastMove
      ? {
          from: s.lastMove.from ? ([...s.lastMove.from] as [number, number]) : null,
          to: [...s.lastMove.to] as [number, number],
          dropType: s.lastMove.dropType,
        }
      : null,
    moveLog: [...s.moveLog],
    status: s.status,
    winner: s.winner,
    inCheck: s.inCheck,
    positionCounts: { ...s.positionCounts },
  };
}

export function createInitialShogiSnapshot(): ShogiSnapshot {
  const board = createInitialShogiBoard();
  const hands: Record<ShogiSide, ShogiHand> = {
    s: createEmptyHand(),
    g: createEmptyHand(),
  };
  const key = positionKey(board, hands, "s");
  return {
    board,
    hands,
    turn: "s",
    lastMove: null,
    moveLog: [],
    status: "playing",
    winner: null,
    inCheck: false,
    positionCounts: { [key]: 1 },
  };
}

export function evaluateShogiSnapshotStatus(snap: ShogiSnapshot): ShogiSnapshot {
  const inCheck = isKingInCheck(snap.board, snap.turn);
  const legal = getLegalShogiMoves(snap.board, snap.hands, snap.turn);
  const key = positionKey(snap.board, snap.hands, snap.turn);
  const posCounts =
    snap.positionCounts && Object.keys(snap.positionCounts).length > 0
      ? { ...snap.positionCounts }
      : { [key]: 1 };

  let status: ShogiSnapshot["status"] = "playing";
  let winner: ShogiSide | null = null;
  if (legal.length === 0) {
    status = "win";
    winner = oppSide(snap.turn);
  } else if ((posCounts[key] ?? 0) >= 4 || snap.moveLog.length >= 300) {
    status = "draw";
  }

  return {
    ...snap,
    inCheck,
    status,
    winner,
    positionCounts: posCounts,
  };
}

export function createShogiFromSnapshot(
  snapshot: ShogiSnapshot,
  mode: ShogiMode = "ai",
  difficulty: ShogiDifficulty = "medium",
  playerSide: ShogiSide = "s",
  meta?: ShogiGameMeta,
): ShogiState {
  const key = positionKey(snapshot.board, snapshot.hands, snapshot.turn);
  const evaluated = evaluateShogiSnapshotStatus({
    ...cloneShogiSnapshot(snapshot),
    lastMove: null,
    moveLog: [],
    positionCounts: { [key]: 1 },
  });
  return {
    ...cloneShogiSnapshot(evaluated),
    mode,
    difficulty,
    playerSide,
    history: [],
    initialSnapshot: cloneShogiSnapshot(evaluated),
    moveHistory: [],
    futureMoves: undefined,
    futureMoveLog: undefined,
    meta,
  };
}

export function createNewShogi(
  mode: ShogiMode = "ai",
  difficulty: ShogiDifficulty = "medium",
  playerSide: ShogiSide = "s",
): ShogiState {
  const init = createInitialShogiSnapshot();
  return {
    ...cloneShogiSnapshot(init),
    mode,
    difficulty,
    playerSide,
    history: [],
    initialSnapshot: init,
    moveHistory: [],
    futureMoves: undefined,
    futureMoveLog: undefined,
    meta: undefined,
  };
}

export function isValidShogiState(raw: unknown): raw is ShogiState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<ShogiState>;
  return (
    Array.isArray(s.board) &&
    s.board.length === 9 &&
    !!s.hands &&
    !!s.hands.s &&
    !!s.hands.g &&
    (s.turn === "s" || s.turn === "g")
  );
}

export function oppSide(side: ShogiSide): ShogiSide {
  return side === "s" ? "g" : "s";
}

function inBoard(r: number, c: number): boolean {
  return r >= 0 && r < 9 && c >= 0 && c < 9;
}

function inPromoZone(r: number, side: ShogiSide): boolean {
  return side === "s" ? r <= 2 : r >= 6;
}

function canPromoteType(type: ShogiBaseType): boolean {
  return type !== "K" && type !== "G";
}

function mustPromote(type: ShogiBaseType, toR: number, side: ShogiSide): boolean {
  if (type === "P" || type === "L") {
    return side === "s" ? toR === 0 : toR === 8;
  }
  if (type === "N") {
    return side === "s" ? toR <= 1 : toR >= 7;
  }
  return false;
}

function findKing(board: (ShogiPiece | null)[][], side: ShogiSide): [number, number] | null {
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      if (p && p.side === side && p.type === "K") return [r, c];
    }
  }
  return null;
}

function pieceAttacksStep(piece: ShogiPiece, dr: number, dc: number): boolean {
  // dr, dc from piece's position to target square (abs(dr)<=1, abs(dc)<=1, not both 0)
  const fwd = piece.side === "s" ? -1 : 1;

  if (piece.type === "K") return true;

  // Promoted S, N, L, P move like Gold
  const movesLikeGold =
    piece.type === "G" ||
    (piece.promoted && (piece.type === "S" || piece.type === "N" || piece.type === "L" || piece.type === "P"));

  if (movesLikeGold) {
    if (dr === fwd) return true; // forward-left, forward, forward-right
    if (dr === 0) return true; // left, right
    return dr === -fwd && dc === 0; // straight back only
  }

  if (piece.type === "S") {
    if (dr === fwd) return true; // forward-left, forward, forward-right
    return dr === -fwd && dc !== 0; // back-left, back-right
  }

  if (piece.type === "P") {
    return dr === fwd && dc === 0;
  }

  if (piece.type === "R") {
    if (piece.promoted) return true; // Dragon King attacks all 8 adjacent
    return dr === 0 || dc === 0;
  }

  if (piece.type === "B") {
    if (piece.promoted) return true; // Dragon Horse attacks all 8 adjacent
    return dr !== 0 && dc !== 0;
  }

  if (piece.type === "L") {
    return dr === fwd && dc === 0;
  }

  return false;
}

export function isSquareAttacked(
  board: (ShogiPiece | null)[][],
  targetR: number,
  targetC: number,
  attacker: ShogiSide,
): boolean {
  // 1. Adjacent 8 squares (covers K, G, S, P, +S/+N/+L/+P, +R/+B step, and 1-step R/B/L)
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const r = targetR - dr;
      const c = targetC - dc;
      if (!inBoard(r, c)) continue;
      const p = board[r][c];
      if (p && p.side === attacker && pieceAttacksStep(p, dr, dc)) {
        return true;
      }
    }
  }

  // 2. Knight jumps (attacker at r = targetR - fwd*2, c = targetC +- 1)
  const fwd = attacker === "s" ? -1 : 1;
  const nr = targetR - fwd * 2;
  if (nr >= 0 && nr < 9) {
    for (const dc of [-1, 1]) {
      const nc = targetC + dc;
      if (nc >= 0 && nc < 9) {
        const p = board[nr][nc];
        if (p && p.side === attacker && p.type === "N" && !p.promoted) {
          return true;
        }
      }
    }
  }

  // 3. Orthogonal rays (Rook, +Rook, Lance)
  const ortho: [number, number][] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  for (const [dr, dc] of ortho) {
    let r = targetR + dr;
    let c = targetC + dc;
    while (inBoard(r, c)) {
      const p = board[r][c];
      if (p) {
        if (p.side === attacker) {
          if (p.type === "R") return true;
          // Lance attacks along its forward direction: from (r, c) to target is (-dr, -dc)
          if (p.type === "L" && !p.promoted && -dr === fwd && dc === 0) return true;
        }
        break;
      }
      r += dr;
      c += dc;
    }
  }

  // 4. Diagonal rays (Bishop, +Bishop)
  const diag: [number, number][] = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ];
  for (const [dr, dc] of diag) {
    let r = targetR + dr;
    let c = targetC + dc;
    while (inBoard(r, c)) {
      const p = board[r][c];
      if (p) {
        if (p.side === attacker && p.type === "B") return true;
        break;
      }
      r += dr;
      c += dc;
    }
  }

  return false;
}

export function isKingInCheck(board: (ShogiPiece | null)[][], side: ShogiSide): boolean {
  const k = findKing(board, side);
  if (!k) return true;
  return isSquareAttacked(board, k[0], k[1], oppSide(side));
}

function addBoardMove(
  moves: ShogiMove[],
  piece: ShogiPiece,
  from: [number, number],
  to: [number, number],
  target: ShogiPiece | null,
) {
  const captured = target?.type;
  const capturedPromoted = target?.promoted;

  if (!piece.promoted && canPromoteType(piece.type) && (inPromoZone(from[0], piece.side) || inPromoZone(to[0], piece.side))) {
    moves.push({ from, to, promote: true, captured, capturedPromoted });
    if (!mustPromote(piece.type, to[0], piece.side)) {
      moves.push({ from, to, promote: false, captured, capturedPromoted });
    }
  } else {
    moves.push({ from, to, promote: false, captured, capturedPromoted });
  }
}

function generatePseudoBoardMoves(board: (ShogiPiece | null)[][], side: ShogiSide): ShogiMove[] {
  const moves: ShogiMove[] = [];
  const fwd = side === "s" ? -1 : 1;

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      if (!p || p.side !== side) continue;
      const from: [number, number] = [r, c];

      const movesLikeGold =
        p.type === "G" ||
        (p.promoted && (p.type === "S" || p.type === "N" || p.type === "L" || p.type === "P"));

      if (p.type === "K") {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nr = r + dr;
            const nc = c + dc;
            if (!inBoard(nr, nc)) continue;
            const t = board[nr][nc];
            if (!t || t.side !== side) addBoardMove(moves, p, from, [nr, nc], t);
          }
        }
      } else if (movesLikeGold) {
        const dirs: [number, number][] = [
          [fwd, -1],
          [fwd, 0],
          [fwd, 1],
          [0, -1],
          [0, 1],
          [-fwd, 0],
        ];
        for (const [dr, dc] of dirs) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBoard(nr, nc)) continue;
          const t = board[nr][nc];
          if (!t || t.side !== side) addBoardMove(moves, p, from, [nr, nc], t);
        }
      } else if (p.type === "S") {
        const dirs: [number, number][] = [
          [fwd, -1],
          [fwd, 0],
          [fwd, 1],
          [-fwd, -1],
          [-fwd, 1],
        ];
        for (const [dr, dc] of dirs) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBoard(nr, nc)) continue;
          const t = board[nr][nc];
          if (!t || t.side !== side) addBoardMove(moves, p, from, [nr, nc], t);
        }
      } else if (p.type === "N") {
        for (const dc of [-1, 1]) {
          const nr = r + fwd * 2;
          const nc = c + dc;
          if (!inBoard(nr, nc)) continue;
          const t = board[nr][nc];
          if (!t || t.side !== side) addBoardMove(moves, p, from, [nr, nc], t);
        }
      } else if (p.type === "P") {
        const nr = r + fwd;
        if (inBoard(nr, c)) {
          const t = board[nr][c];
          if (!t || t.side !== side) addBoardMove(moves, p, from, [nr, c], t);
        }
      } else if (p.type === "L") {
        let nr = r + fwd;
        while (inBoard(nr, c)) {
          const t = board[nr][c];
          if (!t) {
            addBoardMove(moves, p, from, [nr, c], null);
          } else {
            if (t.side !== side) addBoardMove(moves, p, from, [nr, c], t);
            break;
          }
          nr += fwd;
        }
      } else if (p.type === "R") {
        for (const [dr, dc] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ]) {
          let nr = r + dr;
          let nc = c + dc;
          while (inBoard(nr, nc)) {
            const t = board[nr][nc];
            if (!t) {
              addBoardMove(moves, p, from, [nr, nc], null);
            } else {
              if (t.side !== side) addBoardMove(moves, p, from, [nr, nc], t);
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
        if (p.promoted) {
          for (const [dr, dc] of [
            [-1, -1],
            [-1, 1],
            [1, -1],
            [1, 1],
          ]) {
            const nr = r + dr;
            const nc = c + dc;
            if (!inBoard(nr, nc)) continue;
            const t = board[nr][nc];
            if (!t || t.side !== side) addBoardMove(moves, p, from, [nr, nc], t);
          }
        }
      } else if (p.type === "B") {
        for (const [dr, dc] of [
          [-1, -1],
          [-1, 1],
          [1, -1],
          [1, 1],
        ]) {
          let nr = r + dr;
          let nc = c + dc;
          while (inBoard(nr, nc)) {
            const t = board[nr][nc];
            if (!t) {
              addBoardMove(moves, p, from, [nr, nc], null);
            } else {
              if (t.side !== side) addBoardMove(moves, p, from, [nr, nc], t);
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
        if (p.promoted) {
          for (const [dr, dc] of [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ]) {
            const nr = r + dr;
            const nc = c + dc;
            if (!inBoard(nr, nc)) continue;
            const t = board[nr][nc];
            if (!t || t.side !== side) addBoardMove(moves, p, from, [nr, nc], t);
          }
        }
      }
    }
  }

  return moves;
}

function applyRawMove(
  board: (ShogiPiece | null)[][],
  hands: Record<ShogiSide, ShogiHand>,
  side: ShogiSide,
  move: ShogiMove,
): { board: (ShogiPiece | null)[][]; hands: Record<ShogiSide, ShogiHand> } {
  const nextBoard = board.map((row) => row.map((p) => (p ? { ...p } : null)));
  const nextHands: Record<ShogiSide, ShogiHand> = {
    s: { ...hands.s },
    g: { ...hands.g },
  };

  if (move.from === null) {
    const dt = move.dropType!;
    nextHands[side][dt] -= 1;
    nextBoard[move.to[0]][move.to[1]] = { side, type: dt, promoted: false };
  } else {
    const moving = nextBoard[move.from[0]][move.from[1]]!;
    const target = nextBoard[move.to[0]][move.to[1]];
    if (target && target.type !== "K") {
      nextHands[side][target.type as ShogiHandType] += 1;
    }
    nextBoard[move.to[0]][move.to[1]] = {
      side: moving.side,
      type: moving.type,
      promoted: moving.promoted || !!move.promote,
    };
    nextBoard[move.from[0]][move.from[1]] = null;
  }

  return { board: nextBoard, hands: nextHands };
}

function hasAnyLegalResponse(
  board: (ShogiPiece | null)[][],
  hands: Record<ShogiSide, ShogiHand>,
  side: ShogiSide,
): boolean {
  // Check board moves first
  const pseudo = generatePseudoBoardMoves(board, side);
  for (const m of pseudo) {
    const next = applyRawMove(board, hands, side, m);
    if (!isKingInCheck(next.board, side)) return true;
  }

  // Check drops (note: a drop can block a sliding check, though for uchifuzume the pawn is adjacent to the king so only board moves can capture it or move the king, still check drops for completeness)
  const hand = hands[side];
  for (const type of HAND_ORDER) {
    if (hand[type] <= 0) continue;
    for (let r = 0; r < 9; r++) {
      if (mustPromote(type, r, side)) continue;
      for (let c = 0; c < 9; c++) {
        if (board[r][c]) continue;
        if (type === "P") {
          let hasPawn = false;
          for (let rr = 0; rr < 9; rr++) {
            const p = board[rr][c];
            if (p && p.side === side && p.type === "P" && !p.promoted) {
              hasPawn = true;
              break;
            }
          }
          if (hasPawn) continue;
        }
        const m: ShogiMove = { from: null, to: [r, c], dropType: type };
        const next = applyRawMove(board, hands, side, m);
        if (!isKingInCheck(next.board, side)) return true;
      }
    }
  }

  return false;
}

export function getLegalShogiMoves(
  board: (ShogiPiece | null)[][],
  hands: Record<ShogiSide, ShogiHand>,
  side: ShogiSide,
): ShogiMove[] {
  const legal: ShogiMove[] = [];

  // 1. Board moves
  const pseudo = generatePseudoBoardMoves(board, side);
  for (const m of pseudo) {
    const next = applyRawMove(board, hands, side, m);
    if (!isKingInCheck(next.board, side)) {
      legal.push(m);
    }
  }

  // 2. Drops
  const hand = hands[side];
  const enemy = oppSide(side);
  const enemyKing = findKing(board, enemy);
  const fwd = side === "s" ? -1 : 1;

  // Precompute columns with an unpromoted friendly pawn (for Nifu check)
  const pawnCols = new Set<number>();
  if (hand.P > 0) {
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const p = board[r][c];
        if (p && p.side === side && p.type === "P" && !p.promoted) {
          pawnCols.add(c);
        }
      }
    }
  }

  for (const type of HAND_ORDER) {
    if (hand[type] <= 0) continue;
    for (let r = 0; r < 9; r++) {
      if (mustPromote(type, r, side)) continue;
      for (let c = 0; c < 9; c++) {
        if (board[r][c]) continue;
        if (type === "P" && pawnCols.has(c)) continue; // Nifu (二歩)

        const m: ShogiMove = { from: null, to: [r, c], dropType: type };
        const next = applyRawMove(board, hands, side, m);
        if (isKingInCheck(next.board, side)) continue;

        // Uchifuzume (打ち歩詰め): illegal to drop a pawn directly in front of enemy king if it causes checkmate
        if (type === "P" && enemyKing && r + fwd === enemyKing[0] && c === enemyKing[1]) {
          if (!hasAnyLegalResponse(next.board, next.hands, enemy)) {
            continue;
          }
        }

        legal.push(m);
      }
    }
  }

  return legal;
}

export function formatShogiMove(board: (ShogiPiece | null)[][], side: ShogiSide, move: ShogiMove): string {
  const prefix = side === "s" ? "▲" : "△";
  const file = 9 - move.to[1];
  const rank = RANK_KANJI[move.to[0]];

  if (move.from === null) {
    const label = getShogiHandLabel(move.dropType!);
    return `${prefix}${file}${rank}${label}打`;
  }

  const piece = board[move.from[0]][move.from[1]]!;
  const label = getShogiLabel(piece);
  const promoSuffix = move.promote ? "成" : "";
  return `${prefix}${file}${rank}${label}${promoSuffix}`;
}

export function makeShogiMove(state: ShogiState, move: ShogiMove): ShogiState {
  const history = [...state.history, cloneShogiSnapshot(state)];
  if (history.length > 120) history.shift();

  const initialSnapshot =
    state.initialSnapshot ??
    (state.moveLog.length === 0 ? cloneShogiSnapshot(state) : undefined);

  const normalizedMove: ShogiMove = {
    from: move.from ? ([move.from[0], move.from[1]] as [number, number]) : null,
    to: [move.to[0], move.to[1]],
    dropType: move.dropType,
    promote: move.promote,
    captured: move.captured,
    capturedPromoted: move.capturedPromoted,
  };

  const moveHistory =
    state.moveHistory !== undefined
      ? [...state.moveHistory, normalizedMove]
      : state.moveLog.length === 0
        ? [normalizedMove]
        : undefined;

  const notation = formatShogiMove(state.board, state.turn, normalizedMove);
  const { board: nextBoard, hands: nextHands } = applyRawMove(state.board, state.hands, state.turn, normalizedMove);
  const nextTurn = oppSide(state.turn);
  const inCheck = isKingInCheck(nextBoard, nextTurn);
  const nextMoves = getLegalShogiMoves(nextBoard, nextHands, nextTurn);

  const posCounts = { ...state.positionCounts };
  const key = positionKey(nextBoard, nextHands, nextTurn);
  posCounts[key] = (posCounts[key] ?? 0) + 1;

  let status: ShogiSnapshot["status"] = "playing";
  let winner: ShogiSide | null = null;
  if (nextMoves.length === 0) {
    status = "win";
    winner = state.turn;
  } else if (posCounts[key] >= 4 || state.moveLog.length >= 299) {
    status = "draw";
  }

  return {
    ...state,
    board: nextBoard,
    hands: nextHands,
    turn: nextTurn,
    lastMove: {
      from: normalizedMove.from ? ([...normalizedMove.from] as [number, number]) : null,
      to: [...normalizedMove.to] as [number, number],
      dropType: normalizedMove.dropType,
    },
    moveLog: [...state.moveLog, notation],
    status,
    winner,
    inCheck,
    positionCounts: posCounts,
    history,
    initialSnapshot,
    moveHistory,
    futureMoves: undefined,
    futureMoveLog: undefined,
  };
}

export function undoShogiMove(state: ShogiState, steps = 1): ShogiState {
  if (state.history.length === 0) return state;
  const count = Math.min(steps, state.history.length);
  const history = state.history.slice(0, state.history.length - count);
  const prev = state.history[state.history.length - count];
  const moveHistory = state.moveHistory
    ? state.moveHistory.slice(0, Math.max(0, state.moveHistory.length - count))
    : undefined;
  return {
    ...state,
    ...cloneShogiSnapshot(prev),
    history,
    moveHistory,
    futureMoves: undefined,
    futureMoveLog: undefined,
  };
}

export function getCurrentShogiStep(state: ShogiState): number {
  return state.moveHistory ? state.moveHistory.length : state.moveLog.length;
}

export function getTotalShogiMoves(state: ShogiState): number {
  return getCurrentShogiStep(state) + (state.futureMoves?.length ?? 0);
}

/**
 * Step backward by `count` plies without discarding future moves (enables replay/review).
 */
export function stepBackShogi(state: ShogiState, count = 1): ShogiState {
  const curStep = getCurrentShogiStep(state);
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
      ...cloneShogiSnapshot(prev),
      history: state.history.slice(0, targetIdx),
      moveHistory: state.moveHistory.slice(0, curStep - steps),
      futureMoves: futureMoves.length > 0 ? futureMoves : undefined,
      futureMoveLog: futureMoveLog.length > 0 ? futureMoveLog : undefined,
    };
  }

  return jumpToShogiStep(state, curStep - steps);
}

/**
 * Step forward by `count` plies along `futureMoves`.
 */
export function stepForwardShogi(state: ShogiState, count = 1): ShogiState {
  const future = state.futureMoves;
  if (!future || future.length === 0 || count <= 0) return state;
  const steps = Math.min(count, future.length);
  const futureLogs = state.futureMoveLog;

  let cur: ShogiState = state;
  for (let i = 0; i < steps; i++) {
    cur = makeShogiMove(cur, future[i]);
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
export function jumpToShogiStep(state: ShogiState, targetStep: number): ShogiState {
  const curStep = getCurrentShogiStep(state);
  const total = getTotalShogiMoves(state);
  const clamped = Math.max(0, Math.min(total, Math.floor(targetStep)));
  if (clamped === curStep) return state;

  if (
    clamped < curStep &&
    curStep - clamped <= state.history.length &&
    state.moveHistory &&
    state.moveHistory.length === curStep
  ) {
    return stepBackShogi(state, curStep - clamped);
  }

  if (clamped > curStep && state.futureMoves && clamped - curStep <= state.futureMoves.length) {
    return stepForwardShogi(state, clamped - curStep);
  }

  const allMoves = [...(state.moveHistory ?? []), ...(state.futureMoves ?? [])];
  if (allMoves.length === 0) return state;

  const baseSnap = state.initialSnapshot ?? createInitialShogiSnapshot();
  let cur = createShogiFromSnapshot(
    baseSnap,
    state.mode,
    state.difficulty,
    state.playerSide,
    state.meta,
  );

  for (let i = 0; i < clamped && i < allMoves.length; i++) {
    cur = makeShogiMove(cur, allMoves[i]);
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
        temp = makeShogiMove(temp, m);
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
export function truncateShogiFuture(state: ShogiState): ShogiState {
  if (!state.futureMoves || state.futureMoves.length === 0) return state;
  return {
    ...state,
    futureMoves: undefined,
    futureMoveLog: undefined,
  };
}

// ==================== Shogi Alpha-Beta + Quiescence + PST AI ====================

const PIECE_VAL: Record<ShogiBaseType, number> = {
  K: 15000,
  R: 1000,
  B: 900,
  G: 600,
  S: 550,
  N: 400,
  L: 350,
  P: 100,
};

const PROMOTED_VAL: Record<ShogiBaseType, number> = {
  K: 15000,
  R: 1300,
  B: 1150,
  G: 600,
  S: 620,
  N: 610,
  L: 600,
  P: 580,
};

const HAND_VAL: Record<ShogiHandType, number> = {
  R: 1080,
  B: 960,
  G: 640,
  S: 590,
  N: 430,
  L: 380,
  P: 115,
};

// Positional bonus by rank from Sente's perspective (row 0 = top enemy rank, row 8 = Sente back rank)
const RANK_BONUS_PAWN = [0, 55, 45, 32, 20, 12, 4, 0, 0];
const RANK_BONUS_GENERAL = [10, 22, 30, 28, 22, 16, 12, 8, 4];
const RANK_BONUS_MAJOR = [26, 32, 30, 20, 14, 10, 8, 6, 4];
const FILE_CENTER_BONUS = [0, 4, 8, 12, 14, 12, 8, 4, 0];

function piecePosBonus(piece: ShogiPiece, r: number, c: number): number {
  const row = piece.side === "s" ? r : 8 - r;
  if (piece.type === "K") {
    // Encourage king safety near the back ranks
    return row >= 7 ? 20 : row === 6 ? 6 : -18;
  }
  if (piece.type === "P" && !piece.promoted) {
    return RANK_BONUS_PAWN[row] + Math.floor(FILE_CENTER_BONUS[c] / 2);
  }
  if (piece.type === "R" || piece.type === "B") {
    return RANK_BONUS_MAJOR[row] + Math.floor(FILE_CENTER_BONUS[c] / 2);
  }
  return RANK_BONUS_GENERAL[row] + FILE_CENTER_BONUS[c];
}

function evaluateShogi(
  board: (ShogiPiece | null)[][],
  hands: Record<ShogiSide, ShogiHand>,
  side: ShogiSide,
): number {
  let score = 0;
  let sKing: [number, number] | null = null;
  let gKing: [number, number] | null = null;

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      if (!p) continue;
      if (p.type === "K") {
        if (p.side === "s") sKing = [r, c];
        else gKing = [r, c];
      }
      const base = p.promoted ? PROMOTED_VAL[p.type] : PIECE_VAL[p.type];
      const val = base + piecePosBonus(p, r, c);
      score += p.side === "s" ? val : -val;
    }
  }

  // King safety: reward friendly Gold/Silver/promoted defenders adjacent to King, penalize enemy attackers nearby
  const evalKingSafety = (king: [number, number] | null, owner: ShogiSide): number => {
    if (!king) return 0;
    const [kr, kc] = king;
    let ks = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = kr + dr;
        const nc = kc + dc;
        if (nr < 0 || nr >= 9 || nc < 0 || nc >= 9) continue;
        const adj = board[nr][nc];
        if (!adj) continue;
        if (adj.side === owner) {
          if (adj.type === "G" || adj.type === "S" || adj.promoted) ks += 26;
          else ks += 10;
        } else {
          if (adj.type === "R" || adj.type === "B" || adj.promoted) ks -= 48;
          else ks -= 22;
        }
      }
    }
    return ks;
  };

  score += evalKingSafety(sKing, "s");
  score -= evalKingSafety(gKing, "g");

  for (const t of HAND_ORDER) {
    score += hands.s[t] * HAND_VAL[t];
    score -= hands.g[t] * HAND_VAL[t];
  }

  return side === "s" ? score : -score;
}

interface ShogiTTEntry {
  depth: number;
  score: number;
  flag: 0 | 1 | 2;
  bestKey?: string;
}

interface ShogiSearchCtx {
  deadline: number;
  aborted: boolean;
  nodes: number;
  tt: Map<string, ShogiTTEntry>;
  killers: (string | undefined)[];
}

function shogiMoveKey(m: ShogiMove): string {
  return m.from
    ? `${m.from[0]}${m.from[1]}${m.to[0]}${m.to[1]}${m.promote ? 1 : 0}`
    : `D${m.dropType}${m.to[0]}${m.to[1]}`;
}

function moveOrderScore(
  board: (ShogiPiece | null)[][],
  m: ShogiMove,
  ttBest?: string,
  killer?: string,
): number {
  const mk = shogiMoveKey(m);
  if (ttBest && mk === ttBest) return 1_000_000;

  let s = 0;
  if (m.captured) {
    const capVal = m.capturedPromoted ? PROMOTED_VAL[m.captured] : PIECE_VAL[m.captured];
    const att = m.from ? board[m.from[0]][m.from[1]] : null;
    const attVal = att ? (att.promoted ? PROMOTED_VAL[att.type] : PIECE_VAL[att.type]) : 100;
    s += 100_000 + 10 * capVal - attVal;
  }
  if (m.promote) s += 40_000;
  if (killer && mk === killer) s += 30_000;
  if (m.from === null && m.dropType) {
    s += Math.floor(HAND_VAL[m.dropType] / 4);
  }
  return s;
}

function quiesce(
  board: (ShogiPiece | null)[][],
  hands: Record<ShogiSide, ShogiHand>,
  side: ShogiSide,
  alpha: number,
  beta: number,
  qDepth: number,
  ctx: ShogiSearchCtx,
): number {
  ctx.nodes++;
  if ((ctx.nodes & 511) === 0 && Date.now() > ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const standPat = evaluateShogi(board, hands, side);
  if (standPat >= beta) return beta;
  if (standPat > alpha) alpha = standPat;
  if (qDepth <= 0) return alpha;

  // Only examine capturing board moves in quiescence search for speed
  const pseudo = generatePseudoBoardMoves(board, side).filter((m) => m.captured);
  pseudo.sort((a, b) => moveOrderScore(board, b) - moveOrderScore(board, a));

  for (const m of pseudo) {
    const next = applyRawMove(board, hands, side, m);
    if (isKingInCheck(next.board, side)) continue;
    const score = -quiesce(next.board, next.hands, oppSide(side), -beta, -alpha, qDepth - 1, ctx);
    if (ctx.aborted) return 0;
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function negamax(
  board: (ShogiPiece | null)[][],
  hands: Record<ShogiSide, ShogiHand>,
  side: ShogiSide,
  depth: number,
  alpha: number,
  beta: number,
  useQ: boolean,
  ply: number,
  ctx: ShogiSearchCtx,
): number {
  ctx.nodes++;
  if ((ctx.nodes & 511) === 0 && Date.now() > ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const key = positionKey(board, hands, side);
  const alphaOrig = alpha;
  const ttEntry = ctx.tt.get(key);
  if (ttEntry && ttEntry.depth >= depth) {
    if (ttEntry.flag === 0) return ttEntry.score;
    if (ttEntry.flag === 1 && ttEntry.score > alpha) alpha = ttEntry.score;
    else if (ttEntry.flag === 2 && ttEntry.score < beta) beta = ttEntry.score;
    if (alpha >= beta) return ttEntry.score;
  }

  const inCheck = isKingInCheck(board, side);
  const effDepth = inCheck && depth === 0 && ply < 10 ? 1 : depth;

  if (effDepth <= 0) {
    return useQ
      ? quiesce(board, hands, side, alpha, beta, 4, ctx)
      : evaluateShogi(board, hands, side);
  }

  const moves = getLegalShogiMoves(board, hands, side);
  if (moves.length === 0) return -50000 + ply * 100;

  const ttBest = ttEntry?.bestKey;
  const killer = ctx.killers[ply];
  moves.sort((a, b) => moveOrderScore(board, b, ttBest, killer) - moveOrderScore(board, a, ttBest, killer));

  let best = -Infinity;
  let bestKey: string | undefined;

  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const next = applyRawMove(board, hands, side, m);
    let score: number;

    if (i === 0) {
      score = -negamax(next.board, next.hands, oppSide(side), effDepth - 1, -beta, -alpha, useQ, ply + 1, ctx);
    } else {
      // Aggressive LMR on late quiet moves & non-capturing drops to push tactical depth deeper
      const isQuietDrop = m.from === null;
      const canReduce = effDepth >= 3 && !inCheck && !m.captured && !m.promote && (i >= 4 || (isQuietDrop && i >= 2));
      const red = canReduce ? (i >= 14 && effDepth >= 4 ? 2 : 1) : 0;
      score = -negamax(next.board, next.hands, oppSide(side), effDepth - 1 - red, -alpha - 1, -alpha, useQ, ply + 1, ctx);
      if (!ctx.aborted && score > alpha && red > 0) {
        score = -negamax(next.board, next.hands, oppSide(side), effDepth - 1, -alpha - 1, -alpha, useQ, ply + 1, ctx);
      }
      if (!ctx.aborted && score > alpha && score < beta) {
        score = -negamax(next.board, next.hands, oppSide(side), effDepth - 1, -beta, -alpha, useQ, ply + 1, ctx);
      }
    }

    if (ctx.aborted) return 0;

    if (score > best) {
      best = score;
      bestKey = shogiMoveKey(m);
    }
    if (score > alpha) alpha = score;
    if (alpha >= beta) {
      if (!m.captured && !m.promote) ctx.killers[ply] = shogiMoveKey(m);
      break;
    }
  }

  if (ctx.tt.size < 70_000) {
    const flag: 0 | 1 | 2 = best <= alphaOrig ? 2 : best >= beta ? 1 : 0;
    ctx.tt.set(key, { depth: effDepth, score: best, flag, bestKey });
  }

  return best === -Infinity ? evaluateShogi(board, hands, side) : best;
}

export function findBestShogiMove(
  board: (ShogiPiece | null)[][],
  hands: Record<ShogiSide, ShogiHand>,
  side: ShogiSide,
  difficulty: ShogiDifficulty,
): ShogiMove | null {
  const moves = getLegalShogiMoves(board, hands, side);
  if (moves.length === 0) return null;
  if (moves.length === 1) return moves[0];

  const cfg = {
    easy: { maxDepth: 1, useQ: false, timeMs: 250, noise: 110 },
    medium: { maxDepth: 2, useQ: true, timeMs: 700, noise: 25 },
    hard: { maxDepth: 4, useQ: true, timeMs: 1400, noise: 0 },
    master: { maxDepth: 6, useQ: true, timeMs: 2400, noise: 0 },
  }[difficulty];

  const deadline = Date.now() + cfg.timeMs;
  const ctx: ShogiSearchCtx = {
    deadline,
    aborted: false,
    nodes: 0,
    tt: new Map(),
    killers: new Array(32).fill(undefined),
  };

  moves.sort((a, b) => moveOrderScore(board, b) - moveOrderScore(board, a));

  let bestMove = moves[0];
  let scored: { move: ShogiMove; score: number }[] = [];

  for (let d = 1; d <= cfg.maxDepth; d++) {
    if (d > 1 && Date.now() > deadline) break;
    ctx.aborted = false;

    let alpha = -Infinity;
    const beta = Infinity;
    const curr: { move: ShogiMove; score: number }[] = [];

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (d > 1 && Date.now() > deadline) {
        ctx.aborted = true;
        break;
      }
      const next = applyRawMove(board, hands, side, m);
      let score: number;
      if (i === 0) {
        score = -negamax(next.board, next.hands, oppSide(side), d - 1, -beta, -alpha, cfg.useQ, 1, ctx);
      } else {
        score = -negamax(next.board, next.hands, oppSide(side), d - 1, -alpha - 1, -alpha, cfg.useQ, 1, ctx);
        if (!ctx.aborted && score > alpha && score < beta) {
          score = -negamax(next.board, next.hands, oppSide(side), d - 1, -beta, -alpha, cfg.useQ, 1, ctx);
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
