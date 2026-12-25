import { cloneCard, createStandardDeck, type Card } from "../../lib/games/cards";
import { shuffleArray } from "../../lib/games/game-session";

export interface PyramidSlotLayout {
  index: number;
  row: number;
  col: number;
  x: number; // Horizontal position in card-column units (0..6)
  coveredBy: readonly number[];
}

function buildPyramidLayout(): PyramidSlotLayout[] {
  const layout: PyramidSlotLayout[] = [];
  let idx = 0;
  for (let row = 0; row < 7; row++) {
    const nextRowStart = ((row + 1) * (row + 2)) / 2;
    for (let col = 0; col <= row; col++) {
      const coveredBy = row < 6 ? [nextRowStart + col, nextRowStart + col + 1] : [];
      layout.push({
        index: idx,
        row,
        col,
        x: (6 - row) * 0.5 + col,
        coveredBy,
      });
      idx++;
    }
  }
  return layout;
}

export const PYRAMID_LAYOUT: readonly PyramidSlotLayout[] = buildPyramidLayout();
export const PYRAMID_ROW_BONUS: readonly number[] = [500, 250, 150, 100, 75, 50, 25];
export const INITIAL_REDEALS = 2;

export type PyramidSource =
  | { zone: "pyramid"; index: number }
  | { zone: "stock" }
  | { zone: "waste" };

export type PyramidHint =
  | { kind: "king"; source: PyramidSource }
  | { kind: "pair"; a: PyramidSource; b: PyramidSource }
  | { kind: "draw" }
  | { kind: "redeal" };

export interface PyramidSnapshot {
  board: (Card | null)[];
  stock: Card[];
  waste: Card[];
  redealsLeft: number;
  clearedRows: boolean[];
  score: number;
  moves: number;
  removedCount: number;
  won: boolean;
}

export interface PyramidState extends PyramidSnapshot {
  elapsedSeconds: number;
  history: PyramidSnapshot[];
}

const MAX_HISTORY = 120;

function cloneBoard(board: (Card | null)[]): (Card | null)[] {
  return board.map((c) => (c ? cloneCard(c) : null));
}

function makeSnapshot(state: PyramidState): PyramidSnapshot {
  return {
    board: cloneBoard(state.board),
    stock: state.stock.map(cloneCard),
    waste: state.waste.map(cloneCard),
    redealsLeft: state.redealsLeft,
    clearedRows: [...state.clearedRows],
    score: state.score,
    moves: state.moves,
    removedCount: state.removedCount,
    won: state.won,
  };
}

export function isSamePyramidSource(a: PyramidSource | null, b: PyramidSource | null): boolean {
  if (!a || !b || a.zone !== b.zone) return false;
  if (a.zone === "pyramid" && b.zone === "pyramid") return a.index === b.index;
  return true;
}

export function isPyramidUncovered(board: (Card | null)[], index: number): boolean {
  if (!board[index]) return false;
  const slot = PYRAMID_LAYOUT[index];
  if (!slot) return false;
  return slot.coveredBy.every((childIdx) => board[childIdx] === null);
}

export function getPlayableCard(state: PyramidState, src: PyramidSource): Card | null {
  if (src.zone === "pyramid") {
    if (!isPyramidUncovered(state.board, src.index)) return null;
    return state.board[src.index];
  }
  if (src.zone === "stock") {
    return state.stock.length > 0 ? state.stock[state.stock.length - 1] : null;
  }
  return state.waste.length > 0 ? state.waste[state.waste.length - 1] : null;
}

export function remainingPyramidCards(board: (Card | null)[]): number {
  let count = 0;
  for (const c of board) {
    if (c) count++;
  }
  return count;
}

function isRowCleared(board: (Card | null)[], row: number): boolean {
  const start = (row * (row + 1)) / 2;
  for (let col = 0; col <= row; col++) {
    if (board[start + col] !== null) return false;
  }
  return true;
}

