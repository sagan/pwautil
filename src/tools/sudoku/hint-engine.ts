import {
  extractCurrentGrid,
  extractGivenGrid,
  getConflicts,
  solveSudokuGrid,
  type SudokuCell,
} from "./engine";

export type SudokuHintDifficulty = "easy" | "medium" | "hard" | "fallback";

export type SudokuHintRuleId =
  | "mistake_conflict"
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
  | "backtracking_fallback";

export interface HintPlacement {
  r: number;
  c: number;
  digit: number;
}

export interface HintElimination {
  r: number;
  c: number;
  digits: number[];
}

export type UnitKind = "row" | "col" | "box";

export interface SudokuHint {
  ruleId: SudokuHintRuleId;
  difficulty: SudokuHintDifficulty;
  kind: "placement" | "elimination" | "mistake";
  placement?: HintPlacement;
  eliminations?: HintElimination[];
  /** Main target cell(s) or pattern cells */
  primaryCells: [number, number][];
  /** Supporting unit / affected cells */
  secondaryCells: [number, number][];
  /** Highlighted digit(s) involved in the deduction */
  digits: number[];
  /** Structured metadata for template rendering */
  meta: {
    cell?: string;
    cells?: string;
    unitKind?: UnitKind;
    unitIndex?: number; // 1..9
    secondUnitKind?: UnitKind;
    secondUnitIndex?: number; // 1..9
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
    wrongValue?: number;
    expectedValue?: number;
  };
}

export function formatCoord(r: number, c: number): string {
  return `R${r + 1}C${c + 1}`;
}

function boxOf(r: number, c: number): number {
  return Math.floor(r / 3) * 3 + Math.floor(c / 3);
}

function getRowCells(r: number): [number, number][] {
  return Array.from({ length: 9 }, (_, c) => [r, c]);
}

function getColCells(c: number): [number, number][] {
  return Array.from({ length: 9 }, (_, r) => [r, c]);
}

function getBoxCells(b: number): [number, number][] {
  const br = Math.floor(b / 3) * 3;
  const bc = (b % 3) * 3;
  const out: [number, number][] = [];
  for (let r = br; r < br + 3; r++) {
    for (let c = bc; c < bc + 3; c++) {
      out.push([r, c]);
    }
  }
  return out;
}

function peersSeeEachOther(r1: number, c1: number, r2: number, c2: number): boolean {
  if (r1 === r2 && c1 === c2) return false;
  return r1 === r2 || c1 === c2 || boxOf(r1, c1) === boxOf(r2, c2);
}

function formatEliminations(elims: HintElimination[]): string {
  return elims.map((e) => `${formatCoord(e.r, e.c)}(${e.digits.join(",")})`).join("、");
}

function computeBaseCandidates(grid: number[][]): Set<number>[][] {
  const cands: Set<number>[][] = Array.from({ length: 9 }, () =>
    Array.from({ length: 9 }, () => new Set<number>()),
  );
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (grid[r][c] !== 0) continue;
      const used = new Set<number>();
      for (let i = 0; i < 9; i++) {
        if (grid[r][i]) used.add(grid[r][i]);
        if (grid[i][c]) used.add(grid[i][c]);
      }
      const br = Math.floor(r / 3) * 3;
      const bc = Math.floor(c / 3) * 3;
      for (let rr = br; rr < br + 3; rr++) {
        for (let cc = bc; cc < bc + 3; cc++) {
          if (grid[rr][cc]) used.add(grid[rr][cc]);
        }
      }
      for (let d = 1; d <= 9; d++) {
        if (!used.has(d)) cands[r][c].add(d);
      }
    }
  }
  return cands;
}

/**
 * Build working candidates: intersect base legal candidates with user's existing center notes
 * ONLY when those notes are non-empty and still contain the true solution digit (if known),
 * so previous manual/hint eliminations are respected without being broken by typos.
 */
function buildWorkingCandidates(
  cells: SudokuCell[][],
  grid: number[][],
  solution: number[][] | null,
): Set<number>[][] {
  const base = computeBaseCandidates(grid);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (grid[r][c] !== 0) continue;
      const notes = cells[r][c].notes;
      if (notes.length === 0) continue;
      const intersected = new Set<number>();
      for (const n of notes) {
        if (base[r][c].has(n)) intersected.add(n);
      }
      if (intersected.size === 0) continue;
      if (solution && !intersected.has(solution[r][c])) continue;
      base[r][c] = intersected;
    }
  }
  return base;
}

