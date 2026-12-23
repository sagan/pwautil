import { type Card, type Suit } from "../../lib/games/cards";
import { shuffleArray } from "../../lib/games/game-session";

export type SpiderSuitMode = 1 | 2 | 4;

export interface SpiderSnapshot {
  tableau: Card[][]; // 10 columns
  stock: Card[]; // remaining deals (multiples of 10)
  completedSuits: Suit[];
  score: number;
  moves: number;
}

export interface SpiderState extends SpiderSnapshot {
  suitMode: SpiderSuitMode;
  elapsedSeconds: number;
  won: boolean;
  history: SpiderSnapshot[];
}

export interface SpiderHint {
  fromCol: number;
  fromIndex: number;
  toCol: number;
}

function buildSpiderDeck(mode: SpiderSuitMode): Card[] {
  const suitsList: Suit[] =
    mode === 1
      ? Array(8).fill("spades")
      : mode === 2
        ? ["spades", "spades", "spades", "spades", "hearts", "hearts", "hearts", "hearts"]
        : ["spades", "hearts", "clubs", "diamonds", "spades", "hearts", "clubs", "diamonds"];

  const deck: Card[] = [];
  suitsList.forEach((suit, setIdx) => {
    for (let rank = 1; rank <= 13; rank++) {
      deck.push({
        id: `sp-${setIdx}-${suit}-${rank}`,
        suit,
        rank,
        faceUp: false,
      });
    }
  });
  return shuffleArray(deck);
}

export function cloneSpiderSnapshot(s: SpiderSnapshot): SpiderSnapshot {
  return {
    tableau: s.tableau.map((col) => col.map((c) => ({ ...c }))),
    stock: s.stock.map((c) => ({ ...c })),
    completedSuits: [...s.completedSuits],
    score: s.score,
    moves: s.moves,
  };
}

export function createNewSpider(suitMode: SpiderSuitMode = 1): SpiderState {
  const deck = buildSpiderDeck(suitMode);
  const tableau: Card[][] = Array.from({ length: 10 }, () => []);
  let cursor = 0;
  for (let col = 0; col < 10; col++) {
    const count = col < 4 ? 6 : 5;
    for (let i = 0; i < count; i++) {
      tableau[col].push({ ...deck[cursor++], faceUp: i === count - 1 });
    }
  }
  const stock = deck.slice(cursor).map((c) => ({ ...c, faceUp: false }));
  return {
    tableau,
    stock,
    completedSuits: [],
    score: 500,
    moves: 0,
    suitMode,
    elapsedSeconds: 0,
    won: false,
    history: [],
  };
}

export function isValidSpiderState(raw: unknown): raw is SpiderState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<SpiderState>;
  return (
    Array.isArray(s.tableau) &&
    s.tableau.length === 10 &&
    Array.isArray(s.stock) &&
    Array.isArray(s.completedSuits)
  );
}

function pushUndo(state: SpiderState): SpiderSnapshot[] {
  const next = [...state.history, cloneSpiderSnapshot(state)];
  return next.length > 60 ? next.slice(next.length - 60) : next;
}

/**
 * Checks whether cards from `index` to end of `col` form a movable same-suit descending run.
 */
export function isMovableRun(col: Card[], index: number): boolean {
  if (index < 0 || index >= col.length) return false;
  if (!col[index].faceUp) return false;
  const suit = col[index].suit;
  for (let i = index; i < col.length - 1; i++) {
    if (!col[i + 1].faceUp) return false;
    if (col[i + 1].suit !== suit || col[i].rank !== col[i + 1].rank + 1) {
      return false;
    }
  }
  return true;
}

export function canPlaceSpiderRun(movingTop: Card, targetCol: Card[]): boolean {
  if (targetCol.length === 0) return true;
  const targetTop = targetCol[targetCol.length - 1];
  return targetTop.faceUp && targetTop.rank === movingTop.rank + 1;
}

