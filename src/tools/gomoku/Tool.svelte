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
    playLoseSound,
    playStoneSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    createNewGomoku,
    findBestGomokuMove,
    GOMOKU_SIZE,
    isValidGomokuState,
    placeGomokuStone,
    undoGomokuMove,
    type GomokuDifficulty,
    type GomokuMode,
    type GomokuState,
  } from "./engine";

  const TOOL_ID = "gomoku" as const;

  let game = $state<GomokuState>(createNewGomoku("ai", "medium", 1));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let aiThinking = $state(false);
  let hintCell = $state<[number, number] | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;

  let lastMove = $derived(game.moves.length > 0 ? game.moves[game.moves.length - 1] : null);
  let winSet = $derived(new Set(game.winLine.map(([r, c]) => `${r},${c}`)));

  function statusSummary(s: GomokuState): string {
    if (s.status === "win") {
      return s.winner === 1 ? t("game.gomoku.blackWins") : t("game.gomoku.whiteWins");
    }
    if (s.status === "draw") return t("game.status.draw");
    return s.turn === 1 ? t("game.gomoku.blackTurn") : t("game.gomoku.whiteTurn");
  }

  function buildMeta(s: GomokuState) {
    const modeStr = s.mode === "ai" ? `AI (${t(`game.ai.${s.difficulty}`)})` : t("game.mode.pvp");
    return {
      summary: `${t("tool.gomoku.name")} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `${t("game.moves")}: ${s.moves.length}`,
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
    if (game.turn === game.playerStone) return;

    aiThinking = true;
    aiTimer = setTimeout(() => {
      const snap = $state.snapshot(game);
      const best = findBestGomokuMove(snap.board, snap.turn, snap.difficulty);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        const next = placeGomokuStone(game, best[0], best[1]);
        if (next) {
          game = next;
          hintCell = null;
          if (next.status === "win") {
            if (next.mode === "ai" && next.winner !== next.playerStone) playLoseSound();
            else playWinSound();
          } else if (next.status === "draw") {
            playDrawSound();
          } else {
            playStoneSound();
          }
          scheduleSave(game.status !== "playing");
        }
      }
    }, 70);
  }

  function startNewGame(
    mode: GomokuMode = game.mode,
    difficulty: GomokuDifficulty = game.difficulty,
    playerStone: 1 | 2 = game.playerStone,
  ) {
    cancelAi();
    hintCell = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewGomoku(mode, difficulty, playerStone);
    scheduleSave(true);
    maybeTriggerAi();
  }

  function handlePointClick(r: number, c: number) {
    if (aiThinking || game.status !== "playing") return;
    if (game.mode === "ai" && game.turn !== game.playerStone) return;
    const next = placeGomokuStone(game, r, c);
    if (!next) return;
    game = next;
    hintCell = null;
    if (next.status === "win") {
      playWinSound();
    } else if (next.status === "draw") {
      playDrawSound();
    } else {
      playStoneSound();
    }
    scheduleSave(game.status !== "playing");
    maybeTriggerAi();
  }

  function handleUndo() {
    cancelAi();
    hintCell = null;
    const steps = game.mode === "ai" && game.turn === game.playerStone && game.moves.length >= 2 ? 2 : 1;
    game = undoGomokuMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  function handleHint() {
    if (aiThinking || game.status !== "playing") return;
    hintCell = findBestGomokuMove($state.snapshot(game.board), game.turn, "medium");
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewGomoku("ai", "medium", 1),
      isValidGomokuState,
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

  const CELL = 34;
  const PAD = 28;
  const BOARD_PX = PAD * 2 + CELL * (GOMOKU_SIZE - 1);
  const STARS: [number, number][] = [
    [3, 3], [3, 11], [7, 7], [11, 3], [11, 11],
  ];
</script>

<div class="game-shell">
  <div class="panel toolbar game-toolbar">
    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm {game.mode === 'ai' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("ai", game.difficulty, game.playerStone)}
      >
        {t("game.mode.ai")}
      </button>
      <button
        type="button"
        class="btn btn-sm {game.mode === 'pvp' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("pvp", game.difficulty, game.playerStone)}
      >
        {t("game.mode.pvp")}
      </button>

      {#if game.mode === "ai"}
        <select
          class="select select-sm"
          value={game.difficulty}
          onchange={(e) => {
            game.difficulty = (e.currentTarget as HTMLSelectElement).value as GomokuDifficulty;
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
          onclick={() => startNewGame("ai", game.difficulty, game.playerStone === 1 ? 2 : 1)}
        >
          {game.playerStone === 1 ? t("game.gomoku.playBlack") : t("game.gomoku.playWhite")}
        </button>
      {/if}
    </div>

    <div class="toolbar-spacer"></div>

    <div class="control-group">
      <button type="button" class="btn btn-sm" onclick={handleHint} disabled={game.status !== "playing" || aiThinking}>
        {t("game.hint")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.moves.length === 0}>
        {t("game.undo")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => startNewGame(game.mode, game.difficulty, game.playerStone)}
      >
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  <div class="panel board-panel">
    <div class="status-bar">
      <span class="turn-text">
        {#if aiThinking}
          {t("game.aiThinking")}
        {:else}
          {statusSummary(game)}
        {/if}
      </span>
      <span class="move-count">{t("game.moves")}: {game.moves.length}</span>
    </div>

    <svg class="gomoku-svg" viewBox="0 0 {BOARD_PX} {BOARD_PX}" role="img" aria-label={t("tool.gomoku.name")}>
      <rect x="0" y="0" width={BOARD_PX} height={BOARD_PX} rx="10" fill="#deb878" stroke="#8b5a2b" stroke-width="4" />

      {#each Array(GOMOKU_SIZE) as _, i}
        <line x1={PAD} y1={PAD + i * CELL} x2={PAD + (GOMOKU_SIZE - 1) * CELL} y2={PAD + i * CELL} stroke="#5c3a1e" stroke-width="1.2" />
        <line x1={PAD + i * CELL} y1={PAD} x2={PAD + i * CELL} y2={PAD + (GOMOKU_SIZE - 1) * CELL} stroke="#5c3a1e" stroke-width="1.2" />
      {/each}

      {#each STARS as [sr, sc]}
        <circle cx={PAD + sc * CELL} cy={PAD + sr * CELL} r="3.5" fill="#5c3a1e" />
      {/each}

      {#each Array(GOMOKU_SIZE) as _, r}
        {#each Array(GOMOKU_SIZE) as _, c}
          {@const x = PAD + c * CELL}
          {@const y = PAD + r * CELL}
          {@const st = game.board[r][c]}
          {@const isLast = lastMove && lastMove[0] === r && lastMove[1] === c}
          {@const isWin = winSet.has(`${r},${c}`)}
          {@const isHint = hintCell && hintCell[0] === r && hintCell[1] === c}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <g class="cell-hit" onclick={() => handlePointClick(r, c)}>
            <rect x={x - CELL / 2} y={y - CELL / 2} width={CELL} height={CELL} fill="transparent" />
            {#if st !== 0}
              <circle
                cx={x}
                cy={y}
                r="14"
                fill={st === 1 ? "#111827" : "#f8fafc"}
                stroke={isWin ? "#22c55e" : st === 1 ? "#000000" : "#94a3b8"}
                stroke-width={isWin ? "3" : "1.5"}
              />
              {#if isLast}
                <circle cx={x} cy={y} r="4" fill={st === 1 ? "#facc15" : "#dc2626"} />
              {/if}
            {:else if isHint}
              <circle cx={x} cy={y} r="10" fill="rgba(37, 99, 235, 0.35)" stroke="#2563eb" stroke-width="2" />
            {/if}
          </g>
        {/each}
      {/each}
    </svg>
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
    gap: 12px;
  }

  .status-bar {
    width: 100%;
    max-width: 560px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13.5px;
    font-weight: 600;
  }

  .move-count {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .gomoku-svg {
    width: min(100%, 560px);
    height: auto;
    user-select: none;
  }

  .cell-hit {
    cursor: pointer;
  }
</style>
