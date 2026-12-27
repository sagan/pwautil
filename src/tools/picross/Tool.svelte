<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import {
    formatDuration,
    loadOrCreateGameSession,
    persistGameSession,
    startNewGameSessionId,
  } from "../../lib/games/game-session";
  import GameToolbarControls from "../../lib/games/GameToolbarControls.svelte";
  import { gameFullscreen } from "../../lib/games/fullscreen.svelte";
  import {
    playErrorSound,
    playFlagSound,
    playTileSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import {
    analyzeLineStatus,
    applyAutoCrossOnLine,
    autoCrossAllCompletedLines,
    cloneGrid,
    computeCluesFromSolution,
    countFilledCells,
    countTargetFilledCells,
    createBlankCustomPicross,
    createCheckpoint,
    createEmptyGrid,
    exportAsJsonFormat,
    exportAsNonFormat,
    exportGridAsAscii,
    generatePicross,
    getCol,
    isPicrossComplete,
    isValidPicrossState,
    normalizePicrossState,
    parsePicrossImport,
    solvePicross,
    type CellState,
    type PicrossCheckpoint,
    type PicrossDifficulty,
    type PicrossState,
  } from "./engine";
  import {
    findMistakeCells,
    findNextPicrossHint,
    formatLineLabel,
    renderHintTemplate,
    type PicrossHint,
  } from "./hint-engine";
  import {
    createStateFromBankPuzzle,
    decodeGoalGrid,
    getDefaultBankPuzzle,
    loadSolvedBankIds,
    markBankPuzzleSolved,
    PUZZLE_BANK,
    type BankDifficulty,
    type BankPuzzle,
  } from "./puzzle-bank";

  const TOOL_ID = "picross" as const;

  type InputMode = "fill" | "cross" | "erase";

  interface DragState {
    active: boolean;
    targetValue: CellState;
    startR: number;
    startC: number;
    lastR: number;
    lastC: number;
    axis: "row" | "col" | null;
    count: number;
    startedOnCell: CellState;
    modifiedCoords: Array<[number, number]>;
  }

  let game = $state<PicrossState>(createStateFromBankPuzzle(getDefaultBankPuzzle()));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let inputMode = $state<InputMode>("fill");
  let hovered = $state<[number, number] | null>(null);
  let selected = $state<[number, number] | null>(null);
  let statusNotice = $state("");
  let showBank = $state(false);
  let bankFilter = $state<"all" | BankDifficulty>("all");
  let bankSearch = $state("");
  let solvedBankIds = $state<Set<string>>(new Set());
  let showImport = $state(false);
  let importText = $state("");
  let showCopyMenu = $state(false);
  let checkpointInput = $state("");
  let checkpointsExpanded = $state(true);
  let activeHint = $state<PicrossHint | null>(null);
  let showHintExplain = $state(false);
  let mistakeCells = $state<Set<string>>(new Set());
  let boardScrollEl = $state<HTMLDivElement | null>(null);
  let stageSize = $state({ w: 0, h: 0 });
  let drag = $state<DragState>({
    active: false,
    targetValue: 1,
    startR: -1,
    startC: -1,
    lastR: -1,
    lastC: -1,
    axis: null,
    count: 0,
    startedOnCell: 0,
    modifiedCoords: [],
  });

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  function showToast(msg: string, durationMs = 2800) {
    if (toastTimer) clearTimeout(toastTimer);
    statusNotice = msg;
    toastTimer = setTimeout(() => {
      statusNotice = "";
      toastTimer = null;
    }, durationMs);
  }

  function clearToast() {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    statusNotice = "";
  }

  function clearHint() {
    activeHint = null;
    showHintExplain = false;
  }

  function diffLabel(d: PicrossDifficulty): string {
    return t(`game.picross.diff.${d}`);
  }

  function formatSavedTime(ts: number): string {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  }

  let filledCount = $derived(countFilledCells(game.grid));
  let targetFilledCount = $derived(countTargetFilledCells(game.rowClues));

  let bankCounts = $derived.by(() => {
    const counts: Record<"all" | BankDifficulty, number> = {
      all: PUZZLE_BANK.length,
      easy: 0,
      medium: 0,
      hard: 0,
      expert: 0,
    };
    for (const p of PUZZLE_BANK) counts[p.difficulty]++;
    return counts;
  });

  let filteredBankPuzzles = $derived.by(() => {
    const q = bankSearch.trim().toLowerCase();
    return PUZZLE_BANK.filter((p) => {
      if (bankFilter !== "all" && p.difficulty !== bankFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        `${p.cols}x${p.rows}`.includes(q) ||
        `${p.cols}×${p.rows}`.includes(q) ||
        p.source.toLowerCase().includes(q) ||
        (p.author?.toLowerCase().includes(q) ?? false)
      );
    });
  });

  let nextBankPuzzle = $derived.by(() => {
    if (!game.puzzleId) return null;
    const idx = PUZZLE_BANK.findIndex((p) => p.id === game.puzzleId);
    if (idx === -1) return null;
    for (let offset = 1; offset < PUZZLE_BANK.length; offset++) {
      const cand = PUZZLE_BANK[(idx + offset) % PUZZLE_BANK.length];
      if (!solvedBankIds.has(cand.id)) return cand;
    }
    return PUZZLE_BANK[(idx + 1) % PUZZLE_BANK.length];
  });

  let rowStatuses = $derived.by(() =>
    game.rowClues.map((clues, r) => analyzeLineStatus(game.grid[r], clues)),
  );

  let colStatuses = $derived.by(() =>
    game.colClues.map((clues, c) => analyzeLineStatus(getCol(game.grid, c), clues)),
  );

  let maxRowClueCount = $derived(
    Math.max(1, ...game.rowClues.map((c) => Math.max(1, c.length))),
  );

  let maxColClueCount = $derived(
    Math.max(1, ...game.colClues.map((c) => Math.max(1, c.length))),
  );

  let fullscreenSizing = $derived.by(() => {
    if (!gameFullscreen.active || stageSize.w < 120 || stageSize.h < 120) return null;
    const hasTwoDigitRowClue = game.rowClues.some((row) => row.some((n) => n >= 10));
    const rowClueCols = maxRowClueCount * (hasTwoDigitRowClue ? 0.68 : 0.56);
    const colClueRows = maxColClueCount * 0.56;
    const availW = Math.max(120, stageSize.w - 28);
    const availH = Math.max(120, stageSize.h - 24);
    const byW = availW / (game.cols + rowClueCols);
    const byH = availH / (game.rows + colClueRows);
    const cell = Math.floor(Math.max(14, Math.min(byW, byH, 108)));
    const clueFont = Math.max(10, Math.min(24, Math.round(cell * 0.44)));
    return { cell, clueFont };
  });

  $effect(() => {
    const el = boardScrollEl;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      stageSize = { w: rect.width, h: rect.height };
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  });

  let activeRow = $derived(hovered ? hovered[0] : selected ? selected[0] : -1);
  let activeCol = $derived(hovered ? hovered[1] : selected ? selected[1] : -1);

  let hintPrimaryMap = $derived.by(() => {
    const map = new Map<string, CellState>();
    if (!activeHint) return map;
    for (const act of activeHint.actions) {
      map.set(`${act.r},${act.c}`, act.state);
    }
    return map;
  });

  let hintSecondarySet = $derived.by(() => {
    const s = new Set<string>();
    if (!activeHint) return s;
    for (const [r, c] of activeHint.secondaryCells) s.add(`${r},${c}`);
    return s;
  });

  let hintTemplateVars = $derived.by(() => {
    if (!activeHint) return {};
    const m = activeHint.meta;
    return {
      ...m,
      line: formatLineLabel(m.lineType, m.lineIndex, t),
      actionLabel:
        m.actionType === "fill"
          ? t("game.picross.hint.actionFill")
          : t("game.picross.hint.actionCross"),
    };
  });

  let hintRuleName = $derived(
    activeHint ? t(`game.picross.hint.rule.${activeHint.ruleId}.name`) : "",
  );

  let hintSummary = $derived(
    activeHint
      ? renderHintTemplate(t(`game.picross.hint.rule.${activeHint.ruleId}.summary`), hintTemplateVars)
      : "",
  );

  let hintExplanation = $derived(
    activeHint
      ? renderHintTemplate(t(`game.picross.hint.rule.${activeHint.ruleId}.explain`), hintTemplateVars)
      : "",
  );

  let modeHintText = $derived.by(() => {
    if (game.customMode) return t("game.picross.customDrawHint");
    if (inputMode === "fill") return t("game.picross.fillHint");
    if (inputMode === "cross") return t("game.picross.crossHint");
    return t("game.picross.eraseHint");
  });

  function buildMeta(s: PicrossState) {
    const status = s.customMode
      ? t("game.picross.customEditing")
      : s.won
        ? t("game.status.won")
        : t("game.status.inProgress");
    return {
      summary: `${t("tool.picross.name")} · ${diffLabel(s.difficulty)} (${s.cols}×${s.rows}) · ${status}`,
      inputPreview: `${t("game.picross.filled")}: ${countFilledCells(s.grid)}/${countTargetFilledCells(s.rowClues)} | ${t("game.time")}: ${formatDuration(s.elapsedSeconds)}`,
      outputPreview: status,
    };
  }

  function scheduleSave(immediate = false) {
    if (!initialized || !docId) return;
    if (saveTimer) clearTimeout(saveTimer);
    const run = () => {
      saveTimer = null;
      const snap = $state.snapshot(game);
      void persistGameSession(TOOL_ID, docId, createdAt, snap, buildMeta(snap));
    };
    if (immediate) run();
    else saveTimer = setTimeout(run, 350);
  }

  function pushUndo() {
    clearHint();
    mistakeCells = new Set();
    const snap = { grid: cloneGrid($state.snapshot(game.grid)) };
    game.history = [...game.history.slice(-99), snap];
    game.redoHistory = [];
  }

  function syncCustomClues() {
    const sol = game.grid.map((row) => row.map((v) => (v === 1 ? 1 : 0)));
    const { rowClues, colClues } = computeCluesFromSolution(sol);
    game.rowClues = rowClues;
    game.colClues = colClues;
  }

  function startBankPuzzle(puzzle: BankPuzzle) {
    clearToast();
    clearHint();
    mistakeCells = new Set();
    showImport = false;
    showBank = false;
    selected = null;
    inputMode = "fill";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createStateFromBankPuzzle(puzzle, game.autoCrossCompleted);
    playFlagSound();
    scheduleSave(true);
  }

  function startNewRandom(
    diff: Exclude<PicrossDifficulty, "custom"> =
      game.difficulty === "custom" ? "medium" : game.difficulty,
  ) {
    clearToast();
    clearHint();
    mistakeCells = new Set();
    showImport = false;
    showBank = false;
    selected = null;
    inputMode = "fill";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    const prevAutoCross = game.autoCrossCompleted;
    const next = generatePicross(diff);
    next.autoCrossCompleted = prevAutoCross;
    game = next;
    scheduleSave(true);
  }

  function enterCustomMode(size = 10) {
    clearToast();
    clearHint();
    mistakeCells = new Set();
    selected = null;
    inputMode = "fill";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    const next = createBlankCustomPicross(size, size);
    next.autoCrossCompleted = game.autoCrossCompleted;
    game = next;
    scheduleSave(true);
  }

  function resizeCustomBoard(size: number) {
    if (!game.customMode) return;
    if (game.rows === size && game.cols === size) return;
    const next = createBlankCustomPicross(size, size);
    next.autoCrossCompleted = game.autoCrossCompleted;
    game = next;
    scheduleSave(true);
  }

  function lockCustomPuzzle() {
    clearHint();
    mistakeCells = new Set();
    const hasPattern = countFilledCells(game.grid) > 0;
    if (hasPattern) {
      syncCustomClues();
    }
    const target = countTargetFilledCells(game.rowClues);
    if (target === 0) {
      showToast(t("game.picross.customEmptyError"), 3200);
      playErrorSound();
      return;
    }

    const solved = solvePicross(game.rowClues, game.colClues, undefined, {
      checkUnique: true,
      maxNodes: 1500,
    });

    if (solved.status === "none") {
      showToast(t("game.picross.noSolution"), 3600);
      playErrorSound();
      return;
    }

    game.solution = solved.solution;
    game.grid = createEmptyGrid(game.rows, game.cols);
    game.customMode = false;
    game.won = false;
    game.elapsedSeconds = 0;
    game.history = [];
    game.redoHistory = [];
    game.checkpoints = [];
    showImport = false;

    if (solved.status === "unique") {
      showToast(t("game.picross.uniqueOk"));
    } else {
      showToast(t("game.picross.multiSolutionWarn"), 3800);
    }
    playFlagSound();
    scheduleSave(true);
  }

  function handleImportPuzzle() {
    const parsed = parsePicrossImport(importText);
    if (!parsed) {
      showToast(t("game.picross.importInvalid"), 3600);
      playErrorSound();
      return;
    }

    clearHint();
    mistakeCells = new Set();
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;

    if (parsed.patternGrid && game.customMode) {
      game = {
        rows: parsed.rows,
        cols: parsed.cols,
        rowClues: parsed.rowClues,
        colClues: parsed.colClues,
        grid: parsed.patternGrid,
        solution: null,
        difficulty: "custom",
        customMode: true,
        won: false,
        elapsedSeconds: 0,
        autoCrossCompleted: game.autoCrossCompleted,
        history: [],
        redoHistory: [],
        checkpoints: [],
      };
      showToast(t("game.picross.importedCustomHint"));
      playFlagSound();
      scheduleSave(true);
      return;
    }

    const solved = solvePicross(parsed.rowClues, parsed.colClues, undefined, {
      checkUnique: true,
      maxNodes: 1500,
    });
    if (solved.status === "none") {
      showToast(t("game.picross.noSolution"), 3600);
      playErrorSound();
      return;
    }

    game = {
      rows: parsed.rows,
      cols: parsed.cols,
      rowClues: parsed.rowClues,
      colClues: parsed.colClues,
      grid: createEmptyGrid(parsed.rows, parsed.cols),
      solution: solved.solution,
      difficulty: "custom",
      customMode: false,
      won: false,
      elapsedSeconds: 0,
      autoCrossCompleted: game.autoCrossCompleted,
      history: [],
      redoHistory: [],
      checkpoints: [],
    };
    showImport = false;
    importText = "";
    showToast(
      solved.status === "unique"
        ? t("game.picross.importSuccessUnique")
        : t("game.picross.importSuccessMulti"),
      3400,
    );
    playFlagSound();
    scheduleSave(true);
  }

  function applyCellValue(r: number, c: number, val: CellState, isDragMove = false): boolean {
    const cur = game.grid[r][c];
    if (cur === val) return false;
    // During drag-painting, protect existing opposite marks so fast strokes feel clean
    if (isDragMove && !game.customMode) {
      if (val === 1 && cur === 2) return false;
      if (val === 2 && cur === 1) return false;
    }
    game.grid[r][c] = val;
    if (game.customMode) {
      syncCustomClues();
    }
    return true;
  }

  function checkAndFinalizeMove(coords: Array<[number, number]>) {
    if (game.customMode || game.won) return;
    if (game.autoCrossCompleted) {
      for (const [r, c] of coords) {
        applyAutoCrossOnLine(game.grid, game.rowClues, game.colClues, r, c);
      }
    }
    if (isPicrossComplete(game.grid, game.rowClues, game.colClues)) {
      // Cross any remaining unknown cells on win
      autoCrossAllCompletedLines(game.grid, game.rowClues, game.colClues);
      game.won = true;
      if (game.puzzleId) {
        solvedBankIds = markBankPuzzleSolved(game.puzzleId);
      }
      clearHint();
      playWinSound();
      scheduleSave(true);
    } else {
      scheduleSave();
    }
  }

  function handleCellPointerDown(e: PointerEvent, r: number, c: number) {
    if (game.won) return;
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();

    selected = [r, c];
    hovered = [r, c];

    const cur = game.grid[r][c];
    let targetValue: CellState;

    if (game.customMode) {
      targetValue = e.button === 2 ? 0 : cur === 1 ? 0 : 1;
    } else if (e.button === 2) {
      targetValue = cur === 2 ? 0 : 2;
    } else if (inputMode === "fill") {
      targetValue = cur === 1 ? 0 : 1;
    } else if (inputMode === "cross") {
      targetValue = cur === 2 ? 0 : 2;
    } else {
      targetValue = 0;
    }

    pushUndo();
    const changed = applyCellValue(r, c, targetValue, false);
    if (changed) {
      if (targetValue === 1) playTileSound();
      else if (targetValue === 2) playFlagSound();
      else playUndoSound();
    }

    drag = {
      active: true,
      targetValue,
      startR: r,
      startC: c,
      lastR: r,
      lastC: c,
      axis: null,
      count: 1,
      startedOnCell: cur,
      modifiedCoords: changed ? [[r, c]] : [],
    };
  }

  function handleCellPointerEnter(r: number, c: number) {
    hovered = [r, c];
    if (!drag.active || game.won) return;

    let targetR = r;
    let targetC = c;

    if (drag.axis === null && (r !== drag.startR || c !== drag.startC)) {
      if (Math.abs(r - drag.startR) >= Math.abs(c - drag.startC)) {
        drag.axis = "col";
      } else {
        drag.axis = "row";
      }
    }

    if (drag.axis === "row") {
      targetR = drag.startR;
    } else if (drag.axis === "col") {
      targetC = drag.startC;
    }

    if (targetR === drag.lastR && targetC === drag.lastC) return;

    // Interpolate along the locked axis so fast mouse drags never skip cells
    const dr = Math.sign(targetR - drag.lastR);
    const dc = Math.sign(targetC - drag.lastC);
    let cr = drag.lastR;
    let cc = drag.lastC;
    let anyChanged = false;

    while (cr !== targetR || cc !== targetC) {
      cr += dr;
      cc += dc;
      if (applyCellValue(cr, cc, drag.targetValue, true)) {
        drag.modifiedCoords.push([cr, cc]);
        anyChanged = true;
      }
    }

    drag.lastR = targetR;
    drag.lastC = targetC;
    selected = [targetR, targetC];
    drag.count =
      drag.axis === "row"
        ? Math.abs(targetC - drag.startC) + 1
        : drag.axis === "col"
          ? Math.abs(targetR - drag.startR) + 1
          : 1;

    if (anyChanged) {
      if (drag.targetValue === 1) playTileSound();
      else if (drag.targetValue === 2) playFlagSound();
    }
  }

  function handleGlobalPointerUp() {
    if (!drag.active) return;
    const coords = drag.modifiedCoords;
    drag.active = false;
    drag.count = 0;
    if (coords.length > 0) {
      checkAndFinalizeMove(coords);
    } else if (game.history.length > 0) {
      // Remove no-op undo entry if nothing actually changed
      const last = game.history[game.history.length - 1];
      const same = last.grid.every((row, r) => row.every((v, c) => v === game.grid[r][c]));
      if (same) {
        game.history = game.history.slice(0, -1);
      }
    }
  }

  function handleUndo() {
    if (game.history.length === 0) return;
    clearHint();
    mistakeCells = new Set();
    const currentSnap = { grid: cloneGrid($state.snapshot(game.grid)) };
    const prev = game.history[game.history.length - 1];
    game.history = game.history.slice(0, -1);
    game.redoHistory = [...game.redoHistory.slice(-99), currentSnap];
    game.grid = cloneGrid(prev.grid);
    if (game.customMode) syncCustomClues();
    game.won = false;
    playUndoSound();
    scheduleSave();
  }

  function handleRedo() {
    if (game.redoHistory.length === 0) return;
    clearHint();
    mistakeCells = new Set();
    const currentSnap = { grid: cloneGrid($state.snapshot(game.grid)) };
    const next = game.redoHistory[game.redoHistory.length - 1];
    game.redoHistory = game.redoHistory.slice(0, -1);
    game.history = [...game.history.slice(-99), currentSnap];
    game.grid = cloneGrid(next.grid);
    if (game.customMode) syncCustomClues();
    game.won = !game.customMode && isPicrossComplete(game.grid, game.rowClues, game.colClues);
    playTileSound();
    scheduleSave();
  }

  function handleAiStepHint() {
    if (game.won) return;
    if (game.customMode) {
      showToast(t("game.picross.lockFirstForHint"), 3000);
      return;
    }
    const hint = findNextPicrossHint(
      $state.snapshot(game.grid),
      game.rowClues,
      game.colClues,
      game.solution,
    );
    if (!hint) {
      showToast(t("game.picross.noHintAvailable"), 3000);
      return;
    }
    activeHint = hint;
    showHintExplain = false;
    if (hint.primaryCells.length > 0) {
      selected = hint.primaryCells[0];
    }
    if (hint.kind === "mistake") playErrorSound();
    else playFlagSound();
  }

  function handleApplyHint() {
    if (!activeHint) return;
    const hint = activeHint;
    const ruleLabel = hintRuleName;

    pushUndo();
    const touched: Array<[number, number]> = [];
    for (const act of hint.actions) {
      game.grid[act.r][act.c] = act.state;
      touched.push([act.r, act.c]);
    }
    if (touched.length > 0) {
      selected = touched[0];
    }
    clearHint();
    checkAndFinalizeMove(touched);

    if (!game.won) {
      if (hint.kind === "mistake") {
        playUndoSound();
        showToast(t("game.picross.hint.appliedFix"));
      } else {
        playTileSound();
        showToast(
          renderHintTemplate(t("game.picross.hint.appliedStep"), {
            rule: ruleLabel,
            count: touched.length,
          }),
        );
      }
    }
  }

  function handleAiAutoSolve() {
    clearHint();
    mistakeCells = new Set();
    if (game.customMode) {
      syncCustomClues();
      if (countTargetFilledCells(game.rowClues) === 0) {
        showToast(t("game.picross.customEmptyError"), 3200);
        playErrorSound();
        return;
      }
    }

    let sol = game.solution;
    if (!sol) {
      const solved = solvePicross(game.rowClues, game.colClues, undefined, {
        checkUnique: false,
        maxNodes: 2000,
      });
      sol = solved.solution;
    }
    if (!sol) {
      showToast(t("game.picross.noSolution"), 3600);
      playErrorSound();
      return;
    }

    pushUndo();
    game.solution = sol;
    game.customMode = false;
    game.grid = sol.map((row) => row.map((v) => (v === 1 ? 1 : 2) as CellState));
    game.won = true;
    if (game.puzzleId) {
      solvedBankIds = markBankPuzzleSolved(game.puzzleId);
    }
    showToast(t("game.picross.solvedByAi"));
    playWinSound();
    scheduleSave(true);
  }

  function handleCheckMistakes() {
    if (game.customMode || game.won) return;
    clearHint();
    let sol = game.solution;
    if (!sol) {
      const solved = solvePicross(game.rowClues, game.colClues, undefined, {
        checkUnique: false,
        maxNodes: 1000,
      });
      sol = solved.solution;
      if (sol) game.solution = sol;
    }
    const found = findMistakeCells(game.grid, sol);
    if (found.length === 0) {
      mistakeCells = new Set();
      showToast(t("game.picross.noMistakes"));
      playFlagSound();
    } else {
      mistakeCells = new Set(found.map((m) => `${m.r},${m.c}`));
      showToast(
        renderHintTemplate(t("game.picross.mistakesFound"), { count: found.length }),
        3600,
      );
      playErrorSound();
    }
  }

  function handleToggleAutoCross() {
    game.autoCrossCompleted = !game.autoCrossCompleted;
    if (game.autoCrossCompleted && !game.customMode && !game.won) {
      const added = autoCrossAllCompletedLines(game.grid, game.rowClues, game.colClues);
      if (added > 0) {
        playFlagSound();
      }
    }
    scheduleSave();
  }

  function handleResetBoard() {
    if (game.won && !game.customMode) {
      game.won = false;
    }
    pushUndo();
    game.grid = createEmptyGrid(game.rows, game.cols);
    if (game.customMode) syncCustomClues();
    playUndoSound();
    scheduleSave();
  }

  function handleSaveCheckpoint() {
    if (game.customMode) return;
    const rawName = checkpointInput.trim();
    const name = rawName || `${t("game.picross.checkpointDefault")} #${game.checkpoints.length + 1}`;
    const cp = createCheckpoint($state.snapshot(game.grid), game.elapsedSeconds, name);
    game.checkpoints = [cp, ...game.checkpoints.slice(0, 19)];
    checkpointInput = "";
    checkpointsExpanded = true;
    playFlagSound();
    showToast(renderHintTemplate(t("game.picross.checkpointSaved"), { name }));
    scheduleSave(true);
  }

  function handleRestoreCheckpoint(cp: PicrossCheckpoint) {
    pushUndo();
    game.grid = cloneGrid(cp.grid);
    game.won = isPicrossComplete(game.grid, game.rowClues, game.colClues);
    playFlagSound();
    showToast(renderHintTemplate(t("game.picross.checkpointRestored"), { name: cp.name }));
    scheduleSave(true);
  }

  function handleDeleteCheckpoint(id: string) {
    game.checkpoints = game.checkpoints.filter((c) => c.id !== id);
    scheduleSave(true);
  }

  async function handleCopyExport(format: "non" | "json" | "ascii") {
    showCopyMenu = false;
    if (game.customMode) syncCustomClues();
    const text =
      format === "non"
        ? exportAsNonFormat(game.rowClues, game.colClues)
        : format === "json"
          ? exportAsJsonFormat(game.rowClues, game.colClues)
          : exportGridAsAscii(game.grid);
    const ok = await copyToClipboard(text);
    if (ok) {
      const label =
        format === "non"
          ? ".non"
          : format === "json"
            ? "JSON"
            : t("game.picross.exportAscii");
      showToast(renderHintTemplate(t("game.picross.copiedPuzzle"), { format: label }));
      playFlagSound();
    } else {
      showToast(t("game.picross.copyFailed"), 3200);
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      if (e.shiftKey) handleRedo();
      else handleUndo();
      e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      handleRedo();
      e.preventDefault();
      return;
    }

    if (!game.customMode) {
      if (e.key === "Tab") {
        const order: InputMode[] = ["fill", "cross", "erase"];
        inputMode = order[(order.indexOf(inputMode) + 1) % order.length];
        e.preventDefault();
        return;
      }
      if (e.key === "1") { inputMode = "fill"; return; }
      if (e.key === "2") { inputMode = "cross"; return; }
      if (e.key === "3") { inputMode = "erase"; return; }
    }

    if (!selected) {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        selected = [0, 0];
        e.preventDefault();
      }
      return;
    }

    const [r, c] = selected;
    if (e.key === "ArrowUp") { selected = [(r + game.rows - 1) % game.rows, c]; e.preventDefault(); return; }
    if (e.key === "ArrowDown") { selected = [(r + 1) % game.rows, c]; e.preventDefault(); return; }
    if (e.key === "ArrowLeft") { selected = [r, (c + game.cols - 1) % game.cols]; e.preventDefault(); return; }
    if (e.key === "ArrowRight") { selected = [r, (c + 1) % game.cols]; e.preventDefault(); return; }

    if (game.won) return;
    if (e.key === " " || e.key === "Enter" || e.key.toLowerCase() === "z") {
      e.preventDefault();
      pushUndo();
      const target: CellState = game.grid[r][c] === 1 ? 0 : 1;
      applyCellValue(r, c, target, false);
      if (target === 1) playTileSound();
      else playUndoSound();
      checkAndFinalizeMove([[r, c]]);
      return;
    }
    if (!game.customMode && e.key.toLowerCase() === "x") {
      e.preventDefault();
      pushUndo();
      const target: CellState = game.grid[r][c] === 2 ? 0 : 2;
      applyCellValue(r, c, target, false);
      if (target === 2) playFlagSound();
      else playUndoSound();
      checkAndFinalizeMove([[r, c]]);
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      if (game.grid[r][c] !== 0) {
        pushUndo();
        applyCellValue(r, c, 0, false);
        playUndoSound();
        checkAndFinalizeMove([[r, c]]);
      }
    }
  }

  onMount(async () => {
    solvedBankIds = loadSolvedBankIds();
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createStateFromBankPuzzle(getDefaultBankPuzzle()),
      isValidPicrossState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = normalizePicrossState(loaded.state);
    initialized = true;
    if (!loaded.restored) scheduleSave(true);

    tickTimer = setInterval(() => {
      if (!game.won && !game.customMode) {
        game.elapsedSeconds += 1;
        if (game.elapsedSeconds % 15 === 0) scheduleSave();
      }
    }, 1000);
  });

  onDestroy(() => {
    if (tickTimer) clearInterval(tickTimer);
    if (toastTimer) clearTimeout(toastTimer);
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });
</script>

