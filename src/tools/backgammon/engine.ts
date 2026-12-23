export type BackgammonColor = "white" | "black";
export type BackgammonMode = "ai" | "pvp";
export type BackgammonDifficulty = "easy" | "medium" | "hard" | "master";
export type BackgammonPhase = "rolling" | "moving" | "finished";
export type BackgammonWinType = "normal" | "gammon" | "backgammon";

/**
 * Location on the board:
 * - 0..23: board points (index 0 = point 1, index 23 = point 24)
 *   - White moves 23 -> 0 (home board: 0..5), enters from bar onto 23..18, bears off to "off"
 *   - Black moves 0 -> 23 (home board: 18..23), enters from bar onto 0..5, bears off to "off"
 * - "bar": captured checkers waiting to re-enter
 * - "off": borne-off checkers
 */
export type PointLoc = number | "bar" | "off";

export interface BackgammonStep {
  from: number | "bar";
  to: number | "off";
  die: number;
  hit: boolean;
}

export interface BackgammonMoveOption {
  from: number | "bar";
  to: number | "off";
  steps: BackgammonStep[];
}

export interface BackgammonBoardSnapshot {
  /** Positive = white checkers, negative = black checkers */
  points: number[];
  bar: { white: number; black: number };
  borneOff: { white: number; black: number };
}

export interface BackgammonHistoryEntry {
  snapshot: BackgammonBoardSnapshot;
  turn: BackgammonColor;
  phase: BackgammonPhase;
  dice: [number, number] | null;
  remainingDice: number[];
  turnMoves: BackgammonStep[];
  moves: number;
  lastTurnSteps: BackgammonStep[];
  lastTurnColor: BackgammonColor | null;
  moveLogLength: number;
}

export interface BackgammonLogEntry {
  turnNumber: number;
  color: BackgammonColor;
  dice: [number, number];
  notation: string;
  passed?: boolean;
}

export interface BackgammonState {
  /** 24-length array: >0 white checkers, <0 black checkers */
  points: number[];
  bar: { white: number; black: number };
  borneOff: { white: number; black: number };
  turn: BackgammonColor;
  phase: BackgammonPhase;
  dice: [number, number] | null;
  remainingDice: number[];
  turnMoves: BackgammonStep[];
  lastTurnSteps: BackgammonStep[];
  lastTurnColor: BackgammonColor | null;
  passedNotice: BackgammonColor | null;
  mode: BackgammonMode;
  difficulty: BackgammonDifficulty;
  playerColor: BackgammonColor;
  winner: BackgammonColor | null;
  winType: BackgammonWinType | null;
  moves: number;
  moveLog: BackgammonLogEntry[];
  history: BackgammonHistoryEntry[];
}

export function oppositeColor(color: BackgammonColor): BackgammonColor {
  return color === "white" ? "black" : "white";
}

export function createInitialBoard(): BackgammonBoardSnapshot {
  const points = new Array<number>(24).fill(0);
  // White moves 23 -> 0 (points 24 -> 1)
  points[23] = 2;
  points[12] = 5;
  points[7] = 3;
  points[5] = 5;
  // Black moves 0 -> 23 (points 1 -> 24)
  points[0] = -2;
  points[11] = -5;
  points[16] = -3;
  points[18] = -5;

  return {
    points,
    bar: { white: 0, black: 0 },
    borneOff: { white: 0, black: 0 },
  };
}

export function createNewBackgammon(
  mode: BackgammonMode = "ai",
  difficulty: BackgammonDifficulty = "medium",
  playerColor: BackgammonColor = "white",
): BackgammonState {
  const init = createInitialBoard();
  return {
    points: init.points,
    bar: init.bar,
    borneOff: init.borneOff,
    turn: "white",
    phase: "rolling",
    dice: null,
    remainingDice: [],
    turnMoves: [],
    lastTurnSteps: [],
    lastTurnColor: null,
    passedNotice: null,
    mode,
    difficulty,
    playerColor,
    winner: null,
    winType: null,
    moves: 0,
    moveLog: [],
    history: [],
  };
}

export function isValidBackgammonState(raw: unknown): raw is BackgammonState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<BackgammonState>;
  if (!Array.isArray(s.points) || s.points.length !== 24) return false;
  if (!s.bar || typeof s.bar.white !== "number" || typeof s.bar.black !== "number") return false;
  if (!s.borneOff || typeof s.borneOff.white !== "number" || typeof s.borneOff.black !== "number") {
    return false;
  }
  if (s.turn !== "white" && s.turn !== "black") return false;
  if (s.phase !== "rolling" && s.phase !== "moving" && s.phase !== "finished") return false;
  if (s.mode !== "ai" && s.mode !== "pvp") return false;
  return true;
}

