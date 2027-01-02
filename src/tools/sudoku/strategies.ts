/**
 * Unified human-logic Sudoku strategy engine (bitmask-based).
 * Used by both the puzzle grader (fast simulation) and the AI step-by-step hint engine
 * so that grading and hints are 100% consistent.
 */

export type HumanRuleId =
  | "full_house"
  | "naked_single"
  | "hidden_single_box"
  | "hidden_single_line"
  | "pointing_pair"
  | "box_line_reduction"
  | "naked_pair"
  | "hidden_pair"
  | "naked_triple"
  | "hidden_triple"
  | "naked_quad"
  | "hidden_quad"
  | "x_wing"
  | "skyscraper"
  | "two_string_kite"
  | "empty_rectangle"
  | "finned_x_wing"
  | "swordfish"
  | "jellyfish"
  | "xy_wing"
  | "xyz_wing"
  | "w_wing"
  | "unique_rectangle_1"
  | "unique_rectangle_2"
  | "unique_rectangle_4"
  | "bug_plus_one"
  | "simple_coloring"
  | "x_chain"
  | "xy_chain"
  | "aic";

export type UnitKind = "row" | "col" | "box";

export interface StepPlacement {
  idx: number;
  r: number;
  c: number;
  digit: number;
}

export interface StepElimination {
  idx: number;
  r: number;
  c: number;
  digits: number[];
}

export interface RuleMeta {
  tier: 1 | 2 | 3 | 4;
  weight: number;
  hintDifficulty: "easy" | "medium" | "hard";
}

export const HUMAN_RULE_META: Record<HumanRuleId, RuleMeta> = {
  full_house: { tier: 1, weight: 1, hintDifficulty: "easy" },
  naked_single: { tier: 1, weight: 2, hintDifficulty: "easy" },
  hidden_single_box: { tier: 1, weight: 3, hintDifficulty: "easy" },
  hidden_single_line: { tier: 2, weight: 5, hintDifficulty: "easy" },
  pointing_pair: { tier: 2, weight: 14, hintDifficulty: "medium" },
  box_line_reduction: { tier: 2, weight: 16, hintDifficulty: "medium" },
  naked_pair: { tier: 3, weight: 25, hintDifficulty: "medium" },
  hidden_pair: { tier: 3, weight: 30, hintDifficulty: "medium" },
  naked_triple: { tier: 3, weight: 40, hintDifficulty: "hard" },
  hidden_triple: { tier: 3, weight: 42, hintDifficulty: "hard" },
  naked_quad: { tier: 3, weight: 48, hintDifficulty: "hard" },
  hidden_quad: { tier: 3, weight: 50, hintDifficulty: "hard" },
  x_wing: { tier: 4, weight: 60, hintDifficulty: "hard" },
  skyscraper: { tier: 4, weight: 64, hintDifficulty: "hard" },
  two_string_kite: { tier: 4, weight: 66, hintDifficulty: "hard" },
  empty_rectangle: { tier: 4, weight: 68, hintDifficulty: "hard" },
  finned_x_wing: { tier: 4, weight: 70, hintDifficulty: "hard" },
  swordfish: { tier: 4, weight: 72, hintDifficulty: "hard" },
  jellyfish: { tier: 4, weight: 75, hintDifficulty: "hard" },
  xy_wing: { tier: 4, weight: 76, hintDifficulty: "hard" },
  xyz_wing: { tier: 4, weight: 80, hintDifficulty: "hard" },
  w_wing: { tier: 4, weight: 82, hintDifficulty: "hard" },
  unique_rectangle_1: { tier: 4, weight: 84, hintDifficulty: "hard" },
  unique_rectangle_2: { tier: 4, weight: 86, hintDifficulty: "hard" },
  unique_rectangle_4: { tier: 4, weight: 88, hintDifficulty: "hard" },
  bug_plus_one: { tier: 4, weight: 90, hintDifficulty: "hard" },
  simple_coloring: { tier: 4, weight: 95, hintDifficulty: "hard" },
  x_chain: { tier: 4, weight: 105, hintDifficulty: "hard" },
  xy_chain: { tier: 4, weight: 115, hintDifficulty: "hard" },
  aic: { tier: 4, weight: 130, hintDifficulty: "hard" },
};

export interface StrategyStepMeta {
  cell?: string;
  cells?: string;
  unitKind?: UnitKind;
  unitIndex?: number;
  secondUnitKind?: UnitKind;
  secondUnitIndex?: number;
  digit?: number;
  digits?: string;
  eliminatedText?: string;
  pivot?: string;
  pincer1?: string;
  pincer2?: string;
  pivotDigits?: string;
  pincer1Digits?: string;
  pincer2Digits?: string;
  usedDigits?: string;
  roofCells?: string;
  baseCells?: string;
  finCells?: string;
  chainText?: string;
  colorDetail?: string;
  strongLinkCells?: string;
}

export interface StrategyStep {
  ruleId: HumanRuleId;
  kind: "placement" | "elimination";
  placement?: StepPlacement;
  eliminations?: StepElimination[];
  primaryCells: [number, number][];
  secondaryCells: [number, number][];
  digits: number[];
  meta: StrategyStepMeta;
}

export const ALL_DIGITS_MASK = 0x3fe; // bits 1..9

// Precompute unit index tables (0..80)
export const ROW_UNITS: number[][] = Array.from({ length: 9 }, (_, r) =>
  Array.from({ length: 9 }, (_, c) => r * 9 + c),
);
export const COL_UNITS: number[][] = Array.from({ length: 9 }, (_, c) =>
  Array.from({ length: 9 }, (_, r) => r * 9 + c),
);
export const BOX_UNITS: number[][] = Array.from({ length: 9 }, (_, b) => {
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

interface UnitInfo {
  kind: UnitKind;
  index: number; // 1..9
  cells: number[];
}

const BOX_UNIT_INFOS: UnitInfo[] = BOX_UNITS.map((cells, i) => ({ kind: "box", index: i + 1, cells }));
const ROW_UNIT_INFOS: UnitInfo[] = ROW_UNITS.map((cells, i) => ({ kind: "row", index: i + 1, cells }));
const COL_UNIT_INFOS: UnitInfo[] = COL_UNITS.map((cells, i) => ({ kind: "col", index: i + 1, cells }));
const LINE_UNIT_INFOS: UnitInfo[] = [...ROW_UNIT_INFOS, ...COL_UNIT_INFOS];
const ALL_UNIT_INFOS: UnitInfo[] = [...BOX_UNIT_INFOS, ...ROW_UNIT_INFOS, ...COL_UNIT_INFOS];

export const CELL_BOX = new Int8Array(81);
export const CELL_PEERS: number[][] = Array.from({ length: 81 }, () => []);
export const PEERS_MATRIX = new Uint8Array(81 * 81);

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

export function popcount9(mask: number): number {
  let cnt = 0;
  let m = mask;
  while (m) {
    m &= m - 1;
    cnt++;
  }
  return cnt;
}

export function lowestDigit(mask: number): number {
  for (let d = 1; d <= 9; d++) {
    if (mask & (1 << d)) return d;
  }
  return 0;
}

export function maskToDigits(mask: number): number[] {
  const out: number[] = [];
  for (let d = 1; d <= 9; d++) {
    if (mask & (1 << d)) out.push(d);
  }
  return out;
}

export function idxToRC(idx: number): [number, number] {
  return [Math.floor(idx / 9), idx % 9];
}

export function formatIdx(idx: number): string {
  return `R${Math.floor(idx / 9) + 1}C${(idx % 9) + 1}`;
}

export function formatElims(elims: StepElimination[]): string {
  return elims.map((e) => `${formatIdx(e.idx)}(${e.digits.join(",")})`).join("、");
}

function makeElim(idx: number, mask: number): StepElimination {
  const [r, c] = idxToRC(idx);
  return { idx, r, c, digits: maskToDigits(mask) };
}

function sees(a: number, b: number): boolean {
  return PEERS_MATRIX[a * 81 + b] === 1;
}

// ==================== Rule 1: Full House ====================
function findFullHouse(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  for (const unit of ALL_UNIT_INFOS) {
    let emptyIdx = -1;
    let emptyCount = 0;
    for (const idx of unit.cells) {
      if (vals[idx] === 0) {
        emptyIdx = idx;
        emptyCount++;
        if (emptyCount > 1) break;
      }
    }
    if (emptyCount === 1 && emptyIdx !== -1 && popcount9(cands[emptyIdx]) === 1) {
      const digit = lowestDigit(cands[emptyIdx]);
      const [r, c] = idxToRC(emptyIdx);
      return {
        ruleId: "full_house",
        kind: "placement",
        placement: { idx: emptyIdx, r, c, digit },
        primaryCells: [[r, c]],
        secondaryCells: unit.cells.filter((u) => u !== emptyIdx).map(idxToRC),
        digits: [digit],
        meta: {
          cell: formatIdx(emptyIdx),
          digit,
          unitKind: unit.kind,
          unitIndex: unit.index,
        },
      };
    }
  }
  return null;
}

// ==================== Rule 2: Naked Single ====================
function findNakedSingle(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  for (let idx = 0; idx < 81; idx++) {
    if (vals[idx] === 0 && popcount9(cands[idx]) === 1) {
      const digit = lowestDigit(cands[idx]);
      const [r, c] = idxToRC(idx);
      const used = new Set<number>();
      const secondary: [number, number][] = [];
      for (const p of CELL_PEERS[idx]) {
        if (vals[p] !== 0) {
          used.add(vals[p]);
          secondary.push(idxToRC(p));
        }
      }
      return {
        ruleId: "naked_single",
        kind: "placement",
        placement: { idx, r, c, digit },
        primaryCells: [[r, c]],
        secondaryCells: secondary,
        digits: [digit],
        meta: {
          cell: formatIdx(idx),
          digit,
          usedDigits: Array.from(used).sort((a, b) => a - b).join("、"),
        },
      };
    }
  }
  return null;
}

// ==================== Rule 3 & 4: Hidden Single ====================
function findHiddenSingle(
  vals: Int8Array,
  cands: Int32Array,
  units: UnitInfo[],
  ruleId: "hidden_single_box" | "hidden_single_line",
): StrategyStep | null {
  for (const unit of units) {
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << d;
      let spot = -1;
      let count = 0;
      for (const idx of unit.cells) {
        if (vals[idx] === 0 && (cands[idx] & bit)) {
          spot = idx;
          count++;
          if (count > 1) break;
        }
      }
      if (count === 1 && spot !== -1) {
        const [r, c] = idxToRC(spot);
        return {
          ruleId,
          kind: "placement",
          placement: { idx: spot, r, c, digit: d },
          primaryCells: [[r, c]],
          secondaryCells: unit.cells.filter((u) => u !== spot).map(idxToRC),
          digits: [d],
          meta: {
            cell: formatIdx(spot),
            digit: d,
            unitKind: unit.kind,
            unitIndex: unit.index,
          },
        };
      }
    }
  }
  return null;
}

// ==================== Rule 5: Pointing Pair / Triple ====================
function findPointingPair(vals: Int8Array, cands: Int32Array): StrategyStep | null {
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
        const elims: StepElimination[] = [];
        for (const idx of ROW_UNITS[r0]) {
          if (CELL_BOX[idx] !== b && vals[idx] === 0 && (cands[idx] & bit)) {
            elims.push(makeElim(idx, bit));
          }
        }
        if (elims.length > 0) {
          return {
            ruleId: "pointing_pair",
            kind: "elimination",
            eliminations: elims,
            primaryCells: spots.map(idxToRC),
            secondaryCells: elims.map((e) => [e.r, e.c]),
            digits: [d],
            meta: {
              digit: d,
              unitKind: "box",
              unitIndex: b + 1,
              secondUnitKind: "row",
              secondUnitIndex: r0 + 1,
              cells: spots.map(formatIdx).join("、"),
              eliminatedText: formatElims(elims),
            },
          };
        }
      }

      const c0 = spots[0] % 9;
      if (spots.every((s) => s % 9 === c0)) {
        const elims: StepElimination[] = [];
        for (const idx of COL_UNITS[c0]) {
          if (CELL_BOX[idx] !== b && vals[idx] === 0 && (cands[idx] & bit)) {
            elims.push(makeElim(idx, bit));
          }
        }
        if (elims.length > 0) {
          return {
            ruleId: "pointing_pair",
            kind: "elimination",
            eliminations: elims,
            primaryCells: spots.map(idxToRC),
            secondaryCells: elims.map((e) => [e.r, e.c]),
            digits: [d],
            meta: {
              digit: d,
              unitKind: "box",
              unitIndex: b + 1,
              secondUnitKind: "col",
              secondUnitIndex: c0 + 1,
              cells: spots.map(formatIdx).join("、"),
              eliminatedText: formatElims(elims),
            },
          };
        }
      }
    }
  }
  return null;
}