export function createNewPyramid(): PyramidState {
  const deck = shuffleArray(createStandardDeck(true));
  const board: (Card | null)[] = deck.slice(0, 28);
  const stock: Card[] = deck.slice(28);

  return {
    board,
    stock,
    waste: [],
    redealsLeft: INITIAL_REDEALS,
    clearedRows: [false, false, false, false, false, false, false],
    score: 0,
    moves: 0,
    removedCount: 0,
    won: false,
    elapsedSeconds: 0,
    history: [],
  };
}

export function isValidPyramidState(raw: unknown): raw is PyramidState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<PyramidState>;
  return (
    Array.isArray(s.board) &&
    s.board.length === 28 &&
    Array.isArray(s.stock) &&
    Array.isArray(s.waste) &&
    typeof s.redealsLeft === "number" &&
    Array.isArray(s.clearedRows) &&
    s.clearedRows.length === 7 &&
    typeof s.score === "number" &&
    typeof s.moves === "number"
  );
}

function removeFromSource(
  board: (Card | null)[],
  stock: Card[],
  waste: Card[],
  src: PyramidSource,
): void {
  if (src.zone === "pyramid") {
    board[src.index] = null;
  } else if (src.zone === "stock") {
    stock.pop();
  } else {
    waste.pop();
  }
}

function finalizeRemoval(
  state: PyramidState,
  snap: PyramidSnapshot,
  board: (Card | null)[],
  stock: Card[],
  waste: Card[],
  basePoints: number,
  removedDelta: number,
): PyramidState {
  const clearedRows = [...state.clearedRows];
  let score = state.score + basePoints;

  for (let row = 0; row < 7; row++) {
    if (!clearedRows[row] && isRowCleared(board, row)) {
      clearedRows[row] = true;
      score += PYRAMID_ROW_BONUS[row];
    }
  }

  const won = remainingPyramidCards(board) === 0;
  if (won) {
    score += (stock.length + waste.length) * 10 + state.redealsLeft * 100;
  }

  const history = [...state.history.slice(-(MAX_HISTORY - 1)), snap];

  return {
    board,
    stock,
    waste,
    redealsLeft: state.redealsLeft,
    clearedRows,
    score,
    moves: state.moves + 1,
    removedCount: state.removedCount + removedDelta,
    won,
    elapsedSeconds: state.elapsedSeconds,
    history,
  };
}

export function removePyramidKing(state: PyramidState, src: PyramidSource): PyramidState | null {
  if (state.won) return null;
  const card = getPlayableCard(state, src);
  if (!card || card.rank !== 13) return null;

  const snap = makeSnapshot(state);
  const board = cloneBoard(state.board);
  const stock = state.stock.map(cloneCard);
  const waste = state.waste.map(cloneCard);

  removeFromSource(board, stock, waste, src);
  return finalizeRemoval(state, snap, board, stock, waste, 25, 1);
}

export function removePyramidPair(
  state: PyramidState,
  a: PyramidSource,
  b: PyramidSource,
): PyramidState | null {
  if (state.won || isSamePyramidSource(a, b)) return null;
  const cardA = getPlayableCard(state, a);
  const cardB = getPlayableCard(state, b);
  if (!cardA || !cardB) return null;
  if (cardA.rank + cardB.rank !== 13) return null;

  const snap = makeSnapshot(state);
  const board = cloneBoard(state.board);
  const stock = state.stock.map(cloneCard);
  const waste = state.waste.map(cloneCard);

  removeFromSource(board, stock, waste, a);
  removeFromSource(board, stock, waste, b);
  return finalizeRemoval(state, snap, board, stock, waste, 50, 2);
}