export function cloneBoard(b: BackgammonBoardSnapshot): BackgammonBoardSnapshot {
  return {
    points: [...b.points],
    bar: { white: b.bar.white, black: b.bar.black },
    borneOff: { white: b.borneOff.white, black: b.borneOff.black },
  };
}

export function getCheckerCount(board: BackgammonBoardSnapshot, idx: number, color: BackgammonColor): number {
  const v = board.points[idx];
  return color === "white" ? (v > 0 ? v : 0) : v < 0 ? -v : 0;
}

export function canLandOn(board: BackgammonBoardSnapshot, idx: number, color: BackgammonColor): boolean {
  if (idx < 0 || idx > 23) return false;
  const v = board.points[idx];
  if (color === "white") return v >= -1;
  return v <= 1;
}

export function isAllInHomeBoard(board: BackgammonBoardSnapshot, color: BackgammonColor): boolean {
  if (board.bar[color] > 0) return false;
  if (color === "white") {
    for (let i = 6; i < 24; i++) {
      if (board.points[i] > 0) return false;
    }
    return true;
  }
  for (let i = 0; i < 18; i++) {
    if (board.points[i] < 0) return false;
  }
  return true;
}

export function calculatePipCount(board: BackgammonBoardSnapshot, color: BackgammonColor): number {
  let pips = board.bar[color] * 25;
  if (color === "white") {
    for (let i = 0; i < 24; i++) {
      if (board.points[i] > 0) {
        pips += board.points[i] * (i + 1);
      }
    }
  } else {
    for (let i = 0; i < 24; i++) {
      if (board.points[i] < 0) {
        pips += -board.points[i] * (24 - i);
      }
    }
  }
  return pips;
}

export function applyStepToBoard(
  board: BackgammonBoardSnapshot,
  step: BackgammonStep,
  color: BackgammonColor,
): BackgammonBoardSnapshot {
  const next = cloneBoard(board);
  const sign = color === "white" ? 1 : -1;
  const opp = oppositeColor(color);

  if (step.from === "bar") {
    next.bar[color] -= 1;
  } else {
    next.points[step.from] -= sign;
  }

  if (step.to === "off") {
    next.borneOff[color] += 1;
  } else {
    if (step.hit) {
      next.points[step.to] = sign;
      next.bar[opp] += 1;
    } else {
      next.points[step.to] += sign;
    }
  }

  return next;
}

/**
 * Generate all single-die legal steps for a given board, color, and die value (1..6).
 */
export function getSingleDieSteps(
  board: BackgammonBoardSnapshot,
  color: BackgammonColor,
  die: number,
): BackgammonStep[] {
  const steps: BackgammonStep[] = [];
  const sign = color === "white" ? 1 : -1;

  // Must enter from bar first
  if (board.bar[color] > 0) {
    const dest = color === "white" ? 24 - die : die - 1;
    if (canLandOn(board, dest, color)) {
      const hit = board.points[dest] === -sign;
      steps.push({ from: "bar", to: dest, die, hit });
    }
    return steps;
  }

  const canBearOff = isAllInHomeBoard(board, color);

  if (color === "white") {
    // Highest occupied point in home board (0..5)
    let highestHome = -1;
    if (canBearOff) {
      for (let i = 5; i >= 0; i--) {
        if (board.points[i] > 0) {
          highestHome = i;
          break;
        }
      }
    }

    for (let i = 0; i < 24; i++) {
      if (board.points[i] <= 0) continue;
      const dest = i - die;
      if (dest >= 0) {
        if (canLandOn(board, dest, "white")) {
          steps.push({
            from: i,
            to: dest,
            die,
            hit: board.points[dest] === -1,
          });
        }
      } else if (canBearOff) {
        // Exact bear-off (dest === -1) or overshoot from highest occupied point
        if (dest === -1 || i === highestHome) {
          steps.push({ from: i, to: "off", die, hit: false });
        }
      }
    }
  } else {
    // Black moves 0 -> 23, home board 18..23
    // Highest distance point in home board is lowest index in 18..23
    let furthestHome = 24;
    if (canBearOff) {
      for (let i = 18; i <= 23; i++) {
        if (board.points[i] < 0) {
          furthestHome = i;
          break;
        }
      }
    }

    for (let i = 0; i < 24; i++) {
      if (board.points[i] >= 0) continue;
      const dest = i + die;
      if (dest <= 23) {
        if (canLandOn(board, dest, "black")) {
          steps.push({
            from: i,
            to: dest,
            die,
            hit: board.points[dest] === 1,
          });
        }
      } else if (canBearOff) {
        if (dest === 24 || i === furthestHome) {
          steps.push({ from: i, to: "off", die, hit: false });
        }
      }
    }
  }

  return steps;
}

