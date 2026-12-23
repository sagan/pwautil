<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import {
    loadOrCreateGameSession,
    persistGameSession,
    startNewGameSessionId,
  } from "../../lib/games/game-session";
  import GameToolbarControls from "../../lib/games/GameToolbarControls.svelte";
  import {
    playDrawSound,
    playFlipSound,
    playLoseSound,
    playStoneSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    countDiscs,
    createNewReversi,
    findBestReversiMove,
    getValidReversiMoves,
    isValidReversiState,
    makeReversiMove,
    undoReversiMove,
    type ReversiDifficulty,
    type ReversiMode,
    type ReversiState,
  } from "./engine";

  const TOOL_ID = "reversi" as const;

  let game = $state<ReversiState>(createNewReversi("ai", "medium", 1));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let aiThinking = $state(false);
  let hintCell = $state<[number, number] | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;

  let counts = $derived(countDiscs(game.board));
  let validMoves = $derived(
    game.status === "playing" ? getValidReversiMoves(game.board, game.turn) : [],
  );
  let validMap = $derived.by(() => {
    const map = new Map<string, number>();
    for (const m of validMoves) map.set(`${m.r},${m.c}`, m.flips);
    return map;
  });

  function statusSummary(s: ReversiState): string {
    if (s.status === "finished") {
      if (s.winner === 1) return t("game.reversi.blackWins");
      if (s.winner === 2) return t("game.reversi.whiteWins");
      return t("game.status.draw");
    }
    return s.turn === 1 ? t("game.reversi.blackTurn") : t("game.reversi.whiteTurn");
  }

  function buildMeta(s: ReversiState) {
    const c = countDiscs(s.board);
    const modeStr = s.mode === "ai" ? `AI (${t(`game.ai.${s.difficulty}`)})` : t("game.mode.pvp");
    return {
      summary: `${t("tool.reversi.name")} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `⚫ ${c.black} : ⚪ ${c.white} | ${t("game.moves")}: ${s.moves}`,
      outputPreview: statusSummary(s),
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

  function cancelAi() {
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    aiThinking = false;
  }

  function maybeTriggerAi() {
    cancelAi();
    if (game.mode !== "ai" || game.status !== "playing") return;
    if (game.turn === game.playerDisc) return;

    aiThinking = true;
    aiTimer = setTimeout(() => {
      const snap = $state.snapshot(game);
      const best = findBestReversiMove(snap.board, snap.turn, snap.difficulty);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        const next = makeReversiMove(game, best[0], best[1]);
        if (next) {
          game = next;
          hintCell = null;
          if (next.status === "finished") {
            if (next.winner === "draw") playDrawSound();
            else if (next.mode === "ai" && next.winner !== next.playerDisc) playLoseSound();
            else playWinSound();
          } else {
            playFlipSound();
          }
          scheduleSave(game.status !== "playing");
          // If player had to pass, AI moves again
          if (game.status === "playing" && game.turn !== game.playerDisc) {
            maybeTriggerAi();
          }
        }
      }
    }, 120);
  }

  function startNewGame(
    mode: ReversiMode = game.mode,
    difficulty: ReversiDifficulty = game.difficulty,
    playerDisc: 1 | 2 = game.playerDisc,
  ) {
    cancelAi();
    hintCell = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewReversi(mode, difficulty, playerDisc);
    scheduleSave(true);
    maybeTriggerAi();
  }

  function handleCellClick(r: number, c: number) {
    if (aiThinking || game.status !== "playing") return;
    if (game.mode === "ai" && game.turn !== game.playerDisc) return;
    const next = makeReversiMove(game, r, c);
    if (!next) return;
    game = next;
    hintCell = null;
    if (next.status === "finished") {
      if (next.winner === "draw") playDrawSound();
      else if (next.mode === "ai" && next.winner !== next.playerDisc) playLoseSound();
      else playWinSound();
    } else {
      playStoneSound();
    }
    scheduleSave(game.status !== "playing");
    maybeTriggerAi();
  }

  function handleUndo() {
    cancelAi();
    hintCell = null;
    const steps = game.mode === "ai" && game.turn === game.playerDisc && game.history.length >= 2 ? 2 : 1;
    game = undoReversiMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  function handleHint() {
    if (aiThinking || game.status !== "playing") return;
    hintCell = findBestReversiMove($state.snapshot(game.board), game.turn, "medium");
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewReversi("ai", "medium", 1),
      isValidReversiState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    initialized = true;
    if (!loaded.restored) scheduleSave(true);
    maybeTriggerAi();
  });

  onDestroy(() => {
    cancelAi();
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });
</script>

<div class="game-shell">
  <div class="panel toolbar game-toolbar">
    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm {game.mode === 'ai' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("ai", game.difficulty, game.playerDisc)}
      >
        {t("game.mode.ai")}
      </button>
      <button
        type="button"
        class="btn btn-sm {game.mode === 'pvp' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("pvp", game.difficulty, game.playerDisc)}
      >
        {t("game.mode.pvp")}
      </button>

      {#if game.mode === "ai"}
        <select
          class="select select-sm"
          value={game.difficulty}
          onchange={(e) => {
            game.difficulty = (e.currentTarget as HTMLSelectElement).value as ReversiDifficulty;
            scheduleSave();
          }}
        >
          <option value="easy">{t("game.ai.easy")}</option>
          <option value="medium">{t("game.ai.medium")}</option>
          <option value="hard">{t("game.ai.hard")}</option>
          <option value="master">{t("game.ai.master")}</option>
        </select>

        <button
          type="button"
          class="btn btn-sm"
          onclick={() => startNewGame("ai", game.difficulty, game.playerDisc === 1 ? 2 : 1)}
        >
          {game.playerDisc === 1 ? t("game.gomoku.playBlack") : t("game.gomoku.playWhite")}
        </button>
      {/if}
    </div>

    <div class="toolbar-spacer"></div>

    <div class="control-group">
      <button type="button" class="btn btn-sm" onclick={handleHint} disabled={game.status !== "playing" || aiThinking}>
        {t("game.hint")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.history.length === 0}>
        {t("game.undo")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => startNewGame(game.mode, game.difficulty, game.playerDisc)}
      >
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  <div class="panel board-panel">
    <div class="score-bar">
      <div class="score-chip" class:active-turn={game.status === "playing" && game.turn === 1}>
        <span class="disc-dot black"></span>
        <span>{t("game.reversi.black")}</span>
        <strong>{counts.black}</strong>
      </div>
      <div class="turn-center">
        {#if aiThinking}
          {t("game.aiThinking")}
        {:else}
          {statusSummary(game)}
          {#if game.passedLast && game.status === "playing"}
            · {t("game.reversi.passed")}
          {/if}
        {/if}
      </div>
      <div class="score-chip" class:active-turn={game.status === "playing" && game.turn === 2}>
        <span class="disc-dot white"></span>
        <span>{t("game.reversi.white")}</span>
        <strong>{counts.white}</strong>
      </div>
    </div>

    <div class="reversi-board">
      {#each game.board as row, r}
        {#each row as cell, c}
          {@const flips = validMap.get(`${r},${c}`)}
          {@const isLast = game.lastMove && game.lastMove[0] === r && game.lastMove[1] === c}
          {@const isHint = hintCell && hintCell[0] === r && hintCell[1] === c}
          {@const showValid = flips !== undefined && !(game.mode === "ai" && game.turn !== game.playerDisc)}
          <button
            type="button"
            class="rev-cell"
            class:last-cell={isLast}
            class:hint-cell={isHint}
            class:playable={showValid}
            onclick={() => handleCellClick(r, c)}
          >
            {#if cell !== 0}
              <span class="disc {cell === 1 ? 'black' : 'white'}"></span>
            {:else if showValid}
              <span class="valid-hint">{flips}</span>
            {/if}
          </button>
        {/each}
      {/each}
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

  .select-sm {
    width: auto;
    padding: 4px 8px;
    font-size: 13px;
  }

  .board-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
  }

  .score-bar {
    width: 100%;
    max-width: 480px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .score-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 11px;
    border-radius: 999px;
    background: var(--bg-subtle);
    border: 1.5px solid transparent;
    font-size: 13px;
  }

  .score-chip.active-turn {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .turn-center {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .disc-dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    display: inline-block;
  }

  .disc-dot.black {
    background: #111827;
    border: 1px solid #475569;
  }

  .disc-dot.white {
    background: #f8fafc;
    border: 1px solid #94a3b8;
  }

  .reversi-board {
    width: min(100%, 480px);
    aspect-ratio: 1 / 1;
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    grid-template-rows: repeat(8, 1fr);
    gap: 2px;
    background: #0b3b24;
    padding: 6px;
    border-radius: 10px;
    border: 3px solid #14532d;
    user-select: none;
  }

  .rev-cell {
    border: none;
    background: #15803d;
    border-radius: 4px;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    transition: background 0.12s;
  }

  .rev-cell.playable:hover {
    background: #16a34a;
  }

  .rev-cell.last-cell {
    box-shadow: inset 0 0 0 2.5px #facc15;
  }

  .rev-cell.hint-cell {
    box-shadow: inset 0 0 0 3px #38bdf8;
  }

  .disc {
    width: 78%;
    height: 78%;
    border-radius: 50%;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.4);
    transition: transform 0.16s ease;
  }

  .disc.black {
    background: radial-gradient(circle at 35% 30%, #374151, #0f172a 75%);
  }

  .disc.white {
    background: radial-gradient(circle at 35% 30%, #ffffff, #cbd5e1 85%);
  }

  .valid-hint {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.2);
    color: rgba(255, 255, 255, 0.85);
    font-size: 11px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
