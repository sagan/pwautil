<script lang="ts">
  import { onDestroy, onMount } from "svelte";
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
  import {
    cloneCells,
    computeAutoCandidates,
    countFilledCells,
    countSudokuSolutions,
    createBlankCustomSudoku,
    extractCurrentGrid,
    extractGivenGrid,
    generateUniqueSudoku,
    getConflicts,
    isSudokuComplete,
    isValidSudokuState,
    parseSudokuString,
    solveSudokuGrid,
    type SudokuDifficulty,
    type SudokuState,
  } from "./engine";

  const TOOL_ID = "sudoku" as const;

  let game = $state<SudokuState>(generateUniqueSudoku("medium"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<[number, number] | null>(null);
  let noteMode = $state(false);
  let statusNotice = $state("");
  let importText = $state("");
  let showImport = $state(false);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;

  let conflicts = $derived(getConflicts(game.cells));
  let filledCount = $derived(countFilledCells(game.cells));
  let selectedVal = $derived.by(() => {
    if (!selected) return 0;
    const cell = game.cells[selected[0]][selected[1]];
    return cell.given || cell.value;
  });

  function diffLabel(d: SudokuDifficulty): string {
    return t(`game.sudoku.diff.${d}`);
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
    const snap = { cells: cloneCells($state.snapshot(game.cells)) };
    game.history = [...game.history.slice(-79), snap];
  }

  function startNewRandom(diff: Exclude<SudokuDifficulty, "custom"> = game.difficulty === "custom" ? "medium" : game.difficulty) {
    statusNotice = "";
    showImport = false;
    selected = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = generateUniqueSudoku(diff);
    scheduleSave(true);
  }

  function enterCustomMode() {
    statusNotice = "";
    selected = null;
    noteMode = false;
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
      statusNotice = t("game.sudoku.noSolution");
      return;
    }
    const solved = solveSudokuGrid(grid, false);
    const nextCells = game.cells.map((row, r) =>
      row.map((_, c) => ({
        given: grid[r][c],
        value: grid[r][c],
        notes: [],
      })),
    );
    game = {
      ...game,
      cells: nextCells,
      solution: solved,
      customMode: false,
      elapsedSeconds: 0,
      won: isSudokuComplete(nextCells),
      history: [],
    };
    statusNotice = solCount === 1 ? t("game.sudoku.uniqueOk") : t("game.sudoku.multiSolutionWarn");
    scheduleSave(true);
  }

  function handleImportString() {
    const parsed = parseSudokuString(importText);
    if (!parsed) {
      statusNotice = t("game.sudoku.importInvalid");
      return;
    }
    const nextCells = parsed.map((row) =>
      row.map((v) => ({
        given: 0,
        value: v,
        notes: [],
      })),
    );
    game.cells = nextCells;
    game.customMode = true;
    game.difficulty = "custom";
    game.won = false;
    showImport = false;
    importText = "";
    statusNotice = t("game.sudoku.importedHint");
    scheduleSave(true);
  }

  function applyDigit(digit: number, forceNote = false) {
    if (!selected || game.won) return;
    const [r, c] = selected;
    const cell = game.cells[r][c];
    if (!game.customMode && cell.given !== 0) return;

    statusNotice = "";
    pushUndo();

    if (game.customMode) {
      if (digit >= 1 && digit <= 9) {
        cell.value = cell.value === digit ? 0 : digit;
        cell.notes = [];
        if (cell.value === 0) playUndoSound();
        else playTileSound();
      } else if (digit === 0) {
        cell.value = 0;
        cell.notes = [];
        playUndoSound();
      }
      scheduleSave();
      return;
    }

    const useNotes = forceNote || noteMode;
    if (useNotes) {
      // Allow entering/saving multiple 0-9 digits in a cell
      cell.value = 0;
      if (cell.notes.includes(digit)) {
        cell.notes = cell.notes.filter((n) => n !== digit);
      } else {
        cell.notes = [...cell.notes, digit].sort((a, b) => a - b);
      }
      playFlagSound();
    } else {
      if (digit === 0) {
        cell.value = 0;
        playUndoSound();
      } else {
        cell.value = cell.value === digit ? 0 : digit;
        if (cell.value !== 0) {
          cell.notes = [];
          // Clear matching digit from peer notes
          const br = Math.floor(r / 3) * 3;
          const bc = Math.floor(c / 3) * 3;
          for (let i = 0; i < 9; i++) {
            if (game.cells[r][i].notes.includes(digit)) {
              game.cells[r][i].notes = game.cells[r][i].notes.filter((n) => n !== digit);
            }
            if (game.cells[i][c].notes.includes(digit)) {
              game.cells[i][c].notes = game.cells[i][c].notes.filter((n) => n !== digit);
            }
          }
          for (let rr = br; rr < br + 3; rr++) {
            for (let cc = bc; cc < bc + 3; cc++) {
              if (game.cells[rr][cc].notes.includes(digit)) {
                game.cells[rr][cc].notes = game.cells[rr][cc].notes.filter((n) => n !== digit);
              }
            }
          }
        }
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
    if (!game.customMode && cell.given !== 0) return;
    if (cell.value === 0 && cell.notes.length === 0) return;
    pushUndo();
    cell.value = 0;
    cell.notes = [];
    playUndoSound();
    scheduleSave();
  }

  function handleUndo() {
    if (game.history.length === 0) return;
    const prev = game.history[game.history.length - 1];
    game.history = game.history.slice(0, -1);
    game.cells = cloneCells(prev.cells);
    game.won = !game.customMode && isSudokuComplete(game.cells);
    playUndoSound();
    scheduleSave();
  }

  function handleAutoCandidates() {
    if (game.customMode || game.won) return;
    pushUndo();
    game.cells = computeAutoCandidates($state.snapshot(game.cells));
    scheduleSave();
  }

  function handleAiStepHint() {
    if (game.won) return;
    statusNotice = "";
    const baseGrid = game.customMode
      ? extractCurrentGrid($state.snapshot(game.cells))
      : extractGivenGrid($state.snapshot(game.cells));
    const solved = game.solution ?? solveSudokuGrid(baseGrid, false);
    if (!solved) {
      statusNotice = t("game.sudoku.noSolution");
      return;
    }
    game.solution = solved;

    let target: [number, number] | null = null;
    if (selected) {
      const [sr, sc] = selected;
      const c = game.cells[sr][sc];
      if (c.given === 0 && c.value !== solved[sr][sc]) target = [sr, sc];
    }
    if (!target) {
      outer: for (let r = 0; r < 9; r++) {
        for (let c = 0; c < 9; c++) {
          if (game.cells[r][c].given === 0 && game.cells[r][c].value !== solved[r][c]) {
            target = [r, c];
            break outer;
          }
        }
      }
    }
    if (!target) return;

    pushUndo();
    const [tr, tc] = target;
    game.cells[tr][tc].value = solved[tr][tc];
    game.cells[tr][tc].notes = [];
    selected = [tr, tc];
    if (!game.customMode) {
      game.won = isSudokuComplete(game.cells);
    }
    scheduleSave(game.won);
  }

  function handleAiAutoSolve() {
    statusNotice = "";
    const curGrid = extractCurrentGrid($state.snapshot(game.cells));
    const givenGrid = extractGivenGrid($state.snapshot(game.cells));
    const solved = game.customMode
      ? solveSudokuGrid(curGrid, false)
      : (solveSudokuGrid(curGrid, false) ?? game.solution ?? solveSudokuGrid(givenGrid, false));

    if (!solved) {
      statusNotice = t("game.sudoku.noSolution");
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
      }
    }
    game.solution = solved;
    game.customMode = false;
    game.won = true;
    statusNotice = t("game.sudoku.solvedByAi");
    scheduleSave(true);
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === "n" || e.key === "N") {
      if (!game.customMode) noteMode = !noteMode;
      return;
    }
    if (!selected) return;
    const [r, c] = selected;
    if (e.key === "ArrowUp") { selected = [(r + 8) % 9, c]; e.preventDefault(); return; }
    if (e.key === "ArrowDown") { selected = [(r + 1) % 9, c]; e.preventDefault(); return; }
    if (e.key === "ArrowLeft") { selected = [r, (c + 8) % 9]; e.preventDefault(); return; }
    if (e.key === "ArrowRight") { selected = [r, (c + 1) % 9]; e.preventDefault(); return; }
    if (e.key === "Backspace" || e.key === "Delete") {
      clearSelectedCell();
      e.preventDefault();
      return;
    }
    if (/^[0-9]$/.test(e.key)) {
      const d = Number(e.key);
      applyDigit(d, e.shiftKey);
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
    game = loaded.state;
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
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="game-shell">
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
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.history.length === 0}>
        {t("game.undo")}
      </button>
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

  {#if statusNotice}
    <div class="alert alert-info">{statusNotice}</div>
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
            {@const isSameNum = selectedVal !== 0 && val === selectedVal && !isSel}
            {@const isConflict = conflicts.has(`${r},${c}`)}
            <button
              type="button"
              class="sd-cell"
              class:given={cell.given !== 0}
              class:selected={isSel}
              class:peer={isPeer}
              class:same-num={isSameNum}
              class:conflict={isConflict}
              class:box-right={c === 2 || c === 5}
              class:box-bottom={r === 2 || r === 5}
              onclick={() => (selected = [r, c])}
            >
              {#if val !== 0}
                <span class="cell-value">{val}</span>
              {:else if cell.notes.length > 0}
                <div class="notes-grid">
                  {#each cell.notes as n}
                    <span class="note-digit" class:note-highlight={selectedVal !== 0 && n === selectedVal}>{n}</span>
                  {/each}
                </div>
              {/if}
            </button>
          {/each}
        {/each}
      </div>
    </div>

    <div class="panel pad-panel">
      {#if !game.customMode}
        <div class="mode-switch">
          <button
            type="button"
            class="btn btn-sm {!noteMode ? 'btn-primary' : ''}"
            onclick={() => (noteMode = false)}
          >
            {t("game.sudoku.fillMode")}
          </button>
          <button
            type="button"
            class="btn btn-sm {noteMode ? 'btn-primary' : ''}"
            onclick={() => (noteMode = true)}
          >
            {t("game.sudoku.notesMode")}
          </button>
        </div>
        <p class="pad-hint">
          {noteMode ? t("game.sudoku.notesHint") : t("game.sudoku.fillHint")}
        </p>
      {/if}

      <div class="numpad">
        {#each [1, 2, 3, 4, 5, 6, 7, 8, 9] as d}
          <button type="button" class="pad-btn" onclick={() => applyDigit(d)}>
            {d}
          </button>
        {/each}
        {#if noteMode && !game.customMode}
          <button type="button" class="pad-btn" onclick={() => applyDigit(0, true)}>
            0
          </button>
        {:else}
          <button type="button" class="pad-btn zero-note-btn" onclick={() => applyDigit(0, true)} disabled={game.customMode}>
            0 ({t("game.sudoku.noteShort")})
          </button>
        {/if}
        <button type="button" class="pad-btn clear-btn" onclick={clearSelectedCell}>
          {t("common.clear")}
        </button>
      </div>

      {#if !game.customMode}
        <button type="button" class="btn btn-sm full-btn" onclick={handleAutoCandidates} disabled={game.won}>
          {t("game.sudoku.autoCandidates")}
        </button>
      {/if}
    </div>
  </div>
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
    gap: 8px;
    align-items: center;
  }

  .sudoku-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: 14px;
    align-items: start;
  }

  @media (max-width: 860px) {
    .sudoku-layout {
      grid-template-columns: 1fr;
    }
  }

  .board-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .status-bar {
    width: 100%;
    max-width: 504px;
    display: flex;
    justify-content: space-between;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .sudoku-grid {
    width: min(100%, 504px);
    aspect-ratio: 1 / 1;
    display: grid;
    grid-template-columns: repeat(9, 1fr);
    grid-template-rows: repeat(9, 1fr);
    border: 2.5px solid var(--text);
    border-radius: 6px;
    overflow: hidden;
    background: var(--bg-elevated);
    user-select: none;
  }

  .sd-cell {
    position: relative;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    padding: 1px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.08s;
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
    background: color-mix(in srgb, var(--primary) 26%, var(--bg-elevated));
    box-shadow: inset 0 0 0 2px var(--primary);
  }

  .sd-cell.conflict {
    background: var(--danger-soft);
  }

  .cell-value {
    font-size: clamp(18px, 3.2vw, 26px);
    font-weight: 700;
    color: var(--primary);
    line-height: 1;
  }

  .sd-cell.given .cell-value {
    color: var(--text);
  }

  .sd-cell.conflict .cell-value {
    color: var(--danger);
  }

  .notes-grid {
    width: 100%;
    height: 100%;
    display: flex;
    flex-wrap: wrap;
    align-content: center;
    justify-content: center;
    gap: 1px 3px;
    padding: 1px;
  }

  .note-digit {
    font-size: clamp(9px, 1.4vw, 11.5px);
    font-weight: 600;
    line-height: 1.05;
    color: var(--text-secondary);
  }

  .note-digit.note-highlight {
    color: var(--primary);
    font-weight: 800;
  }

  .pad-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .mode-switch {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .pad-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.45;
  }

  .numpad {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }

  .pad-btn {
    height: 44px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    font-size: 17px;
    font-weight: 700;
    color: var(--text);
  }

  .pad-btn:hover:not(:disabled) {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .pad-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .zero-note-btn {
    font-size: 12.5px;
    font-weight: 600;
  }

  .clear-btn {
    grid-column: span 2;
    font-size: 13.5px;
    font-weight: 600;
  }

  .full-btn {
    width: 100%;
  }
</style>