export interface TurnSequence {
  steps: BackgammonStep[];
  board: BackgammonBoardSnapshot;
}

function boardKey(b: BackgammonBoardSnapshot): string {
  return `${b.points.join(",")}|${b.bar.white},${b.bar.black}|${b.borneOff.white},${b.borneOff.black}`;
}

/**
 * Generates all maximal legal turn sequences from the given board and remaining dice.
 * Enforces official Backgammon rules:
 * 1. Must use the maximum possible number of dice.
 * 2. If only 1 of 2 distinct dice can be played, must use the higher die.
 */
export function getLegalTurnSequences(
  board: BackgammonBoardSnapshot,
  color: BackgammonColor,
  remainingDice: number[],
): TurnSequence[] {
  if (remainingDice.length === 0) return [];

  const isDoubles = remainingDice.length > 2 || (remainingDice.length === 2 && remainingDice[0] === remainingDice[1]);
  const allSequences: TurnSequence[] = [];
  let maxLen = 0;

  if (isDoubles) {
    const die = remainingDice[0];
    const maxCount = remainingDice.length;
    const seenAtDepth = new Set<string>();

    const dfs = (curBoard: BackgammonBoardSnapshot, steps: BackgammonStep[], depth: number) => {
      if (depth === maxCount) {
        if (depth >= maxLen) {
          maxLen = depth;
          allSequences.push({ steps, board: curBoard });
        }
        return;
      }

      const nextSteps = getSingleDieSteps(curBoard, color, die);
      if (nextSteps.length === 0) {
        if (steps.length > 0 && steps.length >= maxLen) {
          maxLen = steps.length;
          allSequences.push({ steps, board: curBoard });
        }
        return;
      }

      for (const st of nextSteps) {
        const nb = applyStepToBoard(curBoard, st, color);
        const stateSig = `${depth + 1}:${boardKey(nb)}`;
        // For doubles, avoid exponential blowup of identical intermediate states
        if (depth + 1 < maxCount) {
          if (seenAtDepth.has(stateSig)) continue;
          seenAtDepth.add(stateSig);
        }
        dfs(nb, [...steps, st], depth + 1);
      }
    };

    dfs(board, [], 0);
  } else {
    // 1 or 2 distinct dice
    const dfs = (curBoard: BackgammonBoardSnapshot, diceLeft: number[], steps: BackgammonStep[]) => {
      if (diceLeft.length === 0) {
        if (steps.length >= maxLen) {
          maxLen = steps.length;
          allSequences.push({ steps, board: curBoard });
        }
        return;
      }

      let anyMoved = false;
      const triedDice = new Set<number>();

      for (let idx = 0; idx < diceLeft.length; idx++) {
        const d = diceLeft[idx];
        if (triedDice.has(d)) continue;
        triedDice.add(d);

        const nextSteps = getSingleDieSteps(curBoard, color, d);
        if (nextSteps.length === 0) continue;

        anyMoved = true;
        const nextDice = [...diceLeft.slice(0, idx), ...diceLeft.slice(idx + 1)];
        for (const st of nextSteps) {
          const nb = applyStepToBoard(curBoard, st, color);
          dfs(nb, nextDice, [...steps, st]);
        }
      }

      if (!anyMoved && steps.length > 0 && steps.length >= maxLen) {
        maxLen = steps.length;
        allSequences.push({ steps, board: curBoard });
      }
    };

    dfs(board, remainingDice, []);
  }

  if (maxLen === 0) return [];

  let filtered = allSequences.filter((seq) => seq.steps.length === maxLen);

  // Official rule: if 2 distinct dice remain and only 1 can be played, must play the larger die
  if (maxLen === 1 && remainingDice.length === 2 && remainingDice[0] !== remainingDice[1]) {
    const highDie = Math.max(remainingDice[0], remainingDice[1]);
    const highOnly = filtered.filter((seq) => seq.steps[0].die === highDie);
    if (highOnly.length > 0) {
      filtered = highOnly;
    }
  }

  return filtered;
}

/**
 * Returns all legal clickable moves from a given source location (including multi-die combined moves
 * for the same checker, such as moving 1 checker by d1 then d2 in one click).
 */
