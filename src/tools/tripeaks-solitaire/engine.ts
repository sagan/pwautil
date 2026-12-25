import { cloneCard, createStandardDeck, type Card } from "../../lib/games/cards";
import { shuffleArray } from "../../lib/games/game-session";

export interface TriPeaksSlotLayout {
  index: number;
  row: number;
  x: number; // Horizontal position in card-column units (0..9)
  coveredBy: readonly number[];
  isPeak: boolean;
}

export const TRIPEAKS_LAYOUT: readonly TriPeaksSlotLayout[] = [
  // Row 0: 3 peaks
  { index: 0, row: 0, x: 1.5, coveredBy: [3, 4], isPeak: true },
  { index: 1, row: 0, x: 4.5, coveredBy: [5, 6], isPeak: true },
  { index: 2, row: 0, x: 7.5, coveredBy: [7, 8], isPeak: true },
  // Row 1: 6 cards
  { index: 3, row: 1, x: 1.0, coveredBy: [9, 10], isPeak: false },
  { index: 4, row: 1, x: 2.0, coveredBy: [10, 11], isPeak: false },
  { index: 5, row: 1, x: 4.0, coveredBy: [12, 13], isPeak: false },
  { index: 6, row: 1, x: 5.0, coveredBy: [13, 14], isPeak: false },
  { index: 7, row: 1, x: 7.0, coveredBy: [15, 16], isPeak: false },
  { index: 8, row: 1, x: 8.0, coveredBy: [16, 17], isPeak: false },
  // Row 2: 9 cards
  { index: 9, row: 2, x: 0.5, coveredBy: [18, 19], isPeak: false },
  { index: 10, row: 2, x: 1.5, coveredBy: [19, 20], isPeak: false },
  { index: 11, row: 2, x: 2.5, coveredBy: [20, 21], isPeak: false },
  { index: 12, row: 2, x: 3.5, coveredBy: [21, 22], isPeak: false },
  { index: 13, row: 2, x: 4.5, coveredBy: [22, 23], isPeak: false },
  { index: 14, row: 2, x: 5.5, coveredBy: [23, 24], isPeak: false },
  { index: 15, row: 2, x: 6.5, coveredBy: [24, 25], isPeak: false },
  { index: 16, row: 2, x: 7.5, coveredBy: [25, 26], isPeak: false },
  { index: 17, row: 2, x: 8.5, coveredBy: [26, 27], isPeak: false },
  // Row 3: 10 bottom cards (face up initially)
  { index: 18, row: 3, x: 0, coveredBy: [], isPeak: false },
  { index: 19, row: 3, x: 1, coveredBy: [], isPeak: false },
  { index: 20, row: 3, x: 2, coveredBy: [], isPeak: false },
  { index: 21, row: 3, x: 3, coveredBy: [], isPeak: false },
  { index: 22, row: 3, x: 4, coveredBy: [], isPeak: false },
  { index: 23, row: 3, x: 5, coveredBy: [], isPeak: false },
  { index: 24, row: 3, x: 6, coveredBy: [], isPeak: false },
  { index: 25, row: 3, x: 7, coveredBy: [], isPeak: false },
  { index: 26, row: 3, x: 8, coveredBy: [], isPeak: false },
  { index: 27, row: 3, x: 9, coveredBy: [], isPeak: false },
];

export interface TriPeaksSnapshot {
  board: (Card | null)[];
  stock: Card[];
  waste: Card[];
  score: number;
  streak: number;
  maxStreak: number;
  peaksCleared: number;
  moves: number;
  won: boolean;
}

export interface TriPeaksState extends TriPeaksSnapshot {
  elapsedSeconds: number;
  history: TriPeaksSnapshot[];
}

export type TriPeaksHint = { kind: "board"; index: number } | { kind: "stock" };

const MAX_HISTORY = 120;

function cloneBoard(board: (Card | null)[]): (Card | null)[] {
  return board.map((c) => (c ? cloneCard(c) : null));
}

function makeSnapshot(state: TriPeaksState): TriPeaksSnapshot {
  return {
    board: cloneBoard(state.board),
    stock: state.stock.map(cloneCard),
    waste: state.waste.map(cloneCard),
    score: state.score,
    streak: state.streak,
    maxStreak: state.maxStreak,
    peaksCleared: state.peaksCleared,
    moves: state.moves,
    won: state.won,
  };
}

export function isAdjacentRank(rankA: number, rankB: number): boolean {
  const diff = Math.abs(rankA - rankB);
  return diff === 1 || diff === 12;
}

export function isTriPeaksUncovered(board: (Card | null)[], index: number): boolean {
  if (!board[index]) return false;
  const slot = TRIPEAKS_LAYOUT[index];
  if (!slot) return false;
  return slot.coveredBy.every((childIdx) => board[childIdx] === null);
}

export function canPlayTriPeaksCard(state: TriPeaksState, index: number): boolean {
  if (state.won) return false;
  const card = state.board[index];
  if (!card || !card.faceUp) return false;
  if (!isTriPeaksUncovered(state.board, index)) return false;
  const topWaste = state.waste[state.waste.length - 1];
  if (!topWaste) return false;
  return isAdjacentRank(card.rank, topWaste.rank);
}

export function remainingTriPeaksCards(board: (Card | null)[]): number {
  let count = 0;
  for (const c of board) {
    if (c) count++;
  }
  return count;
}

