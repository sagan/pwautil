import {
  ALL_DIGITS_MASK,
  CELL_PEERS,
  findNextStrategyStep,
  HUMAN_RULE_META,
  type HumanRuleId,
} from "./strategies";

export type GradedDifficulty = "easy" | "medium" | "hard" | "expert";
export type GradeOutcomeDifficulty = GradedDifficulty | "beyond_human";

export type GraderRuleId = HumanRuleId | "advanced_chain";

export interface SudokuGradeResult {
  difficulty: GradeOutcomeDifficulty;
  maxRule: GraderRuleId;
  maxTier: 1 | 2 | 3 | 4;
  score: number;
  solvedLogically: boolean;
  ruleCounts: Partial<Record<GraderRuleId, number>>;
}

/**
 * Fast bitmask-based human-logic grader powered by the unified 30-strategy engine.
 * Simulates solving the puzzle using human rules ordered from easiest to hardest,
 * and classifies the puzzle's true logical difficulty.
 *
 * Puzzles that cannot be solved purely by built-in human strategies are marked
 * `solvedLogically: false` and `difficulty: "beyond_human"` so that "expert"
 * puzzles are guaranteed to be 100% solvable without backtracking / forcing chains.
 */
export function gradeSudokuGrid(puzzle: number[][]): SudokuGradeResult {
  const vals = new Int8Array(81);
  const cands = new Int32Array(81);
  let remaining = 0;

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const idx = r * 9 + c;
      const v = puzzle[r][c];
      vals[idx] = v;
      if (v === 0) {
        cands[idx] = ALL_DIGITS_MASK;
        remaining++;
      }
    }
  }

  // Initial peer elimination
  for (let idx = 0; idx < 81; idx++) {
    const v = vals[idx];
    if (v !== 0) {
      const clearBit = ~(1 << v);
      for (const p of CELL_PEERS[idx]) {
        cands[p] &= clearBit;
      }
    }
  }

  const ruleCounts: Partial<Record<GraderRuleId, number>> = {};
  let maxRule: GraderRuleId = "full_house";
  let maxWeight = HUMAN_RULE_META.full_house.weight;
  let maxTier: 1 | 2 | 3 | 4 = 1;
  let score = 0;

  function recordRule(rule: HumanRuleId) {
    ruleCounts[rule] = (ruleCounts[rule] ?? 0) + 1;
    const meta = HUMAN_RULE_META[rule];
    score += meta.weight;
    if (meta.weight > maxWeight) {
      maxWeight = meta.weight;
      maxRule = rule;
    }
    if (meta.tier > maxTier) {
      maxTier = meta.tier;
    }
  }

  let solvedLogically = true;
  while (remaining > 0) {
    const step = findNextStrategyStep(vals, cands, true);
    if (!step) {
      solvedLogically = false;
      ruleCounts.advanced_chain = (ruleCounts.advanced_chain ?? 0) + 1;
      maxRule = "advanced_chain";
      maxTier = 4;
      score += 200;
      break;
    }

    recordRule(step.ruleId);

    if (step.placement) {
      const { idx, digit } = step.placement;
      vals[idx] = digit;
      cands[idx] = 0;
      remaining--;
      const clearBit = ~(1 << digit);
      for (const p of CELL_PEERS[idx]) {
        cands[p] &= clearBit;
      }
    } else if (step.eliminations) {
      for (const e of step.eliminations) {
        for (const d of e.digits) {
          cands[e.idx] &= ~(1 << d);
        }
      }
    }
  }

  let difficulty: GradeOutcomeDifficulty;
  const lineSingles = ruleCounts.hidden_single_line ?? 0;
  const lockedCount = (ruleCounts.pointing_pair ?? 0) + (ruleCounts.box_line_reduction ?? 0);

  if (!solvedLogically) {
    difficulty = "beyond_human";
  } else if (maxTier === 4) {
    difficulty = "expert";
  } else if (maxTier === 3) {
    difficulty = "hard";
  } else if (lockedCount > 0 || lineSingles >= 2) {
    difficulty = "medium";
  } else {
    difficulty = "easy";
  }

  return {
    difficulty,
    maxRule,
    maxTier,
    score,
    solvedLogically,
    ruleCounts,
  };
}