export function getLegalMovesFrom(
  state: BackgammonState,
  from: number | "bar",
): BackgammonMoveOption[] {
  if (state.phase !== "moving" || state.remainingDice.length === 0) return [];

  const board: BackgammonBoardSnapshot = {
    points: state.points,
    bar: state.bar,
    borneOff: state.borneOff,
  };

  const sequences = getLegalTurnSequences(board, state.turn, state.remainingDice);
  if (sequences.length === 0) return [];

  const byDest = new Map<string, BackgammonMoveOption>();

  for (const seq of sequences) {
    if (seq.steps[0].from !== from) continue;

    // 1. Single-step move (first step of sequence)
    const first = seq.steps[0];
    const k1 = String(first.to);
    if (!byDest.has(k1)) {
      byDest.set(k1, { from, to: first.to, steps: [first] });
    }

    // 2. Chained moves of the SAME checker across consecutive steps in the sequence
    let curLoc: PointLoc = first.to;
    const chain: BackgammonStep[] = [first];
    for (let i = 1; i < seq.steps.length; i++) {
      const st = seq.steps[i];
      if (curLoc === "off" || st.from !== curLoc) break;
      chain.push(st);
      curLoc = st.to;
      const kc = String(curLoc);
      // Prefer shorter chains or chains with hits if same destination
      const existing = byDest.get(kc);
      if (!existing || (chain.some((c) => c.hit) && !existing.steps.some((c) => c.hit))) {
        byDest.set(kc, { from, to: curLoc, steps: [...chain] });
      }
    }
  }

  return Array.from(byDest.values());
}

/**
 * Returns all source locations that have at least one legal move right now.
 */
export function getMovableSources(state: BackgammonState): Array<number | "bar"> {
  if (state.phase !== "moving" || state.remainingDice.length === 0) return [];
  const board: BackgammonBoardSnapshot = {
    points: state.points,
    bar: state.bar,
    borneOff: state.borneOff,
  };
  const sequences = getLegalTurnSequences(board, state.turn, state.remainingDice);
  const sources = new Set<number | "bar">();
  for (const seq of sequences) {
    sources.add(seq.steps[0].from);
  }
  return Array.from(sources);
}

export function formatStepNotation(step: BackgammonStep): string {
  const fromStr = step.from === "bar" ? "Bar" : String(step.from + 1);
  const toStr = step.to === "off" ? "Off" : String(step.to + 1);
  return `${fromStr}/${toStr}${step.hit ? "*" : ""}`;
}

export function formatTurnNotation(steps: BackgammonStep[]): string {
  if (steps.length === 0) return "—";
  return steps.map(formatStepNotation).join(" ");
}

function determineWinType(board: BackgammonBoardSnapshot, winner: BackgammonColor): BackgammonWinType {
  const loser = oppositeColor(winner);
  if (board.borneOff[loser] > 0) return "normal";
  if (board.bar[loser] > 0) return "backgammon";
  // Check if loser has any checker in winner's home board
  if (winner === "white") {
    for (let i = 0; i < 6; i++) {
      if (board.points[i] < 0) return "backgammon";
    }
  } else {
    for (let i = 18; i < 24; i++) {
      if (board.points[i] > 0) return "backgammon";
    }
  }
  return "gammon";
}

function pushHistory(state: BackgammonState): BackgammonHistoryEntry[] {
  const entry: BackgammonHistoryEntry = {
    snapshot: cloneBoard({
      points: state.points,
      bar: state.bar,
      borneOff: state.borneOff,
    }),
    turn: state.turn,
    phase: state.phase,
    dice: state.dice ? [state.dice[0], state.dice[1]] : null,
    remainingDice: [...state.remainingDice],
    turnMoves: [...state.turnMoves],
    moves: state.moves,
    lastTurnSteps: [...state.lastTurnSteps],
    lastTurnColor: state.lastTurnColor,
    moveLogLength: state.moveLog.length,
  };
  const next = [...state.history, entry];
  return next.length > 160 ? next.slice(next.length - 160) : next;
}

