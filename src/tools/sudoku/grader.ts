export type GradedDifficulty = "easy" | "medium" | "hard" | "expert";

export type GraderRuleId =
  | "full_house"
  | "naked_single"
  | "hidden_single_box"
  | "hidden_single_line"
  | "pointing_pair"
  | "box_line_reduction"
  | "naked_pair"
  | "hidden_pair"
  | "naked_triple"
  | "x_wing"
  | "xy_wing"
  | "advanced_chain";

export interface SudokuGradeResult {
  difficulty: GradedDifficulty;
  maxRule: GraderRuleId;
  maxTier: 1 | 2 | 3 | 4;
  score: number;
  solvedLogically: boolean;
  ruleCounts: Partial<Record<GraderRuleId, number>>;
}

const ALL_DIGITS_MASK = 0x3fe; // bits 1..9

// Precompute unit index tables (0..80)
const ROW_UNITS: number[][] = Array.from({ length: 9 }, (_, r) =>
  Array.from({ length: 9 }, (_, c) => r * 9 + c),
);
const COL_UNITS: number[][] = Array.from({ length: 9 }, (_, c) =>
  Array.from({ length: 9 }, (_, r) => r * 9 + c),
);
const BOX_UNITS: number[][] = Array.from({ length: 9 }, (_, b) => {
  const br = Math.floor(b / 3) * 3;
  const bc = (b % 3) * 3;
  const cells: number[] = [];
  for (let dr = 0; dr < 3; dr++) {
    for (let dc = 0; dc < 3; dc++) {
      cells.push((br + dr) * 9 + (bc + dc));
    }
  }
  return cells;
});

const ALL_UNITS: number[][] = [...BOX_UNITS, ...ROW_UNITS, ...COL_UNITS];
const LINE_UNITS: number[][] = [...ROW_UNITS, ...COL_UNITS];

const CELL_BOX: Int8Array = new Int8Array(81);
const CELL_PEERS: number[][] = Array.from({ length: 81 }, () => []);
const PEERS_MATRIX: Uint8Array = new Uint8Array(81 * 81);

for (let idx = 0; idx < 81; idx++) {
  const r = Math.floor(idx / 9);
  const c = idx % 9;
  const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
  CELL_BOX[idx] = b;
  const peerSet = new Set<number>();
  for (const p of ROW_UNITS[r]) if (p !== idx) peerSet.add(p);
  for (const p of COL_UNITS[c]) if (p !== idx) peerSet.add(p);
  for (const p of BOX_UNITS[b]) if (p !== idx) peerSet.add(p);
  CELL_PEERS[idx] = Array.from(peerSet);
  for (const p of peerSet) {
    PEERS_MATRIX[idx * 81 + p] = 1;
  }
}

function popcount9(mask: number): number {
  let cnt = 0;
  let m = mask;
  while (m) {
    m &= m - 1;
    cnt++;
  }
  return cnt;
}

function lowestDigit(mask: number): number {
  for (let d = 1; d <= 9; d++) {
    if (mask & (1 << d)) return d;
  }
  return 0;
}

const RULE_META: Record<GraderRuleId, { tier: 1 | 2 | 3 | 4; weight: number }> = {
  full_house: { tier: 1, weight: 1 },
  naked_single: { tier: 1, weight: 2 },
  hidden_single_box: { tier: 1, weight: 3 },
  hidden_single_line: { tier: 2, weight: 5 },
  pointing_pair: { tier: 2, weight: 14 },
  box_line_reduction: { tier: 2, weight: 16 },
  naked_pair: { tier: 3, weight: 25 },
  hidden_pair: { tier: 3, weight: 30 },
  naked_triple: { tier: 3, weight: 40 },
  x_wing: { tier: 4, weight: 55 },
  xy_wing: { tier: 4, weight: 65 },
  advanced_chain: { tier: 4, weight: 100 },
};

