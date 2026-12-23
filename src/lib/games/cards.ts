export type Suit = "spades" | "hearts" | "clubs" | "diamonds";
export type CardColor = "red" | "black";

export interface Card {
  id: string;
  suit: Suit;
  rank: number; // 1 (A) .. 13 (K)
  faceUp: boolean;
}

export const SUITS: readonly Suit[] = ["spades", "hearts", "clubs", "diamonds"];

export const SUIT_SYMBOL: Record<Suit, string> = {
  spades: "♠",
  hearts: "♥",
  clubs: "♣",
  diamonds: "♦",
};

export function getSuitColor(suit: Suit): CardColor {
  return suit === "hearts" || suit === "diamonds" ? "red" : "black";
}

export function getRankLabel(rank: number): string {
  if (rank === 1) return "A";
  if (rank === 11) return "J";
  if (rank === 12) return "Q";
  if (rank === 13) return "K";
  return String(rank);
}

export function createStandardDeck(faceUp = false, prefix = ""): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (let rank = 1; rank <= 13; rank++) {
      deck.push({
        id: `${prefix}${suit}-${rank}`,
        suit,
        rank,
        faceUp,
      });
    }
  }
  return deck;
}

export function cloneCard(c: Card): Card {
  return { ...c };
}