export function rollDice(state: BackgammonState, fixedDice?: [number, number]): BackgammonState {
  if (state.phase !== "rolling") return state;

  const d1 = fixedDice ? fixedDice[0] : Math.floor(Math.random() * 6) + 1;
  const d2 = fixedDice ? fixedDice[1] : Math.floor(Math.random() * 6) + 1;
  const remainingDice = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];

  const board: BackgammonBoardSnapshot = {
    points: state.points,
    bar: state.bar,
    borneOff: state.borneOff,
  };

  const legal = getLegalTurnSequences(board, state.turn, remainingDice);
  const history = pushHistory(state);

  if (legal.length === 0) {
    // No legal moves: auto-pass turn
    const nextMoves = state.moves + 1;
    const logEntry: BackgammonLogEntry = {
      turnNumber: nextMoves,
      color: state.turn,
      dice: [d1, d2],
      notation: "—",
      passed: true,
    };
    return {
      ...state,
      turn: oppositeColor(state.turn),
      phase: "rolling",
      dice: [d1, d2],
      remainingDice: [],
      turnMoves: [],
      passedNotice: state.turn,
      moves: nextMoves,
      moveLog: [...state.moveLog, logEntry],
      history,
    };
  }

  return {
    ...state,
    phase: "moving",
    dice: [d1, d2],
    remainingDice,
    turnMoves: [],
    passedNotice: null,
    history,
  };
}

/**
 * Applies one or more steps (from a BackgammonMoveOption) to the current state.
 * Automatically ends the turn when all remaining dice are used or no further moves exist.
 */
export function applyBackgammonSteps(
  state: BackgammonState,
  stepsToApply: BackgammonStep[],
): BackgammonState | null {
  if (state.phase !== "moving" || stepsToApply.length === 0) return null;

  let curBoard: BackgammonBoardSnapshot = {
    points: [...state.points],
    bar: { ...state.bar },
    borneOff: { ...state.borneOff },
  };
  let nextDice = [...state.remainingDice];

  for (const st of stepsToApply) {
    const idx = nextDice.indexOf(st.die);
    if (idx === -1) return null;
    nextDice.splice(idx, 1);
    curBoard = applyStepToBoard(curBoard, st, state.turn);
  }

  const history = pushHistory(state);
  const turnMoves = [...state.turnMoves, ...stepsToApply];

  // Check win condition (all 15 checkers borne off)
  if (curBoard.borneOff[state.turn] >= 15) {
    const winType = determineWinType(curBoard, state.turn);
    const nextMoves = state.moves + 1;
    const logEntry: BackgammonLogEntry = {
      turnNumber: nextMoves,
      color: state.turn,
      dice: state.dice ?? [1, 1],
      notation: formatTurnNotation(turnMoves),
    };
    return {
      ...state,
      points: curBoard.points,
      bar: curBoard.bar,
      borneOff: curBoard.borneOff,
      phase: "finished",
      remainingDice: [],
      turnMoves: [],
      lastTurnSteps: turnMoves,
      lastTurnColor: state.turn,
      winner: state.turn,
      winType,
      moves: nextMoves,
      moveLog: [...state.moveLog, logEntry],
      history,
    };
  }

  // Check if more moves are available with remaining dice
  const moreLegal = nextDice.length > 0 ? getLegalTurnSequences(curBoard, state.turn, nextDice) : [];

  if (moreLegal.length === 0) {
    const nextMoves = state.moves + 1;
    const logEntry: BackgammonLogEntry = {
      turnNumber: nextMoves,
      color: state.turn,
      dice: state.dice ?? [1, 1],
      notation: formatTurnNotation(turnMoves),
    };
    return {
      ...state,
      points: curBoard.points,
      bar: curBoard.bar,
      borneOff: curBoard.borneOff,
      turn: oppositeColor(state.turn),
      phase: "rolling",
      remainingDice: [],
      turnMoves: [],
      lastTurnSteps: turnMoves,
      lastTurnColor: state.turn,
      passedNotice: null,
      moves: nextMoves,
      moveLog: [...state.moveLog, logEntry],
      history,
    };
  }

  return {
    ...state,
    points: curBoard.points,
    bar: curBoard.bar,
    borneOff: curBoard.borneOff,
    remainingDice: nextDice,
    turnMoves,
    history,
  };
}

export function undoBackgammon(state: BackgammonState, steps = 1): BackgammonState {
  if (state.history.length === 0) return state;
  const count = Math.min(steps, state.history.length);
  const targetIdx = state.history.length - count;
  const entry = state.history[targetIdx];

  return {
    ...state,
    points: [...entry.snapshot.points],
    bar: { ...entry.snapshot.bar },
    borneOff: { ...entry.snapshot.borneOff },
    turn: entry.turn,
    phase: entry.phase,
    dice: entry.dice ? [entry.dice[0], entry.dice[1]] : null,
    remainingDice: [...entry.remainingDice],
    turnMoves: [...entry.turnMoves],
    lastTurnSteps: [...entry.lastTurnSteps],
    lastTurnColor: entry.lastTurnColor,
    passedNotice: null,
    winner: null,
    winType: null,
    moves: entry.moves,
    moveLog: state.moveLog.slice(0, entry.moveLogLength),
    history: state.history.slice(0, targetIdx),
  };
}

