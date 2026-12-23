import { createStandardDeck, getSuitColor, type Card } from "../../lib/games/cards";
import { shuffleArray } from "../../lib/games/game-session";

export type DrawMode = 1 | 3;

export interface SolitaireSnapshot {
  stock: Card[];
  waste: Card[];
  foundations: Card[][]; // 4 piles
  tableau: Card[][]; // 7 piles
  score: number;
  moves: number;
}

export interface SolitaireState extends SolitaireSnapshot {
  drawMode: DrawMode;
  elapsedSeconds: number;
  won: boolean;
  history: SolitaireSnapshot[];
}

export type SolitaireSource =
  | { zone: "waste" }
  | { zone: "foundation"; pile: number }
  | { zone: "tableau"; pile: number; index: number };

export type SolitaireTarget =
  | { zone: "foundation"; pile: number }
  | { zone: "tableau"; pile: number };

export function cloneSnapshot(s: SolitaireSnapshot): SolitaireSnapshot {
  return {
    stock: s.stock.map((c) => ({ ...c })),
    waste: s.waste.map((c) => ({ ...c })),
    foundations: s.foundations.map((p) => p.map((c) => ({ ...c }))),
    tableau: s.tableau.map((p) => p.map((c) => ({ ...c }))),
    score: s.score,
    moves: s.moves,
  };
}

export function createNewSolitaire(drawMode: DrawMode = 1): SolitaireState {
  const deck = shuffleArray(createStandardDeck(false));
  const tableau: Card[][] = [[], [], [], [], [], [], []];
  let cursor = 0;
  for (let col = 0; col < 7; col++) {
    for (let row = 0; row <= col; row++) {
      const card = { ...deck[cursor++], faceUp: row === col };
      tableau[col].push(card);
    }
  }
  const stock = deck.slice(cursor).map((c) => ({ ...c, faceUp: false }));
  return {
    stock,
    waste: [],
    foundations: [[], [], [], []],
    tableau,
    score: 0,
    moves: 0,
    drawMode,
    elapsedSeconds: 0,
    won: false,
    history: [],
  };
}

export function isValidSolitaireState(raw: unknown): raw is SolitaireState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<SolitaireState>;
  return (
    Array.isArray(s.stock) &&
    Array.isArray(s.waste) &&
    Array.isArray(s.foundations) &&
    s.foundations.length === 4 &&
    Array.isArray(s.tableau) &&
    s.tableau.length === 7
  );
}

function pushUndo(state: SolitaireState): SolitaireSnapshot[] {
  const snap = cloneSnapshot(state);
  const next = [...state.history, snap];
  return next.length > 80 ? next.slice(next.length - 80) : next;
}

export function canPlaceOnFoundation(card: Card, pile: Card[]): boolean {
  if (pile.length === 0) return card.rank === 1;
  const top = pile[pile.length - 1];
  return top.suit === card.suit && card.rank === top.rank + 1;
}

export function canPlaceOnTableau(card: Card, pile: Card[]): boolean {
  if (pile.length === 0) return card.rank === 13;
  const top = pile[pile.length - 1];
  if (!top.faceUp) return false;
  return getSuitColor(top.suit) !== getSuitColor(card.suit) && card.rank === top.rank - 1;
}

export function drawFromStock(state: SolitaireState): SolitaireState {
  if (state.won) return state;
  if (state.stock.length === 0 && state.waste.length === 0) return state;

  const history = pushUndo(state);
  const next = cloneSnapshot(state);

  if (next.stock.length === 0) {
    // Recycle waste back to stock in reverse order (Win7 standard)
    next.stock = next.waste.reverse().map((c) => ({ ...c, faceUp: false }));
    next.waste = [];
    if (state.drawMode === 1) {
      next.score = Math.max(0, next.score - 20);
    }
    next.moves += 1;
  } else {
    const count = Math.min(state.drawMode, next.stock.length);
    for (let i = 0; i < count; i++) {
      const card = next.stock.pop()!;
      card.faceUp = true;
      next.waste.push(card);
    }
    next.moves += 1;
  }

  return {
    ...state,
    ...next,
    history,
  };
}

export function getMovingCards(state: SolitaireState, source: SolitaireSource): Card[] {
  if (source.zone === "waste") {
    return state.waste.length > 0 ? [state.waste[state.waste.length - 1]] : [];
  }
  if (source.zone === "foundation") {
    const pile = state.foundations[source.pile];
    return pile && pile.length > 0 ? [pile[pile.length - 1]] : [];
  }
  const pile = state.tableau[source.pile];
  if (!pile || source.index < 0 || source.index >= pile.length) return [];
  if (!pile[source.index].faceUp) return [];
  return pile.slice(source.index);
}

export function canMove(state: SolitaireState, source: SolitaireSource, target: SolitaireTarget): boolean {
  const cards = getMovingCards(state, source);
  if (cards.length === 0) return false;

  if (target.zone === "foundation") {
    if (cards.length !== 1) return false;
    if (source.zone === "foundation" && source.pile === target.pile) return false;
    return canPlaceOnFoundation(cards[0], state.foundations[target.pile]);
  }

  if (source.zone === "tableau" && source.pile === target.pile) return false;
  return canPlaceOnTableau(cards[0], state.tableau[target.pile]);
}

