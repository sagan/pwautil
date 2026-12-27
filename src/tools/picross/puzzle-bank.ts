import rawBank from "./puzzle-bank.json";
import { createEmptyGrid, type PicrossDifficulty, type PicrossState } from "./engine";

export type BankDifficulty = Exclude<PicrossDifficulty, "custom">;

export interface BankPuzzle {
  id: string;
  title: string;
  author?: string;
  source: string;
  difficulty: BankDifficulty;
  rows: number;
  cols: number;
  rowClues: number[][];
  colClues: number[][];
  goal: string;
  lineSolvable: boolean;
}

export const PUZZLE_BANK: readonly BankPuzzle[] = rawBank as BankPuzzle[];

const SOLVED_STORAGE_KEY = "pwautil:picross:solved_bank";

export function decodeGoalGrid(goal: string, rows: number, cols: number): number[][] {
  const sol: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: number[] = new Array(cols);
    const offset = r * cols;
    for (let c = 0; c < cols; c++) {
      row[c] = goal.charCodeAt(offset + c) === 49 ? 1 : 0; // '1' === 49
    }
    sol.push(row);
  }
  return sol;
}

export function createStateFromBankPuzzle(
  puzzle: BankPuzzle,
  autoCrossCompleted = true,
): PicrossState {
  return {
    rows: puzzle.rows,
    cols: puzzle.cols,
    rowClues: puzzle.rowClues.map((c) => [...c]),
    colClues: puzzle.colClues.map((c) => [...c]),
    grid: createEmptyGrid(puzzle.rows, puzzle.cols),
    solution: decodeGoalGrid(puzzle.goal, puzzle.rows, puzzle.cols),
    difficulty: puzzle.difficulty,
    customMode: false,
    won: false,
    elapsedSeconds: 0,
    autoCrossCompleted,
    puzzleId: puzzle.id,
    puzzleTitle: puzzle.title,
    puzzleAuthor: puzzle.author,
    puzzleSource: puzzle.source,
    history: [],
    redoHistory: [],
    checkpoints: [],
  };
}

export function getBankPuzzlesByDifficulty(diff: BankDifficulty): BankPuzzle[] {
  return PUZZLE_BANK.filter((p) => p.difficulty === diff);
}

export function getDefaultBankPuzzle(): BankPuzzle {
  // Start new players on a friendly, recognizable 10×10 picture puzzle (Heart)
  return (
    PUZZLE_BANK.find((p) => p.title.toLowerCase() === "heart" && p.difficulty === "medium") ??
    PUZZLE_BANK.find((p) => p.difficulty === "medium") ??
    PUZZLE_BANK[0]
  );
}

export function loadSolvedBankIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SOLVED_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      return new Set(arr.filter((v): v is string => typeof v === "string"));
    }
  } catch {
    // ignore storage errors
  }
  return new Set();
}

export function markBankPuzzleSolved(id: string): Set<string> {
  const set = loadSolvedBankIds();
  set.add(id);
  try {
    localStorage.setItem(SOLVED_STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // ignore storage errors
  }
  return set;
}
