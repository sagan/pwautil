import { createStandardDeck, getSuitColor, type Card } from "../../lib/games/cards";
import { shuffleArray } from "../../lib/games/game-session";

export interface FreeCellSnapshot {
  freeCells: (Card | null)[]; // 4 slots
  foundations: Card[][]; // 4 piles
  cascades: Card[][]; // 8 columns
  moves: number;
}

export interface FreeCellState extends FreeCellSnapshot {
  elapsedSeconds: number;
  won: boolean;
  history: FreeCellSnapshot[];
}

export type FreeCellSource =
  | { zone: "free"; index: number }
  | { zone: "cascade"; pile: number; index: number };

export type FreeCellTarget =
  | { zone: "free"; index: number }
  | { zone: "foundation"; pile: number }
  | { zone: "cascade"; pile: number };

export interface FreeCellHint {
  source: FreeCellSource;
  target: FreeCellTarget;
}

export function cloneFreeCellSnapshot(s: FreeCellSnapshot): FreeCellSnapshot {
  return {
    freeCells: s.freeCells.map((c) => (c ? { ...c } : null)),
    foundations: s.foundations.map((p) => p.map((c) => ({ ...c }))),
    cascades: s.cascades.map((p) => p.map((c) => ({ ...c }))),
    moves: s.moves,
  };
}

export function createNewFreeCell(): FreeCellState {
  const deck = shuffleArray(createStandardDeck(true));
  const cascades: Card[][] = Array.from({ length: 8 }, () => []);
  deck.forEach((card, idx) => {
    cascades[idx % 8].push({ ...card, faceUp: true });
  });
  return {
    freeCells: [null, null, null, null],
    foundations: [[], [], [], []],
    cascades,
    moves: 0,
    elapsedSeconds: 0,
    won: false,
    history: [],
  };
}

export function isValidFreeCellState(raw: unknown): raw is FreeCellState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<FreeCellState>;
  return (
    Array.isArray(s.freeCells) &&
    s.freeCells.length === 4 &&
    Array.isArray(s.foundations) &&
    s.foundations.length === 4 &&
    Array.isArray(s.cascades) &&
    s.cascades.length === 8
  );
}

function pushUndo(state: FreeCellState): FreeCellSnapshot[] {
  const next = [...state.history, cloneFreeCellSnapshot(state)];
  return next.length > 80 ? next.slice(next.length - 80) : next;
}

export function isValidCascadeRun(col: Card[], index: number): boolean {
  if (index < 0 || index >= col.length) return false;
  for (let i = index; i < col.length - 1; i++) {
    if (getSuitColor(col[i].suit) === getSuitColor(col[i + 1].suit)) return false;
    if (col[i].rank !== col[i + 1].rank + 1) return false;
  }
  return true;
}

export function maxMovableCards(state: FreeCellSnapshot, targetIsEmptyCascade: boolean): number {
  const emptyFree = state.freeCells.filter((c) => c === null).length;
  let emptyCascades = state.cascades.filter((c) => c.length === 0).length;
  if (targetIsEmptyCascade && emptyCascades > 0) {
    emptyCascades -= 1;
  }
  return (1 + emptyFree) * Math.pow(2, emptyCascades);
}

export function canPlaceOnFreeFoundation(card: Card, pile: Card[]): boolean {
  if (pile.length === 0) return card.rank === 1;
  const top = pile[pile.length - 1];
  return top.suit === card.suit && card.rank === top.rank + 1;
}

export function canPlaceOnCascade(card: Card, col: Card[]): boolean {
  if (col.length === 0) return true;
  const top = col[col.length - 1];
  return getSuitColor(top.suit) !== getSuitColor(card.suit) && card.rank === top.rank - 1;
}

export function getFreeCellMovingCards(state: FreeCellSnapshot, src: FreeCellSource): Card[] {
  if (src.zone === "free") {
    const c = state.freeCells[src.index];
    return c ? [c] : [];
  }
  const col = state.cascades[src.pile];
  if (!col || !isValidCascadeRun(col, src.index)) return [];
  return col.slice(src.index);
}

export function canMoveFreeCell(
  state: FreeCellSnapshot,
  src: FreeCellSource,
  dst: FreeCellTarget,
): boolean {
  const cards = getFreeCellMovingCards(state, src);
  if (cards.length === 0) return false;

  if (dst.zone === "free") {
    if (cards.length !== 1) return false;
    if (src.zone === "free" && src.index === dst.index) return false;
    return state.freeCells[dst.index] === null;
  }

  if (dst.zone === "foundation") {
    if (cards.length !== 1) return false;
    return canPlaceOnFreeFoundation(cards[0], state.foundations[dst.pile]);
  }

  if (src.zone === "cascade" && src.pile === dst.pile) return false;
  const targetCol = state.cascades[dst.pile];
  const limit = maxMovableCards(state, targetCol.length === 0);
  if (cards.length > limit) return false;
  return canPlaceOnCascade(cards[0], targetCol);
}

function isSafeToAutoFoundation(card: Card, foundations: Card[][]): boolean {
  if (card.rank <= 2) return true;
  const oppColor = getSuitColor(card.suit) === "red" ? "black" : "red";
  let minOpp = 13;
  let oppCount = 0;
  for (const pile of foundations) {
    if (pile.length > 0 && getSuitColor(pile[0].suit) === oppColor) {
      minOpp = Math.min(minOpp, pile[pile.length - 1].rank);
      oppCount++;
    }
  }
  if (oppCount < 2) minOpp = 0;
  return card.rank <= minOpp + 1;
}

