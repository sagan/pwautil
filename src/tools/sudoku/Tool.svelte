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
    clearAllColors,
    clearAllMarks,
    cloneCells,
    computeAutoCandidates,
    countDigitOccurrences,
    countFilledCells,
    countSudokuSolutions,
    createBlankCustomSudoku,
    createCheckpoint,
    createEmptyCell,
    extractCurrentGrid,
    extractGivenGrid,
    formatSudokuString,
    generateUniqueSudoku,
    getConflicts,
    isSudokuComplete,
    isValidSudokuState,
    normalizeSudokuState,
    parseSudokuString,
    removePeerMarks,
    solveSudokuGrid,
    SUDOKU_COLORS,
    type SudokuCell,
    type SudokuCheckpoint,
    type SudokuColorId,
    type SudokuDifficulty,
    type SudokuState,
  } from "./engine";
  import {
    findNextHumanHint,
    formatUnitLabel,
    renderHintTemplate,
    type SudokuHint,
  } from "./hint-engine";

  const TOOL_ID = "sudoku" as const;

  type InputMode = "value" | "center" | "corner" | "color";
  type ColorTarget = "cell" | "candidate";

  let game = $state<SudokuState>(generateUniqueSudoku("medium"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<[number, number] | null>(null);
  let highlightedCandDigit = $state<number>(0);
  let inputMode = $state<InputMode>("value");
  let colorTarget = $state<ColorTarget>("cell");
  let activeColor = $state<SudokuColorId | null>("blue");
  let statusNotice = $state("");
  let importText = $state("");
  let showImport = $state(false);
  let checkpointInput = $state("");
  let checkpointsExpanded = $state(true);
  let activeHint = $state<SudokuHint | null>(null);
  let showHintExplain = $state(false);
  let showCopyMenu = $state(false);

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

  let conflicts = $derived(getConflicts(game.cells));
  let filledCount = $derived(countFilledCells(game.cells));
  let digitCounts = $derived(countDigitOccurrences(game.cells));
  let selectedCell = $derived(selected ? game.cells[selected[0]][selected[1]] : null);
  let selectedCandidateSet = $derived.by(() => {
    if (!selectedCell || selectedCell.given || selectedCell.value) return new Set<number>();
    return new Set<number>([...selectedCell.notes, ...selectedCell.cornerNotes]);
  });
  let highlightDigit = $derived.by(() => {
    if (!selectedCell) return 0;
    const v = selectedCell.given || selectedCell.value;
    if (v !== 0) return v;
    if (highlightedCandDigit !== 0 && selectedCandidateSet.has(highlightedCandDigit)) {
      return highlightedCandDigit;
    }
    return 0;
  });

  function getCellCandidates(cell: SudokuCell): number[] {
    if (cell.given || cell.value) return [];
    if (cell.notes.length === 0 && cell.cornerNotes.length === 0) return [];
    return Array.from(new Set([...cell.notes, ...cell.cornerNotes])).sort((a, b) => a - b);
  }

  let hasAnyMarks = $derived.by(() => {
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const cell = game.cells[r][c];
        if (cell.notes.length > 0 || cell.cornerNotes.length > 0) return true;
      }
    }
    return false;
  });

  let hasAnyColors = $derived.by(() => {
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const cell = game.cells[r][c];
        if (cell.cellColor || Object.keys(cell.noteColors).length > 0) return true;
      }
    }
    return false;
  });

  let currentHint = $derived.by(() => {
    if (inputMode === "value") return t("game.sudoku.fillHint");
    if (inputMode === "center") return t("game.sudoku.centerHint");
    if (inputMode === "corner") return t("game.sudoku.cornerHint");
    return colorTarget === "cell" ? t("game.sudoku.colorCellHint") : t("game.sudoku.colorCandHint");
  });

  let hintPrimarySet = $derived.by(() => {
    const s = new Set<string>();
    if (!activeHint) return s;
    for (const [r, c] of activeHint.primaryCells) s.add(`${r},${c}`);
    return s;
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
      unit: formatUnitLabel(m.unitKind, m.unitIndex, t),
      secondUnit: formatUnitLabel(m.secondUnitKind, m.secondUnitIndex, t),
    };
  });

  let hintRuleName = $derived(
    activeHint ? t(`game.sudoku.hint.rule.${activeHint.ruleId}.name`) : "",
  );

  let hintSummary = $derived(
    activeHint
      ? renderHintTemplate(t(`game.sudoku.hint.rule.${activeHint.ruleId}.summary`), hintTemplateVars)
      : "",
  );

  let hintExplanation = $derived(
    activeHint
      ? renderHintTemplate(t(`game.sudoku.hint.rule.${activeHint.ruleId}.explain`), hintTemplateVars)
      : "",
  );

  function clearHint() {
    activeHint = null;
    showHintExplain = false;
  }

  function diffLabel(d: SudokuDifficulty): string {
    return t(`game.sudoku.diff.${d}`);
  }

  function formatSavedTime(ts: number): string {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  }

  function buildMeta(s: SudokuState) {
    const status = s.customMode
      ? t("game.sudoku.customEditing")
      : s.won
        ? t("game.status.won")
        : t("game.status.inProgress");
    return {
      summary: `${t("tool.sudoku.name")} · ${diffLabel(s.difficulty)} · ${status}`,
      inputPreview: `${t("game.sudoku.filled")}: ${countFilledCells(s.cells)}/81 | ${t("game.time")}: ${formatDuration(s.elapsedSeconds)}`,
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
    const snap = { cells: cloneCells($state.snapshot(game.cells)) };
    game.history = [...game.history.slice(-99), snap];
    game.redoHistory = [];
  }

  function startNewRandom(
    diff: Exclude<SudokuDifficulty, "custom"> = game.difficulty === "custom" ? "medium" : game.difficulty,
  ) {
    clearToast();
    clearHint();
    showImport = false;
    selected = null;
    highlightedCandDigit = 0;
    inputMode = "value";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = generateUniqueSudoku(diff);
    scheduleSave(true);
  }

  function enterCustomMode() {
    clearToast();
    clearHint();
    selected = null;
    highlightedCandDigit = 0;
    inputMode = "value";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createBlankCustomSudoku();
    scheduleSave(true);
  }

  function lockCustomPuzzle() {
    const grid = extractCurrentGrid($state.snapshot(game.cells));
    const solCount = countSudokuSolutions(grid, 2);
    if (solCount === 0) {
      showToast(t("game.sudoku.noSolution"), 3600);
      return;
    }
    const solved = solveSudokuGrid(grid, false);
    const nextCells = game.cells.map((row, r) =>
      row.map((_, c) => createEmptyCell(grid[r][c], grid[r][c])),
    );
    game = {
      ...game,
      cells: nextCells,
      solution: solved,
      customMode: false,
      elapsedSeconds: 0,
      won: isSudokuComplete(nextCells),
      history: [],
      redoHistory: [],
      checkpoints: [],
    };
    showToast(solCount === 1 ? t("game.sudoku.uniqueOk") : t("game.sudoku.multiSolutionWarn"), 3400);
    scheduleSave(true);
  }

  function handleImportString() {
    const parsed = parseSudokuString(importText);
    if (!parsed) {
      showToast(t("game.sudoku.importInvalid"), 3600);
      return;
    }
    const nextCells = parsed.map((row) => row.map((v) => createEmptyCell(0, v)));
    game.cells = nextCells;
    game.customMode = true;
    game.difficulty = "custom";
    game.won = false;
    game.history = [];
    game.redoHistory = [];
    game.checkpoints = [];
    showImport = false;
    importText = "";
    showToast(t("game.sudoku.importedHint"), 3400);
    scheduleSave(true);
  }

  function applyCellColorAt(r: number, c: number, color: SudokuColorId | null) {
    if (game.customMode || game.won) return;
    const cell = game.cells[r][c];
    const nextColor = color === null ? null : cell.cellColor === color ? null : color;
    if (cell.cellColor === nextColor) return;
    pushUndo();
    cell.cellColor = nextColor;
    playFlagSound();
    scheduleSave();
  }

  function handleCellClick(r: number, c: number) {
    const wasSelected = selected !== null && selected[0] === r && selected[1] === c;
    selected = [r, c];

    const cell = game.cells[r][c];
    const cands = getCellCandidates(cell);
    if (cands.length === 0) {
      highlightedCandDigit = 0;
    } else if (wasSelected) {
      const idx = cands.indexOf(highlightedCandDigit);
      highlightedCandDigit = cands[(idx + 1) % cands.length];
    } else {
      highlightedCandDigit = cands[0];
    }

    if (!game.customMode && !game.won && inputMode === "color" && colorTarget === "cell") {
      applyCellColorAt(r, c, activeColor);
    }
  }

  function selectColorSwatch(color: SudokuColorId | null) {
    activeColor = color;
    if (inputMode === "color" && colorTarget === "cell" && selected && !game.customMode && !game.won) {
      applyCellColorAt(selected[0], selected[1], color);
    }
  }

  function applyDigit(digit: number, overrideMode?: InputMode) {
    if (!selected || game.won) return;
    if (digit < 1 || digit > 9) return;
    const [r, c] = selected;
    const cell = game.cells[r][c];

    const mode = game.customMode ? "value" : (overrideMode ?? inputMode);

    if (mode === "color") {
      if (colorTarget !== "candidate") return;
      if (cell.given !== 0 || cell.value !== 0) return;
      if (!cell.notes.includes(digit) && !cell.cornerNotes.includes(digit)) return;
      const cur = cell.noteColors[digit] ?? null;
      const nextColor = activeColor === null ? null : cur === activeColor ? null : activeColor;
      if (cur === nextColor) return;
      pushUndo();
      const nextColors = { ...cell.noteColors };
      if (nextColor === null) delete nextColors[digit];
      else nextColors[digit] = nextColor;
      cell.noteColors = nextColors;
      playFlagSound();
      scheduleSave();
      return;
    }

    if (!game.customMode && cell.given !== 0) return;

    pushUndo();

    if (game.customMode) {
      cell.value = cell.value === digit ? 0 : digit;
      cell.notes = [];
      cell.cornerNotes = [];
      if (cell.value === 0) playUndoSound();
      else playTileSound();
      scheduleSave();
      return;
    }

    if (mode === "center") {
      cell.value = 0;
      if (cell.notes.includes(digit)) {
        cell.notes = cell.notes.filter((n) => n !== digit);
        if (!cell.cornerNotes.includes(digit) && cell.noteColors[digit]) {
          const nextColors = { ...cell.noteColors };
          delete nextColors[digit];
          cell.noteColors = nextColors;
        }
      } else {
        cell.notes = [...cell.notes, digit].sort((a, b) => a - b);
      }
      playFlagSound();
    } else if (mode === "corner") {
      cell.value = 0;
      if (cell.cornerNotes.includes(digit)) {
        cell.cornerNotes = cell.cornerNotes.filter((n) => n !== digit);
        if (!cell.notes.includes(digit) && cell.noteColors[digit]) {
          const nextColors = { ...cell.noteColors };
          delete nextColors[digit];
          cell.noteColors = nextColors;
        }
      } else {
        cell.cornerNotes = [...cell.cornerNotes, digit].sort((a, b) => a - b);
      }
      playFlagSound();
    } else {
      // value fill mode
      cell.value = cell.value === digit ? 0 : digit;
      if (cell.value !== 0) {
        cell.notes = [];
        cell.cornerNotes = [];
        cell.noteColors = {};
        removePeerMarks(game.cells, r, c, digit);
      }
      game.won = isSudokuComplete(game.cells);
      if (game.won) {
        playWinSound();
      } else if (cell.value === 0) {
        playUndoSound();
      } else if (getConflicts(game.cells).has(`${r},${c}`)) {
        playErrorSound();
      } else {
        playTileSound();
      }
    }

    scheduleSave(game.won);
  }

  function clearSelectedCell() {
    if (!selected || game.won) return;
    const [r, c] = selected;
    const cell = game.cells[r][c];

    if (!game.customMode && inputMode === "color") {
      if (colorTarget === "cell") {
        if (!cell.cellColor) return;
        pushUndo();
        cell.cellColor = null;
      } else {
        if (Object.keys(cell.noteColors).length === 0) return;
        pushUndo();
        cell.noteColors = {};
      }
      playUndoSound();
      scheduleSave();
      return;
    }

    if (!game.customMode && cell.given !== 0) {
      if (!cell.cellColor) return;
      pushUndo();
      cell.cellColor = null;
      playUndoSound();
      scheduleSave();
      return;
    }

    if (cell.value !== 0) {
      pushUndo();
      cell.value = 0;
      playUndoSound();
      scheduleSave();
      return;
    }

    if (cell.notes.length > 0 || cell.cornerNotes.length > 0) {
      pushUndo();
      cell.notes = [];
      cell.cornerNotes = [];
      cell.noteColors = {};
      playUndoSound();
      scheduleSave();
      return;
    }

    if (cell.cellColor) {
      pushUndo();
      cell.cellColor = null;
      playUndoSound();
      scheduleSave();
    }
  }

  function handleUndo() {
    if (game.history.length === 0) return;
    clearHint();
    const currentSnap = { cells: cloneCells($state.snapshot(game.cells)) };
    const prev = game.history[game.history.length - 1];
    game.history = game.history.slice(0, -1);
    game.redoHistory = [...game.redoHistory.slice(-99), currentSnap];
    game.cells = cloneCells(prev.cells);
    game.won = !game.customMode && isSudokuComplete(game.cells);
    playUndoSound();
    scheduleSave();
  }

  function handleRedo() {
    if (game.redoHistory.length === 0) return;
    clearHint();
    const currentSnap = { cells: cloneCells($state.snapshot(game.cells)) };
    const next = game.redoHistory[game.redoHistory.length - 1];
    game.redoHistory = game.redoHistory.slice(0, -1);
    game.history = [...game.history.slice(-99), currentSnap];
    game.cells = cloneCells(next.cells);
    game.won = !game.customMode && isSudokuComplete(game.cells);
    playTileSound();
    scheduleSave();
  }

  function handleAutoCandidates() {
    if (game.customMode || game.won) return;
    pushUndo();
    game.cells = computeAutoCandidates($state.snapshot(game.cells));
    showToast(t("game.sudoku.autoCandidatesDone"));
    playFlagSound();
    scheduleSave();
  }

  function handleClearAllMarks() {
    if (game.customMode || game.won || !hasAnyMarks) return;
    pushUndo();
    game.cells = clearAllMarks($state.snapshot(game.cells));
    playUndoSound();
    scheduleSave();
  }

  function handleClearAllColors() {
    if (game.customMode || game.won || !hasAnyColors) return;
    pushUndo();
    game.cells = clearAllColors($state.snapshot(game.cells));
    playUndoSound();
    scheduleSave();
  }

  function handleSaveCheckpoint() {
    if (game.customMode) return;
    const trimmed = checkpointInput.trim();
    const defaultLabel = `${t("game.sudoku.checkpointDefaultName")} #${game.checkpoints.length + 1}`;
    const cp = createCheckpoint(
      $state.snapshot(game.cells),
      game.elapsedSeconds,
      trimmed || defaultLabel,
    );
    game.checkpoints = [cp, ...game.checkpoints];
    checkpointInput = "";
    checkpointsExpanded = true;
    showToast(`${t("game.sudoku.checkpointSaved")}: ${cp.name}`);
    playFlagSound();
    scheduleSave(true);
  }

  function handleRestoreCheckpoint(cp: SudokuCheckpoint) {
    if (game.customMode) return;
    pushUndo();
    game.cells = cloneCells(cp.cells);
    game.won = isSudokuComplete(game.cells);
    showToast(`${t("game.sudoku.checkpointRestored")}: ${cp.name}`, 3400);
    playUndoSound();
    scheduleSave(true);
  }

  function handleDeleteCheckpoint(id: string) {
    game.checkpoints = game.checkpoints.filter((c) => c.id !== id);
    scheduleSave(true);
  }

  function handleAiStepHint() {
    if (game.won) return;
    const { hint, solution } = findNextHumanHint(
      $state.snapshot(game.cells),
      game.solution,
      game.customMode,
    );
    if (!solution || !hint) {
      showToast(t("game.sudoku.noSolution"), 3600);
      return;
    }
    game.solution = solution;
    activeHint = hint;
    showHintExplain = false;
    if (hint.primaryCells.length > 0) {
      selected = [...hint.primaryCells[0]];
      highlightedCandDigit = 0;
    }
    playFlagSound();
  }

  function handleApplyHint() {
    if (!activeHint || game.won) return;
    const hint = activeHint;
    const ruleLabel = hintRuleName;

    if (hint.placement) {
      const { r, c, digit } = hint.placement;
      pushUndo();
      game.cells[r][c].value = digit;
      game.cells[r][c].notes = [];
      game.cells[r][c].cornerNotes = [];
      game.cells[r][c].noteColors = {};
      if (!game.customMode) {
        removePeerMarks(game.cells, r, c, digit);
        game.won = isSudokuComplete(game.cells);
      }
      selected = [r, c];
      if (game.won) playWinSound();
      else playTileSound();
      showToast(
        renderHintTemplate(t("game.sudoku.hint.appliedPlacement"), {
          cell: hint.meta.cell ?? `R${r + 1}C${c + 1}`,
          digit,
        }),
      );
      scheduleSave(game.won);
      return;
    }

    if (hint.eliminations && hint.eliminations.length > 0) {
      const autoCands = computeAutoCandidates($state.snapshot(game.cells));
      pushUndo();
      for (const { r, c, digits } of hint.eliminations) {
        const cell = game.cells[r][c];
        if (cell.given !== 0 || cell.value !== 0) continue;
        // Ensure target cell has valid candidates populated so the elimination persists
        if (cell.notes.length === 0) {
          cell.notes = [...autoCands[r][c].notes];
        }
        const remSet = new Set(digits);
        cell.notes = cell.notes.filter((d) => !remSet.has(d));
        cell.cornerNotes = cell.cornerNotes.filter((d) => !remSet.has(d));
        const nextColors = { ...cell.noteColors };
        for (const d of digits) delete nextColors[d];
        cell.noteColors = nextColors;
      }
      playFlagSound();
      showToast(
        renderHintTemplate(t("game.sudoku.hint.appliedElim"), {
          rule: ruleLabel,
        }),
        3200,
      );
      scheduleSave();
    }
  }

  function handleAiAutoSolve() {
    const curGrid = extractCurrentGrid($state.snapshot(game.cells));
    const givenGrid = extractGivenGrid($state.snapshot(game.cells));
    const solved = game.customMode
      ? solveSudokuGrid(curGrid, false)
      : (solveSudokuGrid(curGrid, false) ?? game.solution ?? solveSudokuGrid(givenGrid, false));

    if (!solved) {
      showToast(t("game.sudoku.noSolution"), 3600);
      return;
    }

    pushUndo();
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if (game.customMode && game.cells[r][c].value !== 0) {
          game.cells[r][c].given = game.cells[r][c].value;
        }
        game.cells[r][c].value = solved[r][c];
        game.cells[r][c].notes = [];
        game.cells[r][c].cornerNotes = [];
        game.cells[r][c].noteColors = {};
      }
    }
    game.solution = solved;
    game.customMode = false;
    game.won = true;
    showToast(t("game.sudoku.solvedByAi"));
    playWinSound();
    scheduleSave(true);
  }

  async function handleCopyPuzzle(emptyChar: "." | "0") {
    showCopyMenu = false;
    const grid = game.customMode
      ? extractCurrentGrid($state.snapshot(game.cells))
      : extractGivenGrid($state.snapshot(game.cells));
    const str = formatSudokuString(grid, emptyChar);
    const ok = await copyToClipboard(str);
    if (ok) {
      const formatLabel =
        emptyChar === "." ? t("game.sudoku.copyFormatDot") : t("game.sudoku.copyFormatZero");
      showToast(renderHintTemplate(t("game.sudoku.copiedPuzzle"), { format: formatLabel }));
      playFlagSound();
    } else {
      showToast(t("game.sudoku.copyFailed"), 3200);
    }
  }

  function cycleMode() {
    const order: InputMode[] = ["value", "center", "corner", "color"];
    const idx = order.indexOf(inputMode);
    inputMode = order[(idx + 1) % order.length];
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
        cycleMode();
        e.preventDefault();
        return;
      }
      if (e.key === "n" || e.key === "N" || e.key === "c" || e.key === "C") {
        inputMode = inputMode === "center" ? "value" : "center";
        return;
      }
      if (e.key === "k" || e.key === "K" || e.key === "s" || e.key === "S") {
        inputMode = inputMode === "corner" ? "value" : "corner";
        return;
      }
      if (e.key === "l" || e.key === "L") {
        inputMode = inputMode === "color" ? "value" : "color";
        return;
      }
    }

    if (!selected) return;
    const [r, c] = selected;
    if (e.key === "ArrowUp") { selected = [(r + 8) % 9, c]; highlightedCandDigit = 0; e.preventDefault(); return; }
    if (e.key === "ArrowDown") { selected = [(r + 1) % 9, c]; highlightedCandDigit = 0; e.preventDefault(); return; }
    if (e.key === "ArrowLeft") { selected = [r, (c + 8) % 9]; highlightedCandDigit = 0; e.preventDefault(); return; }
    if (e.key === "ArrowRight") { selected = [r, (c + 1) % 9]; highlightedCandDigit = 0; e.preventDefault(); return; }
    if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
      clearSelectedCell();
      e.preventDefault();
      return;
    }
    if (/^[1-9]$/.test(e.key)) {
      const d = Number(e.key);
      if (e.altKey && !game.customMode) {
        applyDigit(d, "corner");
      } else if (e.shiftKey && !game.customMode) {
        applyDigit(d, "center");
      } else {
        applyDigit(d);
      }
      e.preventDefault();
    }
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => generateUniqueSudoku("medium"),
      isValidSudokuState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = normalizeSudokuState(loaded.state);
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
  onclick={(e) => {
    if (showCopyMenu && !(e.target instanceof Element && e.target.closest(".copy-puzzle-wrap"))) {
      showCopyMenu = false;
    }
  }}