// ==================== Rule 6: Box-Line Reduction ====================
function findBoxLineReduction(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  for (const line of LINE_UNIT_INFOS) {
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << d;
      const spots: number[] = [];
      for (const idx of line.cells) {
        if (vals[idx] === 0 && (cands[idx] & bit)) spots.push(idx);
      }
      if (spots.length < 2 || spots.length > 3) continue;
      const b0 = CELL_BOX[spots[0]];
      if (!spots.every((s) => CELL_BOX[s] === b0)) continue;

      const elims: StepElimination[] = [];
      for (const idx of BOX_UNITS[b0]) {
        if (vals[idx] === 0 && (cands[idx] & bit) && !spots.includes(idx)) {
          elims.push(makeElim(idx, bit));
        }
      }
      if (elims.length > 0) {
        return {
          ruleId: "box_line_reduction",
          kind: "elimination",
          eliminations: elims,
          primaryCells: spots.map(idxToRC),
          secondaryCells: elims.map((e) => [e.r, e.c]),
          digits: [d],
          meta: {
            digit: d,
            unitKind: line.kind,
            unitIndex: line.index,
            secondUnitKind: "box",
            secondUnitIndex: b0 + 1,
            cells: spots.map(formatIdx).join("、"),
            eliminatedText: formatElims(elims),
          },
        };
      }
    }
  }
  return null;
}