<svelte:window
  onkeydown={handleKeydown}
  onpointerup={handleGlobalPointerUp}
  onpointercancel={handleGlobalPointerUp}
  onclick={(e) => {
    if (showCopyMenu && !(e.target instanceof Element && e.target.closest(".copy-puzzle-wrap"))) {
      showCopyMenu = false;
    }
  }}
/>

<div class="game-shell picross-shell">
  <div class="panel toolbar game-toolbar">
    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm {showBank || Boolean(game.puzzleId) ? 'btn-primary' : ''}"
        onclick={() => {
          showBank = !showBank;
          if (showBank) showImport = false;
        }}
      >
        <Icon name="grid" size={14} />
        <span>{t("game.picross.bankBtn")} ({PUZZLE_BANK.length})</span>
      </button>
      {#each ["easy", "medium", "hard", "expert"] as Exclude<PicrossDifficulty, "custom">[] as d}
        <button
          type="button"
          class="btn btn-sm {game.difficulty === d && !game.customMode && !game.puzzleId ? 'btn-primary' : ''}"
          onclick={() => startNewRandom(d)}
          title={t("game.picross.randomTooltip")}
        >
          {diffLabel(d)}
        </button>
      {/each}
      <button
        type="button"
        class="btn btn-sm {game.customMode ? 'btn-primary' : ''}"
        onclick={() => enterCustomMode(10)}
      >
        {t("game.picross.customBtn")}
      </button>
    </div>

    <div class="toolbar-spacer"></div>

    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={handleAiStepHint}
        disabled={game.won || game.customMode}
      >
        {t("game.picross.aiHint")}
      </button>
      <button type="button" class="btn btn-sm btn-primary" onclick={handleAiAutoSolve}>
        {t("game.picross.aiSolve")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={handleUndo}
        disabled={game.history.length === 0}
        title={t("game.undo")}
      >
        <Icon name="undo" size={14} />
        <span class="hide-xs">{t("game.undo")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={handleRedo}
        disabled={game.redoHistory.length === 0}
        title={t("game.picross.redo")}
      >
        <Icon name="redo" size={14} />
        <span class="hide-xs">{t("game.picross.redo")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm {showImport ? 'btn-primary' : ''}"
        onclick={() => (showImport = !showImport)}
        title={t("game.picross.importBtn")}
      >
        <Icon name="upload" size={14} />
        <span class="hide-xs">{t("game.picross.importBtn")}</span>
      </button>
      <div class="copy-puzzle-wrap">
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => (showCopyMenu = !showCopyMenu)}
          title={t("game.picross.exportBtn")}
          aria-expanded={showCopyMenu}
        >
          <Icon name="copy" size={14} />
          <span class="hide-xs">{t("game.picross.exportBtn")}</span>
        </button>
        {#if showCopyMenu}
          <div class="copy-puzzle-menu" role="menu">
            <button
              type="button"
              class="copy-menu-item"
              role="menuitem"
              onclick={() => handleCopyExport("non")}
            >
              <span>{t("game.picross.exportNon")}</span>
              <code>.non</code>
            </button>
            <button
              type="button"
              class="copy-menu-item"
              role="menuitem"
              onclick={() => handleCopyExport("json")}
            >
              <span>{t("game.picross.exportJson")}</span>
              <code>JSON</code>
            </button>
            <button
              type="button"
              class="copy-menu-item"
              role="menuitem"
              onclick={() => handleCopyExport("ascii")}
            >
              <span>{t("game.picross.exportAscii")}</span>
              <code># / .</code>
            </button>
          </div>
        {/if}
      </div>
      <GameToolbarControls />
    </div>
  </div>

  {#if game.customMode}
    <div class="panel custom-banner">
      <div class="custom-info">
        <strong>{t("game.picross.customEditing")}</strong>
        <span>{t("game.picross.customDesc")}</span>
      </div>
      <div class="control-group">
        {#each [5, 10, 15, 20] as sz}
          <button
            type="button"
            class="btn btn-sm {game.rows === sz && game.cols === sz ? 'btn-primary' : ''}"
            onclick={() => resizeCustomBoard(sz)}
          >
            {sz}×{sz}
          </button>
        {/each}
        <button type="button" class="btn btn-sm btn-primary" onclick={lockCustomPuzzle}>
          {t("game.picross.startCustom")}
        </button>
      </div>
    </div>
  {/if}

  {#if showImport}
    <div class="panel import-box">
      <textarea
        class="input mono import-textarea"
        rows="5"
        placeholder={t("game.picross.importPlaceholder")}
        bind:value={importText}
      ></textarea>
      <div class="import-actions">
        <span class="import-tip">{t("game.picross.importFormatsHint")}</span>
        <div class="control-group">
          <button type="button" class="btn btn-sm" onclick={() => (showImport = false)}>
            {t("common.cancel")}
          </button>
          <button type="button" class="btn btn-sm btn-primary" onclick={handleImportPuzzle}>
            {t("game.picross.applyImport")}
          </button>
        </div>
      </div>
    </div>
  {/if}

  {#if showBank}
    <div class="panel bank-panel">
      <div class="bank-header">
        <div class="bank-title-row">
          <strong>{t("game.picross.bankTitle")}</strong>
          <span class="bank-solved-badge">
            {t("game.picross.bankSolved")}: {solvedBankIds.size}/{PUZZLE_BANK.length}
          </span>
        </div>
        <div class="bank-controls">
          <div class="bank-tabs">
            {#each ["all", "easy", "medium", "hard", "expert"] as ("all" | BankDifficulty)[] as tab}
              <button
                type="button"
                class="btn btn-sm {bankFilter === tab ? 'btn-primary' : ''}"
                onclick={() => (bankFilter = tab)}
              >
                {tab === "all" ? t("game.picross.bankAll") : t(`game.picross.bankDiff.${tab}`)} ({bankCounts[tab]})
              </button>
            {/each}
          </div>
          <input
            type="search"
            class="input bank-search"
            placeholder={t("game.picross.bankSearchPlaceholder")}
            bind:value={bankSearch}
          />
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => (showBank = false)}
            aria-label="Close"
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>

      {#if filteredBankPuzzles.length === 0}
        <p class="bank-empty">{t("game.picross.bankEmpty")}</p>
      {:else}
        <div class="bank-grid">
          {#each filteredBankPuzzles as puzzle (puzzle.id)}
            {@const isSolved = solvedBankIds.has(puzzle.id)}
            {@const isCurrent = game.puzzleId === puzzle.id}
            <button
              type="button"
              class="bank-card"
              class:current={isCurrent}
              class:solved={isSolved}
              onclick={() => startBankPuzzle(puzzle)}
            >
              <div class="bank-thumb">
                {#if isSolved}
                  {@const sol = decodeGoalGrid(puzzle.goal, puzzle.rows, puzzle.cols)}
                  <svg
                    viewBox="0 0 {puzzle.cols} {puzzle.rows}"
                    class="bank-thumb-svg"
                    shape-rendering="crispEdges"
                  >
                    {#each sol as row, r}
                      {#each row as v, c}
                        {#if v === 1}
                          <rect x={c} y={r} width="1" height="1" class="bank-thumb-px" />
                        {/if}
                      {/each}
                    {/each}
                  </svg>
                {:else}
                  <span class="bank-thumb-mystery">?</span>
                {/if}
              </div>
              <div class="bank-card-info">
                <div class="bank-card-title-row">
                  <span class="bank-card-title" title={puzzle.title}>{puzzle.title}</span>
                  {#if isSolved}
                    <span class="bank-check" title={t("game.picross.bankSolved")}>
                      <Icon name="check-circle" size={13} />
                    </span>
                  {/if}
                </div>
                <div class="bank-card-meta">
                  <span class="bank-diff-pill diff-{puzzle.difficulty}">
                    {t(`game.picross.bankDiff.${puzzle.difficulty}`)}
                  </span>
                  <span class="bank-size">{puzzle.cols}×{puzzle.rows}</span>
                </div>
              </div>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if game.won}
    <div class="alert alert-success win-banner">
      <strong>
        {t("game.youWin")}
        {#if game.puzzleTitle}
          · 「{game.puzzleTitle}」
        {/if}
      </strong>
      <span>
        {diffLabel(game.difficulty)} ({game.cols}×{game.rows}) · {formatDuration(game.elapsedSeconds)}
      </span>
      <div class="control-group">
        {#if nextBankPuzzle}
          <button
            type="button"
            class="btn btn-sm btn-primary"
            onclick={() => startBankPuzzle(nextBankPuzzle!)}
          >
            {t("game.picross.nextBankPuzzle")}
          </button>
        {/if}
        <button
          type="button"
          class="btn btn-sm {nextBankPuzzle ? '' : 'btn-primary'}"
          onclick={() => startNewRandom()}
        >
          {t("game.playAgain")}
        </button>
      </div>
    </div>
  {/if}

  <div class="picross-layout">
    <div class="panel board-panel">
      <div class="status-bar">
        {#if game.puzzleTitle && !game.customMode}
          <span class="status-puzzle-title">
            {t("game.picross.bankLabel")}: <strong>{game.puzzleTitle}</strong>
          </span>
        {/if}
        <span>
          {t("game.picross.filled")}: <strong>{filledCount}/{targetFilledCount}</strong>
        </span>
        <span>
          {t("game.picross.size")}: <strong>{game.cols}×{game.rows}</strong>
        </span>
        <span>
          {t("game.time")}: <strong>{formatDuration(game.elapsedSeconds)}</strong>
        </span>
      </div>

      <div class="picross-board-scroll" bind:this={boardScrollEl}>
        <div
          class="picross-board size-{game.cols <= 5 ? 'sm' : game.cols <= 10 ? 'md' : game.cols <= 15 ? 'lg' : game.cols <= 20 ? 'xl' : 'xxl'}"
          style="--cols: {game.cols}; --rows: {game.rows}; --max-row-clues: {maxRowClueCount}; --max-col-clues: {maxColClueCount};{fullscreenSizing ? ` --cell-size: ${fullscreenSizing.cell}px; --clue-font: ${fullscreenSizing.clueFont}px;` : ''}"
          oncontextmenu={(e) => e.preventDefault()}
          onpointerleave={() => {
            hovered = null;
          }}
          role="grid"
          tabindex="-1"
          aria-label={t("tool.picross.name")}
        >
          <!-- Top-left corner: Mini live pixel preview -->
          <div class="corner-preview" title={t("game.picross.preview")}>
            <svg
              viewBox="0 0 {game.cols} {game.rows}"
              class="mini-svg"
              shape-rendering="crispEdges"
            >
              {#each game.grid as row, r}
                {#each row as cell, c}
                  {#if cell === 1}
                    <rect x={c} y={r} width="1" height="1" class="mini-px" />
                  {/if}
                {/each}
              {/each}
            </svg>
          </div>

          <!-- Column Clues -->
          <div class="col-clues-row">
            {#each game.colClues as clues, c}
              {@const st = colStatuses[c]}
              <div
                class="col-clue-cell"
                class:active-line={activeCol === c}
                class:line-complete={st.complete && !game.customMode}
                class:line-error={st.error && !game.customMode}
                class:major-right={(c + 1) % 5 === 0 && c < game.cols - 1}
              >
                {#if clues.length === 0}
                  <span class="clue-num" class:satisfied={st.complete && !game.customMode}>0</span>
                {:else}
                  {#each clues as num, idx}
                    <span
                      class="clue-num"
                      class:satisfied={st.satisfied[idx] && !game.customMode}
                    >
                      {num}
                    </span>
                  {/each}
                {/if}
              </div>
            {/each}
          </div>

          <!-- Row Clues -->
          <div class="row-clues-col">
            {#each game.rowClues as clues, r}
              {@const st = rowStatuses[r]}
              <div
                class="row-clue-cell"
                class:active-line={activeRow === r}
                class:line-complete={st.complete && !game.customMode}
                class:line-error={st.error && !game.customMode}
                class:major-bottom={(r + 1) % 5 === 0 && r < game.rows - 1}
              >
                {#if clues.length === 0}
                  <span class="clue-num" class:satisfied={st.complete && !game.customMode}>0</span>
                {:else}
                  {#each clues as num, idx}
                    <span
                      class="clue-num"
                      class:satisfied={st.satisfied[idx] && !game.customMode}
                    >
                      {num}
                    </span>
                  {/each}
                {/if}
              </div>
            {/each}
          </div>

          <!-- Main Puzzle Grid -->
          <div class="picross-grid">
            {#each game.grid as row, r}
              {#each row as cell, c}
                {@const key = `${r},${c}`}
                {@const isSel = selected && selected[0] === r && selected[1] === c}
                {@const isCrosshair = (activeRow === r || activeCol === c) && !isSel}
                {@const hintState = hintPrimaryMap.get(key)}
                {@const isHintPrimary = hintState !== undefined}
                {@const isHintSecondary = !isHintPrimary && hintSecondarySet.has(key)}
                {@const isMistake =
                  mistakeCells.has(key) || (isHintPrimary && activeHint?.kind === "mistake")}
                {@const showDragBadge =
                  drag.active && drag.count > 1 && drag.lastR === r && drag.lastC === c}
                <button
                  type="button"
                  class="pc-cell"
                  class:filled={cell === 1}
                  class:crossed={cell === 2}
                  class:selected={isSel}
                  class:crosshair={isCrosshair}
                  class:hint-primary={isHintPrimary && activeHint?.kind !== "mistake"}
                  class:hint-secondary={isHintSecondary}
                  class:mistake={isMistake}
                  class:major-right={(c + 1) % 5 === 0 && c < game.cols - 1}
                  class:major-bottom={(r + 1) % 5 === 0 && r < game.rows - 1}
                  onpointerdown={(e) => handleCellPointerDown(e, r, c)}
                  onpointerenter={() => handleCellPointerEnter(r, c)}
                  aria-label="R{r + 1}C{c + 1}"
                >
                  {#if cell === 2}
                    <span class="cell-cross" aria-hidden="true">×</span>
                  {:else if cell === 0 && isHintPrimary && activeHint?.kind !== "mistake"}
                    {#if hintState === 1}
                      <span class="hint-ghost-fill" aria-hidden="true"></span>
                    {:else if hintState === 2}
                      <span class="hint-ghost-cross" aria-hidden="true">×</span>
                    {/if}
                  {/if}
                  {#if showDragBadge}
                    <span class="drag-count-badge">{drag.count}</span>
                  {/if}
                </button>
              {/each}
            {/each}
          </div>
        </div>
      </div>
    </div>

    <div class="side-column">
      {#if activeHint}
        <div class="panel hint-card" data-hint-level={activeHint.difficulty}>
          <div class="hint-card-header">
            <div class="hint-title-wrap">
              <span class="hint-level-badge level-{activeHint.difficulty}">
                {t(`game.picross.hint.level.${activeHint.difficulty}`)}
              </span>
              <strong class="hint-rule-name">{hintRuleName}</strong>
            </div>
            <button
              type="button"
              class="hint-dismiss-btn"
              onclick={clearHint}
              aria-label="Close"
            >
              <Icon name="x" size={14} />
            </button>
          </div>

          <p class="hint-summary">{hintSummary}</p>

          {#if showHintExplain}
            <div class="hint-explain-box">
              {hintExplanation}
            </div>
          {/if}

          <div class="hint-card-actions">
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => (showHintExplain = !showHintExplain)}
            >
              <Icon name="info" size={13} />
              <span>
                {showHintExplain ? t("game.picross.hint.hideExplain") : t("game.picross.hint.explain")}
              </span>
            </button>
            <button type="button" class="btn btn-sm btn-primary" onclick={handleApplyHint}>
              <Icon name="check" size={13} />
              <span>
                {activeHint.kind === "mistake"
                  ? t("game.picross.hint.applyFix")
                  : t("game.picross.hint.apply")}
              </span>
            </button>
          </div>
        </div>
      {/if}

      <div class="panel pad-panel">
        {#if !game.customMode}
          <div class="mode-bar" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "fill"}
              class="mode-tab"
              class:active={inputMode === "fill"}
              onclick={() => (inputMode = "fill")}
            >
              <span class="mode-swatch-fill"></span>
              <span>{t("game.picross.fillMode")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "cross"}
              class="mode-tab"
              class:active={inputMode === "cross"}
              onclick={() => (inputMode = "cross")}
            >
              <span class="mode-swatch-cross">×</span>
              <span>{t("game.picross.crossMode")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "erase"}
              class="mode-tab"
              class:active={inputMode === "erase"}
              onclick={() => (inputMode = "erase")}
            >
              <Icon name="eraser" size={14} />
              <span>{t("game.picross.eraseMode")}</span>
            </button>
          </div>
        {/if}

        <p class="pad-hint">{modeHintText}</p>

        <!-- Larger Preview Card -->
        <div class="preview-card">
          <div class="preview-header">
            <span>{t("game.picross.preview")}</span>
            <span class="preview-progress">
              {targetFilledCount > 0 ? Math.round((filledCount / targetFilledCount) * 100) : 0}%
            </span>
          </div>
          <div class="preview-canvas-wrap">
            <svg
              viewBox="0 0 {game.cols} {game.rows}"
              class="preview-svg"
              shape-rendering="crispEdges"
            >
              {#each game.grid as row, r}
                {#each row as cell, c}
                  {#if cell === 1}
                    <rect x={c} y={r} width="1" height="1" class="preview-px" />
                  {/if}
                {/each}
              {/each}
            </svg>
          </div>
        </div>

        {#if !game.customMode}
          <div class="assist-section">
            <label class="assist-toggle">
              <input
                type="checkbox"
                checked={game.autoCrossCompleted}
                onchange={handleToggleAutoCross}
              />
              <span>{t("game.picross.autoCrossToggle")}</span>
            </label>

            <div class="assist-actions">
              <button
                type="button"
                class="btn btn-sm assist-btn"
                onclick={handleCheckMistakes}
                disabled={game.won}
              >
                <Icon name="check-circle" size={14} />
                <span>{t("game.picross.checkMistakes")}</span>
              </button>
              <button
                type="button"
                class="btn btn-sm assist-btn"
                onclick={handleResetBoard}
                disabled={filledCount === 0 && game.grid.every((r) => r.every((v) => v === 0))}
              >
                <Icon name="rotate-ccw" size={13} />
                <span>{t("game.picross.resetBoard")}</span>
              </button>
            </div>
          </div>
        {:else}
          <div class="assist-actions">
            <button
              type="button"
              class="btn btn-sm assist-btn"
              onclick={handleResetBoard}
              disabled={filledCount === 0}
            >
              <Icon name="trash" size={13} />
              <span>{t("common.clear")}</span>
            </button>
          </div>
        {/if}
      </div>

      {#if !game.customMode}
        <div class="panel checkpoint-panel">
          <div class="checkpoint-header">
            <button
              type="button"
              class="checkpoint-toggle"
              onclick={() => (checkpointsExpanded = !checkpointsExpanded)}
            >
              <Icon name="bookmark" size={15} />
              <span>{t("game.picross.checkpoints")}</span>
              <span class="cp-badge">{game.checkpoints.length}</span>
              <span class="cp-chevron" class:open={checkpointsExpanded}>
                <Icon name="chevron-down" size={14} />
              </span>
            </button>
            <button
              type="button"
              class="btn btn-sm btn-primary cp-quick-save"
              onclick={handleSaveCheckpoint}
            >
              <Icon name="plus" size={13} />
              <span>{t("game.picross.saveCheckpoint")}</span>
            </button>
          </div>

          {#if checkpointsExpanded}
            <div class="cp-create-row">
              <input
                type="text"
                class="input cp-input"
                maxlength={40}
                placeholder={t("game.picross.checkpointPlaceholder")}
                bind:value={checkpointInput}
                onkeydown={(e) => {
                  if (e.key === "Enter") handleSaveCheckpoint();
                }}
              />
            </div>

            {#if game.checkpoints.length === 0}
              <p class="cp-empty">{t("game.picross.checkpointEmpty")}</p>
            {:else}
              <div class="cp-list">
                {#each game.checkpoints as cp (cp.id)}
                  <div class="cp-item">
                    <div class="cp-meta">
                      <span class="cp-name">{cp.name}</span>
                      <span class="cp-sub">
                        {cp.filledCount}/{targetFilledCount} · {formatDuration(cp.elapsedSeconds)} · {formatSavedTime(cp.createdAt)}
                      </span>
                    </div>
                    <div class="cp-actions">
                      <button
                        type="button"
                        class="btn btn-sm"
                        onclick={() => handleRestoreCheckpoint(cp)}
                        title={t("game.picross.restore")}
                      >
                        <Icon name="rotate-ccw" size={13} />
                        <span>{t("game.picross.restore")}</span>
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm cp-del-btn"
                        onclick={() => handleDeleteCheckpoint(cp.id)}
                        title={t("game.picross.delete")}
                        aria-label={t("game.picross.delete")}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          {/if}
        </div>
      {/if}
    </div>
  </div>

  {#if statusNotice}
    <div class="picross-toast-wrap" role="status" aria-live="polite">
      <div class="picross-toast">
        <span>{statusNotice}</span>
        <button type="button" class="toast-close" onclick={clearToast} aria-label="Close">
          <Icon name="x" size={14} />
        </button>
      </div>
    </div>
  {/if}
</div>

<style>
  .game-shell {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .game-toolbar {
    margin-bottom: 0;
    padding: 10px 14px;
  }

  .control-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .copy-puzzle-wrap {
    position: relative;
    display: inline-flex;
  }

  .copy-puzzle-menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 40;
    min-width: 196px;
    padding: 4px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .copy-menu-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    padding: 7px 10px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    font-size: 12.5px;
    font-weight: 500;
    text-align: left;
  }

  .copy-menu-item:hover {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .copy-menu-item code {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--text-muted);
  }

  .copy-menu-item:hover code {
    color: var(--primary);
  }

  .custom-banner,
  .win-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .custom-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
  }

  .custom-info span {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .import-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .import-textarea {
    width: 100%;
    resize: vertical;
    min-height: 96px;
    font-size: 12.5px;
    line-height: 1.45;
  }

  .import-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .import-tip {
    font-size: 12px;
    color: var(--text-muted);
  }

  .picross-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 316px;
    gap: 14px;
    align-items: start;
  }

  .side-column {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .board-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .status-bar {
    width: 100%;
    max-width: 680px;
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .picross-board-scroll {
    width: 100%;
    overflow-x: auto;
    display: flex;
    justify-content: safe center;
    padding: 4px 2px 8px;
  }

  .picross-board {
    --cell-size: 36px;
    --clue-font: 13px;
    display: grid;
    grid-template-columns: auto calc(var(--cols) * var(--cell-size));
    grid-template-rows: auto calc(var(--rows) * var(--cell-size));
    user-select: none;
    touch-action: none;
    background: var(--bg-elevated);
    border: 2px solid var(--text);
    border-radius: 6px;
    overflow: hidden;
  }

  .picross-board.size-sm {
    --cell-size: 52px;
    --clue-font: 15px;
  }

  .picross-board.size-md {
    --cell-size: 36px;
    --clue-font: 13px;
  }

  .picross-board.size-lg {
    --cell-size: 28px;
    --clue-font: 11.5px;
  }

  .picross-board.size-xl {
    --cell-size: 22px;
    --clue-font: 10.5px;
  }

  .picross-board.size-xxl {
    --cell-size: 17px;
    --clue-font: 9.5px;
  }

  /* Built-in Puzzle Bank */
  .bank-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .bank-header {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .bank-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 14px;
  }

  .bank-solved-badge {
    font-size: 12px;
    font-family: var(--font-mono);
    color: var(--primary);
    background: var(--primary-soft);
    padding: 2px 8px;
    border-radius: 999px;
    font-weight: 600;
  }

  .bank-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .bank-tabs {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }

  .bank-search {
    width: min(100%, 220px);
    font-size: 12.5px;
    padding: 5px 9px;
  }

  .bank-empty {
    margin: 0;
    padding: 16px 0;
    text-align: center;
    font-size: 13px;
    color: var(--text-muted);
  }

  .bank-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(195px, 1fr));
    gap: 8px;
    max-height: 320px;
    overflow-y: auto;
    padding-right: 2px;
  }

  .bank-card {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 9px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text);
    text-align: left;
    transition: border-color 0.12s, background 0.12s;
  }

  .bank-card:hover {
    border-color: var(--primary);
    background: var(--bg-elevated);
  }

  .bank-card.current {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .bank-thumb {
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    border-radius: 4px;
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 2px;
  }

  .bank-thumb-svg {
    width: 100%;
    height: 100%;
  }

  .bank-thumb-px {
    fill: var(--text);
  }

  .bank-thumb-mystery {
    font-family: var(--font-mono);
    font-size: 17px;
    font-weight: 700;
    color: var(--text-muted);
    opacity: 0.65;
  }

  .bank-card-info {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 1;
  }

  .bank-card-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
  }

  .bank-card-title {
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .bank-check {
    color: #16a34a;
    display: inline-flex;
    flex-shrink: 0;
  }

  .bank-card-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
  }

  .bank-diff-pill {
    padding: 1px 6px;
    border-radius: 999px;
    font-weight: 600;
  }

  .bank-diff-pill.diff-easy { background: rgba(22, 163, 74, 0.14); color: #15803d; }
  .bank-diff-pill.diff-medium { background: rgba(37, 99, 235, 0.14); color: #1d4ed8; }
  .bank-diff-pill.diff-hard { background: rgba(217, 119, 6, 0.14); color: #b45309; }
  .bank-diff-pill.diff-expert { background: rgba(147, 51, 234, 0.14); color: #7e22ce; }

  :global([data-theme="dark"]) .bank-diff-pill.diff-easy { color: #4ade80; }
  :global([data-theme="dark"]) .bank-diff-pill.diff-medium { color: #60a5fa; }
  :global([data-theme="dark"]) .bank-diff-pill.diff-hard { color: #fbbf24; }
  :global([data-theme="dark"]) .bank-diff-pill.diff-expert { color: #c084fc; }

  .bank-size {
    font-family: var(--font-mono);
    color: var(--text-muted);
  }

  .status-puzzle-title {
    color: var(--text);
  }

  .corner-preview {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 6px;
    background: var(--bg-subtle);
    border-right: 2px solid var(--text);
    border-bottom: 2px solid var(--text);
  }

  .mini-svg {
    width: 100%;
    height: 100%;
    max-width: calc(var(--cell-size) * 3.2);
    max-height: calc(var(--cell-size) * 3.2);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 3px;
  }

  .mini-px {
    fill: var(--text);
  }

  .col-clues-row {
    display: grid;
    grid-template-columns: repeat(var(--cols), var(--cell-size));
    border-bottom: 2px solid var(--text);
    background: var(--bg-subtle);
  }

  .col-clue-cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    gap: 1px;
    padding: 5px 1px 4px;
    border-right: 1px solid var(--border);
    min-height: calc(var(--max-col-clues) * (var(--clue-font) * 1.2 + 2px) + 10px);
    transition: background 0.08s;
  }

  .col-clue-cell:last-child {
    border-right: none;
  }

  .col-clue-cell.major-right {
    border-right: 2px solid var(--text);
  }

  .row-clues-col {
    display: grid;
    grid-template-rows: repeat(var(--rows), var(--cell-size));
    border-right: 2px solid var(--text);
    background: var(--bg-subtle);
  }

  .row-clue-cell {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 5px;
    padding: 0 7px 0 10px;
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
    transition: background 0.08s;
  }

  .row-clue-cell:last-child {
    border-bottom: none;
  }

  .row-clue-cell.major-bottom {
    border-bottom: 2px solid var(--text);
  }

  .col-clue-cell.active-line,
  .row-clue-cell.active-line {
    background: color-mix(in srgb, var(--primary) 14%, var(--bg-subtle));
  }

  .col-clue-cell.line-error,
  .row-clue-cell.line-error {
    background: rgba(239, 68, 68, 0.16);
    color: #dc2626;
  }

  :global([data-theme="dark"]) .col-clue-cell.line-error,
  :global([data-theme="dark"]) .row-clue-cell.line-error {
    color: #f87171;
  }

  .clue-num {
    font-family: var(--font-mono);
    font-size: var(--clue-font);
    font-weight: 700;
    line-height: 1.15;
    color: var(--text);
  }

  .line-error .clue-num {
    color: inherit;
  }

  .clue-num.satisfied {
    opacity: 0.34;
    text-decoration: line-through;
  }

  .picross-grid {
    display: grid;
    grid-template-columns: repeat(var(--cols), var(--cell-size));
    grid-template-rows: repeat(var(--rows), var(--cell-size));
    background: var(--bg-elevated);
  }

  .pc-cell {
    position: relative;
    width: var(--cell-size);
    height: var(--cell-size);
    border: none;
    border-right: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.06s;
  }

  .pc-cell:nth-child(n) {
    box-sizing: border-box;
  }

  .pc-cell.major-right {
    border-right: 2px solid var(--text);
  }

  .pc-cell.major-bottom {
    border-bottom: 2px solid var(--text);
  }

  .pc-cell.crosshair {
    background: color-mix(in srgb, var(--primary) 7%, var(--bg-elevated));
  }

  .pc-cell.filled {
    background: var(--text);
  }

  .pc-cell.filled.crosshair {
    background: color-mix(in srgb, var(--text) 90%, var(--primary));
  }

  .pc-cell.selected {
    box-shadow: inset 0 0 0 2px var(--primary);
    z-index: 2;
  }

  .pc-cell.hint-secondary {
    background: color-mix(in srgb, #f59e0b 14%, var(--bg-elevated));
  }

  .pc-cell.filled.hint-secondary {
    background: color-mix(in srgb, var(--text) 82%, #f59e0b);
  }

  .pc-cell.hint-primary {
    box-shadow: inset 0 0 0 2px #16a34a;
    background: color-mix(in srgb, #22c55e 16%, var(--bg-elevated));
    z-index: 3;
  }

  .pc-cell.mistake {
    box-shadow: inset 0 0 0 2px #dc2626;
    background: rgba(239, 68, 68, 0.25);
    z-index: 3;
  }

  .pc-cell.filled.mistake {
    background: #dc2626;
  }

  .cell-cross {
    font-family: var(--font-mono);
    font-size: calc(var(--cell-size) * 0.58);
    font-weight: 600;
    line-height: 1;
    color: var(--text-muted);
    pointer-events: none;
  }

  .hint-ghost-fill {
    width: 62%;
    height: 62%;
    border-radius: 3px;
    background: rgba(22, 163, 74, 0.48);
    border: 1.5px dashed #16a34a;
    pointer-events: none;
  }

  .hint-ghost-cross {
    font-family: var(--font-mono);
    font-size: calc(var(--cell-size) * 0.6);
    font-weight: 700;
    line-height: 1;
    color: #16a34a;
    pointer-events: none;
  }

  .drag-count-badge {
    position: absolute;
    top: -10px;
    right: -10px;
    z-index: 20;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    border-radius: 999px;
    background: var(--primary);
    color: #fff;
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 700;
    line-height: 18px;
    text-align: center;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.25);
    pointer-events: none;
  }

  /* Hint Card */
  .hint-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    border-left: 3px solid var(--primary);
  }

  .hint-card[data-hint-level="basic"] {
    border-left-color: #16a34a;
  }

  .hint-card[data-hint-level="medium"] {
    border-left-color: #2563eb;
  }

  .hint-card[data-hint-level="advanced"] {
    border-left-color: #d97706;
  }

  .hint-card[data-hint-level="expert"] {
    border-left-color: #9333ea;
  }

  .hint-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .hint-title-wrap {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  .hint-level-badge {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 999px;
    flex-shrink: 0;
  }

  .hint-level-badge.level-basic {
    background: rgba(22, 163, 74, 0.14);
    color: #15803d;
  }

  .hint-level-badge.level-medium {
    background: rgba(37, 99, 235, 0.14);
    color: #1d4ed8;
  }

  .hint-level-badge.level-advanced {
    background: rgba(217, 119, 6, 0.14);
    color: #b45309;
  }

  .hint-level-badge.level-expert {
    background: rgba(147, 51, 234, 0.14);
    color: #7e22ce;
  }

  :global([data-theme="dark"]) .hint-level-badge.level-basic { color: #4ade80; }
  :global([data-theme="dark"]) .hint-level-badge.level-medium { color: #60a5fa; }
  :global([data-theme="dark"]) .hint-level-badge.level-advanced { color: #fbbf24; }
  :global([data-theme="dark"]) .hint-level-badge.level-expert { color: #c084fc; }

  .hint-rule-name {
    font-size: 13.5px;
    color: var(--text);
  }

  .hint-dismiss-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 2px;
    display: inline-flex;
    align-items: center;
  }

  .hint-dismiss-btn:hover {
    color: var(--text);
  }

  .hint-summary {
    margin: 0;
    font-size: 13px;
    color: var(--text);
    line-height: 1.45;
  }

  .hint-explain-box {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    font-size: 12.5px;
    color: var(--text-secondary);
    line-height: 1.55;
  }

  .hint-card-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 2px;
  }

  /* Mode & Assist Panel */
  .pad-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .mode-bar {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    padding: 3px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .mode-tab {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 7px 6px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: 12.5px;
    font-weight: 600;
  }

  .mode-tab.active {
    background: var(--bg-elevated);
    color: var(--primary);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }

  .mode-swatch-fill {
    width: 12px;
    height: 12px;
    border-radius: 2px;
    background: currentColor;
    display: inline-block;
  }

  .mode-swatch-cross {
    font-family: var(--font-mono);
    font-size: 15px;
    font-weight: 700;
    line-height: 1;
  }

  .pad-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.45;
  }

  .preview-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .preview-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .preview-progress {
    font-family: var(--font-mono);
    color: var(--primary);
  }

  .preview-canvas-wrap {
    display: flex;
    justify-content: center;
    padding: 4px 0;
  }

  .preview-svg {
    width: 120px;
    height: 120px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: 4px;
  }

  .preview-px {
    fill: var(--text);
  }

  .assist-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .assist-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text);
    cursor: pointer;
    user-select: none;
  }

  .assist-toggle input {
    accent-color: var(--primary);
    width: 15px;
    height: 15px;
  }

  .assist-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .assist-btn {
    justify-content: center;
  }

  /* Checkpoints */
  .checkpoint-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .checkpoint-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .checkpoint-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 13px;
    font-weight: 600;
    padding: 0;
  }

  .cp-badge {
    font-size: 11px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-secondary);
    border: 1px solid var(--border);
  }

  .cp-chevron {
    display: inline-flex;
    transition: transform 0.16s;
  }

  .cp-chevron.open {
    transform: rotate(180deg);
  }

  .cp-create-row {
    display: flex;
    gap: 6px;
  }

  .cp-input {
    width: 100%;
    font-size: 12.5px;
    padding: 6px 8px;
  }

  .cp-empty {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
    text-align: center;
    padding: 6px 0;
  }

  .cp-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 220px;
    overflow-y: auto;
  }

  .cp-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .cp-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .cp-name {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cp-sub {
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .cp-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .cp-del-btn {
    padding: 4px 6px;
    color: var(--text-muted);
  }

  .cp-del-btn:hover {
    color: #dc2626;
  }

  /* Toast */
  .picross-toast-wrap {
    position: fixed;
    left: 50%;
    bottom: max(20px, env(safe-area-inset-bottom, 20px));
    transform: translateX(-50%);
    z-index: 1000;
    pointer-events: none;
    max-width: min(92vw, 440px);
    width: max-content;
  }

  .picross-toast {
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 9px 14px;
    border-radius: 999px;
    background: var(--text);
    color: var(--bg-elevated);
    font-size: 13px;
    font-weight: 500;
    line-height: 1.35;
    box-shadow: var(--shadow-lg);
    animation: picross-toast-in 0.18s ease-out;
  }

  .toast-close {
    border: none;
    background: transparent;
    color: inherit;
    opacity: 0.72;
    padding: 2px;
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  .toast-close:hover {
    opacity: 1;
  }

  @keyframes picross-toast-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (max-width: 900px) {
    .picross-layout {
      grid-template-columns: 1fr;
    }

    .picross-board.size-sm {
      --cell-size: 44px;
    }

    .picross-board.size-md {
      --cell-size: 29px;
      --clue-font: 11.5px;
    }

    .picross-board.size-lg {
      --cell-size: 21px;
      --clue-font: 10px;
    }

    .picross-board.size-xl {
      --cell-size: 16px;
      --clue-font: 9.5px;
    }

    .picross-board.size-xxl {
      --cell-size: 13px;
      --clue-font: 8.5px;
    }
  }

  @media (max-width: 520px) {
    .hide-xs {
      display: none;
    }
  }
</style>