function autoMoveSafeCards(snap: FreeCellSnapshot): void {
  let moved = true;
  while (moved) {
    moved = false;
    // Check free cells
    for (let i = 0; i < 4; i++) {
      const c = snap.freeCells[i];
      if (!c) continue;
      for (let f = 0; f < 4; f++) {
        if (canPlaceOnFreeFoundation(c, snap.foundations[f]) && isSafeToAutoFoundation(c, snap.foundations)) {
          snap.freeCells[i] = null;
          snap.foundations[f].push(c);
          moved = true;
          break;
        }
      }
    }
    // Check cascades
    for (let colIdx = 0; colIdx < 8; colIdx++) {
      const col = snap.cascades[colIdx];
      if (col.length === 0) continue;
      const c = col[col.length - 1];
      for (let f = 0; f < 4; f++) {
        if (canPlaceOnFreeFoundation(c, snap.foundations[f]) && isSafeToAutoFoundation(c, snap.foundations)) {
          col.pop();
          snap.foundations[f].push(c);
          moved = true;
          break;
        }
      }
    }
  }
}

export function moveFreeCell(
  state: FreeCellState,
  src: FreeCellSource,
  dst: FreeCellTarget,
): FreeCellState | null {
  if (state.won || !canMoveFreeCell(state, src, dst)) return null;

  const history = pushUndo(state);
  const next = cloneFreeCellSnapshot(state);
  let moved: Card[] = [];

  if (src.zone === "free") {
    moved = [next.freeCells[src.index]!];
    next.freeCells[src.index] = null;
  } else {
    moved = next.cascades[src.pile].splice(src.index);
  }

  if (dst.zone === "free") {
    next.freeCells[dst.index] = moved[0];
  } else if (dst.zone === "foundation") {
    next.foundations[dst.pile].push(moved[0]);
  } else {
    next.cascades[dst.pile].push(...moved);
  }

  next.moves += 1;
  autoMoveSafeCards(next);

  const won = next.foundations.every((p) => p.length === 13);
  return {
    ...state,
    ...next,
    won,
    history,
  };
}

export function doubleClickFreeCell(state: FreeCellState, src: FreeCellSource): FreeCellState | null {
  const cards = getFreeCellMovingCards(state, src);
  if (cards.length !== 1) return null;
  for (let f = 0; f < 4; f++) {
    if (canMoveFreeCell(state, src, { zone: "foundation", pile: f })) {
      return moveFreeCell(state, src, { zone: "foundation", pile: f });
    }
  }
  if (src.zone === "cascade") {
    for (let i = 0; i < 4; i++) {
      if (state.freeCells[i] === null) {
        return moveFreeCell(state, src, { zone: "free", index: i });
      }
    }
  }
  return null;
}

export function undoFreeCell(state: FreeCellState): FreeCellState {
  if (state.history.length === 0) return state;
  const history = [...state.history];
  const prev = history.pop()!;
  return {
    ...state,
    ...cloneFreeCellSnapshot(prev),
    won: false,
    history,
  };
}

export function findFreeCellHint(state: FreeCellState): FreeCellHint | null {
  // 1. Any card -> foundation
  for (let i = 0; i < 4; i++) {
    if (!state.freeCells[i]) continue;
    for (let f = 0; f < 4; f++) {
      if (canMoveFreeCell(state, { zone: "free", index: i }, { zone: "foundation", pile: f })) {
        return { source: { zone: "free", index: i }, target: { zone: "foundation", pile: f } };
      }
    }
  }
  for (let c = 0; c < 8; c++) {
    const col = state.cascades[c];
    if (col.length === 0) continue;
    const src: FreeCellSource = { zone: "cascade", pile: c, index: col.length - 1 };
    for (let f = 0; f < 4; f++) {
      if (canMoveFreeCell(state, src, { zone: "foundation", pile: f })) {
        return { source: src, target: { zone: "foundation", pile: f } };
      }
    }
  }
  // 2. FreeCell -> non-empty cascade
  for (let i = 0; i < 4; i++) {
    if (!state.freeCells[i]) continue;
    for (let c = 0; c < 8; c++) {
      if (state.cascades[c].length > 0 && canMoveFreeCell(state, { zone: "free", index: i }, { zone: "cascade", pile: c })) {
        return { source: { zone: "free", index: i }, target: { zone: "cascade", pile: c } };
      }
    }
  }
  // 3. Cascade run -> non-empty cascade
  for (let c = 0; c < 8; c++) {
    const col = state.cascades[c];
    for (let idx = col.length - 1; idx >= 0; idx--) {
      if (!isValidCascadeRun(col, idx)) break;
      for (let dst = 0; dst < 8; dst++) {
        if (dst === c || state.cascades[dst].length === 0) continue;
        if (canMoveFreeCell(state, { zone: "cascade", pile: c, index: idx }, { zone: "cascade", pile: dst })) {
          return { source: { zone: "cascade", pile: c, index: idx }, target: { zone: "cascade", pile: dst } };
        }
      }
    }
  }
  // 4. Cascade top -> empty free cell
  const emptyFree = state.freeCells.findIndex((c) => c === null);
  if (emptyFree !== -1) {
    for (let c = 0; c < 8; c++) {
      const col = state.cascades[c];
      if (col.length > 1) {
        return {
          source: { zone: "cascade", pile: c, index: col.length - 1 },
          target: { zone: "free", index: emptyFree },
        };
      }
    }
  }
  return null;
}

export function freeCellFoundationCount(state: FreeCellState): number {
  return state.foundations.reduce((sum, p) => sum + p.length, 0);
}