// ============================================================
// AI Engine (Heuristic Evaluation + Expectiminimax for Master)
// ============================================================

function hasContact(board: BackgammonBoardSnapshot): boolean {
  if (board.bar.white > 0 || board.bar.black > 0) return true;
  let maxWhite = -1;
  let minBlack = 24;
  for (let i = 0; i < 24; i++) {
    if (board.points[i] > 0 && i > maxWhite) maxWhite = i;
    if (board.points[i] < 0 && i < minBlack) minBlack = i;
  }
  return maxWhite > minBlack;
}

/**
 * Counts how many of the 36 two-dice combinations allow `attacker` to hit a blot at `targetIdx`.
 */
function countHittingRolls(
  board: BackgammonBoardSnapshot,
  targetIdx: number,
  attacker: BackgammonColor,
): number {
  const dir = attacker === "white" ? -1 : 1; // white moves decreasing, black moves increasing
  let hits = 0;

  // Check if attacker has checkers on the bar
  const attackerOnBar = board.bar[attacker] > 0;
  const barDist = attacker === "white" ? 24 - targetIdx : targetIdx + 1;

  for (let d1 = 1; d1 <= 6; d1++) {
    for (let d2 = 1; d2 <= 6; d2++) {
      if (attackerOnBar) {
        if (barDist === d1 || barDist === d2) {
          hits++;
          continue;
        }
        // Only if bar has 1 checker can the second die hit after entering
        if (board.bar[attacker] === 1 && barDist === d1 + d2) {
          const mid1 = attacker === "white" ? 24 - d1 : d1 - 1;
          const mid2 = attacker === "white" ? 24 - d2 : d2 - 1;
          if (canLandOn(board, mid1, attacker) || canLandOn(board, mid2, attacker)) {
            hits++;
          }
        }
        continue;
      }

      // Direct hit with d1 or d2
      const src1 = targetIdx - dir * d1;
      if (src1 >= 0 && src1 <= 23 && getCheckerCount(board, src1, attacker) > 0) {
        hits++;
        continue;
      }
      const src2 = targetIdx - dir * d2;
      if (src2 >= 0 && src2 <= 23 && getCheckerCount(board, src2, attacker) > 0) {
        hits++;
        continue;
      }

      // Combined hit d1 + d2
      const srcSum = targetIdx - dir * (d1 + d2);
      if (srcSum >= 0 && srcSum <= 23 && getCheckerCount(board, srcSum, attacker) > 0) {
        const mid1 = srcSum + dir * d1;
        const mid2 = srcSum + dir * d2;
        if (canLandOn(board, mid1, attacker) || canLandOn(board, mid2, attacker)) {
          hits++;
          continue;
        }
      }

      // Doubles 3*d or 4*d
      if (d1 === d2) {
        const src3 = targetIdx - dir * (3 * d1);
        if (
          src3 >= 0 &&
          src3 <= 23 &&
          getCheckerCount(board, src3, attacker) > 0 &&
          canLandOn(board, src3 + dir * d1, attacker) &&
          canLandOn(board, src3 + dir * 2 * d1, attacker)
        ) {
          hits++;
          continue;
        }
      }
    }
  }

  return hits;
}

/**
 * Evaluates `board` from the perspective of `color` (higher is better).
 */