function checkAndClearCompleted(snap: SpiderSnapshot): void {
  for (let colIdx = 0; colIdx < 10; colIdx++) {
    const col = snap.tableau[colIdx];
    if (col.length < 13) continue;
    const start = col.length - 13;
    const suit = col[start].suit;
    if (col[start].rank !== 13 || !col[start].faceUp) continue;
    let complete = true;
    for (let i = 0; i < 13; i++) {
      const c = col[start + i];
      if (!c.faceUp || c.suit !== suit || c.rank !== 13 - i) {
        complete = false;
        break;
      }
    }
    if (complete) {
      col.splice(start, 13);
      snap.completedSuits.push(suit);
      snap.score += 100;
      if (col.length > 0 && !col[col.length - 1].faceUp) {
        col[col.length - 1].faceUp = true;
      }
    }
  }
}

export function moveSpiderCards(
  state: SpiderState,
  fromCol: number,
  fromIndex: number,
  toCol: number,
): SpiderState | null {
  if (state.won || fromCol === toCol) return null;
  const srcCol = state.tableau[fromCol];
  const dstCol = state.tableau[toCol];
  if (!srcCol || !dstCol) return null;
  if (!isMovableRun(srcCol, fromIndex)) return null;
  if (!canPlaceSpiderRun(srcCol[fromIndex], dstCol)) return null;

  const history = pushUndo(state);
  const next = cloneSpiderSnapshot(state);
  const moved = next.tableau[fromCol].splice(fromIndex);
  next.tableau[toCol].push(...moved);
  if (next.tableau[fromCol].length > 0) {
    const last = next.tableau[fromCol][next.tableau[fromCol].length - 1];
    if (!last.faceUp) last.faceUp = true;
  }
  next.moves += 1;
  next.score = Math.max(0, next.score - 1);
  checkAndClearCompleted(next);

  return {
    ...state,
    ...next,
    won: next.completedSuits.length >= 8,
    history,
  };
}

export function canDealSpiderStock(state: SpiderState): { ok: boolean; reason?: "emptyStock" | "emptyColumn" } {
  if (state.stock.length === 0) return { ok: false, reason: "emptyStock" };
  if (state.tableau.some((col) => col.length === 0)) return { ok: false, reason: "emptyColumn" };
  return { ok: true };
}

export function dealSpiderStock(state: SpiderState): SpiderState | null {
  if (state.won) return null;
  const check = canDealSpiderStock(state);
  if (!check.ok) return null;

  const history = pushUndo(state);
  const next = cloneSpiderSnapshot(state);
  for (let col = 0; col < 10; col++) {
    const card = next.stock.pop();
    if (card) {
      card.faceUp = true;
      next.tableau[col].push(card);
    }
  }
  next.moves += 1;
  checkAndClearCompleted(next);

  return {
    ...state,
    ...next,
    won: next.completedSuits.length >= 8,
    history,
  };
}

export function undoSpider(state: SpiderState): SpiderState {
  if (state.history.length === 0) return state;
  const history = [...state.history];
  const prev = history.pop()!;
  return {
    ...state,
    ...cloneSpiderSnapshot(prev),
    won: false,
    history,
  };
}

export function findSpiderHint(state: SpiderState): SpiderHint | null {
  let fallback: SpiderHint | null = null;
  for (let fromCol = 0; fromCol < 10; fromCol++) {
    const col = state.tableau[fromCol];
    if (col.length === 0) continue;
    // Find highest index of the bottom-most same-suit run
    let runStart = col.length - 1;
    while (
      runStart > 0 &&
      col[runStart - 1].faceUp &&
      col[runStart - 1].suit === col[runStart].suit &&
      col[runStart - 1].rank === col[runStart].rank + 1
    ) {
      runStart--;
    }
    const movingTop = col[runStart];
    for (let toCol = 0; toCol < 10; toCol++) {
      if (toCol === fromCol) continue;
      const dst = state.tableau[toCol];
      if (!canPlaceSpiderRun(movingTop, dst)) continue;
      // Avoid pointless move from empty-above to empty column
      if (dst.length === 0 && runStart === 0) continue;
      // Prefer same-suit connection
      if (dst.length > 0 && dst[dst.length - 1].suit === movingTop.suit) {
        return { fromCol, fromIndex: runStart, toCol };
      }
      if (!fallback && dst.length > 0) {
        fallback = { fromCol, fromIndex: runStart, toCol };
      } else if (!fallback && dst.length === 0) {
        fallback = { fromCol, fromIndex: runStart, toCol };
      }
    }
  }
  return fallback;
}