/**
 * Fast bitmask-based human-logic grader.
 * Simulates solving the puzzle using rules ordered from easiest to hardest,
 * and classifies the puzzle's true logical difficulty.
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
  let maxTier: number = 1;
  let score = 0;

  function recordRule(rule: GraderRuleId) {
    ruleCounts[rule] = (ruleCounts[rule] ?? 0) + 1;
    const meta = RULE_META[rule];
    score += meta.weight;
    if (meta.weight > RULE_META[maxRule].weight) {
      maxRule = rule;
    }
    if (meta.tier > maxTier) {
      maxTier = meta.tier;
    }
  }

  function place(idx: number, d: number, rule: GraderRuleId) {
    vals[idx] = d;
    cands[idx] = 0;
    remaining--;
    const clearBit = ~(1 << d);
    for (const p of CELL_PEERS[idx]) {
      cands[p] &= clearBit;
    }
    recordRule(rule);
  }

  function stepFullHouse(): boolean {
    for (const unit of ALL_UNITS) {
      let emptyIdx = -1;
      let emptyCount = 0;
      for (const idx of unit) {
        if (vals[idx] === 0) {
          emptyIdx = idx;
          emptyCount++;
          if (emptyCount > 1) break;
        }
      }
      if (emptyCount === 1 && emptyIdx !== -1) {
        const m = cands[emptyIdx];
        if (popcount9(m) === 1) {
          place(emptyIdx, lowestDigit(m), "full_house");
          return true;
        }
      }
    }
    return false;
  }

  function stepNakedSingle(): boolean {
    for (let idx = 0; idx < 81; idx++) {
      if (vals[idx] === 0 && popcount9(cands[idx]) === 1) {
        place(idx, lowestDigit(cands[idx]), "naked_single");
        return true;
      }
    }
    return false;
  }

  function stepHiddenSingle(units: number[][], rule: "hidden_single_box" | "hidden_single_line"): boolean {
    for (const unit of units) {
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << d;
        let spot = -1;
        let count = 0;
        for (const idx of unit) {
          if (vals[idx] === 0 && (cands[idx] & bit)) {
            spot = idx;
            count++;
            if (count > 1) break;
          }
        }
        if (count === 1 && spot !== -1) {
          place(spot, d, rule);
          return true;
        }
      }
    }
    return false;
  }

  function stepPointingPair(): boolean {
    for (let b = 0; b < 9; b++) {
      const box = BOX_UNITS[b];
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << d;
        const spots: number[] = [];
        for (const idx of box) {
          if (vals[idx] === 0 && (cands[idx] & bit)) spots.push(idx);
        }
        if (spots.length < 2 || spots.length > 3) continue;

        const r0 = Math.floor(spots[0] / 9);
        if (spots.every((s) => Math.floor(s / 9) === r0)) {
          let changed = false;
          for (const idx of ROW_UNITS[r0]) {
            if (CELL_BOX[idx] !== b && vals[idx] === 0 && (cands[idx] & bit)) {
              cands[idx] &= ~bit;
              changed = true;
            }
          }
          if (changed) {
            recordRule("pointing_pair");
            return true;
          }
        }

        const c0 = spots[0] % 9;
        if (spots.every((s) => s % 9 === c0)) {
          let changed = false;
          for (const idx of COL_UNITS[c0]) {
            if (CELL_BOX[idx] !== b && vals[idx] === 0 && (cands[idx] & bit)) {
              cands[idx] &= ~bit;
              changed = true;
            }
          }
          if (changed) {
            recordRule("pointing_pair");
            return true;
          }
        }
      }
    }
    return false;
  }

  function stepBoxLineReduction(): boolean {
    for (const line of LINE_UNITS) {
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << d;
        const spots: number[] = [];
        for (const idx of line) {
          if (vals[idx] === 0 && (cands[idx] & bit)) spots.push(idx);
        }
        if (spots.length < 2 || spots.length > 3) continue;
        const b0 = CELL_BOX[spots[0]];
        if (!spots.every((s) => CELL_BOX[s] === b0)) continue;

        let changed = false;
        for (const idx of BOX_UNITS[b0]) {
          if (vals[idx] === 0 && (cands[idx] & bit) && !spots.includes(idx)) {
            cands[idx] &= ~bit;
            changed = true;
          }
        }
        if (changed) {
          recordRule("box_line_reduction");
          return true;
        }
      }
    }
    return false;
  }

  function stepNakedPair(): boolean {
    for (const unit of ALL_UNITS) {
      const bi: number[] = [];
      for (const idx of unit) {
        if (vals[idx] === 0 && popcount9(cands[idx]) === 2) bi.push(idx);
      }
      for (let i = 0; i < bi.length; i++) {
        const m = cands[bi[i]];
        for (let j = i + 1; j < bi.length; j++) {
          if (cands[bi[j]] !== m) continue;
          let changed = false;
          for (const idx of unit) {
            if (idx === bi[i] || idx === bi[j] || vals[idx] !== 0) continue;
            if (cands[idx] & m) {
              cands[idx] &= ~m;
              changed = true;
            }
          }
          if (changed) {
            recordRule("naked_pair");
            return true;
          }
        }
      }
    }
    return false;
  }

  function stepHiddenPair(): boolean {
    for (const unit of ALL_UNITS) {
      const posMask = new Int32Array(10);
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << d;
        let pm = 0;
        let cnt = 0;
        for (let pos = 0; pos < 9; pos++) {
          const idx = unit[pos];
          if (vals[idx] === 0 && (cands[idx] & bit)) {
            pm |= 1 << pos;
            cnt++;
          }
        }
        if (cnt === 2) posMask[d] = pm;
      }
      for (let d1 = 1; d1 <= 9; d1++) {
        if (!posMask[d1]) continue;
        for (let d2 = d1 + 1; d2 <= 9; d2++) {
          if (posMask[d1] !== posMask[d2]) continue;
          const keepMask = (1 << d1) | (1 << d2);
          let changed = false;
          for (let pos = 0; pos < 9; pos++) {
            if (posMask[d1] & (1 << pos)) {
              const idx = unit[pos];
              if (cands[idx] & ~keepMask) {
                cands[idx] &= keepMask;
                changed = true;
              }
            }
          }
          if (changed) {
            recordRule("hidden_pair");
            return true;
          }
        }
      }
    }
    return false;
  }

  function stepNakedTriple(): boolean {
    for (const unit of ALL_UNITS) {
      const elig: number[] = [];
      for (const idx of unit) {
        if (vals[idx] === 0) {
          const pc = popcount9(cands[idx]);
          if (pc >= 2 && pc <= 3) elig.push(idx);
        }
      }
      if (elig.length < 3) continue;
      for (let i = 0; i < elig.length; i++) {
        for (let j = i + 1; j < elig.length; j++) {
          const u2 = cands[elig[i]] | cands[elig[j]];
          if (popcount9(u2) > 3) continue;
          for (let k = j + 1; k < elig.length; k++) {
            const u3 = u2 | cands[elig[k]];
            if (popcount9(u3) !== 3) continue;
            let changed = false;
            for (const idx of unit) {
              if (idx === elig[i] || idx === elig[j] || idx === elig[k] || vals[idx] !== 0) continue;
              if (cands[idx] & u3) {
                cands[idx] &= ~u3;
                changed = true;
              }
            }
            if (changed) {
              recordRule("naked_triple");
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  function stepXWing(): boolean {
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << d;
      // Row-based
      const rMasks: { r: number; mask: number; c1: number; c2: number }[] = [];
      for (let r = 0; r < 9; r++) {
        let mask = 0;
        let c1 = -1;
        let c2 = -1;
        let cnt = 0;
        for (let c = 0; c < 9; c++) {
          const idx = r * 9 + c;
          if (vals[idx] === 0 && (cands[idx] & bit)) {
            mask |= 1 << c;
            if (cnt === 0) c1 = c;
            else c2 = c;
            cnt++;
          }
        }
        if (cnt === 2) rMasks.push({ r, mask, c1, c2 });
      }
      for (let i = 0; i < rMasks.length; i++) {
        for (let j = i + 1; j < rMasks.length; j++) {
          if (rMasks[i].mask !== rMasks[j].mask) continue;
          const { c1, c2 } = rMasks[i];
          let changed = false;
          for (let r = 0; r < 9; r++) {
            if (r === rMasks[i].r || r === rMasks[j].r) continue;
            const i1 = r * 9 + c1;
            const i2 = r * 9 + c2;
            if (vals[i1] === 0 && (cands[i1] & bit)) { cands[i1] &= ~bit; changed = true; }
            if (vals[i2] === 0 && (cands[i2] & bit)) { cands[i2] &= ~bit; changed = true; }
          }
          if (changed) {
            recordRule("x_wing");
            return true;
          }
        }
      }

      // Col-based
      const cMasks: { c: number; mask: number; r1: number; r2: number }[] = [];
      for (let c = 0; c < 9; c++) {
        let mask = 0;
        let r1 = -1;
        let r2 = -1;
        let cnt = 0;
        for (let r = 0; r < 9; r++) {
          const idx = r * 9 + c;
          if (vals[idx] === 0 && (cands[idx] & bit)) {
            mask |= 1 << r;
            if (cnt === 0) r1 = r;
            else r2 = r;
            cnt++;
          }
        }
        if (cnt === 2) cMasks.push({ c, mask, r1, r2 });
      }
      for (let i = 0; i < cMasks.length; i++) {
        for (let j = i + 1; j < cMasks.length; j++) {
          if (cMasks[i].mask !== cMasks[j].mask) continue;
          const { r1, r2 } = cMasks[i];
          let changed = false;
          for (let c = 0; c < 9; c++) {
            if (c === cMasks[i].c || c === cMasks[j].c) continue;
            const i1 = r1 * 9 + c;
            const i2 = r2 * 9 + c;
            if (vals[i1] === 0 && (cands[i1] & bit)) { cands[i1] &= ~bit; changed = true; }
            if (vals[i2] === 0 && (cands[i2] & bit)) { cands[i2] &= ~bit; changed = true; }
          }
          if (changed) {
            recordRule("x_wing");
            return true;
          }
        }
      }
    }
    return false;
  }

  function stepXYWing(): boolean {
    const bi: number[] = [];
    for (let idx = 0; idx < 81; idx++) {
      if (vals[idx] === 0 && popcount9(cands[idx]) === 2) bi.push(idx);
    }
    for (const p of bi) {
      const pm = cands[p];
      const seen = bi.filter((q) => PEERS_MATRIX[p * 81 + q] === 1);
      for (let i = 0; i < seen.length; i++) {
        const a = seen[i];
        const am = cands[a];
        const sharedA = pm & am;
        if (popcount9(sharedA) !== 1) continue;
        const zBit = am ^ sharedA;
        const needB = (pm ^ sharedA) | zBit;
        for (let j = i + 1; j < seen.length; j++) {
          const b = seen[j];
          if (cands[b] !== needB) continue;
          let changed = false;
          for (let idx = 0; idx < 81; idx++) {
            if (idx === p || idx === a || idx === b || vals[idx] !== 0) continue;
            if ((cands[idx] & zBit) && PEERS_MATRIX[idx * 81 + a] === 1 && PEERS_MATRIX[idx * 81 + b] === 1) {
              cands[idx] &= ~zBit;
              changed = true;
            }
          }
          if (changed) {
            recordRule("xy_wing");
            return true;
          }
        }
      }
    }
    return false;
  }

  let solvedLogically = true;
  while (remaining > 0) {
    if (
      stepFullHouse() ||
      stepNakedSingle() ||
      stepHiddenSingle(BOX_UNITS, "hidden_single_box") ||
      stepHiddenSingle(LINE_UNITS, "hidden_single_line") ||
      stepPointingPair() ||
      stepBoxLineReduction() ||
      stepNakedPair() ||
      stepHiddenPair() ||
      stepNakedTriple() ||
      stepXWing() ||
      stepXYWing()
    ) {
      continue;
    }
    // Stuck: requires advanced chains / bifurcation beyond built-in rules
    solvedLogically = false;
    recordRule("advanced_chain");
    break;
  }

  // Classify difficulty based on highest required technique & logical complexity
  let difficulty: GradedDifficulty;
  const lineSingles = ruleCounts.hidden_single_line ?? 0;
  const lockedCount = (ruleCounts.pointing_pair ?? 0) + (ruleCounts.box_line_reduction ?? 0);

  if (!solvedLogically || maxTier === 4) {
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
    maxTier: maxTier as 1 | 2 | 3 | 4,
    score,
    solvedLogically,
    ruleCounts,
  };
}