function getAllUnits(): { kind: UnitKind; index: number; cells: [number, number][] }[] {
  const units: { kind: UnitKind; index: number; cells: [number, number][] }[] = [];
  for (let b = 0; b < 9; b++) units.push({ kind: "box", index: b + 1, cells: getBoxCells(b) });
  for (let r = 0; r < 9; r++) units.push({ kind: "row", index: r + 1, cells: getRowCells(r) });
  for (let c = 0; c < 9; c++) units.push({ kind: "col", index: c + 1, cells: getColCells(c) });
  return units;
}

// ==================== Rule 0: Conflict / Mistake Check ====================
function findMistake(cells: SudokuCell[][], solution: number[][] | null): SudokuHint | null {
  const conflicts = getConflicts(cells);
  if (conflicts.size > 0) {
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if (cells[r][c].given === 0 && cells[r][c].value !== 0 && conflicts.has(`${r},${c}`)) {
          const val = cells[r][c].value;
          const expected = solution ? solution[r][c] : undefined;
          return {
            ruleId: "mistake_conflict",
            difficulty: "easy",
            kind: "mistake",
            placement: expected ? { r, c, digit: expected } : undefined,
            primaryCells: [[r, c]],
            secondaryCells: Array.from(conflicts)
              .map((k) => k.split(",").map(Number) as [number, number])
              .filter(([rr, cc]) => rr !== r || cc !== c),
            digits: expected ? [val, expected] : [val],
            meta: {
              cell: formatCoord(r, c),
              wrongValue: val,
              expectedValue: expected,
            },
          };
        }
      }
    }
  }

  if (solution) {
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const cell = cells[r][c];
        if (cell.given === 0 && cell.value !== 0 && cell.value !== solution[r][c]) {
          return {
            ruleId: "mistake_conflict",
            difficulty: "easy",
            kind: "mistake",
            placement: { r, c, digit: solution[r][c] },
            primaryCells: [[r, c]],
            secondaryCells: [],
            digits: [cell.value, solution[r][c]],
            meta: {
              cell: formatCoord(r, c),
              wrongValue: cell.value,
              expectedValue: solution[r][c],
            },
          };
        }
      }
    }
  }

  return null;
}

// ==================== Rule 1: Full House (Last Digit in Unit) ====================
function findFullHouse(grid: number[][], cands: Set<number>[][]): SudokuHint | null {
  for (const unit of getAllUnits()) {
    const empties = unit.cells.filter(([r, c]) => grid[r][c] === 0);
    if (empties.length === 1) {
      const [r, c] = empties[0];
      const set = cands[r][c];
      if (set.size === 1) {
        const digit = Array.from(set)[0];
        return {
          ruleId: "full_house",
          difficulty: "easy",
          kind: "placement",
          placement: { r, c, digit },
          primaryCells: [[r, c]],
          secondaryCells: unit.cells.filter(([rr, cc]) => rr !== r || cc !== c),
          digits: [digit],
          meta: {
            cell: formatCoord(r, c),
            digit,
            unitKind: unit.kind,
            unitIndex: unit.index,
          },
        };
      }
    }
  }
  return null;
}

// ==================== Rule 2: Naked Single ====================
function findNakedSingle(grid: number[][], cands: Set<number>[][]): SudokuHint | null {
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (grid[r][c] !== 0) continue;
      if (cands[r][c].size === 1) {
        const digit = Array.from(cands[r][c])[0];
        const used = new Set<number>();
        const secondary: [number, number][] = [];
        for (let i = 0; i < 9; i++) {
          if (grid[r][i]) { used.add(grid[r][i]); secondary.push([r, i]); }
          if (grid[i][c]) { used.add(grid[i][c]); secondary.push([i, c]); }
        }
        const br = Math.floor(r / 3) * 3;
        const bc = Math.floor(c / 3) * 3;
        for (let rr = br; rr < br + 3; rr++) {
          for (let cc = bc; cc < bc + 3; cc++) {
            if (grid[rr][cc]) {
              used.add(grid[rr][cc]);
              if (rr !== r && cc !== c) secondary.push([rr, cc]);
            }
          }
        }
        return {
          ruleId: "naked_single",
          difficulty: "easy",
          kind: "placement",
          placement: { r, c, digit },
          primaryCells: [[r, c]],
          secondaryCells: secondary,
          digits: [digit],
          meta: {
            cell: formatCoord(r, c),
            digit,
            usedDigits: Array.from(used).sort((a, b) => a - b).join("、"),
          },
        };
      }
    }
  }
  return null;
}