export function evaluateBoard(board: BackgammonBoardSnapshot, color: BackgammonColor): number {
  const opp = oppositeColor(color);

  if (board.borneOff[color] >= 15) {
    const wt = determineWinType(board, color);
    return wt === "backgammon" ? 12000 : wt === "gammon" ? 11000 : 10000;
  }
  if (board.borneOff[opp] >= 15) {
    const wt = determineWinType(board, opp);
    return wt === "backgammon" ? -12000 : wt === "gammon" ? -11000 : -10000;
  }

  const myPips = calculatePipCount(board, color);
  const oppPips = calculatePipCount(board, opp);
  const contact = hasContact(board);

  let score = 0;

  if (!contact) {
    // Pure race / bear-off phase
    score += (oppPips - myPips) * 7.2;
    score += board.borneOff[color] * 32;
    score -= board.borneOff[opp] * 32;

    // Penalize empty gaps and heavy stacks during bear-off, and reward clearing highest points
    const homeStart = color === "white" ? 0 : 18;
    const homeEnd = color === "white" ? 5 : 23;
    let highestOccupied = -1;
    let occupiedPoints = 0;
    for (let i = homeStart; i <= homeEnd; i++) {
      const cnt = getCheckerCount(board, i, color);
      if (cnt > 0) {
        occupiedPoints++;
        const dist = color === "white" ? i + 1 : 24 - i;
        if (dist > highestOccupied) highestOccupied = dist;
        if (cnt > 3) score -= (cnt - 3) * 4.5;
      }
    }
    // Slight preference for smooth distribution without wasted pips on point 1
    const aceIdx = color === "white" ? 0 : 23;
    const aceCount = getCheckerCount(board, aceIdx, color);
    if (aceCount > 2 && highestOccupied > 2) score -= (aceCount - 2) * 3.5;
    score += occupiedPoints * 2.5;
    return score;
  }

  // Contact phase
  // 1. Pip race & bear-off
  score += (oppPips - myPips) * 1.4;
  score += board.borneOff[color] * 24;
  score -= board.borneOff[opp] * 24;

  // 2. Bar advantage (hitting opponent is huge, being on bar is bad)
  let myHomeMade = 0;
  let oppHomeMade = 0;
  for (let offset = 0; offset < 6; offset++) {
    const myIdx = color === "white" ? offset : 23 - offset;
    const oppIdx = opp === "white" ? offset : 23 - offset;
    if (getCheckerCount(board, myIdx, color) >= 2) myHomeMade++;
    if (getCheckerCount(board, oppIdx, opp) >= 2) oppHomeMade++;
  }

  score += board.bar[opp] * (38 + myHomeMade * 11);
  score -= board.bar[color] * (42 + oppHomeMade * 12);

  // 3. Made points, primes, anchors, blots, and stacks
  let myPrime = 0;
  let maxMyPrime = 0;
  let oppPrime = 0;
  let maxOppPrime = 0;

  // Important point weights (by distance from bearing off: 1..24)
  const pointValue = (dist: number): number => {
    if (dist === 5) return 22; // Golden 5-point
    if (dist === 7) return 18; // Bar point
    if (dist === 4) return 16;
    if (dist === 6) return 15;
    if (dist === 3) return 12;
    if (dist === 8) return 11;
    if (dist === 2) return 8;
    if (dist === 1) return 4;
    if (dist >= 19 && dist <= 22) return 14; // Strong anchor in opponent's home
    if (dist === 23 || dist === 24) return 8; // Back anchor
    return 6;
  };

  for (let i = 0; i < 24; i++) {
    const myCnt = getCheckerCount(board, i, color);
    const oppCnt = getCheckerCount(board, i, opp);
    const myDist = color === "white" ? i + 1 : 24 - i;
    const oppDist = opp === "white" ? i + 1 : 24 - i;

    if (myCnt >= 2) {
      myPrime++;
      if (myPrime > maxMyPrime) maxMyPrime = myPrime;
      score += pointValue(myDist);
      if (myCnt > 4) score -= (myCnt - 4) * 3.5; // Avoid heavy candlesticks
    } else {
      myPrime = 0;
    }

    if (oppCnt >= 2) {
      oppPrime++;
      if (oppPrime > maxOppPrime) maxOppPrime = oppPrime;
      score -= pointValue(oppDist) * 0.85;
    } else {
      oppPrime = 0;
    }

    // Blot exposure evaluation
    if (myCnt === 1) {
      const hitRolls = countHittingRolls(board, i, opp);
      if (hitRolls > 0) {
        // Losing a checker closer to home hurts more (more pips lost)
        const pipLossFactor = 0.7 + (25 - myDist) / 24;
        const danger = (hitRolls / 36) * (36 + oppHomeMade * 8) * pipLossFactor;
        score -= danger;
      } else {
        score -= 2; // Slight preference for safe points
      }
    }

    if (oppCnt === 1) {
      const hitRolls = countHittingRolls(board, i, color);
      if (hitRolls > 0) {
        const pipGainFactor = 0.7 + (25 - oppDist) / 24;
        score += (hitRolls / 36) * (24 + myHomeMade * 6) * pipGainFactor;
      }
    }
  }

  // Prime bonus (3+ consecutive made points), scaled by whether opponent has checkers trapped behind it
  let oppTrapped = board.bar[opp] > 0 ? 2 : 0;
  let myTrapped = board.bar[color] > 0 ? 2 : 0;
  for (let i = 0; i < 6; i++) {
    const myHomeIdx = color === "white" ? i : 23 - i;
    const oppHomeIdx = opp === "white" ? i : 23 - i;
    if (getCheckerCount(board, myHomeIdx, opp) > 0) oppTrapped += getCheckerCount(board, myHomeIdx, opp);
    if (getCheckerCount(board, oppHomeIdx, color) > 0) myTrapped += getCheckerCount(board, oppHomeIdx, color);
  }
  const myPrimeMult = oppTrapped > 0 ? 1.35 : 0.65;
  const oppPrimeMult = myTrapped > 0 ? 1.35 : 0.65;
  if (maxMyPrime >= 3) score += (maxMyPrime - 2) * (maxMyPrime - 1) * 10 * myPrimeMult;
  if (maxOppPrime >= 3) score -= (maxOppPrime - 2) * (maxOppPrime - 1) * 9 * oppPrimeMult;

  return score;
}

