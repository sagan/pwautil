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
    playClearSound,
    playFlagSound,
    playLoseSound,
    playTileSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    chordReveal,
    createEmptyMinesweeper,
    isValidMinesweeperState,
    revealCell,
    toggleMark,
    type MinesweeperPreset,
    type MinesweeperState,
  } from "./engine";

  const TOOL_ID = "minesweeper" as const;

  let game = $state<MinesweeperState>(createEmptyMinesweeper("beginner"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let flagMode = $state(false);
  let showCustom = $state(false);
  let customRows = $state(12);
  let customCols = $state(16);
  let customMines = $state(30);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;

  let minesLeft = $derived(game.mines - game.flaggedCount);
  let faceEmoji = $derived(
    game.status === "won" ? "😎" : game.status === "lost" ? "😵" : "🙂",
  );

  function presetLabel(p: MinesweeperPreset): string {
    if (p === "beginner") return t("game.minesweeper.beginner");
    if (p === "intermediate") return t("game.minesweeper.intermediate");
    if (p === "expert") return t("game.minesweeper.expert");
    return t("game.minesweeper.custom");
  }

  function statusLabel(s: MinesweeperState["status"]): string {
    if (s === "won") return t("game.status.won");
    if (s === "lost") return t("game.status.lost");
    return t("game.status.inProgress");
  }

  function buildMeta(s: MinesweeperState) {
    return {
      summary: `${t("tool.minesweeper.name")} · ${presetLabel(s.preset)} (${s.cols}×${s.rows}) · ${statusLabel(s.status)}`,
      inputPreview: `${t("game.minesweeper.mines")}: ${s.mines} | ${t("game.time")}: ${formatDuration(s.elapsedSeconds)}`,
      outputPreview: `${t("game.minesweeper.revealed")}: ${s.revealedCount}/${s.rows * s.cols - s.mines}`,
    };
  }

  function scheduleSave(immediate = false) {
    if (!initialized || !docId) return;
    if (saveTimer) clearTimeout(saveTimer);
    const run = () => {
      saveTimer = null;
      const snapshot = $state.snapshot(game);
      void persistGameSession(TOOL_ID, docId, createdAt, snapshot, buildMeta(snapshot));
    };
    if (immediate) run();
    else saveTimer = setTimeout(run, 350);
  }

  function startNewGame(preset: MinesweeperPreset = game.preset) {
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createEmptyMinesweeper(preset, customRows, customCols, customMines);
    if (preset !== "custom") showCustom = false;
    scheduleSave(true);
  }

  function handleCellClick(r: number, c: number) {
    if (game.status === "won" || game.status === "lost") return;
    const cell = game.board[r][c];
    const prevRevealed = game.revealedCount;
    const prevFlagged = game.flaggedCount;
    if (cell.revealed) {
      game = chordReveal(game, r, c);
    } else if (flagMode) {
      game = toggleMark(game, r, c);
    } else {
      game = revealCell(game, r, c);
    }
    if (game.status === "won") playWinSound();
    else if (game.status === "lost") playLoseSound();
    else if (game.revealedCount - prevRevealed >= 4) playClearSound();
    else if (game.revealedCount > prevRevealed) playTileSound();
    else if (game.flaggedCount !== prevFlagged || flagMode) playFlagSound();
    scheduleSave(game.status === "won" || game.status === "lost");
  }

  function handleCellContext(e: MouseEvent, r: number, c: number) {
    e.preventDefault();
    if (game.status === "won" || game.status === "lost") return;
    const before = game.board[r][c].mark;
    game = toggleMark(game, r, c);
    if (game.board[r][c].mark !== before) playFlagSound();
    scheduleSave();
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createEmptyMinesweeper("beginner"),
      isValidMinesweeperState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    customRows = game.rows;
    customCols = game.cols;
    customMines = game.mines;
    initialized = true;
    if (!loaded.restored) scheduleSave(true);

    tickTimer = setInterval(() => {
      if (game.status === "playing") {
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

<div class="game-shell">
  <div class="panel toolbar game-toolbar">
    <div class="mode-group">
      {#each ["beginner", "intermediate", "expert"] as MinesweeperPreset[] as p}
        <button
          type="button"
          class="btn btn-sm {game.preset === p && !showCustom ? 'btn-primary' : ''}"
          onclick={() => startNewGame(p)}
        >
          {presetLabel(p)}
        </button>
      {/each}
      <button
        type="button"
        class="btn btn-sm {showCustom || game.preset === 'custom' ? 'btn-primary' : ''}"
        onclick={() => (showCustom = !showCustom)}
      >
        {t("game.minesweeper.custom")}
      </button>
    </div>

    <div class="toolbar-spacer"></div>

    <div class="action-group">
      <button
        type="button"
        class="btn btn-sm {flagMode ? 'btn-primary' : ''}"
        onclick={() => (flagMode = !flagMode)}
      >
        🚩 {flagMode ? t("game.minesweeper.flagModeOn") : t("game.minesweeper.flagModeOff")}
      </button>
      <button type="button" class="btn btn-sm btn-primary" onclick={() => startNewGame(game.preset)}>
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  {#if showCustom}
    <div class="panel custom-bar">
      <label class="custom-field">
        <span>{t("game.minesweeper.rows")}</span>
        <input type="number" class="input" min="9" max="24" bind:value={customRows} />
      </label>
      <label class="custom-field">
        <span>{t("game.minesweeper.cols")}</span>
        <input type="number" class="input" min="9" max="30" bind:value={customCols} />
      </label>
      <label class="custom-field">
        <span>{t("game.minesweeper.mines")}</span>
        <input type="number" class="input" min="1" max={Math.max(1, customRows * customCols - 9)} bind:value={customMines} />
      </label>
      <button type="button" class="btn btn-sm btn-primary" onclick={() => startNewGame("custom")}>
        {t("game.minesweeper.applyCustom")}
      </button>
    </div>
  {/if}

  <div class="panel board-wrap">
    <div class="lcd-header">
      <div class="lcd-counter" title={t("game.minesweeper.minesLeft")}>
        {String(Math.max(-99, Math.min(999, minesLeft))).padStart(3, "0")}
      </div>
      <button type="button" class="face-btn" onclick={() => startNewGame(game.preset)} title={t("game.newGame")}>
        {faceEmoji}
      </button>
      <div class="lcd-counter" title={t("game.time")}>
        {String(Math.min(999, game.elapsedSeconds)).padStart(3, "0")}
      </div>
    </div>

    {#if game.status === "won"}
      <div class="alert alert-success status-msg">{t("game.youWin")} ({formatDuration(game.elapsedSeconds)})</div>
    {:else if game.status === "lost"}
      <div class="alert alert-error status-msg">{t("game.minesweeper.boom")}</div>
    {/if}

    <div class="mine-grid-scroll">
      <div
        class="mine-grid"
        style="--mine-cols: {game.cols}; --mine-rows: {game.rows}; grid-template-columns: repeat({game.cols}, var(--mine-cell, 30px));"
      >
        {#each game.board as row, r}
          {#each row as cell, c}
            <button
              type="button"
              class="mine-cell"
              class:revealed={cell.revealed}
              class:exploded={cell.exploded}
              class:wrong-flag={game.status === "lost" && cell.mark === "flag" && !cell.mine}
              data-num={cell.revealed && !cell.mine ? cell.adjacent : 0}
              onclick={() => handleCellClick(r, c)}
              oncontextmenu={(e) => handleCellContext(e, r, c)}
            >
              {#if cell.revealed}
                {#if cell.mine}
                  💣
                {:else if cell.adjacent > 0}
                  {cell.adjacent}
                {/if}
              {:else if cell.mark === "flag"}
                {#if game.status === "lost" && !cell.mine}
                  ❌
                {:else}
                  🚩
                {/if}
              {:else if cell.mark === "question"}
                ?
              {/if}
            </button>
          {/each}
        {/each}
      </div>
    </div>

    <p class="hint-text">{t("game.minesweeper.tip")}</p>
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

  .mode-group,
  .action-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .custom-bar {
    display: flex;
    align-items: flex-end;
    gap: 12px;
    flex-wrap: wrap;
    padding: 12px 14px;
  }

  .custom-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .custom-field input {
    width: 86px;
  }

  .board-wrap {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
  }

  .lcd-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    max-width: 420px;
    padding: 8px 14px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .lcd-counter {
    font-family: var(--font-mono);
    font-size: 22px;
    font-weight: 700;
    letter-spacing: 0.08em;
    background: #0f172a;
    color: #ef4444;
    padding: 3px 10px;
    border-radius: 6px;
    min-width: 68px;
    text-align: center;
  }

  .face-btn {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    font-size: 22px;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .face-btn:hover {
    background: var(--bg-hover);
  }

  .status-msg {
    margin: 0;
    width: 100%;
    max-width: 420px;
    text-align: center;
    font-weight: 600;
  }

  .mine-grid-scroll {
    max-width: 100%;
    overflow-x: auto;
    padding: 4px;
  }

  .mine-grid {
    display: grid;
    gap: 2px;
    background: var(--border-strong);
    padding: 4px;
    border-radius: 8px;
    user-select: none;
  }

  .mine-cell {
    width: var(--mine-cell, 30px);
    height: var(--mine-cell, 30px);
    padding: 0;
    border-radius: 4px;
    border: 1px solid rgba(255, 255, 255, 0.35);
    background: linear-gradient(145deg, #cbd5e1, #94a3b8);
    color: #0f172a;
    font-weight: 800;
    font-size: calc(var(--mine-cell, 30px) * 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.08s;
  }

  :global([data-theme="dark"]) .mine-cell {
    background: linear-gradient(145deg, #475569, #334155);
    border-color: rgba(255, 255, 255, 0.14);
    color: #f8fafc;
  }

  .mine-cell:not(.revealed):hover {
    filter: brightness(1.06);
  }

  .mine-cell.revealed {
    background: var(--bg-elevated);
    border-color: var(--border);
  }

  .mine-cell.exploded {
    background: #ef4444;
    color: #fff;
  }

  .mine-cell.wrong-flag {
    background: #fecaca;
  }

  .mine-cell[data-num="1"] { color: #2563eb; }
  .mine-cell[data-num="2"] { color: #16a34a; }
  .mine-cell[data-num="3"] { color: #dc2626; }
  .mine-cell[data-num="4"] { color: #1e3a8a; }
  .mine-cell[data-num="5"] { color: #991b1b; }
  .mine-cell[data-num="6"] { color: #0d9488; }
  .mine-cell[data-num="7"] { color: #111827; }
  .mine-cell[data-num="8"] { color: #64748b; }

  :global([data-theme="dark"]) .mine-cell[data-num="1"] { color: #60a5fa; }
  :global([data-theme="dark"]) .mine-cell[data-num="2"] { color: #4ade80; }
  :global([data-theme="dark"]) .mine-cell[data-num="3"] { color: #f87171; }
  :global([data-theme="dark"]) .mine-cell[data-num="4"] { color: #93c5fd; }
  :global([data-theme="dark"]) .mine-cell[data-num="7"] { color: #e2e8f0; }

  .hint-text {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
    text-align: center;
  }
</style>