export function createNewTriPeaks(): TriPeaksState {
  const deck = shuffleArray(createStandardDeck(false));
  const board: (Card | null)[] = new Array(28).fill(null);

  for (let i = 0; i < 28; i++) {
    const card = deck[i];
    card.faceUp = i >= 18;
    board[i] = card;
  }

  // Remaining 24 cards: 1 face-up to waste, 23 face-down in stock
  const firstWaste = deck[28];
  firstWaste.faceUp = true;
  const stock = deck.slice(29).map((c) => ({ ...c, faceUp: false }));

  return {
    board,
    stock,
    waste: [firstWaste],
    score: 0,
    streak: 0,
    maxStreak: 0,
    peaksCleared: 0,
    moves: 0,
    won: false,
    elapsedSeconds: 0,
    history: [],
  };
}

export function isValidTriPeaksState(raw: unknown): raw is TriPeaksState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<TriPeaksState>;
  return (
    Array.isArray(s.board) &&
    s.board.length === 28 &&
    Array.isArray(s.stock) &&
    Array.isArray(s.waste) &&
    typeof s.score === "number" &&
    typeof s.streak === "number" &&
    typeof s.moves === "number"
  );
}

export function playTriPeaksCard(state: TriPeaksState, index: number): TriPeaksState | null {
  if (!canPlayTriPeaksCard(state, index)) return null;

  const snap = makeSnapshot(state);
  const board = cloneBoard(state.board);
  const stock = state.stock.map(cloneCard);
  const waste = state.waste.map(cloneCard);

  const card = board[index]!;
  card.faceUp = true;
  board[index] = null;
  waste.push(card);

  // Flip newly uncovered cards face-up
  for (let i = 0; i < 18; i++) {
    const c = board[i];
    if (c && !c.faceUp && isTriPeaksUncovered(board, i)) {
      c.faceUp = true;
    }
  }

  const streak = state.streak + 1;
  const maxStreak = Math.max(state.maxStreak, streak);
  let score = state.score + Math.min(streak, 5) * 100;

  let peaksCleared = state.peaksCleared;
  if (TRIPEAKS_LAYOUT[index].isPeak) {
    peaksCleared += 1;
    score += peaksCleared === 3 ? 1000 : 500;
  }

  const won = remainingTriPeaksCards(board) === 0;
  if (won) {
    score += stock.length * 200;
  }

  const history = [...state.history.slice(-(MAX_HISTORY - 1)), snap];

  return {
    board,
    stock,
    waste,
    score,
    streak,
    maxStreak,
    peaksCleared,
    moves: state.moves + 1,
    won,
    elapsedSeconds: state.elapsedSeconds,
    history,
  };
}

export function drawTriPeaksStock(state: TriPeaksState): TriPeaksState | null {
  if (state.won || state.stock.length === 0) return null;

  const snap = makeSnapshot(state);
  const board = cloneBoard(state.board);
  const stock = state.stock.map(cloneCard);
  const waste = state.waste.map(cloneCard);

  const drawn = stock.pop()!;
  drawn.faceUp = true;
  waste.push(drawn);

  const history = [...state.history.slice(-(MAX_HISTORY - 1)), snap];

  return {
    board,
    stock,
    waste,
    score: state.score,
    streak: 0,
    maxStreak: state.maxStreak,
    peaksCleared: state.peaksCleared,
    moves: state.moves + 1,
    won: false,
    elapsedSeconds: state.elapsedSeconds,
    history,
  };
}

export function undoTriPeaks(state: TriPeaksState): TriPeaksState {
  if (state.history.length === 0) return state;
  const prev = state.history[state.history.length - 1];
  return {
    ...prev,
    elapsedSeconds: state.elapsedSeconds,
    history: state.history.slice(0, -1),
  };
}

export function hasTriPeaksMoves(state: TriPeaksState): boolean {
  if (state.won) return true;
  if (state.stock.length > 0) return true;
  for (let i = 0; i < 28; i++) {
    if (canPlayTriPeaksCard(state, i)) return true;
  }
  return false;
}

export function findTriPeaksHint(state: TriPeaksState): TriPeaksHint | null {
  if (state.won) return null;

  let bestIndex = -1;
  let bestScore = -1;

  for (let i = 0; i < 28; i++) {
    if (!canPlayTriPeaksCard(state, i)) continue;
    let score = 0;
    if (TRIPEAKS_LAYOUT[i].isPeak) score += 20;
    // Prefer cards in upper rows or cards that uncover parents
    score += (3 - TRIPEAKS_LAYOUT[i].row) * 4;
    // Check if removing i uncovers a face-down card
    for (let p = 0; p < 18; p++) {
      const parent = state.board[p];
      if (!parent || parent.faceUp) continue;
      const children = TRIPEAKS_LAYOUT[p].coveredBy;
      if (children.includes(i)) {
        const other = children.find((c) => c !== i);
        if (other !== undefined && state.board[other] === null) {
          score += 12;
        }
      }
    }
    // Check 1-ply continuation: does another uncovered card chain from card i?
    const card = state.board[i]!;
    for (let j = 0; j < 28; j++) {
      if (j === i) continue;
      const other = state.board[j];
      if (other && other.faceUp && isTriPeaksUncovered(state.board, j) && isAdjacentRank(card.rank, other.rank)) {
        score += 8;
        break;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  if (bestIndex >= 0) {
    return { kind: "board", index: bestIndex };
  }
  if (state.stock.length > 0) {
    return { kind: "stock" };
  }
  return null;
}