// ==================== Rule 3 & 4: Hidden Single (Box first, then Row/Col) ====================
function findHiddenSingle(
  grid: number[][],
  cands: Set<number>[][],
  onlyBoxes: boolean,
): SudokuHint | null {
  const units = getAllUnits().filter((u) => (onlyBoxes ? u.kind === "box" : u.kind !== "box"));
  for (const unit of units) {
    for (let d = 1; d <= 9; d++) {
      let alreadyPlaced = false;
      const spots: [number, number][] = [];
      for (const [r, c] of unit.cells) {
        if (grid[r][c] === d) {
          alreadyPlaced = true;
          break;
        }
        if (grid[r][c] === 0 && cands[r][c].has(d)) {
          spots.push([r, c]);
        }
      }
      if (!alreadyPlaced && spots.length === 1) {
        const [r, c] = spots[0];
        return {
          ruleId: onlyBoxes ? "hidden_single_box" : "hidden_single_line",
          difficulty: "easy",
          kind: "placement",
          placement: { r, c, digit: d },
          primaryCells: [[r, c]],
          secondaryCells: unit.cells.filter(([rr, cc]) => rr !== r || cc !== c),
          digits: [d],
          meta: {
            cell: formatCoord(r, c),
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

// ==================== Rule 5: Pointing Pair / Triple (Locked Candidates Type 1) ====================
function findPointingPair(grid: number[][], cands: Set<number>[][]): SudokuHint | null {
  for (let b = 0; b < 9; b++) {
    const bCells = getBoxCells(b);
    for (let d = 1; d <= 9; d++) {
      const spots = bCells.filter(([r, c]) => grid[r][c] === 0 && cands[r][c].has(d));
      if (spots.length < 2 || spots.length > 3) continue;

      const sameRow = spots.every(([r]) => r === spots[0][0]);
      if (sameRow) {
        const row = spots[0][0];
        const elims: HintElimination[] = [];
        for (let c = 0; c < 9; c++) {
          if (boxOf(row, c) !== b && grid[row][c] === 0 && cands[row][c].has(d)) {
            elims.push({ r: row, c, digits: [d] });
          }
        }
        if (elims.length > 0) {
          return {
            ruleId: "pointing_pair",
            difficulty: "medium",
            kind: "elimination",
            eliminations: elims,
            primaryCells: spots,
            secondaryCells: elims.map((e) => [e.r, e.c]),
            digits: [d],
            meta: {
              digit: d,
              unitKind: "box",
              unitIndex: b + 1,
              secondUnitKind: "row",
              secondUnitIndex: row + 1,
              cells: spots.map(([r, c]) => formatCoord(r, c)).join("、"),
              eliminatedText: formatEliminations(elims),
            },
          };
        }
      }

      const sameCol = spots.every(([, c]) => c === spots[0][1]);
      if (sameCol) {
        const col = spots[0][1];
        const elims: HintElimination[] = [];
        for (let r = 0; r < 9; r++) {
          if (boxOf(r, col) !== b && grid[r][col] === 0 && cands[r][col].has(d)) {
            elims.push({ r, c: col, digits: [d] });
          }
        }
        if (elims.length > 0) {
          return {
            ruleId: "pointing_pair",
            difficulty: "medium",
            kind: "elimination",
            eliminations: elims,
            primaryCells: spots,
            secondaryCells: elims.map((e) => [e.r, e.c]),
            digits: [d],
            meta: {
              digit: d,
              unitKind: "box",
              unitIndex: b + 1,
              secondUnitKind: "col",
              secondUnitIndex: col + 1,
              cells: spots.map(([r, c]) => formatCoord(r, c)).join("、"),
              eliminatedText: formatEliminations(elims),
            },
          };
        }
      }
    }
  }
  return null;
}

// ==================== Rule 6: Box-Line Reduction (Locked Candidates Type 2) ====================
function findBoxLineReduction(grid: number[][], cands: Set<number>[][]): SudokuHint | null {
  const lines: { kind: UnitKind; index: number; cells: [number, number][] }[] = [];
  for (let r = 0; r < 9; r++) lines.push({ kind: "row", index: r + 1, cells: getRowCells(r) });
  for (let c = 0; c < 9; c++) lines.push({ kind: "col", index: c + 1, cells: getColCells(c) });

  for (const line of lines) {
    for (let d = 1; d <= 9; d++) {
      const spots = line.cells.filter(([r, c]) => grid[r][c] === 0 && cands[r][c].has(d));
      if (spots.length < 2 || spots.length > 3) continue;
      const b = boxOf(spots[0][0], spots[0][1]);
      if (!spots.every(([r, c]) => boxOf(r, c) === b)) continue;

      const spotKeys = new Set(spots.map(([r, c]) => `${r},${c}`));
      const elims: HintElimination[] = [];
      for (const [r, c] of getBoxCells(b)) {
        if (!spotKeys.has(`${r},${c}`) && grid[r][c] === 0 && cands[r][c].has(d)) {
          elims.push({ r, c, digits: [d] });
        }
      }
      if (elims.length > 0) {
        return {
          ruleId: "box_line_reduction",
          difficulty: "medium",
          kind: "elimination",
          eliminations: elims,
          primaryCells: spots,
          secondaryCells: elims.map((e) => [e.r, e.c]),
          digits: [d],
          meta: {
            digit: d,
            unitKind: line.kind,
            unitIndex: line.index,
            secondUnitKind: "box",
            secondUnitIndex: b + 1,
            cells: spots.map(([r, c]) => formatCoord(r, c)).join("、"),
            eliminatedText: formatEliminations(elims),
          },
        };
      }
    }
  }
  return null;
}

// ==================== Rule 7: Naked Pair ====================
function findNakedPair(grid: number[][], cands: Set<number>[][]): SudokuHint | null {
  for (const unit of getAllUnits()) {
    const bivalue = unit.cells.filter(([r, c]) => grid[r][c] === 0 && cands[r][c].size === 2);
    for (let i = 0; i < bivalue.length; i++) {
      const [r1, c1] = bivalue[i];
      const pair = Array.from(cands[r1][c1]).sort((a, b) => a - b);
      for (let j = i + 1; j < bivalue.length; j++) {
        const [r2, c2] = bivalue[j];
        if (!cands[r2][c2].has(pair[0]) || !cands[r2][c2].has(pair[1])) continue;

        const elims: HintElimination[] = [];
        for (const [r, c] of unit.cells) {
          if ((r === r1 && c === c1) || (r === r2 && c === c2)) continue;
          if (grid[r][c] !== 0) continue;
          const rem = pair.filter((d) => cands[r][c].has(d));
          if (rem.length > 0) elims.push({ r, c, digits: rem });
        }

        if (elims.length > 0) {
          return {
            ruleId: "naked_pair",
            difficulty: "medium",
            kind: "elimination",
            eliminations: elims,
            primaryCells: [
              [r1, c1],
              [r2, c2],
            ],
            secondaryCells: elims.map((e) => [e.r, e.c]),
            digits: pair,
            meta: {
              unitKind: unit.kind,
              unitIndex: unit.index,
              cells: `${formatCoord(r1, c1)}、${formatCoord(r2, c2)}`,
              digits: pair.join("、"),
              eliminatedText: formatEliminations(elims),
            },
          };
        }
      }
    }
  }
  return null;
}

// ==================== Rule 8: Hidden Pair ====================
function findHiddenPair(grid: number[][], cands: Set<number>[][]): SudokuHint | null {
  for (const unit of getAllUnits()) {
    const digitSpots = new Map<number, [number, number][]>();
    for (let d = 1; d <= 9; d++) {
      const spots = unit.cells.filter(([r, c]) => grid[r][c] === 0 && cands[r][c].has(d));
      if (spots.length === 2) digitSpots.set(d, spots);
    }
    const entries = Array.from(digitSpots.entries());
    for (let i = 0; i < entries.length; i++) {
      const [d1, s1] = entries[i];
      for (let j = i + 1; j < entries.length; j++) {
        const [d2, s2] = entries[j];
        if (
          s1[0][0] === s2[0][0] &&
          s1[0][1] === s2[0][1] &&
          s1[1][0] === s2[1][0] &&
          s1[1][1] === s2[1][1]
        ) {
          const elims: HintElimination[] = [];
          for (const [r, c] of s1) {
            const extras = Array.from(cands[r][c])
              .filter((d) => d !== d1 && d !== d2)
              .sort((a, b) => a - b);
            if (extras.length > 0) elims.push({ r, c, digits: extras });
          }
          if (elims.length > 0) {
            return {
              ruleId: "hidden_pair",
              difficulty: "medium",
              kind: "elimination",
              eliminations: elims,
              primaryCells: s1,
              secondaryCells: [],
              digits: [d1, d2],
              meta: {
                unitKind: unit.kind,
                unitIndex: unit.index,
                cells: `${formatCoord(s1[0][0], s1[0][1])}、${formatCoord(s1[1][0], s1[1][1])}`,
                digits: `${d1}、${d2}`,
                eliminatedText: formatEliminations(elims),
              },
            };
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rule 9: Naked Triple ====================
function findNakedTriple(grid: number[][], cands: Set<number>[][]): SudokuHint | null {
  for (const unit of getAllUnits()) {
    const eligible = unit.cells.filter(
      ([r, c]) => grid[r][c] === 0 && cands[r][c].size >= 2 && cands[r][c].size <= 3,
    );
    if (eligible.length < 3) continue;

    for (let i = 0; i < eligible.length; i++) {
      for (let j = i + 1; j < eligible.length; j++) {
        for (let k = j + 1; k < eligible.length; k++) {
          const tripleCells: [number, number][] = [eligible[i], eligible[j], eligible[k]];
          const union = new Set<number>();
          for (const [r, c] of tripleCells) {
            for (const d of cands[r][c]) union.add(d);
          }
          if (union.size !== 3) continue;

          const tripleDigits = Array.from(union).sort((a, b) => a - b);
          const keys = new Set(tripleCells.map(([r, c]) => `${r},${c}`));
          const elims: HintElimination[] = [];
          for (const [r, c] of unit.cells) {
            if (keys.has(`${r},${c}`) || grid[r][c] !== 0) continue;
            const rem = tripleDigits.filter((d) => cands[r][c].has(d));
            if (rem.length > 0) elims.push({ r, c, digits: rem });
          }

          if (elims.length > 0) {
            return {
              ruleId: "naked_triple",
              difficulty: "hard",
              kind: "elimination",
              eliminations: elims,
              primaryCells: tripleCells,
              secondaryCells: elims.map((e) => [e.r, e.c]),
              digits: tripleDigits,
              meta: {
                unitKind: unit.kind,
                unitIndex: unit.index,
                cells: tripleCells.map(([r, c]) => formatCoord(r, c)).join("、"),
                digits: tripleDigits.join("、"),
                eliminatedText: formatEliminations(elims),
              },
            };
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rule 10: X-Wing ====================
function findXWing(grid: number[][], cands: Set<number>[][]): SudokuHint | null {
  for (let d = 1; d <= 9; d++) {
    // Row-based X-Wing
    const rowPairs: { r: number; cols: [number, number] }[] = [];
    for (let r = 0; r < 9; r++) {
      const cols: number[] = [];
      for (let c = 0; c < 9; c++) {
        if (grid[r][c] === 0 && cands[r][c].has(d)) cols.push(c);
      }
      if (cols.length === 2) rowPairs.push({ r, cols: [cols[0], cols[1]] });
    }
    for (let i = 0; i < rowPairs.length; i++) {
      for (let j = i + 1; j < rowPairs.length; j++) {
        const a = rowPairs[i];
        const b = rowPairs[j];
        if (a.cols[0] === b.cols[0] && a.cols[1] === b.cols[1]) {
          const [c1, c2] = a.cols;
          const elims: HintElimination[] = [];
          for (let r = 0; r < 9; r++) {
            if (r === a.r || r === b.r) continue;
            if (grid[r][c1] === 0 && cands[r][c1].has(d)) elims.push({ r, c: c1, digits: [d] });
            if (grid[r][c2] === 0 && cands[r][c2].has(d)) elims.push({ r, c: c2, digits: [d] });
          }
          if (elims.length > 0) {
            const corners: [number, number][] = [
              [a.r, c1],
              [a.r, c2],
              [b.r, c1],
              [b.r, c2],
            ];
            return {
              ruleId: "x_wing",
              difficulty: "hard",
              kind: "elimination",
              eliminations: elims,
              primaryCells: corners,
              secondaryCells: elims.map((e) => [e.r, e.c]),
              digits: [d],
              meta: {
                digit: d,
                unitKind: "row",
                unitIndex: a.r + 1,
                secondUnitKind: "row",
                secondUnitIndex: b.r + 1,
                cells: corners.map(([r, c]) => formatCoord(r, c)).join("、"),
                eliminatedText: formatEliminations(elims),
              },
            };
          }
        }
      }
    }

    // Col-based X-Wing
    const colPairs: { c: number; rows: [number, number] }[] = [];
    for (let c = 0; c < 9; c++) {
      const rows: number[] = [];
      for (let r = 0; r < 9; r++) {
        if (grid[r][c] === 0 && cands[r][c].has(d)) rows.push(r);
      }
      if (rows.length === 2) colPairs.push({ c, rows: [rows[0], rows[1]] });
    }
    for (let i = 0; i < colPairs.length; i++) {
      for (let j = i + 1; j < colPairs.length; j++) {
        const a = colPairs[i];
        const b = colPairs[j];
        if (a.rows[0] === b.rows[0] && a.rows[1] === b.rows[1]) {
          const [r1, r2] = a.rows;
          const elims: HintElimination[] = [];
          for (let c = 0; c < 9; c++) {
            if (c === a.c || c === b.c) continue;
            if (grid[r1][c] === 0 && cands[r1][c].has(d)) elims.push({ r: r1, c, digits: [d] });
            if (grid[r2][c] === 0 && cands[r2][c].has(d)) elims.push({ r: r2, c, digits: [d] });
          }
          if (elims.length > 0) {
            const corners: [number, number][] = [
              [r1, a.c],
              [r2, a.c],
              [r1, b.c],
              [r2, b.c],
            ];
            return {
              ruleId: "x_wing",
              difficulty: "hard",
              kind: "elimination",
              eliminations: elims,
              primaryCells: corners,
              secondaryCells: elims.map((e) => [e.r, e.c]),
              digits: [d],
              meta: {
                digit: d,
                unitKind: "col",
                unitIndex: a.c + 1,
                secondUnitKind: "col",
                secondUnitIndex: b.c + 1,
                cells: corners.map(([r, c]) => formatCoord(r, c)).join("、"),
                eliminatedText: formatEliminations(elims),
              },
            };
          }
        }
      }
    }
  }
  return null;
}

// ==================== Rule 11: XY-Wing ====================
function findXYWing(grid: number[][], cands: Set<number>[][]): SudokuHint | null {
  const bivalues: [number, number][] = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (grid[r][c] === 0 && cands[r][c].size === 2) bivalues.push([r, c]);
    }
  }

  for (const [pr, pc] of bivalues) {
    const [x, y] = Array.from(cands[pr][pc]).sort((a, b) => a - b);
    const seenByPivot = bivalues.filter(([r, c]) => peersSeeEachOther(pr, pc, r, c));

    for (let i = 0; i < seenByPivot.length; i++) {
      const [r1, c1] = seenByPivot[i];
      const s1 = cands[r1][c1];
      if (!(s1.has(x) && !s1.has(y)) && !(s1.has(y) && !s1.has(x))) continue;
      const shared1 = s1.has(x) ? x : y;
      const z = Array.from(s1).find((d) => d !== shared1)!;
      const otherPivotDigit = shared1 === x ? y : x;

      for (let j = i + 1; j < seenByPivot.length; j++) {
        const [r2, c2] = seenByPivot[j];
        const s2 = cands[r2][c2];
        if (!s2.has(otherPivotDigit) || !s2.has(z)) continue;
        // Pincers don't need to see each other, and targets must see BOTH pincers
        const elims: HintElimination[] = [];
        for (let r = 0; r < 9; r++) {
          for (let c = 0; c < 9; c++) {
            if (grid[r][c] !== 0) continue;
            if ((r === pr && c === pc) || (r === r1 && c === c1) || (r === r2 && c === c2)) continue;
            if (cands[r][c].has(z) && peersSeeEachOther(r, c, r1, c1) && peersSeeEachOther(r, c, r2, c2)) {
              elims.push({ r, c, digits: [z] });
            }
          }
        }
        if (elims.length > 0) {
          return {
            ruleId: "xy_wing",
            difficulty: "hard",
            kind: "elimination",
            eliminations: elims,
            primaryCells: [
              [pr, pc],
              [r1, c1],
              [r2, c2],
            ],
            secondaryCells: elims.map((e) => [e.r, e.c]),
            digits: [x, y, z],
            meta: {
              digit: z,
              pivot: formatCoord(pr, pc),
              pincer1: formatCoord(r1, c1),
              pincer2: formatCoord(r2, c2),
              pivotDigits: `${x}/${y}`,
              pincer1Digits: `${shared1}/${z}`,
              pincer2Digits: `${otherPivotDigit}/${z}`,
              eliminatedText: formatEliminations(elims),
            },
          };
        }
      }
    }
  }
  return null;
}

// ==================== Rule 12: Backtracking Fallback ====================
function findBacktrackingFallback(
  grid: number[][],
  cands: Set<number>[][],
  solution: number[][],
): SudokuHint | null {
  // Pick the empty cell with fewest candidates (MRV)
  let best: [number, number] | null = null;
  let bestSize = 10;
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (grid[r][c] !== 0) continue;
      const sz = cands[r][c].size || 9;
      if (sz < bestSize) {
        bestSize = sz;
        best = [r, c];
      }
    }
  }
  if (!best) return null;
  const [r, c] = best;
  const digit = solution[r][c];
  return {
    ruleId: "backtracking_fallback",
    difficulty: "fallback",
    kind: "placement",
    placement: { r, c, digit },
    primaryCells: [[r, c]],
    secondaryCells: [],
    digits: [digit],
    meta: {
      cell: formatCoord(r, c),
      digit,
    },
  };
}

/**
 * Find the next valid deduction using the built-in human rule library ordered from easy to hard.
 * Falls back to MRV backtracking only if no built-in logical rule matches.
 */
export function findNextHumanHint(
  cells: SudokuCell[][],
  knownSolution: number[][] | null,
  customMode = false,
): { hint: SudokuHint | null; solution: number[][] | null } {
  const curGrid = extractCurrentGrid(cells);
  const baseGrid = customMode ? curGrid : extractGivenGrid(cells);
  const solution = knownSolution ?? solveSudokuGrid(baseGrid, false);

  if (!solution) {
    return { hint: null, solution: null };
  }

  // 0. Check conflicts or wrong user entries first
  const mistake = findMistake(cells, solution);
  if (mistake) return { hint: mistake, solution };

  const cands = buildWorkingCandidates(cells, curGrid, solution);

  // Ordered Easy -> Medium -> Hard -> Fallback
  const hint =
    findFullHouse(curGrid, cands) ??
    findNakedSingle(curGrid, cands) ??
    findHiddenSingle(curGrid, cands, true) ??
    findHiddenSingle(curGrid, cands, false) ??
    findPointingPair(curGrid, cands) ??
    findBoxLineReduction(curGrid, cands) ??
    findNakedPair(curGrid, cands) ??
    findHiddenPair(curGrid, cands) ??
    findNakedTriple(curGrid, cands) ??
    findXWing(curGrid, cands) ??
    findXYWing(curGrid, cands) ??
    findBacktrackingFallback(curGrid, cands, solution);

  return { hint, solution };
}

/**
 * Template interpolation helper: replaces `{key}` with values from `vars`.
 */
export function renderHintTemplate(template: string, vars: Record<string, string | number | undefined>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const val = vars[key];
    return val === undefined ? "" : String(val);
  });
}

export function formatUnitLabel(
  kind: UnitKind | undefined,
  index: number | undefined,
  t: (key: string) => string,
): string {
  if (!kind || !index) return "";
  return renderHintTemplate(t(`game.sudoku.hint.unit.${kind}`), { index });
}