function deduplicateSequences(sequences: TurnSequence[]): TurnSequence[] {
  const map = new Map<string, TurnSequence>();
  for (const seq of sequences) {
    const k = boardKey(seq.board);
    if (!map.has(k)) {
      map.set(k, seq);
    }
  }
  return Array.from(map.values());
}

const ALL_DICE_ROLLS: Array<{ dice: [number, number]; weight: number }> = (() => {
  const rolls: Array<{ dice: [number, number]; weight: number }> = [];
  for (let d1 = 1; d1 <= 6; d1++) {
    for (let d2 = d1; d2 <= 6; d2++) {
      rolls.push({ dice: [d1, d2], weight: d1 === d2 ? 1 / 36 : 2 / 36 });
    }
  }
  return rolls;
})();

/**
 * Finds the best full-turn move sequence for the current player given the current remaining dice.
 */
export function findBestBackgammonTurn(
  state: BackgammonState,
  difficulty: BackgammonDifficulty = state.difficulty,
): BackgammonStep[] | null {
  if (state.phase !== "moving" || state.remainingDice.length === 0) return null;

  const board: BackgammonBoardSnapshot = {
    points: state.points,
    bar: state.bar,
    borneOff: state.borneOff,
  };

  const rawSeqs = getLegalTurnSequences(board, state.turn, state.remainingDice);
  if (rawSeqs.length === 0) return null;

  const uniqueSeqs = deduplicateSequences(rawSeqs);
  if (uniqueSeqs.length === 1) return uniqueSeqs[0].steps;

  const color = state.turn;
  const scored = uniqueSeqs.map((seq) => ({
    seq,
    score: evaluateBoard(seq.board, color),
  }));
  scored.sort((a, b) => b.score - a.score);

  if (difficulty === "easy") {
    const pool = scored.slice(0, Math.min(5, scored.length));
    const pick = pool[Math.floor(Math.random() * pool.length)];
    return pick.seq.steps;
  }

  if (difficulty === "medium") {
    const topScore = scored[0].score;
    const pool = scored.filter((item) => item.score >= topScore - 18).slice(0, 3);
    const pick = pool[Math.floor(Math.random() * pool.length)];
    return pick.seq.steps;
  }

  // Hard & Master: 2-ply Expectiminimax over top candidates and all 21 opponent dice rolls
  const maxCands = difficulty === "master" ? 12 : 5;
  const timeBudgetMs = difficulty === "master" ? 1000 : 380;
  const deadline = Date.now() + timeBudgetMs;

  const candidates = scored.slice(0, Math.min(maxCands, scored.length));
  const opp = oppositeColor(color);
  let bestSeq = candidates[0].seq;
  let bestExpected = -Infinity;

  for (let ci = 0; ci < candidates.length; ci++) {
    if (ci >= 2 && Date.now() > deadline) break;
    const cand = candidates[ci];
    if (cand.seq.board.borneOff[color] >= 15) {
      return cand.seq.steps;
    }

    let expected = 0;
    for (const roll of ALL_DICE_ROLLS) {
      const oppDice = roll.dice[0] === roll.dice[1]
        ? [roll.dice[0], roll.dice[0], roll.dice[0], roll.dice[0]]
        : [roll.dice[0], roll.dice[1]];

      const oppSeqs = deduplicateSequences(getLegalTurnSequences(cand.seq.board, opp, oppDice));
      if (oppSeqs.length === 0) {
        expected += roll.weight * evaluateBoard(cand.seq.board, color);
      } else {
        // Opponent picks the move that minimizes `color`'s score
        let worstForMe = Infinity;
        for (const oSeq of oppSeqs) {
          const val = evaluateBoard(oSeq.board, color);
          if (val < worstForMe) worstForMe = val;
        }
        expected += roll.weight * worstForMe;
      }
    }

    if (expected > bestExpected) {
      bestExpected = expected;
      bestSeq = cand.seq;
    }
  }

  return bestSeq.steps;
}