export function moveCards(
  state: SolitaireState,
  source: SolitaireSource,
  target: SolitaireTarget,
): SolitaireState | null {
  if (state.won || !canMove(state, source, target)) return null;

  const history = pushUndo(state);
  const next = cloneSnapshot(state);
  let moved: Card[] = [];
  let scoreDelta = 0;

  if (source.zone === "waste") {
    moved = [next.waste.pop()!];
    if (target.zone === "tableau") scoreDelta += 5;
    if (target.zone === "foundation") scoreDelta += 10;
  } else if (source.zone === "foundation") {
    moved = [next.foundations[source.pile].pop()!];
    if (target.zone === "tableau") scoreDelta -= 15;
  } else {
    const pile = next.tableau[source.pile];
    moved = pile.splice(source.index);
    if (pile.length > 0 && !pile[pile.length - 1].faceUp) {
      pile[pile.length - 1].faceUp = true;
      scoreDelta += 5;
    }
    if (target.zone === "foundation") scoreDelta += 10;
  }

  if (target.zone === "foundation") {
    next.foundations[target.pile].push(moved[0]);
  } else {
    next.tableau[target.pile].push(...moved);
  }

  next.score = Math.max(0, next.score + scoreDelta);
  next.moves += 1;

  const won = next.foundations.every((p) => p.length === 13);

  return {
    ...state,
    ...next,
    won,
    history,
  };
}

export function tryAutoMoveToFoundation(state: SolitaireState, source: SolitaireSource): SolitaireState | null {
  const cards = getMovingCards(state, source);
  if (cards.length !== 1) return null;
  for (let i = 0; i < 4; i++) {
    if (canPlaceOnFoundation(cards[0], state.foundations[i])) {
      return moveCards(state, source, { zone: "foundation", pile: i });
    }
  }
  return null;
}

export function undoSolitaire(state: SolitaireState): SolitaireState {
  if (state.history.length === 0) return state;
  const history = [...state.history];
  const prev = history.pop()!;
  return {
    ...state,
    ...cloneSnapshot(prev),
    won: false,
    history,
  };
}

export function canAutoComplete(state: SolitaireState): boolean {
  if (state.won) return false;
  if (state.stock.length > 0 || state.waste.length > 0) return false;
  return state.tableau.every((pile) => pile.every((c) => c.faceUp));
}

export function stepAutoComplete(state: SolitaireState): SolitaireState | null {
  for (let col = 0; col < 7; col++) {
    const pile = state.tableau[col];
    if (pile.length === 0) continue;
    const moved = tryAutoMoveToFoundation(state, { zone: "tableau", pile: col, index: pile.length - 1 });
    if (moved) return moved;
  }
  return null;
}

export interface SolitaireHint {
  source: SolitaireSource | { zone: "stock" };
  target?: SolitaireTarget;
}

export function findHint(state: SolitaireState): SolitaireHint | null {
  // 1. Tableau top -> foundation
  for (let col = 0; col < 7; col++) {
    const pile = state.tableau[col];
    if (pile.length === 0) continue;
    const src: SolitaireSource = { zone: "tableau", pile: col, index: pile.length - 1 };
    for (let f = 0; f < 4; f++) {
      if (canMove(state, src, { zone: "foundation", pile: f })) {
        return { source: src, target: { zone: "foundation", pile: f } };
      }
    }
  }
  // 2. Waste -> foundation
  if (state.waste.length > 0) {
    for (let f = 0; f < 4; f++) {
      if (canMove(state, { zone: "waste" }, { zone: "foundation", pile: f })) {
        return { source: { zone: "waste" }, target: { zone: "foundation", pile: f } };
      }
    }
  }
  // 3. Tableau -> tableau (only meaningful moves: reveals face-down card or frees column for King)
  for (let col = 0; col < 7; col++) {
    const pile = state.tableau[col];
    const firstFaceUp = pile.findIndex((c) => c.faceUp);
    if (firstFaceUp === -1) continue;
    const src: SolitaireSource = { zone: "tableau", pile: col, index: firstFaceUp };
    for (let dst = 0; dst < 7; dst++) {
      if (dst === col) continue;
      if (firstFaceUp === 0 && pile[0].rank === 13 && state.tableau[dst].length === 0) continue;
      if (canMove(state, src, { zone: "tableau", pile: dst })) {
        return { source: src, target: { zone: "tableau", pile: dst } };
      }
    }
  }
  // 4. Waste -> tableau
  if (state.waste.length > 0) {
    for (let dst = 0; dst < 7; dst++) {
      if (canMove(state, { zone: "waste" }, { zone: "tableau", pile: dst })) {
        return { source: { zone: "waste" }, target: { zone: "tableau", pile: dst } };
      }
    }
  }
  // 5. Stock draw
  if (state.stock.length > 0 || state.waste.length > 0) {
    return { source: { zone: "stock" } };
  }
  return null;
}

export function foundationCount(state: SolitaireState): number {
  return state.foundations.reduce((sum, p) => sum + p.length, 0);
}