export function drawOrRedealPyramid(state: PyramidState): PyramidState | null {
  if (state.won) return null;

  if (state.stock.length > 0) {
    const snap = makeSnapshot(state);
    const board = cloneBoard(state.board);
    const stock = state.stock.map(cloneCard);
    const waste = state.waste.map(cloneCard);

    const card = stock.pop()!;
    card.faceUp = true;
    waste.push(card);

    return {
      board,
      stock,
      waste,
      redealsLeft: state.redealsLeft,
      clearedRows: [...state.clearedRows],
      score: state.score,
      moves: state.moves + 1,
      removedCount: state.removedCount,
      won: false,
      elapsedSeconds: state.elapsedSeconds,
      history: [...state.history.slice(-(MAX_HISTORY - 1)), snap],
    };
  }

  if (state.waste.length > 0 && state.redealsLeft > 0) {
    const snap = makeSnapshot(state);
    const board = cloneBoard(state.board);
    const stock = state.waste.map(cloneCard).reverse();
    const waste: Card[] = [];

    return {
      board,
      stock,
      waste,
      redealsLeft: state.redealsLeft - 1,
      clearedRows: [...state.clearedRows],
      score: state.score,
      moves: state.moves + 1,
      removedCount: state.removedCount,
      won: false,
      elapsedSeconds: state.elapsedSeconds,
      history: [...state.history.slice(-(MAX_HISTORY - 1)), snap],
    };
  }

  return null;
}

export function undoPyramid(state: PyramidState): PyramidState {
  if (state.history.length === 0) return state;
  const prev = state.history[state.history.length - 1];
  return {
    ...prev,
    elapsedSeconds: state.elapsedSeconds,
    history: state.history.slice(0, -1),
  };
}

function getAllPlayableSources(state: PyramidState): { src: PyramidSource; card: Card }[] {
  const list: { src: PyramidSource; card: Card }[] = [];
  for (let i = 0; i < 28; i++) {
    if (isPyramidUncovered(state.board, i) && state.board[i]) {
      list.push({ src: { zone: "pyramid", index: i }, card: state.board[i]! });
    }
  }
  if (state.stock.length > 0) {
    list.push({ src: { zone: "stock" }, card: state.stock[state.stock.length - 1] });
  }
  if (state.waste.length > 0) {
    list.push({ src: { zone: "waste" }, card: state.waste[state.waste.length - 1] });
  }
  return list;
}

export function findPyramidHint(state: PyramidState): PyramidHint | null {
  if (state.won) return null;
  const playable = getAllPlayableSources(state);

  // 1. King in pyramid (higher row preferred)
  const pyramidKing = playable.find((p) => p.src.zone === "pyramid" && p.card.rank === 13);
  if (pyramidKing) return { kind: "king", source: pyramidKing.src };

  // 2. Pair of two pyramid cards
  for (let i = 0; i < playable.length; i++) {
    if (playable[i].src.zone !== "pyramid") continue;
    for (let j = i + 1; j < playable.length; j++) {
      if (playable[j].src.zone !== "pyramid") continue;
      if (playable[i].card.rank + playable[j].card.rank === 13) {
        return { kind: "pair", a: playable[i].src, b: playable[j].src };
      }
    }
  }

  // 3. Pair of pyramid card + stock/waste
  for (let i = 0; i < playable.length; i++) {
    if (playable[i].src.zone !== "pyramid") continue;
    for (let j = 0; j < playable.length; j++) {
      if (playable[j].src.zone === "pyramid") continue;
      if (playable[i].card.rank + playable[j].card.rank === 13) {
        return { kind: "pair", a: playable[i].src, b: playable[j].src };
      }
    }
  }

  // 4. King in stock or waste
  const pileKing = playable.find((p) => p.src.zone !== "pyramid" && p.card.rank === 13);
  if (pileKing) return { kind: "king", source: pileKing.src };

  // 5. Pair of stock + waste
  const stockItem = playable.find((p) => p.src.zone === "stock");
  const wasteItem = playable.find((p) => p.src.zone === "waste");
  if (stockItem && wasteItem && stockItem.card.rank + wasteItem.card.rank === 13) {
    return { kind: "pair", a: stockItem.src, b: wasteItem.src };
  }

  // 6. Draw or redeal
  if (state.stock.length > 0) return { kind: "draw" };
  if (state.waste.length > 0 && state.redealsLeft > 0) return { kind: "redeal" };

  return null;
}

export function hasPyramidMoves(state: PyramidState): boolean {
  if (state.won) return true;
  return findPyramidHint(state) !== null;
}