/>

<div class="game-shell sudoku-shell">
  <div class="panel toolbar game-toolbar">
    <div class="control-group">
      {#each ["easy", "medium", "hard", "expert"] as Exclude<SudokuDifficulty, "custom">[] as d}
        <button
          type="button"
          class="btn btn-sm {game.difficulty === d && !game.customMode ? 'btn-primary' : ''}"
          onclick={() => startNewRandom(d)}
        >
          {diffLabel(d)}
        </button>
      {/each}
      <button
        type="button"
        class="btn btn-sm {game.customMode ? 'btn-primary' : ''}"
        onclick={enterCustomMode}
      >
        {t("game.sudoku.customBtn")}
      </button>
    </div>

    <div class="toolbar-spacer"></div>

    <div class="control-group">
      <button type="button" class="btn btn-sm" onclick={handleAiStepHint} disabled={game.won}>
        {t("game.sudoku.aiHint")}
      </button>
      <button type="button" class="btn btn-sm btn-primary" onclick={handleAiAutoSolve}>
        {t("game.sudoku.aiSolve")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.history.length === 0} title={t("game.undo")}>
        <Icon name="undo" size={14} />
        <span class="hide-xs">{t("game.undo")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={handleRedo} disabled={game.redoHistory.length === 0} title={t("game.sudoku.redo")}>
        <Icon name="redo" size={14} />
        <span class="hide-xs">{t("game.sudoku.redo")}</span>
      </button>
      <div class="copy-puzzle-wrap">
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => (showCopyMenu = !showCopyMenu)}
          title={t("game.sudoku.copyPuzzle")}
          aria-expanded={showCopyMenu}
        >
          <Icon name="copy" size={14} />
          <span class="hide-xs">{t("game.sudoku.copyPuzzle")}</span>
        </button>
        {#if showCopyMenu}
          <div class="copy-puzzle-menu" role="menu">
            <button
              type="button"
              class="copy-menu-item"
              role="menuitem"
              onclick={() => handleCopyPuzzle(".")}
            >
              <span>{t("game.sudoku.copyFormatDot")}</span>
              <code>...1.5...</code>
            </button>
            <button
              type="button"
              class="copy-menu-item"
              role="menuitem"
              onclick={() => handleCopyPuzzle("0")}
            >
              <span>{t("game.sudoku.copyFormatZero")}</span>
              <code>000105000</code>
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
        <strong>{t("game.sudoku.customEditing")}</strong>
        <span>{t("game.sudoku.customDesc")}</span>
      </div>
      <div class="control-group">
        <button type="button" class="btn btn-sm" onclick={() => (showImport = !showImport)}>
          {t("game.sudoku.importStr")}
        </button>
        <button type="button" class="btn btn-sm btn-primary" onclick={lockCustomPuzzle}>
          {t("game.sudoku.startCustom")}
        </button>
      </div>
    </div>

    {#if showImport}
      <div class="panel import-box">
        <input
          type="text"
          class="input mono"
          placeholder={t("game.sudoku.importPlaceholder")}
          bind:value={importText}
        />
        <button type="button" class="btn btn-sm btn-primary" onclick={handleImportString}>
          {t("game.sudoku.applyImport")}
        </button>
      </div>
    {/if}
  {/if}

  {#if game.won}
    <div class="alert alert-success win-banner">
      <strong>{t("game.youWin")}</strong>
      <span>{diffLabel(game.difficulty)} · {formatDuration(game.elapsedSeconds)}</span>
      <button type="button" class="btn btn-sm btn-primary" onclick={() => startNewRandom()}>
        {t("game.playAgain")}
      </button>
    </div>
  {/if}

  <div class="sudoku-layout">
    <div class="panel board-panel">
      <div class="status-bar">
        <span>{t("game.sudoku.filled")}: <strong>{filledCount}/81</strong></span>
        <span>{t("game.time")}: <strong>{formatDuration(game.elapsedSeconds)}</strong></span>
      </div>

      <div class="sudoku-grid">
        {#each game.cells as row, r}
          {#each row as cell, c}
            {@const val = cell.given || cell.value}
            {@const isSel = selected && selected[0] === r && selected[1] === c}
            {@const isPeer =
              selected &&
              !isSel &&
              (selected[0] === r ||
                selected[1] === c ||
                (Math.floor(selected[0] / 3) === Math.floor(r / 3) &&
                  Math.floor(selected[1] / 3) === Math.floor(c / 3)))}
            {@const isSameNum = highlightDigit !== 0 && val === highlightDigit && !isSel}
            {@const isConflict = conflicts.has(`${r},${c}`)}
            {@const isHintPrimary = hintPrimarySet.has(`${r},${c}`)}
            {@const isHintSecondary = !isHintPrimary && hintSecondarySet.has(`${r},${c}`)}
            {@const hintGhostDigit =
              activeHint?.placement &&
              activeHint.placement.r === r &&
              activeHint.placement.c === c &&
              val === 0
                ? activeHint.placement.digit
                : 0}
            <button
              type="button"
              class="sd-cell"
              class:given={cell.given !== 0}
              class:selected={isSel}
              class:peer={isPeer}
              class:same-num={isSameNum}
              class:conflict={isConflict}
              class:hint-primary={isHintPrimary && activeHint?.kind !== "mistake"}
              class:hint-mistake={isHintPrimary && activeHint?.kind === "mistake"}
              class:hint-secondary={isHintSecondary}
              class:box-right={c === 2 || c === 5}
              class:box-bottom={r === 2 || r === 5}
              data-cell-color={cell.cellColor ?? undefined}
              onclick={() => handleCellClick(r, c)}
            >
              {#if val !== 0}
                <span class="cell-value">{val}</span>
              {:else if hintGhostDigit !== 0}
                <span class="cell-value hint-ghost-val">{hintGhostDigit}</span>
              {:else}
                {#if cell.cornerNotes.length > 0}
                  {#each cell.cornerNotes as n, idx}
                    {@const nColor = cell.noteColors[n]}
                    <span
                      class="corner-mark pos-{Math.min(idx, 8)}"
                      class:note-highlight={highlightDigit !== 0 && n === highlightDigit}
                      data-note-color={nColor ?? undefined}
                    >
                      {n}
                    </span>
                  {/each}
                {/if}
                {#if cell.notes.length > 0}
                  <div class="notes-grid" class:has-corners={cell.cornerNotes.length > 0}>
                    {#each cell.notes as n}
                      {@const nColor = cell.noteColors[n]}
                      <span
                        class="note-digit"
                        class:note-highlight={highlightDigit !== 0 && n === highlightDigit}
                        data-note-color={nColor ?? undefined}
                      >
                        {n}
                      </span>
                    {/each}
                  </div>
                {/if}
              {/if}
            </button>
          {/each}
        {/each}
      </div>
    </div>

    <div class="side-column">
      {#if activeHint}
        <div class="panel hint-card" data-hint-level={activeHint.difficulty}>
          <div class="hint-card-header">
            <div class="hint-title-wrap">
              <span class="hint-level-badge level-{activeHint.difficulty}">
                {t(`game.sudoku.hint.level.${activeHint.difficulty}`)}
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
                {showHintExplain ? t("game.sudoku.hint.hideExplain") : t("game.sudoku.hint.explain")}
              </span>
            </button>
            <button
              type="button"
              class="btn btn-sm btn-primary"
              onclick={handleApplyHint}
            >
              <Icon name="check" size={13} />
              <span>
                {activeHint.kind === "mistake"
                  ? t("game.sudoku.hint.applyFix")
                  : activeHint.kind === "elimination"
                    ? t("game.sudoku.hint.applyElim")
                    : t("game.sudoku.hint.apply")}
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
              aria-selected={inputMode === "value"}
              class="mode-tab"
              class:active={inputMode === "value"}
              onclick={() => (inputMode = "value")}
            >
              <Icon name="pencil" size={14} />
              <span>{t("game.sudoku.fillMode")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "center"}
              class="mode-tab"
              class:active={inputMode === "center"}
              onclick={() => (inputMode = "center")}
            >
              <Icon name="grid" size={14} />
              <span>{t("game.sudoku.centerMode")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "corner"}
              class="mode-tab"
              class:active={inputMode === "corner"}
              onclick={() => (inputMode = "corner")}
            >
              <Icon name="box-select" size={14} />
              <span>{t("game.sudoku.cornerMode")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "color"}
              class="mode-tab"
              class:active={inputMode === "color"}
              onclick={() => (inputMode = "color")}
            >
              <Icon name="palette" size={14} />
              <span>{t("game.sudoku.colorMode")}</span>
            </button>
          </div>

          {#if inputMode === "color"}
            <div class="color-controls">
              <div class="color-target-switch">
                <button
                  type="button"
                  class="target-btn"
                  class:active={colorTarget === "cell"}
                  onclick={() => (colorTarget = "cell")}
                >
                  {t("game.sudoku.colorTargetCell")}
                </button>
                <button
                  type="button"
                  class="target-btn"
                  class:active={colorTarget === "candidate"}
                  onclick={() => (colorTarget = "candidate")}
                >
                  {t("game.sudoku.colorTargetCand")}
                </button>
              </div>
              <div class="color-swatches">
                {#each SUDOKU_COLORS as col}
                  <button
                    type="button"
                    class="color-swatch swatch-{col}"
                    class:active={activeColor === col}
                    title={t(`game.sudoku.color.${col}`)}
                    aria-label={t(`game.sudoku.color.${col}`)}
                    onclick={() => selectColorSwatch(col)}
                  ></button>
                {/each}
                <button
                  type="button"
                  class="color-swatch swatch-erase"
                  class:active={activeColor === null}
                  title={t("game.sudoku.colorErase")}
                  aria-label={t("game.sudoku.colorErase")}
                  onclick={() => selectColorSwatch(null)}
                >
                  <Icon name="eraser" size={13} />
                </button>
              </div>
            </div>
          {/if}

          <p class="pad-hint">{currentHint}</p>
        {/if}

        <div class="numpad">
          {#each [1, 2, 3, 4, 5, 6, 7, 8, 9] as d}
            {@const remaining = Math.max(0, 9 - (digitCounts[d] ?? 0))}
            {@const isDone = !game.customMode && remaining === 0}
            {@const isCandColorDisabled =
              !game.customMode &&
              inputMode === "color" &&
              (colorTarget === "cell" || !selectedCandidateSet.has(d))}
            {@const isCandColored =
              !game.customMode &&
              inputMode === "color" &&
              colorTarget === "candidate" &&
              selectedCell?.noteColors?.[d]}
            <button
              type="button"
              class="pad-btn"
              class:digit-done={isDone && inputMode === "value"}
              data-pad-color={isCandColored || undefined}
              disabled={game.won || isCandColorDisabled}
              onclick={() => applyDigit(d)}
            >
              <span class="pad-digit">{d}</span>
              {#if !game.customMode}
                <span class="pad-rem">{remaining}</span>
              {/if}
            </button>
          {/each}
          <button
            type="button"
            class="pad-btn clear-btn"
            disabled={!selected || game.won}
            onclick={clearSelectedCell}
            title={t("common.clear")}
          >
            <Icon name="eraser" size={15} />
            <span class="clear-label">{t("common.clear")}</span>
          </button>
        </div>

        {#if !game.customMode}
          <div class="assist-actions">
            <button
              type="button"
              class="btn btn-sm assist-btn assist-primary"
              onclick={handleAutoCandidates}
              disabled={game.won}
            >
              <Icon name="sparkles" size={14} />
              <span>{t("game.sudoku.autoCandidates")}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm assist-btn"
              onclick={handleClearAllMarks}
              disabled={game.won || !hasAnyMarks}
            >
              <Icon name="trash" size={13} />
              <span>{t("game.sudoku.clearMarks")}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm assist-btn"
              onclick={handleClearAllColors}
              disabled={game.won || !hasAnyColors}
            >
              <Icon name="eraser" size={13} />
              <span>{t("game.sudoku.clearColors")}</span>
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
              <span>{t("game.sudoku.checkpoints")}</span>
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
              <span>{t("game.sudoku.saveCheckpoint")}</span>
            </button>
          </div>

          {#if checkpointsExpanded}
            <div class="cp-create-row">
              <input
                type="text"
                class="input cp-input"
                maxlength={40}
                placeholder={t("game.sudoku.checkpointPlaceholder")}
                bind:value={checkpointInput}
                onkeydown={(e) => {
                  if (e.key === "Enter") handleSaveCheckpoint();
                }}
              />
            </div>

            {#if game.checkpoints.length === 0}
              <p class="cp-empty">{t("game.sudoku.checkpointEmpty")}</p>
            {:else}
              <div class="cp-list">
                {#each game.checkpoints as cp (cp.id)}
                  <div class="cp-item">
                    <div class="cp-meta">
                      <span class="cp-name">{cp.name}</span>
                      <span class="cp-sub">
                        {cp.filledCount}/81 · {formatDuration(cp.elapsedSeconds)} · {formatSavedTime(cp.createdAt)}
                      </span>
                    </div>
                    <div class="cp-actions">
                      <button
                        type="button"
                        class="btn btn-sm"
                        onclick={() => handleRestoreCheckpoint(cp)}
                        title={t("game.sudoku.restore")}
                      >
                        <Icon name="rotate-ccw" size={13} />
                        <span>{t("game.sudoku.restore")}</span>
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm cp-del-btn"
                        onclick={() => handleDeleteCheckpoint(cp.id)}
                        title={t("game.sudoku.delete")}
                        aria-label={t("game.sudoku.delete")}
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
    <div class="sudoku-toast-wrap" role="status" aria-live="polite">
      <div class="sudoku-toast">
        <span>{statusNotice}</span>
        <button type="button" class="toast-close" onclick={clearToast} aria-label="Close">
          <Icon name="x" size={14} />
        </button>
      </div>
    </div>
  {/if}
</div>

<style>
  .sudoku-shell {
    --sd-cell-red: rgba(239, 68, 68, 0.22);
    --sd-cell-orange: rgba(249, 115, 22, 0.22);
    --sd-cell-yellow: rgba(234, 179, 8, 0.25);
    --sd-cell-green: rgba(34, 197, 94, 0.22);
    --sd-cell-blue: rgba(59, 130, 246, 0.22);
    --sd-cell-purple: rgba(168, 85, 247, 0.22);

    --sd-pill-red: #dc2626;
    --sd-pill-orange: #ea580c;
    --sd-pill-yellow: #ca8a04;
    --sd-pill-green: #16a34a;
    --sd-pill-blue: #2563eb;
    --sd-pill-purple: #9333ea;
  }

  :global([data-theme="dark"]) .sudoku-shell {
    --sd-cell-red: rgba(239, 68, 68, 0.3);
    --sd-cell-orange: rgba(249, 115, 22, 0.3);
    --sd-cell-yellow: rgba(234, 179, 8, 0.28);
    --sd-cell-green: rgba(34, 197, 94, 0.28);
    --sd-cell-blue: rgba(59, 130, 246, 0.3);
    --sd-cell-purple: rgba(168, 85, 247, 0.3);

    --sd-pill-red: #ef4444;
    --sd-pill-orange: #f97316;
    --sd-pill-yellow: #eab308;
    --sd-pill-green: #22c55e;
    --sd-pill-blue: #3b82f6;
    --sd-pill-purple: #a855f7;
  }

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
    min-width: 190px;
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

  .sudoku-toast-wrap {
    position: fixed;
    left: 50%;
    bottom: max(20px, env(safe-area-inset-bottom, 20px));
    transform: translateX(-50%);
    z-index: 1000;
    pointer-events: none;
    max-width: min(92vw, 440px);
    width: max-content;
  }

  .sudoku-toast {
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
    animation: sudoku-toast-in 0.18s ease-out;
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

  @keyframes sudoku-toast-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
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
    gap: 8px;
    align-items: center;
  }

  .sudoku-layout {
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
  }

  .status-bar {
    width: 100%;
    max-width: 520px;
    display: flex;
    justify-content: space-between;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .sudoku-grid {
    width: min(100%, 520px);
    aspect-ratio: 1 / 1;
    display: grid;
    grid-template-columns: repeat(9, 1fr);
    grid-template-rows: repeat(9, 1fr);
    border: 2.5px solid var(--text);
    border-radius: 6px;
    overflow: hidden;
    background: var(--bg-elevated);
    user-select: none;
    touch-action: manipulation;
  }

  .sd-cell {
    position: relative;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.08s;
    overflow: hidden;
  }

  .sd-cell.box-right {
    border-right: 2.5px solid var(--text);
  }

  .sd-cell.box-bottom {
    border-bottom: 2.5px solid var(--text);
  }

  .sd-cell.peer {
    background: var(--bg-subtle);
  }

  .sd-cell.same-num {
    background: color-mix(in srgb, var(--primary) 16%, var(--bg-elevated));
  }

  .sd-cell.selected {
    background: color-mix(in srgb, var(--primary) 24%, var(--bg-elevated));
    box-shadow: inset 0 0 0 2.5px var(--primary);
    z-index: 2;
  }

  /* User Cell Colors (override peer/base while preserving selected outline) */
  .sd-cell[data-cell-color="red"] { background: var(--sd-cell-red); }
  .sd-cell[data-cell-color="orange"] { background: var(--sd-cell-orange); }
  .sd-cell[data-cell-color="yellow"] { background: var(--sd-cell-yellow); }
  .sd-cell[data-cell-color="green"] { background: var(--sd-cell-green); }
  .sd-cell[data-cell-color="blue"] { background: var(--sd-cell-blue); }
  .sd-cell[data-cell-color="purple"] { background: var(--sd-cell-purple); }

  .sd-cell.conflict {
    background: var(--danger-soft);
    box-shadow: inset 0 0 0 1.5px var(--danger);
  }

  .sd-cell.conflict.selected {
    box-shadow: inset 0 0 0 2.5px var(--danger);
  }

  .sd-cell.hint-secondary {
    background: var(--warning-soft);
    box-shadow: inset 0 0 0 1.5px var(--warning);
  }

  .sd-cell.hint-primary {
    background: var(--success-soft);
    box-shadow: inset 0 0 0 2.5px var(--success);
    z-index: 3;
  }

  .sd-cell.hint-mistake {
    background: var(--danger-soft);
    box-shadow: inset 0 0 0 2.5px var(--danger);
    z-index: 3;
  }

  .cell-value {
    font-size: clamp(18px, 3.2vw, 28px);
    font-weight: 700;
    color: var(--primary);
    line-height: 1;
  }

  .cell-value.hint-ghost-val {
    color: var(--success);
    opacity: 0.78;
  }

  /* Hint Card */
  .hint-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border-color: color-mix(in srgb, var(--success) 45%, var(--border));
    background: color-mix(in srgb, var(--success-soft) 35%, var(--bg-elevated));
  }

  .hint-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .hint-title-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .hint-level-badge {
    font-size: 10.5px;
    font-weight: 700;
    padding: 1.5px 6px;
    border-radius: 999px;
    flex-shrink: 0;
  }

  .hint-level-badge.level-easy {
    background: var(--success-soft);
    color: var(--success);
  }

  .hint-level-badge.level-medium {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .hint-level-badge.level-hard {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .hint-level-badge.level-fallback {
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .hint-rule-name {
    font-size: 13px;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .hint-dismiss-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 2px;
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  .hint-dismiss-btn:hover {
    color: var(--text);
  }

  .hint-summary {
    margin: 0;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
    line-height: 1.45;
  }

  .hint-explain-box {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-secondary);
    line-height: 1.55;
  }

  .hint-card-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    justify-content: flex-end;
  }

  .hint-card-actions .btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .sd-cell.given .cell-value {
    color: var(--text);
  }

  .sd-cell.conflict .cell-value {
    color: var(--danger);
  }

  /* Corner Marks (Snyder Notation) */
  .corner-mark {
    position: absolute;
    font-size: clamp(8.5px, 1.3vw, 11px);
    font-weight: 700;
    line-height: 1;
    color: var(--text-secondary);
    padding: 1px 2.5px;
    border-radius: 3px;
    pointer-events: none;
    z-index: 1;
  }

  .corner-mark.pos-0 { top: 2px; left: 2px; }
  .corner-mark.pos-1 { top: 2px; right: 2px; }
  .corner-mark.pos-2 { bottom: 2px; left: 2px; }
  .corner-mark.pos-3 { bottom: 2px; right: 2px; }
  .corner-mark.pos-4 { top: 2px; left: 50%; transform: translateX(-50%); }
  .corner-mark.pos-5 { bottom: 2px; left: 50%; transform: translateX(-50%); }
  .corner-mark.pos-6 { top: 50%; left: 2px; transform: translateY(-50%); }
  .corner-mark.pos-7 { top: 50%; right: 2px; transform: translateY(-50%); }
  .corner-mark.pos-8 { top: 2px; left: 28%; }

  /* Center Candidates */
  .notes-grid {
    width: 100%;
    height: 100%;
    display: flex;
    flex-wrap: wrap;
    align-content: center;
    justify-content: center;
    gap: 1px 2px;
    padding: 2px;
  }

  .notes-grid.has-corners {
    padding: 22% 14%;
  }

  .note-digit {
    font-size: clamp(8.5px, 1.35vw, 11.5px);
    font-weight: 600;
    line-height: 1.05;
    color: var(--text-secondary);
    padding: 0.5px 2px;
    border-radius: 3px;
  }

  .note-digit.note-highlight,
  .corner-mark.note-highlight {
    color: var(--primary);
    font-weight: 800;
    background: color-mix(in srgb, var(--primary) 16%, transparent);
  }

  .sd-cell.selected .note-digit.note-highlight:not([data-note-color]),
  .sd-cell.selected .corner-mark.note-highlight:not([data-note-color]) {
    color: var(--primary-text);
    background: var(--primary);
  }

  /* Candidate Coloring Pills */
  .note-digit[data-note-color],
  .corner-mark[data-note-color] {
    color: #ffffff;
    font-weight: 700;
  }
  .note-digit[data-note-color="red"],
  .corner-mark[data-note-color="red"] { background: var(--sd-pill-red); }
  .note-digit[data-note-color="orange"],
  .corner-mark[data-note-color="orange"] { background: var(--sd-pill-orange); }
  .note-digit[data-note-color="yellow"],
  .corner-mark[data-note-color="yellow"] { background: var(--sd-pill-yellow); color: #0f172a; }
  .note-digit[data-note-color="green"],
  .corner-mark[data-note-color="green"] { background: var(--sd-pill-green); }
  .note-digit[data-note-color="blue"],
  .corner-mark[data-note-color="blue"] { background: var(--sd-pill-blue); }
  .note-digit[data-note-color="purple"],
  .corner-mark[data-note-color="purple"] { background: var(--sd-pill-purple); }

  .note-digit[data-note-color].note-highlight,
  .corner-mark[data-note-color].note-highlight {
    outline: 1.5px solid var(--text);
  }

  /* Pad Panel */
  .pad-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .mode-bar {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
    background: var(--bg-subtle);
    padding: 3px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
  }

  .mode-tab {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 6px 4px;
    border: none;
    border-radius: calc(var(--radius-md) - 3px);
    background: transparent;
    color: var(--text-secondary);
    font-size: 11.5px;
    font-weight: 600;
    transition: background 0.12s, color 0.12s;
  }

  .mode-tab:hover {
    color: var(--text);
  }

  .mode-tab.active {
    background: var(--primary);
    color: var(--primary-text);
    box-shadow: var(--shadow-sm);
  }

  .color-controls {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .color-target-switch {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
  }

  .target-btn {
    padding: 4px 8px;
    font-size: 12px;
    font-weight: 600;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    color: var(--text-secondary);
  }

  .target-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .color-swatches {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .color-swatch {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    border: 2px solid transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.1s, box-shadow 0.1s;
    flex-shrink: 0;
  }

  .color-swatch:hover {
    transform: scale(1.08);
  }

  .color-swatch.active {
    border-color: var(--text);
    box-shadow: 0 0 0 2px var(--bg-elevated) inset;
    transform: scale(1.1);
  }

  .swatch-red { background: var(--sd-pill-red); }
  .swatch-orange { background: var(--sd-pill-orange); }
  .swatch-yellow { background: var(--sd-pill-yellow); }
  .swatch-green { background: var(--sd-pill-green); }
  .swatch-blue { background: var(--sd-pill-blue); }
  .swatch-purple { background: var(--sd-pill-purple); }
  .swatch-erase {
    background: var(--bg-elevated);
    border: 1.5px dashed var(--border-strong);
    color: var(--text-secondary);
  }
  .swatch-erase.active {
    border-style: solid;
    border-color: var(--primary);
    color: var(--primary);
  }

  .pad-hint {
    margin: 0;
    font-size: 11.5px;
    color: var(--text-muted);
    line-height: 1.4;
  }

  .numpad {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }

  .pad-btn {
    position: relative;
    height: 46px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    touch-action: manipulation;
  }

  .pad-digit {
    font-size: 17px;
    font-weight: 700;
    line-height: 1;
  }

  .pad-rem {
    font-size: 10px;
    font-weight: 600;
    color: var(--text-muted);
    line-height: 1;
  }

  .pad-btn.digit-done {
    opacity: 0.45;
  }

  .pad-btn:hover:not(:disabled) {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .pad-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .pad-btn[data-pad-color="red"] { border-color: var(--sd-pill-red); background: var(--sd-cell-red); }
  .pad-btn[data-pad-color="orange"] { border-color: var(--sd-pill-orange); background: var(--sd-cell-orange); }
  .pad-btn[data-pad-color="yellow"] { border-color: var(--sd-pill-yellow); background: var(--sd-cell-yellow); }
  .pad-btn[data-pad-color="green"] { border-color: var(--sd-pill-green); background: var(--sd-cell-green); }
  .pad-btn[data-pad-color="blue"] { border-color: var(--sd-pill-blue); background: var(--sd-cell-blue); }
  .pad-btn[data-pad-color="purple"] { border-color: var(--sd-pill-purple); background: var(--sd-cell-purple); }

  .clear-btn {
    grid-column: span 3;
    height: 38px;
    flex-direction: row;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
  }

  .assist-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .assist-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    font-size: 12px;
  }

  .assist-primary {
    grid-column: span 2;
  }

  /* Checkpoints Panel */
  .checkpoint-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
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
    padding: 0;
    font-size: 13.5px;
    font-weight: 700;
    color: var(--text);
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
    color: var(--text-muted);
    transition: transform 0.15s;
  }

  .cp-chevron.open {
    transform: rotate(180deg);
  }

  .cp-quick-save {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .cp-create-row {
    display: flex;
    gap: 6px;
  }

  .cp-input {
    width: 100%;
    height: 32px;
    font-size: 12.5px;
    padding: 4px 10px;
  }

  .cp-empty {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.45;
  }

  .cp-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 240px;
    overflow-y: auto;
    padding-right: 2px;
  }

  .cp-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .cp-meta {
    display: flex;
    flex-direction: column;
    gap: 1px;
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
  }

  .cp-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .cp-actions .btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 7px;
    font-size: 11.5px;
  }

  .cp-del-btn:hover {
    color: var(--danger);
    border-color: var(--danger);
  }

  /* Responsive & Mobile-Friendly Layout */
  @media (max-width: 860px) {
    .sudoku-layout {
      grid-template-columns: 1fr;
      gap: 10px;
    }

    .board-panel {
      padding: 10px 8px;
    }

    .pad-panel,
    .checkpoint-panel {
      padding: 12px;
    }
  }

  @media (max-width: 640px) {
    .game-shell {
      gap: 8px;
    }

    .game-toolbar {
      padding: 8px 10px;
      gap: 6px;
    }

    .hide-xs {
      display: none;
    }

    .pad-hint {
      display: none;
    }

    /* Compact 5x2 mobile numpad so board + mode bar + numpad fit in one screen */
    .numpad {
      grid-template-columns: repeat(5, 1fr);
      gap: 5px;
    }

    .pad-btn {
      height: 44px;
    }

    .clear-btn {
      grid-column: span 1;
      height: 44px;
      padding: 0;
    }

    .clear-label {
      display: none;
    }

    .assist-actions {
      grid-template-columns: repeat(3, 1fr);
    }

    .assist-primary {
      grid-column: span 1;
    }

    .assist-btn {
      padding: 6px 4px;
      font-size: 11px;
      gap: 3px;
    }

    .color-controls {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
      padding: 6px 8px;
    }

    .color-target-switch {
      display: inline-flex;
      gap: 4px;
    }

    .color-swatches {
      flex: 1;
      justify-content: flex-end;
      gap: 5px;
    }

    .color-swatch {
      width: 26px;
      height: 26px;
    }

    .corner-mark {
      font-size: 8px;
      padding: 0.5px 1.5px;
    }

    .note-digit {
      font-size: 8.5px;
      padding: 0 1.5px;
    }
  }
</style>