// ==================== Rule 7, 9, 11: Naked Pair / Triple / Quad ====================
function findNakedSubset(
  vals: Int8Array,
  cands: Int32Array,
  size: 2 | 3 | 4,
  ruleId: "naked_pair" | "naked_triple" | "naked_quad",
): StrategyStep | null {
  for (const unit of ALL_UNIT_INFOS) {
    const elig: number[] = [];
    for (const idx of unit.cells) {
      if (vals[idx] === 0) {
        const pc = popcount9(cands[idx]);
        if (pc >= 2 && pc <= size) elig.push(idx);
      }
    }
    if (elig.length < size) continue;

    if (size === 2) {
      for (let i = 0; i < elig.length; i++) {
        const m = cands[elig[i]];
        for (let j = i + 1; j < elig.length; j++) {
          if (cands[elig[j]] !== m) continue;
          const elims: StepElimination[] = [];
          for (const idx of unit.cells) {
            if (idx === elig[i] || idx === elig[j] || vals[idx] !== 0) continue;
            const rem = cands[idx] & m;
            if (rem) elims.push(makeElim(idx, rem));
          }
          if (elims.length > 0) {
            const digits = maskToDigits(m);
            const subset = [elig[i], elig[j]];
            return {
              ruleId,
              kind: "elimination",
              eliminations: elims,
              primaryCells: subset.map(idxToRC),
              secondaryCells: elims.map((e) => [e.r, e.c]),
              digits,
              meta: {
                unitKind: unit.kind,
                unitIndex: unit.index,
                cells: subset.map(formatIdx).join("、"),
                digits: digits.join("、"),
                eliminatedText: formatElims(elims),
              },
            };
          }
        }
      }
    } else if (size === 3) {
      for (let i = 0; i < elig.length; i++) {
        for (let j = i + 1; j < elig.length; j++) {
          const u2 = cands[elig[i]] | cands[elig[j]];
          if (popcount9(u2) > 3) continue;
          for (let k = j + 1; k < elig.length; k++) {
            const u3 = u2 | cands[elig[k]];
            if (popcount9(u3) !== 3) continue;
            const elims: StepElimination[] = [];
            for (const idx of unit.cells) {
              if (idx === elig[i] || idx === elig[j] || idx === elig[k] || vals[idx] !== 0) continue;
              const rem = cands[idx] & u3;
              if (rem) elims.push(makeElim(idx, rem));
            }
            if (elims.length > 0) {
              const digits = maskToDigits(u3);
              const subset = [elig[i], elig[j], elig[k]];
              return {
                ruleId,
                kind: "elimination",
                eliminations: elims,
                primaryCells: subset.map(idxToRC),
                secondaryCells: elims.map((e) => [e.r, e.c]),
                digits,
                meta: {
                  unitKind: unit.kind,
                  unitIndex: unit.index,
                  cells: subset.map(formatIdx).join("、"),
                  digits: digits.join("、"),
                  eliminatedText: formatElims(elims),
                },
              };
            }
          }
        }
      }
    } else {
      for (let i = 0; i < elig.length; i++) {
        for (let j = i + 1; j < elig.length; j++) {
          const u2 = cands[elig[i]] | cands[elig[j]];
          if (popcount9(u2) > 4) continue;
          for (let k = j + 1; k < elig.length; k++) {
            const u3 = u2 | cands[elig[k]];
            if (popcount9(u3) > 4) continue;
            for (let l = k + 1; l < elig.length; l++) {
              const u4 = u3 | cands[elig[l]];
              if (popcount9(u4) !== 4) continue;
              const elims: StepElimination[] = [];
              for (const idx of unit.cells) {
                if (
                  idx === elig[i] ||
                  idx === elig[j] ||
                  idx === elig[k] ||
                  idx === elig[l] ||
                  vals[idx] !== 0
                )
                  continue;
                const rem = cands[idx] & u4;
                if (rem) elims.push(makeElim(idx, rem));
              }
              if (elims.length > 0) {
                const digits = maskToDigits(u4);
                const subset = [elig[i], elig[j], elig[k], elig[l]];
                return {
                  ruleId,
                  kind: "elimination",
                  eliminations: elims,
                  primaryCells: subset.map(idxToRC),
                  secondaryCells: elims.map((e) => [e.r, e.c]),
                  digits,
                  meta: {
                    unitKind: unit.kind,
                    unitIndex: unit.index,
                    cells: subset.map(formatIdx).join("、"),
                    digits: digits.join("、"),
                    eliminatedText: formatElims(elims),
                  },
                };
              }
            }
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rule 8, 10, 12: Hidden Pair / Triple / Quad ====================
function findHiddenSubset(
  vals: Int8Array,
  cands: Int32Array,
  size: 2 | 3 | 4,
  ruleId: "hidden_pair" | "hidden_triple" | "hidden_quad",
): StrategyStep | null {
  for (const unit of ALL_UNIT_INFOS) {
    const posMask = new Int32Array(10);
    const eligDigits: number[] = [];
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << d;
      let pm = 0;
      let cnt = 0;
      for (let pos = 0; pos < 9; pos++) {
        const idx = unit.cells[pos];
        if (vals[idx] === 0 && (cands[idx] & bit)) {
          pm |= 1 << pos;
          cnt++;
        }
      }
      if (cnt >= 2 && cnt <= size) {
        posMask[d] = pm;
        eligDigits.push(d);
      }
    }
    if (eligDigits.length < size) continue;

    const checkCombo = (digits: number[], unionPos: number): StrategyStep | null => {
      if (popcount9(unionPos) !== size) return null;
      let keepMask = 0;
      for (const d of digits) keepMask |= 1 << d;
      const elims: StepElimination[] = [];
      const subsetCells: number[] = [];
      for (let pos = 0; pos < 9; pos++) {
        if (unionPos & (1 << pos)) {
          const idx = unit.cells[pos];
          subsetCells.push(idx);
          const rem = cands[idx] & ~keepMask;
          if (rem) elims.push(makeElim(idx, rem));
        }
      }
      if (elims.length === 0) return null;
      return {
        ruleId,
        kind: "elimination",
        eliminations: elims,
        primaryCells: subsetCells.map(idxToRC),
        secondaryCells: [],
        digits,
        meta: {
          unitKind: unit.kind,
          unitIndex: unit.index,
          cells: subsetCells.map(formatIdx).join("、"),
          digits: digits.join("、"),
          eliminatedText: formatElims(elims),
        },
      };
    };

    if (size === 2) {
      for (let i = 0; i < eligDigits.length; i++) {
        const d1 = eligDigits[i];
        for (let j = i + 1; j < eligDigits.length; j++) {
          const d2 = eligDigits[j];
          if (posMask[d1] !== posMask[d2]) continue;
          const res = checkCombo([d1, d2], posMask[d1]);
          if (res) return res;
        }
      }
    } else if (size === 3) {
      for (let i = 0; i < eligDigits.length; i++) {
        const d1 = eligDigits[i];
        for (let j = i + 1; j < eligDigits.length; j++) {
          const d2 = eligDigits[j];
          const u2 = posMask[d1] | posMask[d2];
          if (popcount9(u2) > 3) continue;
          for (let k = j + 1; k < eligDigits.length; k++) {
            const d3 = eligDigits[k];
            const res = checkCombo([d1, d2, d3], u2 | posMask[d3]);
            if (res) return res;
          }
        }
      }
    } else {
      for (let i = 0; i < eligDigits.length; i++) {
        const d1 = eligDigits[i];
        for (let j = i + 1; j < eligDigits.length; j++) {
          const d2 = eligDigits[j];
          const u2 = posMask[d1] | posMask[d2];
          if (popcount9(u2) > 4) continue;
          for (let k = j + 1; k < eligDigits.length; k++) {
            const d3 = eligDigits[k];
            const u3 = u2 | posMask[d3];
            if (popcount9(u3) > 4) continue;
            for (let l = k + 1; l < eligDigits.length; l++) {
              const d4 = eligDigits[l];
              const res = checkCombo([d1, d2, d3, d4], u3 | posMask[d4]);
              if (res) return res;
            }
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rule 13, 18, 19: Basic Fish (X-Wing / Swordfish / Jellyfish) ====================
function findBasicFish(
  vals: Int8Array,
  cands: Int32Array,
  size: 2 | 3 | 4,
  ruleId: "x_wing" | "swordfish" | "jellyfish",
): StrategyStep | null {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;

    for (const isRow of [true, false]) {
      const lines: { lineIdx: number; mask: number }[] = [];
      for (let l = 0; l < 9; l++) {
        let mask = 0;
        let cnt = 0;
        for (let o = 0; o < 9; o++) {
          const idx = isRow ? l * 9 + o : o * 9 + l;
          if (vals[idx] === 0 && (cands[idx] & bit)) {
            mask |= 1 << o;
            cnt++;
          }
        }
        if (cnt >= 2 && cnt <= size) lines.push({ lineIdx: l, mask });
      }
      if (lines.length < size) continue;

      const checkFish = (picked: { lineIdx: number; mask: number }[], coverMask: number): StrategyStep | null => {
        if (popcount9(coverMask) !== size) return null;
        const baseSet = new Set(picked.map((p) => p.lineIdx));
        const elims: StepElimination[] = [];
        for (let o = 0; o < 9; o++) {
          if (!(coverMask & (1 << o))) continue;
          for (let l = 0; l < 9; l++) {
            if (baseSet.has(l)) continue;
            const idx = isRow ? l * 9 + o : o * 9 + l;
            if (vals[idx] === 0 && (cands[idx] & bit)) {
              elims.push(makeElim(idx, bit));
            }
          }
        }
        if (elims.length === 0) return null;

        const corners: number[] = [];
        for (const p of picked) {
          for (let o = 0; o < 9; o++) {
            if (p.mask & (1 << o)) {
              corners.push(isRow ? p.lineIdx * 9 + o : o * 9 + p.lineIdx);
            }
          }
        }
        const kind: UnitKind = isRow ? "row" : "col";
        const coverKind: UnitKind = isRow ? "col" : "row";
        const baseLabels = picked.map((p) => p.lineIdx + 1).join("、");
        const coverLabels: number[] = [];
        for (let o = 0; o < 9; o++) if (coverMask & (1 << o)) coverLabels.push(o + 1);

        return {
          ruleId,
          kind: "elimination",
          eliminations: elims,
          primaryCells: corners.map(idxToRC),
          secondaryCells: elims.map((e) => [e.r, e.c]),
          digits: [d],
          meta: {
            digit: d,
            unitKind: kind,
            unitIndex: picked[0].lineIdx + 1,
            secondUnitKind: size === 2 ? kind : coverKind,
            secondUnitIndex: size === 2 ? picked[1].lineIdx + 1 : coverLabels[0],
            cells: corners.map(formatIdx).join("、"),
            baseCells: baseLabels,
            roofCells: coverLabels.join("、"),
            eliminatedText: formatElims(elims),
          },
        };
      };

      if (size === 2) {
        for (let i = 0; i < lines.length; i++) {
          for (let j = i + 1; j < lines.length; j++) {
            if (lines[i].mask !== lines[j].mask) continue;
            const res = checkFish([lines[i], lines[j]], lines[i].mask);
            if (res) return res;
          }
        }
      } else if (size === 3) {
        for (let i = 0; i < lines.length; i++) {
          for (let j = i + 1; j < lines.length; j++) {
            const u2 = lines[i].mask | lines[j].mask;
            if (popcount9(u2) > 3) continue;
            for (let k = j + 1; k < lines.length; k++) {
              const res = checkFish([lines[i], lines[j], lines[k]], u2 | lines[k].mask);
              if (res) return res;
            }
          }
        }
      } else {
        for (let i = 0; i < lines.length; i++) {
          for (let j = i + 1; j < lines.length; j++) {
            const u2 = lines[i].mask | lines[j].mask;
            if (popcount9(u2) > 4) continue;
            for (let k = j + 1; k < lines.length; k++) {
              const u3 = u2 | lines[k].mask;
              if (popcount9(u3) > 4) continue;
              for (let l = k + 1; l < lines.length; l++) {
                const res = checkFish([lines[i], lines[j], lines[k], lines[l]], u3 | lines[l].mask);
                if (res) return res;
              }
            }
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rule 14: Skyscraper (摩天轮) ====================
function findSkyscraper(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;
    for (const isRow of [true, false]) {
      const pairs: { line: number; a: number; b: number }[] = [];
      for (let l = 0; l < 9; l++) {
        const pos: number[] = [];
        for (let o = 0; o < 9; o++) {
          const idx = isRow ? l * 9 + o : o * 9 + l;
          if (vals[idx] === 0 && (cands[idx] & bit)) pos.push(o);
        }
        if (pos.length === 2) pairs.push({ line: l, a: pos[0], b: pos[1] });
      }

      for (let i = 0; i < pairs.length; i++) {
        for (let j = i + 1; j < pairs.length; j++) {
          const p1 = pairs[i];
          const p2 = pairs[j];
          let baseO = -1;
          let roof1O = -1;
          let roof2O = -1;
          if (p1.a === p2.a && p1.b !== p2.b) {
            baseO = p1.a;
            roof1O = p1.b;
            roof2O = p2.b;
          } else if (p1.b === p2.b && p1.a !== p2.a) {
            baseO = p1.b;
            roof1O = p1.a;
            roof2O = p2.a;
          } else if (p1.a === p2.b && p1.b !== p2.a) {
            baseO = p1.a;
            roof1O = p1.b;
            roof2O = p2.a;
          } else if (p1.b === p2.a && p1.a !== p2.b) {
            baseO = p1.b;
            roof1O = p1.a;
            roof2O = p2.b;
          }
          if (baseO === -1) continue;

          const base1 = isRow ? p1.line * 9 + baseO : baseO * 9 + p1.line;
          const base2 = isRow ? p2.line * 9 + baseO : baseO * 9 + p2.line;
          const roof1 = isRow ? p1.line * 9 + roof1O : roof1O * 9 + p1.line;
          const roof2 = isRow ? p2.line * 9 + roof2O : roof2O * 9 + p2.line;

          const elims: StepElimination[] = [];
          for (let idx = 0; idx < 81; idx++) {
            if (idx === base1 || idx === base2 || idx === roof1 || idx === roof2) continue;
            if (vals[idx] === 0 && (cands[idx] & bit) && sees(idx, roof1) && sees(idx, roof2)) {
              elims.push(makeElim(idx, bit));
            }
          }
          if (elims.length > 0) {
            const kind: UnitKind = isRow ? "row" : "col";
            return {
              ruleId: "skyscraper",
              kind: "elimination",
              eliminations: elims,
              primaryCells: [base1, base2, roof1, roof2].map(idxToRC),
              secondaryCells: elims.map((e) => [e.r, e.c]),
              digits: [d],
              meta: {
                digit: d,
                unitKind: kind,
                unitIndex: p1.line + 1,
                secondUnitKind: kind,
                secondUnitIndex: p2.line + 1,
                baseCells: `${formatIdx(base1)}、${formatIdx(base2)}`,
                roofCells: `${formatIdx(roof1)}、${formatIdx(roof2)}`,
                cells: [base1, base2, roof1, roof2].map(formatIdx).join("、"),
                eliminatedText: formatElims(elims),
              },
            };
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rule 15: 2-String Kite (双线风筝) ====================
function findTwoStringKite(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;
    const rowPairs: { r: number; c1: number; c2: number }[] = [];
    const colPairs: { c: number; r1: number; r2: number }[] = [];

    for (let r = 0; r < 9; r++) {
      const cols: number[] = [];
      for (let c = 0; c < 9; c++) {
        const idx = r * 9 + c;
        if (vals[idx] === 0 && (cands[idx] & bit)) cols.push(c);
      }
      if (cols.length === 2) rowPairs.push({ r, c1: cols[0], c2: cols[1] });
    }
    for (let c = 0; c < 9; c++) {
      const rows: number[] = [];
      for (let r = 0; r < 9; r++) {
        const idx = r * 9 + c;
        if (vals[idx] === 0 && (cands[idx] & bit)) rows.push(r);
      }
      if (rows.length === 2) colPairs.push({ c, r1: rows[0], r2: rows[1] });
    }

    for (const rp of rowPairs) {
      const rCells = [rp.r * 9 + rp.c1, rp.r * 9 + rp.c2];
      for (const cp of colPairs) {
        const cCells = [cp.r1 * 9 + cp.c, cp.r2 * 9 + cp.c];
        for (let ri = 0; ri < 2; ri++) {
          const rInBox = rCells[ri];
          const rEnd = rCells[1 - ri];
          for (let ci = 0; ci < 2; ci++) {
            const cInBox = cCells[ci];
            const cEnd = cCells[1 - ci];
            if (rInBox === cInBox) continue;
            if (CELL_BOX[rInBox] !== CELL_BOX[cInBox]) continue;
            if (rEnd === cEnd) continue;

            const elims: StepElimination[] = [];
            for (let idx = 0; idx < 81; idx++) {
              if (idx === rInBox || idx === cInBox || idx === rEnd || idx === cEnd) continue;
              if (vals[idx] === 0 && (cands[idx] & bit) && sees(idx, rEnd) && sees(idx, cEnd)) {
                elims.push(makeElim(idx, bit));
              }
            }
            if (elims.length > 0) {
              return {
                ruleId: "two_string_kite",
                kind: "elimination",
                eliminations: elims,
                primaryCells: [rEnd, rInBox, cInBox, cEnd].map(idxToRC),
                secondaryCells: elims.map((e) => [e.r, e.c]),
                digits: [d],
                meta: {
                  digit: d,
                  unitKind: "row",
                  unitIndex: rp.r + 1,
                  secondUnitKind: "col",
                  secondUnitIndex: cp.c + 1,
                  baseCells: `${formatIdx(rInBox)}、${formatIdx(cInBox)}`,
                  roofCells: `${formatIdx(rEnd)}、${formatIdx(cEnd)}`,
                  cells: [rEnd, rInBox, cInBox, cEnd].map(formatIdx).join("、"),
                  eliminatedText: formatElims(elims),
                },
              };
            }
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rule 16: Empty Rectangle (空矩形) ====================
function findEmptyRectangle(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;

    // Precompute row & col conjugate pairs for digit d
    const rowConj: { r: number; c1: number; c2: number }[] = [];
    const colConj: { c: number; r1: number; r2: number }[] = [];
    for (let r = 0; r < 9; r++) {
      const cols: number[] = [];
      for (let c = 0; c < 9; c++) {
        if (vals[r * 9 + c] === 0 && (cands[r * 9 + c] & bit)) cols.push(c);
      }
      if (cols.length === 2) rowConj.push({ r, c1: cols[0], c2: cols[1] });
    }
    for (let c = 0; c < 9; c++) {
      const rows: number[] = [];
      for (let r = 0; r < 9; r++) {
        if (vals[r * 9 + c] === 0 && (cands[r * 9 + c] & bit)) rows.push(r);
      }
      if (rows.length === 2) colConj.push({ c, r1: rows[0], r2: rows[1] });
    }

    for (let b = 0; b < 9; b++) {
      const br = Math.floor(b / 3) * 3;
      const bc = (b % 3) * 3;
      const boxSpots: number[] = [];
      for (const idx of BOX_UNITS[b]) {
        if (vals[idx] === 0 && (cands[idx] & bit)) boxSpots.push(idx);
      }
      if (boxSpots.length < 2) continue;

      for (let erR = br; erR < br + 3; erR++) {
        for (let erC = bc; erC < bc + 3; erC++) {
          let hasRowOnly = false;
          let hasColOnly = false;
          let allCovered = true;
          for (const idx of boxSpots) {
            const r = Math.floor(idx / 9);
            const c = idx % 9;
            if (r !== erR && c !== erC) {
              allCovered = false;
              break;
            }
            if (r === erR && c !== erC) hasRowOnly = true;
            if (c === erC && r !== erR) hasColOnly = true;
          }
          if (!allCovered || !hasRowOnly || !hasColOnly) continue;

          // Match with column conjugate pair on erR
          for (const cp of colConj) {
            if (cp.c >= bc && cp.c < bc + 3) continue;
            let otherR = -1;
            if (cp.r1 === erR && (cp.r2 < br || cp.r2 >= br + 3)) otherR = cp.r2;
            else if (cp.r2 === erR && (cp.r1 < br || cp.r1 >= br + 3)) otherR = cp.r1;
            if (otherR === -1) continue;

            const target = otherR * 9 + erC;
            if (vals[target] === 0 && (cands[target] & bit)) {
              const elims = [makeElim(target, bit)];
              const conjA = erR * 9 + cp.c;
              const conjB = otherR * 9 + cp.c;
              return {
                ruleId: "empty_rectangle",
                kind: "elimination",
                eliminations: elims,
                primaryCells: [...boxSpots, conjA, conjB].map(idxToRC),
                secondaryCells: [[otherR, erC]],
                digits: [d],
                meta: {
                  digit: d,
                  unitKind: "box",
                  unitIndex: b + 1,
                  secondUnitKind: "col",
                  secondUnitIndex: cp.c + 1,
                  strongLinkCells: `${formatIdx(conjA)}、${formatIdx(conjB)}`,
                  eliminatedText: formatElims(elims),
                },
              };
            }
          }

          // Match with row conjugate pair on erC
          for (const rp of rowConj) {
            if (rp.r >= br && rp.r < br + 3) continue;
            let otherC = -1;
            if (rp.c1 === erC && (rp.c2 < bc || rp.c2 >= bc + 3)) otherC = rp.c2;
            else if (rp.c2 === erC && (rp.c1 < bc || rp.c1 >= bc + 3)) otherC = rp.c1;
            if (otherC === -1) continue;

            const target = erR * 9 + otherC;
            if (vals[target] === 0 && (cands[target] & bit)) {
              const elims = [makeElim(target, bit)];
              const conjA = rp.r * 9 + erC;
              const conjB = rp.r * 9 + otherC;
              return {
                ruleId: "empty_rectangle",
                kind: "elimination",
                eliminations: elims,
                primaryCells: [...boxSpots, conjA, conjB].map(idxToRC),
                secondaryCells: [[erR, otherC]],
                digits: [d],
                meta: {
                  digit: d,
                  unitKind: "box",
                  unitIndex: b + 1,
                  secondUnitKind: "row",
                  secondUnitIndex: rp.r + 1,
                  strongLinkCells: `${formatIdx(conjA)}、${formatIdx(conjB)}`,
                  eliminatedText: formatElims(elims),
                },
              };
            }
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rule 17: Finned / Sashimi X-Wing ====================
function findFinnedXWing(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;
    for (const isRow of [true, false]) {
      const linePos: number[][] = [];
      for (let l = 0; l < 9; l++) {
        const pos: number[] = [];
        for (let o = 0; o < 9; o++) {
          const idx = isRow ? l * 9 + o : o * 9 + l;
          if (vals[idx] === 0 && (cands[idx] & bit)) pos.push(o);
        }
        linePos.push(pos);
      }

      for (let base = 0; base < 9; base++) {
        if (linePos[base].length !== 2) continue;
        const [o1, o2] = linePos[base];
        for (let finLine = 0; finLine < 9; finLine++) {
          if (finLine === base) continue;
          const fPos = linePos[finLine];
          if (fPos.length < 2 || fPos.length > 4) continue;

          // Fins are positions in fPos not in {o1, o2}
          const fins = fPos.filter((o) => o !== o1 && o !== o2);
          if (fins.length < 1 || fins.length > 2) continue;

          // Try finned corner = (finLine, o1) or (finLine, o2)
          for (const cornerO of [o1, o2]) {
            const otherO = cornerO === o1 ? o2 : o1;
            // Must have candidate at otherO on finLine (so if fins are false, X-Wing holds)
            if (!fPos.includes(otherO)) continue;
            const cornerIdx = isRow ? finLine * 9 + cornerO : cornerO * 9 + finLine;
            const finBox = CELL_BOX[cornerIdx];
            const finIdxs = fins.map((fo) => (isRow ? finLine * 9 + fo : fo * 9 + finLine));
            if (!finIdxs.every((fi) => CELL_BOX[fi] === finBox)) continue;

            // Eliminations: cells on cover line `cornerO` inside `finBox`, excluding `base` and `finLine`
            const elims: StepElimination[] = [];
            for (const idx of BOX_UNITS[finBox]) {
              const l = isRow ? Math.floor(idx / 9) : idx % 9;
              const o = isRow ? idx % 9 : Math.floor(idx / 9);
              if (o !== cornerO || l === base || l === finLine) continue;
              if (vals[idx] === 0 && (cands[idx] & bit)) {
                elims.push(makeElim(idx, bit));
              }
            }
            if (elims.length > 0) {
              const baseCells = [
                isRow ? base * 9 + o1 : o1 * 9 + base,
                isRow ? base * 9 + o2 : o2 * 9 + base,
                isRow ? finLine * 9 + otherO : otherO * 9 + finLine,
              ];
              if (fPos.includes(cornerO)) baseCells.push(cornerIdx);
              const kind: UnitKind = isRow ? "row" : "col";
              return {
                ruleId: "finned_x_wing",
                kind: "elimination",
                eliminations: elims,
                primaryCells: [...baseCells, ...finIdxs].map(idxToRC),
                secondaryCells: elims.map((e) => [e.r, e.c]),
                digits: [d],
                meta: {
                  digit: d,
                  unitKind: kind,
                  unitIndex: base + 1,
                  secondUnitKind: kind,
                  secondUnitIndex: finLine + 1,
                  finCells: finIdxs.map(formatIdx).join("、"),
                  cells: baseCells.map(formatIdx).join("、"),
                  eliminatedText: formatElims(elims),
                },
              };
            }
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rule 20: XY-Wing ====================
function findXYWing(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  const bi: number[] = [];
  for (let idx = 0; idx < 81; idx++) {
    if (vals[idx] === 0 && popcount9(cands[idx]) === 2) bi.push(idx);
  }
  for (const p of bi) {
    const pm = cands[p];
    const seen = bi.filter((q) => sees(p, q));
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
        const elims: StepElimination[] = [];
        for (let idx = 0; idx < 81; idx++) {
          if (idx === p || idx === a || idx === b || vals[idx] !== 0) continue;
          if ((cands[idx] & zBit) && sees(idx, a) && sees(idx, b)) {
            elims.push(makeElim(idx, zBit));
          }
        }
        if (elims.length > 0) {
          const z = lowestDigit(zBit);
          const pDigs = maskToDigits(pm);
          const aDigs = maskToDigits(am);
          const bDigs = maskToDigits(needB);
          return {
            ruleId: "xy_wing",
            kind: "elimination",
            eliminations: elims,
            primaryCells: [p, a, b].map(idxToRC),
            secondaryCells: elims.map((e) => [e.r, e.c]),
            digits: [...pDigs, z],
            meta: {
              digit: z,
              pivot: formatIdx(p),
              pincer1: formatIdx(a),
              pincer2: formatIdx(b),
              pivotDigits: pDigs.join("/"),
              pincer1Digits: aDigs.join("/"),
              pincer2Digits: bDigs.join("/"),
              eliminatedText: formatElims(elims),
            },
          };
        }
      }
    }
  }
  return null;
}

// ==================== Rule 21: XYZ-Wing ====================
function findXYZWing(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  const bi: number[] = [];
  const tri: number[] = [];
  for (let idx = 0; idx < 81; idx++) {
    if (vals[idx] !== 0) continue;
    const pc = popcount9(cands[idx]);
    if (pc === 2) bi.push(idx);
    else if (pc === 3) tri.push(idx);
  }
  for (const p of tri) {
    const pm = cands[p];
    const seenBi = bi.filter((q) => sees(p, q) && (cands[q] & ~pm) === 0);
    for (let i = 0; i < seenBi.length; i++) {
      const a = seenBi[i];
      const am = cands[a];
      for (let j = i + 1; j < seenBi.length; j++) {
        const b = seenBi[j];
        const bm = cands[b];
        if ((am | bm) !== pm) continue;
        const zBit = am & bm;
        if (popcount9(zBit) !== 1) continue;
        const elims: StepElimination[] = [];
        for (let idx = 0; idx < 81; idx++) {
          if (idx === p || idx === a || idx === b || vals[idx] !== 0) continue;
          if ((cands[idx] & zBit) && sees(idx, p) && sees(idx, a) && sees(idx, b)) {
            elims.push(makeElim(idx, zBit));
          }
        }
        if (elims.length > 0) {
          const z = lowestDigit(zBit);
          const pDigs = maskToDigits(pm);
          return {
            ruleId: "xyz_wing",
            kind: "elimination",
            eliminations: elims,
            primaryCells: [p, a, b].map(idxToRC),
            secondaryCells: elims.map((e) => [e.r, e.c]),
            digits: pDigs,
            meta: {
              digit: z,
              pivot: formatIdx(p),
              pincer1: formatIdx(a),
              pincer2: formatIdx(b),
              pivotDigits: pDigs.join("/"),
              pincer1Digits: maskToDigits(am).join("/"),
              pincer2Digits: maskToDigits(bm).join("/"),
              eliminatedText: formatElims(elims),
            },
          };
        }
      }
    }
  }
  return null;
}

// ==================== Rule 22: W-Wing ====================
function findWWing(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  const bi: number[] = [];
  for (let idx = 0; idx < 81; idx++) {
    if (vals[idx] === 0 && popcount9(cands[idx]) === 2) bi.push(idx);
  }
  if (bi.length < 2) return null;

  // Precompute all strong links per digit
  const strongLinks: [number, number][][] = Array.from({ length: 10 }, () => []);
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;
    const seenPair = new Set<number>();
    for (const unit of ALL_UNIT_INFOS) {
      let a = -1;
      let b = -1;
      let cnt = 0;
      for (const idx of unit.cells) {
        if (vals[idx] === 0 && (cands[idx] & bit)) {
          if (cnt === 0) a = idx;
          else b = idx;
          cnt++;
          if (cnt > 2) break;
        }
      }
      if (cnt === 2) {
        const key = a < b ? a * 81 + b : b * 81 + a;
        if (!seenPair.has(key)) {
          seenPair.add(key);
          strongLinks[d].push([a, b]);
        }
      }
    }
  }

  for (let i = 0; i < bi.length; i++) {
    const a = bi[i];
    const m = cands[a];
    for (let j = i + 1; j < bi.length; j++) {
      const b = bi[j];
      if (cands[b] !== m || sees(a, b)) continue;
      const [d1, d2] = maskToDigits(m);

      for (const [linkDigit, elimDigit] of [
        [d1, d2],
        [d2, d1],
      ]) {
        const elimBit = 1 << elimDigit;
        // Pre-check if any common peer has elimDigit
        const elims: StepElimination[] = [];
        for (let idx = 0; idx < 81; idx++) {
          if (idx === a || idx === b || vals[idx] !== 0) continue;
          if ((cands[idx] & elimBit) && sees(idx, a) && sees(idx, b)) {
            elims.push(makeElim(idx, elimBit));
          }
        }
        if (elims.length === 0) continue;

        for (const [l1, l2] of strongLinks[linkDigit]) {
          if (l1 === a || l1 === b || l2 === a || l2 === b) continue;
          if ((sees(a, l1) && sees(b, l2)) || (sees(a, l2) && sees(b, l1))) {
            return {
              ruleId: "w_wing",
              kind: "elimination",
              eliminations: elims,
              primaryCells: [a, b, l1, l2].map(idxToRC),
              secondaryCells: elims.map((e) => [e.r, e.c]),
              digits: [d1, d2],
              meta: {
                digit: elimDigit,
                digits: `${d1}/${d2}`,
                pincer1: formatIdx(a),
                pincer2: formatIdx(b),
                strongLinkCells: `${formatIdx(l1)}==${formatIdx(l2)}(${linkDigit})`,
                eliminatedText: formatElims(elims),
              },
            };
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rules 23-25: Unique Rectangles (Type 1, Type 2, Type 4) ====================
function findUniqueRectangle(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  // Collect all bivalue cells first to seed rectangles quickly
  const bi: number[] = [];
  for (let idx = 0; idx < 81; idx++) {
    if (vals[idx] === 0 && popcount9(cands[idx]) === 2) bi.push(idx);
  }
  if (bi.length < 2) return null;

  let ur2Candidate: StrategyStep | null = null;
  let ur4Candidate: StrategyStep | null = null;

  for (let r1 = 0; r1 < 9; r1++) {
    for (let r2 = r1 + 1; r2 < 9; r2++) {
      for (let c1 = 0; c1 < 9; c1++) {
        const i11 = r1 * 9 + c1;
        const i21 = r2 * 9 + c1;
        if (vals[i11] !== 0 || vals[i21] !== 0) continue;
        const commonCol1 = cands[i11] & cands[i21];
        if (popcount9(commonCol1) < 2) continue;

        for (let c2 = c1 + 1; c2 < 9; c2++) {
          const i12 = r1 * 9 + c2;
          const i22 = r2 * 9 + c2;
          if (vals[i12] !== 0 || vals[i22] !== 0) continue;

          // Must span EXACTLY 2 boxes
          const boxes = new Set([CELL_BOX[i11], CELL_BOX[i12], CELL_BOX[i21], CELL_BOX[i22]]);
          if (boxes.size !== 2) continue;

          const commonAll = commonCol1 & cands[i12] & cands[i22];
          if (popcount9(commonAll) < 2) continue;

          const corners = [i11, i12, i21, i22];
          // Find a bivalue pair mask present among the corners
          const pairMasks = new Set<number>();
          for (const idx of corners) {
            if (popcount9(cands[idx]) === 2 && (cands[idx] & commonAll) === cands[idx]) {
              pairMasks.add(cands[idx]);
            }
          }

          for (const pm of pairMasks) {
            const floor = corners.filter((idx) => cands[idx] === pm);
            const roof = corners.filter((idx) => cands[idx] !== pm);
            const [da, db] = maskToDigits(pm);

            // Type 1: 3 floor + 1 roof
            if (floor.length === 3 && roof.length === 1) {
              const target = roof[0];
              const elims = [makeElim(target, pm)];
              return {
                ruleId: "unique_rectangle_1",
                kind: "elimination",
                eliminations: elims,
                primaryCells: corners.map(idxToRC),
                secondaryCells: [idxToRC(target)],
                digits: [da, db],
                meta: {
                  digits: `${da}、${db}`,
                  cells: corners.map(formatIdx).join("、"),
                  cell: formatIdx(target),
                  eliminatedText: formatElims(elims),
                },
              };
            }

            // Type 2 & Type 4: 2 floor + 2 adjacent roof
            if (floor.length === 2 && roof.length === 2) {
              const [u, v] = roof;
              if (!sees(u, v)) continue; // must share a row/col/box (adjacent corners)

              // Type 2: both roof cells have pm + exact same single extra digit x
              if (!ur2Candidate) {
                const extraU = cands[u] & ~pm;
                const extraV = cands[v] & ~pm;
                if (extraU === extraV && popcount9(extraU) === 1) {
                  const x = lowestDigit(extraU);
                  const elims: StepElimination[] = [];
                  for (let idx = 0; idx < 81; idx++) {
                    if (idx === u || idx === v || vals[idx] !== 0) continue;
                    if ((cands[idx] & extraU) && sees(idx, u) && sees(idx, v)) {
                      elims.push(makeElim(idx, extraU));
                    }
                  }
                  if (elims.length > 0) {
                    ur2Candidate = {
                      ruleId: "unique_rectangle_2",
                      kind: "elimination",
                      eliminations: elims,
                      primaryCells: corners.map(idxToRC),
                      secondaryCells: elims.map((e) => [e.r, e.c]),
                      digits: [da, db, x],
                      meta: {
                        digit: x,
                        digits: `${da}、${db}`,
                        cells: corners.map(formatIdx).join("、"),
                        roofCells: `${formatIdx(u)}、${formatIdx(v)}`,
                        eliminatedText: formatElims(elims),
                      },
                    };
                  }
                }
              }

              // Type 4: strong link on da (or db) between u and v in a shared house -> eliminate the other from u and v
              if (!ur4Candidate) {
                const sharedHouses: UnitInfo[] = [];
                if (Math.floor(u / 9) === Math.floor(v / 9)) sharedHouses.push(ROW_UNIT_INFOS[Math.floor(u / 9)]);
                if (u % 9 === v % 9) sharedHouses.push(COL_UNIT_INFOS[u % 9]);
                if (CELL_BOX[u] === CELL_BOX[v]) sharedHouses.push(BOX_UNIT_INFOS[CELL_BOX[u]]);

                for (const house of sharedHouses) {
                  for (const [lockedD, elimD] of [
                    [da, db],
                    [db, da],
                  ]) {
                    const lockedBit = 1 << lockedD;
                    let appearsElsewhere = false;
                    for (const idx of house.cells) {
                      if (idx === u || idx === v) continue;
                      if (vals[idx] === 0 && (cands[idx] & lockedBit)) {
                        appearsElsewhere = true;
                        break;
                      }
                    }
                    if (!appearsElsewhere) {
                      const elimBit = 1 << elimD;
                      const elims = [makeElim(u, elimBit), makeElim(v, elimBit)];
                      ur4Candidate = {
                        ruleId: "unique_rectangle_4",
                        kind: "elimination",
                        eliminations: elims,
                        primaryCells: corners.map(idxToRC),
                        secondaryCells: [idxToRC(u), idxToRC(v)],
                        digits: [da, db],
                        meta: {
                          digit: elimD,
                          digits: `${da}、${db}`,
                          unitKind: house.kind,
                          unitIndex: house.index,
                          cells: corners.map(formatIdx).join("、"),
                          roofCells: `${formatIdx(u)}、${formatIdx(v)}`,
                          eliminatedText: formatElims(elims),
                        },
                      };
                      break;
                    }
                  }
                  if (ur4Candidate) break;
                }
              }
            }
          }
        }
      }
    }
  }

  return ur2Candidate ?? ur4Candidate;
}

// ==================== Rule 26: BUG+1 ====================
function findBugPlusOne(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  let triIdx = -1;
  for (let idx = 0; idx < 81; idx++) {
    if (vals[idx] !== 0) continue;
    const pc = popcount9(cands[idx]);
    if (pc === 2) continue;
    if (pc === 3 && triIdx === -1) {
      triIdx = idx;
    } else {
      return null;
    }
  }
  if (triIdx === -1) return null;

  const r = Math.floor(triIdx / 9);
  const c = triIdx % 9;
  const b = CELL_BOX[triIdx];
  const triDigits = maskToDigits(cands[triIdx]);

  for (const d of triDigits) {
    const bit = 1 << d;
    let rCnt = 0;
    let cCnt = 0;
    let bCnt = 0;
    for (const idx of ROW_UNITS[r]) if (vals[idx] === 0 && (cands[idx] & bit)) rCnt++;
    for (const idx of COL_UNITS[c]) if (vals[idx] === 0 && (cands[idx] & bit)) cCnt++;
    for (const idx of BOX_UNITS[b]) if (vals[idx] === 0 && (cands[idx] & bit)) bCnt++;
    if (rCnt === 3 && cCnt === 3 && bCnt === 3) {
      return {
        ruleId: "bug_plus_one",
        kind: "placement",
        placement: { idx: triIdx, r, c, digit: d },
        primaryCells: [[r, c]],
        secondaryCells: [],
        digits: [d],
        meta: {
          cell: formatIdx(triIdx),
          digit: d,
          digits: triDigits.join("/"),
        },
      };
    }
  }
  return null;
}

// ==================== Rule 27: Simple Coloring (单数强链染色) ====================
function findSimpleColoring(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;
    const adj: number[][] = Array.from({ length: 81 }, () => []);
    for (const unit of ALL_UNIT_INFOS) {
      let a = -1;
      let b = -1;
      let cnt = 0;
      for (const idx of unit.cells) {
        if (vals[idx] === 0 && (cands[idx] & bit)) {
          if (cnt === 0) a = idx;
          else b = idx;
          cnt++;
          if (cnt > 2) break;
        }
      }
      if (cnt === 2) {
        if (!adj[a].includes(b)) adj[a].push(b);
        if (!adj[b].includes(a)) adj[b].push(a);
      }
    }

    const color = new Int8Array(81); // 0=unvisited, 1=A, 2=B
    for (let start = 0; start < 81; start++) {
      if (color[start] !== 0 || adj[start].length === 0) continue;
      const compA: number[] = [];
      const compB: number[] = [];
      const queue = [start];
      color[start] = 1;
      compA.push(start);

      for (let qi = 0; qi < queue.length; qi++) {
        const u = queue[qi];
        const nextC = color[u] === 1 ? 2 : 1;
        for (const v of adj[u]) {
          if (color[v] === 0) {
            color[v] = nextC;
            if (nextC === 1) compA.push(v);
            else compB.push(v);
            queue.push(v);
          }
        }
      }

      if (compA.length + compB.length < 4) continue;

      // Rule 2: Color Wrap (same-color peers -> that entire color is false)
      for (const group of [compA, compB]) {
        let conflict = false;
        for (let i = 0; i < group.length && !conflict; i++) {
          for (let j = i + 1; j < group.length; j++) {
            if (sees(group[i], group[j])) {
              conflict = true;
              break;
            }
          }
        }
        if (conflict) {
          const elims = group.map((idx) => makeElim(idx, bit));
          return {
            ruleId: "simple_coloring",
            kind: "elimination",
            eliminations: elims,
            primaryCells: [...compA, ...compB].map(idxToRC),
            secondaryCells: elims.map((e) => [e.r, e.c]),
            digits: [d],
            meta: {
              digit: d,
              cells: [...compA, ...compB].map(formatIdx).join("、"),
              colorDetail: group.map(formatIdx).join("、"),
              eliminatedText: formatElims(elims),
            },
          };
        }
      }

      // Rule 4: Color Trap (uncolored cell sees both a color A and a color B cell)
      const compSet = new Set([...compA, ...compB]);
      const elims: StepElimination[] = [];
      for (let idx = 0; idx < 81; idx++) {
        if (compSet.has(idx) || vals[idx] !== 0 || !(cands[idx] & bit)) continue;
        const seesA = compA.some((a) => sees(idx, a));
        if (!seesA) continue;
        const seesB = compB.some((b) => sees(idx, b));
        if (seesB) elims.push(makeElim(idx, bit));
      }
      if (elims.length > 0) {
        return {
          ruleId: "simple_coloring",
          kind: "elimination",
          eliminations: elims,
          primaryCells: [...compA, ...compB].map(idxToRC),
          secondaryCells: elims.map((e) => [e.r, e.c]),
          digits: [d],
          meta: {
            digit: d,
            cells: [...compA, ...compB].map(formatIdx).join("、"),
            colorDetail: `[A: ${compA.map(formatIdx).join(",")}] / [B: ${compB.map(formatIdx).join(",")}]`,
            eliminatedText: formatElims(elims),
          },
        };
      }
    }
  }
  return null;
}

// ==================== Rule 28: X-Chain (单数强弱链) ====================
function findXChain(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  const MAX_LINKS = 7; // odd: 3, 5, 7 links (4, 6, 8 nodes)

  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;
    const strongAdj: number[][] = Array.from({ length: 81 }, () => []);
    const weakAdj: number[][] = Array.from({ length: 81 }, () => []);
    const candCells: number[] = [];

    for (let idx = 0; idx < 81; idx++) {
      if (vals[idx] === 0 && (cands[idx] & bit)) candCells.push(idx);
    }
    if (candCells.length < 4) continue;

    for (const unit of ALL_UNIT_INFOS) {
      let a = -1;
      let b = -1;
      let cnt = 0;
      for (const idx of unit.cells) {
        if (vals[idx] === 0 && (cands[idx] & bit)) {
          if (cnt === 0) a = idx;
          else b = idx;
          cnt++;
          if (cnt > 2) break;
        }
      }
      if (cnt === 2) {
        if (!strongAdj[a].includes(b)) strongAdj[a].push(b);
        if (!strongAdj[b].includes(a)) strongAdj[b].push(a);
      }
    }

    for (let i = 0; i < candCells.length; i++) {
      const a = candCells[i];
      for (let j = i + 1; j < candCells.length; j++) {
        const b = candCells[j];
        if (sees(a, b)) {
          weakAdj[a].push(b);
          weakAdj[b].push(a);
        }
      }
    }

    // Iterative deepening by odd link count (3, 5, 7) to find shortest chain
    for (let targetLinks = 3; targetLinks <= MAX_LINKS; targetLinks += 2) {
      const path: number[] = [];
      const visited = new Uint8Array(81);

      const dfs = (cur: number, linksUsed: number): StrategyStep | null => {
        const needStrong = linksUsed % 2 === 0;
        const neighbors = needStrong ? strongAdj[cur] : weakAdj[cur];

        for (const nxt of neighbors) {
          if (visited[nxt]) continue;
          const nextLinks = linksUsed + 1;

          if (nextLinks === targetLinks) {
            // Just took a strong link: check eliminations seeing both path[0] and nxt
            const start = path[0];
            if (start < nxt) {
              const elims: StepElimination[] = [];
              for (const idx of candCells) {
                if (idx === start || idx === nxt) continue;
                if (sees(idx, start) && sees(idx, nxt)) {
                  elims.push(makeElim(idx, bit));
                }
              }
              if (elims.length > 0) {
                const fullPath = [...path, nxt];
                const chainParts: string[] = [];
                for (let k = 0; k < fullPath.length; k++) {
                  if (k > 0) chainParts.push(k % 2 === 1 ? "==" : "--");
                  chainParts.push(formatIdx(fullPath[k]));
                }
                return {
                  ruleId: "x_chain",
                  kind: "elimination",
                  eliminations: elims,
                  primaryCells: fullPath.map(idxToRC),
                  secondaryCells: elims.map((e) => [e.r, e.c]),
                  digits: [d],
                  meta: {
                    digit: d,
                    chainText: chainParts.join(" "),
                    roofCells: `${formatIdx(start)}、${formatIdx(nxt)}`,
                    eliminatedText: formatElims(elims),
                  },
                };
              }
            }
            continue;
          }

          visited[nxt] = 1;
          path.push(nxt);
          const found = dfs(nxt, nextLinks);
          if (found) return found;
          path.pop();
          visited[nxt] = 0;
        }
        return null;
      };

      for (const start of candCells) {
        if (strongAdj[start].length === 0) continue;
        visited[start] = 1;
        path.push(start);
        const found = dfs(start, 0);
        path.pop();
        visited[start] = 0;
        if (found) return found;
      }
    }
  }
  return null;
}

// ==================== Rule 29: XY-Chain (双值格强弱链) ====================
function findXYChain(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  const bi: number[] = [];
  for (let idx = 0; idx < 81; idx++) {
    if (vals[idx] === 0 && popcount9(cands[idx]) === 2) bi.push(idx);
  }
  if (bi.length < 4) return null;

  const biPeers: number[][] = Array.from({ length: 81 }, () => []);
  for (let i = 0; i < bi.length; i++) {
    for (let j = i + 1; j < bi.length; j++) {
      if (sees(bi[i], bi[j])) {
        biPeers[bi[i]].push(bi[j]);
        biPeers[bi[j]].push(bi[i]);
      }
    }
  }

  const MAX_CELLS = 7;
  const visited = new Uint8Array(81);
  const pathCells: number[] = [];
  const pathDigits: [number, number][] = [];

  for (let targetLen = 4; targetLen <= MAX_CELLS; targetLen++) {
    const dfs = (cur: number, outDigit: number, startDigit: number): StrategyStep | null => {
      const outBit = 1 << outDigit;
      for (const nxt of biPeers[cur]) {
        if (visited[nxt]) continue;
        if (!(cands[nxt] & outBit)) continue;
        const nextOut = lowestDigit(cands[nxt] ^ outBit);

        if (pathCells.length + 1 === targetLen) {
          if (nextOut === startDigit && pathCells[0] < nxt) {
            const start = pathCells[0];
            const zBit = 1 << startDigit;
            const elims: StepElimination[] = [];
            for (let idx = 0; idx < 81; idx++) {
              if (idx === start || idx === nxt || vals[idx] !== 0) continue;
              if ((cands[idx] & zBit) && sees(idx, start) && sees(idx, nxt)) {
                elims.push(makeElim(idx, zBit));
              }
            }
            if (elims.length > 0) {
              const fullCells = [...pathCells, nxt];
              const fullDigs: [number, number][] = [...pathDigits, [outDigit, nextOut]];
              const chainText = fullCells
                .map((cell, i) => `${formatIdx(cell)}(${fullDigs[i][0]}/${fullDigs[i][1]})`)
                .join(" → ");
              return {
                ruleId: "xy_chain",
                kind: "elimination",
                eliminations: elims,
                primaryCells: fullCells.map(idxToRC),
                secondaryCells: elims.map((e) => [e.r, e.c]),
                digits: [startDigit],
                meta: {
                  digit: startDigit,
                  chainText,
                  roofCells: `${formatIdx(start)}、${formatIdx(nxt)}`,
                  eliminatedText: formatElims(elims),
                },
              };
            }
          }
          continue;
        }

        visited[nxt] = 1;
        pathCells.push(nxt);
        pathDigits.push([outDigit, nextOut]);
        const found = dfs(nxt, nextOut, startDigit);
        if (found) return found;
        pathCells.pop();
        pathDigits.pop();
        visited[nxt] = 0;
      }
      return null;
    };

    for (const start of bi) {
      const [d1, d2] = maskToDigits(cands[start]);
      visited[start] = 1;
      for (const [startD, outD] of [
        [d1, d2],
        [d2, d1],
      ]) {
        pathCells.push(start);
        pathDigits.push([startD, outD]);
        const found = dfs(start, outD, startD);
        pathCells.pop();
        pathDigits.pop();
        if (found) {
          visited[start] = 0;
          return found;
        }
      }
      visited[start] = 0;
    }
  }
  return null;
}

// ==================== Rule 30: AIC (Alternating Inference Chain — 交替推理链) ====================
function findAIC(vals: Int8Array, cands: Int32Array): StrategyStep | null {
  // Node encoding: node = cellIdx * 9 + (digit - 1), total 729 nodes
  const strongAdj: number[][] = Array.from({ length: 729 }, () => []);
  const weakAdj: number[][] = Array.from({ length: 729 }, () => []);
  const activeNodes: number[] = [];

  for (let idx = 0; idx < 81; idx++) {
    if (vals[idx] !== 0) continue;
    const m = cands[idx];
    const digs = maskToDigits(m);
    for (const d of digs) activeNodes.push(idx * 9 + (d - 1));
    // Cell-internal links
    for (let i = 0; i < digs.length; i++) {
      const n1 = idx * 9 + (digs[i] - 1);
      for (let j = i + 1; j < digs.length; j++) {
        const n2 = idx * 9 + (digs[j] - 1);
        weakAdj[n1].push(n2);
        weakAdj[n2].push(n1);
        if (digs.length === 2) {
          strongAdj[n1].push(n2);
          strongAdj[n2].push(n1);
        }
      }
    }
  }

  // House strong links (conjugate pairs) & peer weak links (same digit)
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;
    const dOff = d - 1;
    const cellsWithD: number[] = [];
    for (let idx = 0; idx < 81; idx++) {
      if (vals[idx] === 0 && (cands[idx] & bit)) cellsWithD.push(idx);
    }

    for (const unit of ALL_UNIT_INFOS) {
      let a = -1;
      let b = -1;
      let cnt = 0;
      for (const idx of unit.cells) {
        if (vals[idx] === 0 && (cands[idx] & bit)) {
          if (cnt === 0) a = idx;
          else b = idx;
          cnt++;
          if (cnt > 2) break;
        }
      }
      if (cnt === 2) {
        const na = a * 9 + dOff;
        const nb = b * 9 + dOff;
        if (!strongAdj[na].includes(nb)) strongAdj[na].push(nb);
        if (!strongAdj[nb].includes(na)) strongAdj[nb].push(na);
      }
    }

    for (let i = 0; i < cellsWithD.length; i++) {
      const a = cellsWithD[i];
      const na = a * 9 + dOff;
      for (let j = i + 1; j < cellsWithD.length; j++) {
        const b = cellsWithD[j];
        if (sees(a, b)) {
          const nb = b * 9 + dOff;
          weakAdj[na].push(nb);
          weakAdj[nb].push(na);
        }
      }
    }
  }

  const formatNode = (n: number) => `${formatIdx(Math.floor(n / 9))}(${(n % 9) + 1})`;

  const buildChainStep = (fullPath: number[], elims: StepElimination[], digits: number[]): StrategyStep => {
    const parts: string[] = [];
    for (let k = 0; k < fullPath.length; k++) {
      if (k > 0) parts.push(k % 2 === 1 ? "==" : "--");
      parts.push(formatNode(fullPath[k]));
    }
    const uniqueCells = Array.from(new Set(fullPath.map((n) => Math.floor(n / 9))));
    return {
      ruleId: "aic",
      kind: "elimination",
      eliminations: elims,
      primaryCells: uniqueCells.map(idxToRC),
      secondaryCells: elims.map((e) => [e.r, e.c]),
      digits,
      meta: {
        digit: digits[0],
        digits: digits.join("、"),
        chainText: parts.join(" "),
        roofCells: `${formatNode(fullPath[0])}、${formatNode(fullPath[fullPath.length - 1])}`,
        eliminatedText: formatElims(elims),
      },
    };
  };

  // BFS per start node up to 7 links (3, 5, 7 odd links)
  // State: (node, parity) where parity 0 = arrived via weak (next must be strong), 1 = arrived via strong (next must be weak)
  const MAX_ODD_LINKS = 7;
  const dist = new Int8Array(729 * 2);
  const parent = new Int16Array(729 * 2);

  for (let targetLen = 3; targetLen <= MAX_ODD_LINKS; targetLen += 2) {
    for (const start of activeNodes) {
      if (strongAdj[start].length === 0) continue;
      const startCell = Math.floor(start / 9);
      const startDigit = (start % 9) + 1;

      dist.fill(-1);
      const queue: number[] = [];
      const startState = start * 2; // parity 0, dist 0
      dist[startState] = 0;
      parent[startState] = -1;
      queue.push(startState);

      for (let qi = 0; qi < queue.length; qi++) {
        const state = queue[qi];
        const dCur = dist[state];
        if (dCur >= targetLen) continue;

        const u = state >> 1;
        const parity = state & 1; // 0 -> take strong, 1 -> take weak
        const neighbors = parity === 0 ? strongAdj[u] : weakAdj[u];
        const nextParity = parity ^ 1;
        const nextDist = dCur + 1;

        for (const v of neighbors) {
          const nextState = (v << 1) | nextParity;
          if (dist[nextState] !== -1) continue;
          // Prevent trivial immediate backtrack
          if (parent[state] !== -1 && (parent[state] >> 1) === v) continue;

          dist[nextState] = nextDist;
          parent[nextState] = state;

          if (nextDist === targetLen && nextParity === 1) {
            // Reached end of odd-link chain: start \/ v is TRUE
            const endCell = Math.floor(v / 9);
            const endDigit = (v % 9) + 1;
            const elims: StepElimination[] = [];

            if (startDigit === endDigit && startCell !== endCell && start < v) {
              // AIC Type 1: same digit, different cells -> eliminate startDigit from common peers
              const bit = 1 << startDigit;
              for (let idx = 0; idx < 81; idx++) {
                if (idx === startCell || idx === endCell || vals[idx] !== 0) continue;
                if ((cands[idx] & bit) && sees(idx, startCell) && sees(idx, endCell)) {
                  elims.push(makeElim(idx, bit));
                }
              }
            } else if (startDigit !== endDigit && sees(startCell, endCell) && start < v) {
              // AIC Type 2: different digits, endpoints see each other
              const bitStart = 1 << startDigit;
              const bitEnd = 1 << endDigit;
              if (cands[startCell] & bitEnd) elims.push(makeElim(startCell, bitEnd));
              if (cands[endCell] & bitStart) elims.push(makeElim(endCell, bitStart));
            }

            if (elims.length > 0) {
              const revPath: number[] = [];
              let curS = nextState;
              while (curS !== -1) {
                revPath.push(curS >> 1);
                curS = parent[curS];
              }
              revPath.reverse();
              const digs = startDigit === endDigit ? [startDigit] : [startDigit, endDigit];
              return buildChainStep(revPath, elims, digs);
            }
          } else if (nextDist < targetLen) {
            queue.push(nextState);
          }
        }
      }
    }
  }
  return null;
}

/**
 * Find the single easiest valid human deduction step on the given bitmask state.
 * @param vals 81-element array (0 = empty, 1..9 = filled)
 * @param cands 81-element candidate bitmask array (bits 1..9)
 * @param allowUniqueness enable Unique Rectangle & BUG+1 (requires unique-solution puzzle)
 */
export function findNextStrategyStep(
  vals: Int8Array,
  cands: Int32Array,
  allowUniqueness = true,
): StrategyStep | null {
  return (
    findFullHouse(vals, cands) ??
    findNakedSingle(vals, cands) ??
    findHiddenSingle(vals, cands, BOX_UNIT_INFOS, "hidden_single_box") ??
    findHiddenSingle(vals, cands, LINE_UNIT_INFOS, "hidden_single_line") ??
    findPointingPair(vals, cands) ??
    findBoxLineReduction(vals, cands) ??
    findNakedSubset(vals, cands, 2, "naked_pair") ??
    findHiddenSubset(vals, cands, 2, "hidden_pair") ??
    findNakedSubset(vals, cands, 3, "naked_triple") ??
    findHiddenSubset(vals, cands, 3, "hidden_triple") ??
    findNakedSubset(vals, cands, 4, "naked_quad") ??
    findHiddenSubset(vals, cands, 4, "hidden_quad") ??
    findBasicFish(vals, cands, 2, "x_wing") ??
    findSkyscraper(vals, cands) ??
    findTwoStringKite(vals, cands) ??
    findEmptyRectangle(vals, cands) ??
    findFinnedXWing(vals, cands) ??
    findBasicFish(vals, cands, 3, "swordfish") ??
    findBasicFish(vals, cands, 4, "jellyfish") ??
    findXYWing(vals, cands) ??
    findXYZWing(vals, cands) ??
    findWWing(vals, cands) ??
    (allowUniqueness ? findUniqueRectangle(vals, cands) : null) ??
    (allowUniqueness ? findBugPlusOne(vals, cands) : null) ??
    findSimpleColoring(vals, cands) ??
    findXChain(vals, cands) ??
    findXYChain(vals, cands) ??
    findAIC(vals, cands)
  );
}
